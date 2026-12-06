// Online room for up to five players: peer-to-peer WebRTC data channels with a 6-character room code.
// The PeerJS broker is only used to find each other (signalling); game data goes phone to phone.
//
// Star layout: every guest connects to the room creator (host, player 0) only. The host keeps the list of
// players and passes every car on to the others, so a phone holds at most one connection (guests) or four
// (host) - a full mesh would need every pair of phones to get through each other's networks.
//  - control channel (reliable, ordered): hello / roster / start / ready / go / leave / ping
//  - state channel (unreliable, unordered): car snapshots at 20 Hz - a late snapshot is useless, so it is
//    better dropped than retransmitted (no head-of-line blocking)
import Peer, { DataConnection, PeerOptions } from 'peerjs';
import { t } from '../i18n';

/** 2: rooms of up to five; 3: the host chooses the mode (free run / race / drift battle) and races start
 *  together (an older phone cannot join, and is told to update) */
export const PROTOCOL = 3;
export const MAX_PLAYERS = 5;
const PREFIX = 'kaze-drift-v1-';
/** ms between the start signal and the lights going out (covers the trip of the message) */
const GO_LEAD = 1000;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

/** colour of each player slot (0 = host): name tag, mini map, scoreboard */
export const PLAYER_COLORS = ['#4fc3ff', '#ff5d8f', '#7ee08a', '#c58bff', '#ff8a3d'];

export interface PlayerInfo { name: string; car: string; paint: string; rims: string; livery: boolean }

/** what the room drives: a free run together, a race (first across the line after `len` laps) or a drift
 *  battle (most points in the time); len 1..3 = the lap / time choice */
export type OnlineMode = 'free' | 'race' | 'battle';
/** one run of the room: course, mode and the start grid (player slots, pole first) */
export interface RunPlan { map: string; mode: OnlineMode; len: number; grid: number[] }

/** compact car snapshot (arrays keep JSON small) */
export interface CarSnapshot {
  /** player slot of the car (filled in by the host when it passes a car on) */
  id?: number;
  t: number;                               // sender clock (ms)
  p: [number, number, number];             // position
  q: [number, number, number, number];     // quaternion
  v: [number, number, number];             // velocity (m/s)
  st: number;                              // front wheel steer angle (rad)
  wf: number; wr: number;                  // front / rear wheel angular speed (rad/s)
  sm: [number, number, number, number];    // smoke intensity per wheel 0..1
  rpm: number; gear: number;
  br: number; li: number;                  // brake light 0..1, headlights 0/1
  sc: number; co: number;                  // score, live combo (incl. multiplier)
  ang: number;                             // drift angle (deg)
  /** race / drift battle: own progress (path steps), finishing time (s, -1 = still driving), race points */
  rc?: [number, number, number];
}

type Ctrl =
  | { k: 'hello'; v: number; info: PlayerInfo }
  /** host -> guest: everyone in the room (the guest's own slot is `you`), with the host's ping to each */
  | { k: 'roster'; you: number; players: { id: number; info: PlayerInfo; ping: number }[]; mode: OnlineMode; len: number; busy: OnlineMode | null }
  | ({ k: 'start' } & RunPlan)
  /** guest -> host: the course is loaded, the car waits on the grid; host -> all: lights out */
  | { k: 'ready' } | { k: 'go'; in: number }
  | { k: 'lobby' }
  | { k: 'leave' }
  | { k: 'full' }
  | { k: 'version'; v: number }
  | { k: 'ping'; t: number } | { k: 'pong'; t: number };

export type NetStatus = 'idle' | 'connecting' | 'waiting' | 'connected' | 'error' | 'closed';

export function brokerOptions(): PeerOptions {
  // dev/testing override: ?broker=host:port uses a local PeerJS server instead of the public one
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('broker') : null;
  const ice: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (q) {
    const [host, port] = q.split(':');
    return { host, port: +(port || 9000), path: '/', secure: false, config: { iceServers: [] }, debug: 0 };
  }
  return { config: { iceServers: ice }, debug: 0 };
}

/** host side: one guest */
interface Guest { id: number; peer: string; ctrl: DataConnection | null; state: DataConnection | null; info: PlayerInfo | null; rtt: number }

