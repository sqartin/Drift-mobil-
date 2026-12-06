// Online session for two players: peer-to-peer WebRTC data channels with a 6-character room code.
// The PeerJS broker is only used to find each other (signalling); game data goes phone to phone.
//  - control channel (reliable, ordered): hello / start / leave / chat-like events
//  - state channel (unreliable, unordered): car snapshots at 20 Hz - a late snapshot is useless, so it is
//    better dropped than retransmitted (no head-of-line blocking)
import Peer, { DataConnection, PeerOptions } from 'peerjs';
import { t } from '../i18n';

export const PROTOCOL = 1;
const PREFIX = 'kaze-drift-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

export interface PlayerInfo { name: string; car: string; paint: string; rims: string; livery: boolean }

/** compact car snapshot (arrays keep JSON small) */
export interface CarSnapshot {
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
}

type Ctrl =
  | { k: 'hello'; v: number; info: PlayerInfo }
  | { k: 'start'; map: string }
  | { k: 'lobby' }
  | { k: 'leave' }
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

export class NetSession {
  role: 'host' | 'guest' | null = null;
  code = '';
  status: NetStatus = 'idle';
  error = '';
  remote: PlayerInfo | null = null;
  rttMs = 0;
  private peer: Peer | null = null;
  private ctrl: DataConnection | null = null;
  private state: DataConnection | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private local: PlayerInfo;

  onStatus: (s: NetStatus) => void = () => {};
  onHello: (info: PlayerInfo) => void = () => {};
  onStart: (map: string) => void = () => {};
  onLobby: () => void = () => {};
  onLeave: () => void = () => {};
  onSnapshot: (s: CarSnapshot, receivedAt: number) => void = () => {};

  constructor(local: PlayerInfo) { this.local = local; }

  setLocal(info: PlayerInfo) {
    this.local = info;
    this.sendCtrl({ k: 'hello', v: PROTOCOL, info });
  }

  private set(s: NetStatus, err = '') {
    this.status = s; if (err) this.error = err;
    this.onStatus(s);
  }

  /** create a room; resolves with the code once the broker has registered it */
  host(): Promise<string> {
    this.close(); this.role = 'host'; this.set('connecting');
    return new Promise((resolve, reject) => {
      const attempt = (left: number) => {
        const code = Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
        const peer = new Peer(PREFIX + code, brokerOptions());
        this.peer = peer;
        peer.on('open', () => { this.code = code; this.set('waiting'); resolve(code); });
        peer.on('connection', (c) => this.accept(c));
        peer.on('disconnected', () => { if (this.status !== 'closed') peer.reconnect(); });
        peer.on('error', (e: any) => {
          if (e.type === 'unavailable-id' && left > 0) { peer.destroy(); attempt(left - 1); return; }
          const msg = this.describe(e);
          if (this.status === 'connecting') reject(new Error(msg));
          // a broker hiccup once the friend is connected does not end the run: the cars talk directly
          if (this.status === 'connected') { console.warn('[net]', msg); return; }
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
      // a failed join also ends the attempt: a late answer used to flip the screen to "connected" after the error
      const fail = (msg: string) => { if (this.status === 'connected') { console.warn('[net]', msg); return; } try { peer.destroy(); } catch { /* gone */ } if (this.peer === peer) this.peer = null; this.set('error', msg); reject(new Error(msg)); };
      const timer = setTimeout(() => { if (this.status !== 'connected') fail(t('No answer from that room. Check the code and that your friend is still on the room screen.')); }, 15000);
      peer.on('open', () => {
        const ctrl = peer.connect(PREFIX + code, { label: 'ctrl', reliable: true, serialization: 'json' });
        const state = peer.connect(PREFIX + code, { label: 'state', reliable: false, serialization: 'json' });
        this.bindCtrl(ctrl); this.bindState(state);
        ctrl.on('open', () => { clearTimeout(timer); this.connected(); resolve(); });
      });
      peer.on('error', (e: any) => { clearTimeout(timer); fail(this.describe(e)); });
    });
  }

  private accept(c: DataConnection) {
    // only one friend per room: refuse a second player
    const existing = c.label === 'ctrl' ? this.ctrl : this.state;
    if (existing && existing.open && existing.peer !== c.peer) { c.on('open', () => c.close()); return; }
    if (c.label === 'ctrl') { this.bindCtrl(c); c.on('open', () => this.connected()); }
    else this.bindState(c);
  }

  private bindCtrl(c: DataConnection) {
    this.ctrl = c;
    c.on('data', (d) => this.handleCtrl(d as Ctrl));
    c.on('close', () => this.lost());
    c.on('error', () => this.lost());
  }
  private bindState(c: DataConnection) {
    this.state = c;
    c.on('data', (d) => this.onSnapshot(d as CarSnapshot, performance.now()));
  }

  private connected() {
    this.set('connected');
    this.sendCtrl({ k: 'hello', v: PROTOCOL, info: this.local });
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.sendCtrl({ k: 'ping', t: performance.now() }), 2000);
  }

  private lost() {
    if (this.status === 'closed' || this.status === 'idle') return;
    if (this.status === 'connected') { this.remote = null; this.onLeave(); }
    // the host keeps its room open so the friend can rejoin
    if (this.role === 'host') this.set('waiting'); else this.set('closed', t('The connection to your friend was lost'));
  }

  private handleCtrl(m: Ctrl) {
    switch (m.k) {
      case 'hello':
        if (m.v !== PROTOCOL) { this.set('error', t('Your friend has a different game version. Both of you need the same version.')); return; }
        this.remote = m.info; this.onHello(m.info); break;
      case 'start': this.onStart(m.map); break;
      case 'lobby': this.onLobby(); break;
      case 'leave':
        this.remote = null; this.ctrl = null; this.state = null; this.onLeave();
        // the host keeps the room open (same code) so the friend can come back
        this.set(this.role === 'host' ? 'waiting' : 'closed'); break;
      case 'ping': this.sendCtrl({ k: 'pong', t: m.t }); break;
      case 'pong': this.rttMs = this.rttMs ? this.rttMs * 0.7 + (performance.now() - m.t) * 0.3 : performance.now() - m.t; break;
    }
  }

  private sendCtrl(m: Ctrl) { if (this.ctrl?.open) this.ctrl.send(m); }
  startRace(map: string) { this.sendCtrl({ k: 'start', map }); }
  backToLobby() { this.sendCtrl({ k: 'lobby' }); }
  sendSnapshot(s: CarSnapshot) { if (this.state?.open) this.state.send(s); }
  get connectedNow() { return this.status === 'connected' && !!this.ctrl?.open; }

  close() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    try { this.sendCtrl({ k: 'leave' }); } catch { /* ignore */ }
    const peer = this.peer;
    this.peer = null; this.ctrl = null; this.state = null; this.remote = null;
    if (peer) setTimeout(() => peer.destroy(), 150); // let the 'leave' message flush
    if (this.status !== 'idle') this.set('closed');
    this.role = null; this.code = '';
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
