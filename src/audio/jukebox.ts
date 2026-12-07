// Plays the soundtrack: the chosen menu theme in the menus, the driving music on the road (one track or all of
// them shuffled), smooth cross-fades, muffled while paused. Tracks are rendered by the music worker and kept in
// memory (the last three) and on the device (IndexedDB, see music-worker.ts).
import { TRACKS, DRIVE_TRACKS, TrackId, trackInfo, renderTrack } from './tracks';
import type { MusicReply, MusicRequest } from './music-worker';

export type MusicContext = 'menu' | 'drive' | null;
export interface MusicPrefs { menu: TrackId | 'off'; drive: TrackId | 'shuffle' | 'off' }

interface Playing { id: TrackId; src: AudioBufferSourceNode; gain: GainNode; timer: ReturnType<typeof setTimeout> | 0 }

export class Jukebox {
  /** a new track started (for the "now playing" line) */
  onTrack: (id: TrackId) => void = () => {};
  prefs: MusicPrefs = { menu: 'kaze', drive: 'shuffle' };
  private context: MusicContext = null;
  private preview: TrackId | null = null;
  private want: TrackId | null = null;
  private cur: Playing | null = null;
  private bufs = new Map<TrackId, AudioBuffer>();
  private pending = new Map<TrackId, Promise<AudioBuffer | null>>();
  private worker: Worker | null | undefined;
  private reqs = new Map<number, (r: MusicReply) => void>();
  private reqN = 0;
  private lastDrive: TrackId | null = null;
  /** low-pass (the pause menu muffles the music) and the context level (driving: a little lower) */
  readonly filter: BiquadFilterNode;
  readonly level: GainNode;

  constructor(private ctx: AudioContext, out: AudioNode) {
    this.level = ctx.createGain(); this.level.connect(out);
    this.filter = ctx.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.frequency.value = 20000; this.filter.Q.value = 0.5;
    this.filter.connect(this.level);
  }

  setPrefs(p: MusicPrefs) {
    const changed = p.menu !== this.prefs.menu || p.drive !== this.prefs.drive;
    this.prefs = { ...p };
    if (changed) this.update(true);
  }
  setContext(c: MusicContext) { if (c !== this.context) { this.context = c; this.preview = null; this.update(false); } }
  /** listen to a track from the settings (null: back to the menu theme) */
  setPreview(id: TrackId | null) { this.preview = id; this.update(true); }
  get current() { return this.cur?.id ?? null; }
  setPaused(p: boolean) {
    const t = this.ctx.currentTime;
    this.filter.frequency.setTargetAtTime(p ? 700 : 20000, t, 0.15);
    this.level.gain.setTargetAtTime(p ? 0.6 : 1, t, 0.15);
  }

  /** render the driving tracks in the background (menus, after start-up): the first run then starts with music */
  warm() {
    const ids = [...DRIVE_TRACKS, ...TRACKS.filter((t) => t.kind === 'menu').map((t) => t.id)];
    let chain = Promise.resolve();
    for (const id of ids) chain = chain.then(() => this.request(id, true).then(() => {}));
  }

  // ---------------- internals ----------------
  private pick(): TrackId | null {
    if (this.preview) return this.preview;
    if (this.context === 'menu') return this.prefs.menu === 'off' ? null : this.prefs.menu;
    if (this.context === 'drive') {
      const d = this.prefs.drive;
      if (d === 'off') return null;
      if (d !== 'shuffle') return d;
      // keep the track that plays (a restart, a resume), else a new one - never the same twice in a row
      if (this.cur && DRIVE_TRACKS.includes(this.cur.id)) return this.cur.id;
      const pool = DRIVE_TRACKS.filter((x) => x !== this.lastDrive);
      return pool[Math.floor(Math.random() * pool.length)];
    }
    return null;
  }

  private update(fast: boolean) {
    const id = this.pick();
    void this.switchTo(id, fast ? 0.25 : 0.7);
  }