export class NetSession {
  role: 'host' | 'guest' | null = null;
  code = '';
  status: NetStatus = 'idle';
  error = '';
  /** our player slot (host 0, guests 1-4) */
  selfId = 0;
  /** the other players in the room by slot (their cars) */
  readonly players = new Map<number, PlayerInfo>();
  /** round trip to the host (guest) / to each guest (host), ms by slot */
  readonly ping = new Map<number, number>();
  private peer: Peer | null = null;
  // guest: the connections to the host
  private ctrl: DataConnection | null = null;
  private state: DataConnection | null = null;
  // host: the guests
  private guests = new Map<string, Guest>();
  /** host: the run in progress (a friend joining a free run late is sent straight into it) */
  private run: (RunPlan & { ready: Set<number>; went: boolean; timer: ReturnType<typeof setTimeout> | null }) | null = null;
  /** the mode the host has chosen for the next run (guests: as the host last told) */
  mode: OnlineMode = 'free';
  len = 1;
  /** guest: the host is in a race / battle that a late joiner waits out in the room */
  busy: OnlineMode | null = null;
  /** the start signal of the current run has come (a phone that loads late starts at once) */
  goPending = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private local: PlayerInfo;

  onStatus: (s: NetStatus) => void = () => {};
  /** a player joined, or changed car / paint / name */
  onHello: (id: number, info: PlayerInfo) => void = () => {};
  onStart: (plan: RunPlan) => void = () => {};
  /** race / battle: everyone is on the grid - start the countdown */
  onGo: () => void = () => {};
  onLobby: () => void = () => {};
  /** a player left the room (their car goes) */
  onLeave: (id: number, info: PlayerInfo | null) => void = () => {};
  onSnapshot: (id: number, s: CarSnapshot, receivedAt: number) => void = () => {};

  constructor(local: PlayerInfo) { this.local = local; }

  /** players in the room including us */
  get count() { return this.players.size + (this.status === 'connected' || this.status === 'waiting' ? 1 : 0); }
  /** compat: the first other player */
  get remote(): PlayerInfo | null { for (const p of this.players.values()) return p; return null; }
  get rttMs() { return this.role === 'guest' ? (this.ping.get(0) ?? 0) : 0; }

  setLocal(info: PlayerInfo) {
    this.local = info;
    if (this.role === 'host') this.sendRoster();
    else this.sendCtrl({ k: 'hello', v: PROTOCOL, info });
  }

  private set(s: NetStatus, err = '') {
    this.status = s; if (err) this.error = err;
    this.onStatus(s);
  }

  /** create a room; resolves with the code once the broker has registered it */
  host(): Promise<string> {
    this.close(); this.role = 'host'; this.selfId = 0; this.set('connecting');
    return new Promise((resolve, reject) => {
      const attempt = (left: number) => {
        const code = Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
        const peer = new Peer(PREFIX + code, brokerOptions());
        this.peer = peer;
        peer.on('open', () => { this.code = code; this.set('waiting'); this.startPings(); resolve(code); });
        peer.on('connection', (c) => this.accept(c));
        peer.on('disconnected', () => { if (this.status !== 'closed' && this.peer === peer) peer.reconnect(); });
        peer.on('error', (e: any) => {
          if (e.type === 'unavailable-id' && left > 0) { peer.destroy(); attempt(left - 1); return; }
          const msg = this.describe(e);
          if (this.status === 'connecting') reject(new Error(msg));
          // a broker hiccup once friends are connected does not end the run: the cars talk directly
          if (this.status === 'connected' || this.status === 'waiting') { console.warn('[net]', msg); return; }
          this.set('error', msg);
        });
      };
      attempt(3);
    });
  }

  /** join a room by code */
  join(code: string): Promise<void> {
    this.close(); this.role = 'guest'; this.set('connecting');
    code = code.trim().toUpperCase();
    this.code = code;
    return new Promise((resolve, reject) => {
      const peer = new Peer(brokerOptions());
      this.peer = peer;
      let done = false;
      // a failed join also ends the attempt: a late answer used to flip the screen to "connected" after the error
      const fail = (msg: string) => { if (this.status === 'connected') { console.warn('[net]', msg); return; } try { peer.destroy(); } catch { /* gone */ } if (this.peer === peer) this.peer = null; this.set('error', msg); if (!done) { done = true; reject(new Error(msg)); } };
      this.joinFail = fail;
      const timer = setTimeout(() => { if (this.status !== 'connected') fail(t('No answer from that room. Check the code and that your friend is still on the room screen.')); }, 15000);
      peer.on('open', () => {
        const ctrl = peer.connect(PREFIX + code, { label: 'ctrl', reliable: true, serialization: 'json' });
        const state = peer.connect(PREFIX + code, { label: 'state', reliable: false, serialization: 'json' });
        this.ctrl = ctrl; this.state = state;
        ctrl.on('data', (d) => this.guestCtrl(d as Ctrl));
        ctrl.on('close', () => this.hostLost());
        ctrl.on('error', () => this.hostLost());
        state.on('data', (d) => { const s = d as CarSnapshot; this.onSnapshot(s.id ?? 0, s, performance.now()); });
        ctrl.on('open', () => {
          clearTimeout(timer);
          this.sendCtrl({ k: 'hello', v: PROTOCOL, info: this.local });
          // connected once the host has answered with the room list (a full room answers 'full' instead)
          this.whenRoster = () => { if (!done) { done = true; resolve(); } };
          this.startPings();
        });
      });
      peer.on('error', (e: any) => { clearTimeout(timer); fail(this.describe(e)); });
    });
  }
  private joinFail: ((msg: string) => void) | null = null;
  private whenRoster: (() => void) | null = null;

  // ---------------- host ----------------
  private accept(c: DataConnection) {
    let g = this.guests.get(c.peer);
    if (!g) {
      // room full: a sixth phone is told so and dropped
      if (this.guests.size >= MAX_PLAYERS - 1) {
        if (c.label === 'ctrl') c.on('open', () => { try { c.send({ k: 'full' } as Ctrl); } catch { /* closing */ } setTimeout(() => c.close(), 300); });
        else c.on('open', () => c.close());
        return;
      }
      // lowest free slot: a friend who leaves and comes back keeps a colour, and slots stay 1-4
      let id = 1; const used = new Set([...this.guests.values()].map((x) => x.id)); while (used.has(id)) id++;
      g = { id, peer: c.peer, ctrl: null, state: null, info: null, rtt: 0 };
      this.guests.set(c.peer, g);
    }
    const guest = g;
    if (c.label === 'ctrl') {
      guest.ctrl = c;
      c.on('data', (d) => this.hostCtrl(guest, d as Ctrl));
      c.on('close', () => this.guestGone(guest));
      c.on('error', () => this.guestGone(guest));
    } else {
      guest.state = c;
      c.on('data', (d) => {
        const s = d as CarSnapshot;
        s.id = guest.id;
        this.onSnapshot(guest.id, s, performance.now());
        // pass the car on to everyone else
        for (const o of this.guests.values()) if (o !== guest && o.info && o.state?.open) o.state.send(s);
      });
    }
  }

  private hostCtrl(g: Guest, m: Ctrl) {
    switch (m.k) {
      case 'hello': {
        if (m.v !== PROTOCOL) { try { g.ctrl?.send({ k: 'version', v: PROTOCOL } as Ctrl); } catch { /* closing */ } setTimeout(() => this.drop(g), 300); return; }
        const first = !g.info;
        g.info = m.info; this.players.set(g.id, m.info);
        this.sendRoster();
        this.onHello(g.id, m.info);
        if (first) {
          if (this.status !== 'connected') this.set('connected'); else this.onStatus(this.status);
          // a friend joining during a free run goes straight into it (a race is waited out in the room)
          const r = this.run;
          if (r && r.mode === 'free') g.ctrl?.send({ k: 'start', map: r.map, mode: r.mode, len: r.len, grid: [...r.grid, g.id] } as Ctrl);
        }
        break;
      }
      case 'leave': this.guestGone(g); break;
      case 'ready': {
        const r = this.run;
        if (!r) break;
        r.ready.add(g.id);
        if (r.went) g.ctrl?.send({ k: 'go', in: 0 } as Ctrl); // loaded after the start: off it goes at once
        else this.checkGo();
        break;
      }
      case 'ping': g.ctrl?.send({ k: 'pong', t: m.t } as Ctrl); break;
      case 'pong': { const r = performance.now() - m.t; g.rtt = g.rtt ? g.rtt * 0.7 + r * 0.3 : r; this.ping.set(g.id, g.rtt); break; }
    }
  }