  private async switchTo(id: TrackId | null, fade: number) {
    this.want = id;
    if (this.cur && this.cur.id === id) { this.cur.gain.gain.setTargetAtTime(trackInfo(id)!.gain, this.ctx.currentTime, 0.3); this.scheduleNext(); return; }
    this.stopCurrent(fade);
    if (!id) return;
    const buf = await this.load(id);
    if (this.want !== id || !buf || (this.cur as Playing | null)?.id === id) return;
    this.stopCurrent(fade);
    const ctx = this.ctx, src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = buf; src.loop = true;
    gain.gain.value = 0; gain.gain.setTargetAtTime(trackInfo(id)!.gain, ctx.currentTime, fade * 0.6);
    src.connect(gain); gain.connect(this.filter); src.start();
    this.cur = { id, src, gain, timer: 0 };
    if (DRIVE_TRACKS.includes(id)) this.lastDrive = id;
    this.scheduleNext();
    this.onTrack(id);
  }

  /** shuffle on the road: after two times round a track, the next one (already rendered by then) */
  private scheduleNext() {
    const c = this.cur; if (!c) return;
    if (c.timer) { clearTimeout(c.timer); c.timer = 0; }
    if (this.context !== 'drive' || this.preview || this.prefs.drive !== 'shuffle') return;
    const len = c.src.buffer!.duration, playFor = Math.max(60, len * 2);
    const pool = DRIVE_TRACKS.filter((x) => x !== c.id), next = pool[Math.floor(Math.random() * pool.length)];
    setTimeout(() => { if (this.cur === c) void this.load(next); }, Math.max(0, playFor - 30) * 1000);
    c.timer = setTimeout(() => { if (this.cur === c && this.context === 'drive') void this.switchTo(next, 1.5); }, playFor * 1000);
  }

  private stopCurrent(fade: number) {
    const c = this.cur; if (!c) return;
    this.cur = null;
    if (c.timer) clearTimeout(c.timer);
    const t = this.ctx.currentTime;
    c.gain.gain.cancelScheduledValues(t);
    c.gain.gain.setTargetAtTime(0, t, fade * 0.4);
    setTimeout(() => { try { c.src.stop(); } catch { /* stopped */ } c.src.disconnect(); c.gain.disconnect(); }, fade * 3000 + 200);
  }

  /** a track as an AudioBuffer (memory -> device copy -> render) */
  private load(id: TrackId): Promise<AudioBuffer | null> {
    const have = this.bufs.get(id);
    if (have) { this.bufs.delete(id); this.bufs.set(id, have); return Promise.resolve(have); }
    const p = this.pending.get(id);
    if (p) return p;
    const job = this.request(id, false).then((r) => {
      this.pending.delete(id);
      if (!r?.left || !r.right || !r.rate) return null;
      const b = this.ctx.createBuffer(2, r.left.length, r.rate);
      b.getChannelData(0).set(r.left); b.getChannelData(1).set(r.right);
      this.bufs.set(id, b);
      // keep three in memory (a long track is ~10 MB)
      while (this.bufs.size > 3) {
        const old = [...this.bufs.keys()].find((k) => k !== this.cur?.id && k !== id);
        if (!old) break; this.bufs.delete(old);
      }
      return b;
    });
    this.pending.set(id, job);
    return job;
  }

  private request(id: TrackId, warm: boolean): Promise<MusicReply | null> {
    if (this.worker === undefined) {
      try {
        this.worker = new Worker(new URL('./music-worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<MusicReply>) => { const f = this.reqs.get(e.data.req); this.reqs.delete(e.data.req); f?.(e.data); };
        this.worker.onerror = () => { this.worker = null; for (const f of this.reqs.values()) f({ req: -1, id, error: 'worker' }); this.reqs.clear(); };
      } catch { this.worker = null; }
    }
    if (!this.worker) {
      // last resort: on the main thread, a moment later (no device copy)
      if (warm) return Promise.resolve(null);
      return new Promise((resolve) => setTimeout(() => { try { const r = renderTrack(id); resolve({ req: 0, id, ...r }); } catch (e) { console.warn('[audio] music', e); resolve(null); } }, 300));
    }
    const req = ++this.reqN;
    return new Promise((resolve) => {
      this.reqs.set(req, (r) => resolve(r.error ? (console.warn('[audio] music', r.error), null) : r));
      this.worker!.postMessage({ req, id, warm } satisfies MusicRequest);
    });
  }
}