  private guestGone(g: Guest) {
    if (this.guests.get(g.peer) !== g) return;
    this.guests.delete(g.peer);
    try { g.ctrl?.close(); g.state?.close(); } catch { /* gone */ }
    const info = g.info;
    this.players.delete(g.id); this.ping.delete(g.id);
    if (info) { this.sendRoster(); this.onLeave(g.id, info); }
    this.checkGo(); // the grid no longer waits for a friend who left
    // the host keeps its room open (same code) so friends can come back
    const any = [...this.guests.values()].some((x) => x.info);
    if (!any && this.status === 'connected') this.set('waiting'); else this.onStatus(this.status);
  }
  private drop(g: Guest) { this.guestGone(g); }

  private sendRoster() {
    if (this.role !== 'host') return;
    const list = [{ id: 0, info: this.local, ping: 0 }];
    for (const g of this.guests.values()) if (g.info) list.push({ id: g.id, info: g.info, ping: Math.round(g.rtt) });
    const busy = this.run && this.run.mode !== 'free' ? this.run.mode : null;
    for (const g of this.guests.values()) if (g.info && g.ctrl?.open) g.ctrl.send({ k: 'roster', you: g.id, players: list, mode: this.mode, len: this.len, busy } as Ctrl);
  }
  /** host: the start signal once every player on the grid has loaded (or after 40 s: a slow phone starts late) */
  private checkGo(force = false) {
    const r = this.run;
    if (!r || r.went || r.mode === 'free') return;
    const waiting = r.grid.filter((id) => (id === 0 || this.players.has(id)) && !r.ready.has(id));
    if (waiting.length && !force) return;
    r.went = true;
    if (r.timer) { clearTimeout(r.timer); r.timer = null; }
    // the lights go out a moment later on every phone: each guest takes half its ping off the wait, so the
    // message's trip does not leave the farther phones behind
    this.broadcast({ k: 'go', in: GO_LEAD });
    this.goAfter(GO_LEAD);
  }
  private goTimer: ReturnType<typeof setTimeout> | null = null;
  private goAfter(ms: number) {
    if (this.goTimer) clearTimeout(this.goTimer);
    this.goTimer = setTimeout(() => { this.goTimer = null; this.goPending = true; this.onGo(); }, Math.max(0, ms));
  }

  // ---------------- guest ----------------
  private guestCtrl(m: Ctrl) {
    switch (m.k) {
      case 'roster': {
        this.selfId = m.you;
        this.mode = m.mode ?? 'free'; this.len = m.len ?? 1; this.busy = m.busy ?? null;
        const seen = new Set<number>();
        for (const p of m.players) {
          if (p.id === m.you) continue;
          seen.add(p.id);
          const old = this.players.get(p.id);
          this.players.set(p.id, p.info);
          if (!old || JSON.stringify(old) !== JSON.stringify(p.info)) this.onHello(p.id, p.info);
        }
        for (const [id, info] of [...this.players]) if (!seen.has(id)) { this.players.delete(id); this.onLeave(id, info); }
        if (this.status !== 'connected') this.set('connected'); else this.onStatus(this.status);
        this.whenRoster?.(); this.whenRoster = null;
        break;
      }
      case 'full': this.joinFail?.(t('That room is full ({0} players).', MAX_PLAYERS)); this.closeQuiet(); break;
      case 'version': this.set('error', t('Your friend has a different game version. Both of you need the same version.')); this.closeQuiet(); break;
      case 'start': this.goPending = false; if (this.goTimer) { clearTimeout(this.goTimer); this.goTimer = null; } this.onStart({ map: m.map, mode: m.mode, len: m.len, grid: m.grid }); break;
      case 'go': this.goAfter((m.in ?? 0) - this.rttMs / 2); break;
      case 'lobby': this.onLobby(); break;
      case 'leave': this.hostLost(); break;
      case 'ping': this.sendCtrl({ k: 'pong', t: m.t }); break;
      case 'pong': { const r = performance.now() - m.t, o = this.ping.get(0) ?? 0; this.ping.set(0, o ? o * 0.7 + r * 0.3 : r); break; }
      // only a host of another version says hello to a guest (a version 2 host answers with the room list)
      case 'hello': if (m.v !== PROTOCOL) { this.joinFail?.(t('Your friend has a different game version. Both of you need the same version.')); this.closeQuiet(); } break;
    }
  }

  /** guest: the host closed the room or the connection dropped */
  private hostLost() {
    if (this.status === 'closed' || this.status === 'idle' || this.status === 'error') return;
    const was = this.status === 'connected';
    for (const [id, info] of [...this.players]) { this.players.delete(id); this.onLeave(id, info); }
    this.ctrl = null; this.state = null;
    if (was) this.set('closed', t('The connection to the room was lost'));
    else this.set('closed');
  }
  /** a refused join: end it without a 'leave' */
  private closeQuiet() {
    const peer = this.peer; this.peer = null; this.ctrl = null; this.state = null;
    if (peer) setTimeout(() => peer.destroy(), 150);
  }

  // ---------------- both ----------------
  private startPings() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      const m: Ctrl = { k: 'ping', t: performance.now() };
      if (this.role === 'host') { for (const g of this.guests.values()) if (g.ctrl?.open) g.ctrl.send(m); }
      else this.sendCtrl(m);
    }, 2000);
  }

  private sendCtrl(m: Ctrl) { if (this.ctrl?.open) this.ctrl.send(m); }
  private broadcast(m: Ctrl) { for (const g of this.guests.values()) if (g.info && g.ctrl?.open) g.ctrl.send(m); }

  /** host: the mode of the next run (the guests see it on the room screen) */
  setMode(mode: OnlineMode, len: number) { this.mode = mode; this.len = len; this.sendRoster(); }
  /** host: everyone into a run on this course, in the chosen mode; the grid is drawn by lot (pole is not
   *  always the host's). Returns the plan for the host's own run. */
  startRace(map: string): RunPlan {
    const ids = [0, ...[...this.guests.values()].filter((g) => g.info).map((g) => g.id)];
    const grid = this.mode === 'free' ? ids.sort((a, b) => a - b) : ids.sort(() => Math.random() - 0.5);
    if (this.run?.timer) clearTimeout(this.run.timer);
    const plan: RunPlan = { map, mode: this.mode, len: this.len, grid };
    this.run = { ...plan, ready: new Set(), went: false, timer: null };
    this.goPending = false; if (this.goTimer) { clearTimeout(this.goTimer); this.goTimer = null; }
    this.broadcast({ k: 'start', ...plan });
    if (plan.mode !== 'free') this.run.timer = setTimeout(() => this.checkGo(true), 40000);
    this.sendRoster();
    return plan;
  }
  /** this phone has loaded the course and stands on the grid */
  ready() {
    if (this.role === 'guest') this.sendCtrl({ k: 'ready' });
    else if (this.run) { this.run.ready.add(0); this.checkGo(); }
  }
  /** host: our run ended (a friend joining now waits in the room) */
  runEnded() { if (this.run?.timer) clearTimeout(this.run.timer); this.run = null; this.sendRoster(); }
  backToLobby() { this.runEnded(); this.broadcast({ k: 'lobby' }); }
  sendSnapshot(s: CarSnapshot) {
    if (this.role === 'host') { s.id = 0; for (const g of this.guests.values()) if (g.info && g.state?.open) g.state.send(s); }
    else if (this.state?.open) { delete s.id; this.state.send(s); }
  }
  get connectedNow() {
    if (this.status !== 'connected') return false;
    if (this.role === 'host') { for (const g of this.guests.values()) if (g.info && g.ctrl?.open) return true; return false; }
    return !!this.ctrl?.open;
  }

  close() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    try { if (this.role === 'host') this.broadcast({ k: 'leave' }); else this.sendCtrl({ k: 'leave' }); } catch { /* ignore */ }
    const peer = this.peer;
    this.peer = null; this.ctrl = null; this.state = null;
    if (this.run?.timer) clearTimeout(this.run.timer);
    if (this.goTimer) { clearTimeout(this.goTimer); this.goTimer = null; }
    this.guests.clear(); this.players.clear(); this.ping.clear(); this.run = null; this.busy = null; this.goPending = false;
    this.whenRoster = null; this.joinFail = null;
    if (peer) setTimeout(() => peer.destroy(), 150); // let the 'leave' message flush
    if (this.status !== 'idle') this.set('closed');
    this.role = null; this.code = ''; this.selfId = 0;
  }

  private describe(e: any): string {
    switch (e?.type) {
      case 'peer-unavailable': return t('Room not found. Check the code.');
      case 'network': case 'server-error': case 'socket-error': case 'socket-closed': return t('Cannot reach the matchmaking server. Check your internet connection.');
      case 'browser-incompatible': return t('This device does not support online play (WebRTC).');
      case 'webrtc': return t('Could not connect directly to your friend. Try both being on the same Wi-Fi or one phone\'s hotspot.');
      default: return t('Connection error: {0}', String(e?.message || e?.type || e));
    }
  }
}
