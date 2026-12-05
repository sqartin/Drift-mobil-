// Runtime performance governor: measures the real frame rate and walks a ladder of cheaper render
// configurations until the target frame rate holds. Pure logic (no WebGL) so it can be unit-tested; the
// Renderer applies the rung it returns.
//
// Design rules (learned the hard way on phones):
//  - every step must be free of hitches: no canvas resize (black flash), no shader recompilation. The
//    Renderer therefore applies rungs with a viewport-scaled render (the drawing buffer keeps its size),
//    a tone-map-only post chain and a frozen shadow map; the full switch-off is "baked" behind the
//    loading screen of the next race.
//  - never oscillate: going down needs two slow windows (one if it is very slow), going up needs a long
//    stable stretch at the target, and a probe that fails marks its rung as out of reach for good.

export interface Rung {
  scale: number;                    // linear render scale on top of the user's resolution
  post: 'full' | 'lite' | 'off';    // lite = tone mapping + vignette only (no bloom / AA / sharpen)
  shadows: boolean;
  fx: number;                       // particle emission multiplier
}

/** Order: resolution first (hardly visible on a phone), then the post chain, then more resolution, then
 *  the shadow pass, then the last resolution steps. */
export function buildLadder(hasPost: boolean, hasShadows: boolean): Rung[] {
  const out: Rung[] = [];
  let post: Rung['post'] = hasPost ? 'full' : 'off', shadows = hasShadows;
  const push = (scale: number, fx: number) => out.push({ scale, post, shadows, fx });
  push(1, 1); push(0.87, 1); push(0.76, 0.9);
  if (hasPost) { post = 'lite'; push(0.76, 0.85); }
  push(0.66, 0.75);
  if (hasShadows) { shadows = false; push(0.66, 0.7); }
  push(0.58, 0.6); push(0.5, 0.5);
  return out;
}

export interface GovernorOpts {
  window?: number;      // seconds of frames per decision
  settle?: number;      // seconds ignored after a change / start (shader warm-up, buffer reallocation)
  slow?: number;        // below this fraction of the target a window counts as slow
  verySlow?: number;    // below this fraction: act after one window and drop two rungs
  upAfter?: number;     // consecutive on-target windows before probing one rung up
  probeTime?: number;   // a step down this soon after a probe marks the probed rung unreachable
}

export class Governor {
  level: number;
  /** best rung the governor may return to (rises when a probe fails) */
  floor: number;
  private t = 0; private frames = 0; private settleLeft: number;
  private slowWindows = 0; private goodWindows = 0; private sinceProbe = Infinity; private avg = 0;
  /** last measured frame rate (for the overlay) */
  fps = 0;
  private o: Required<GovernorOpts>;

  constructor(readonly ladder: Rung[], start = 0, floor = 0, opts: GovernorOpts = {}) {
    this.o = { window: 1.2, settle: 2, slow: 0.86, verySlow: 0.62, upAfter: 10, probeTime: 8, ...opts };
    this.level = Math.max(0, Math.min(ladder.length - 1, start));
    this.floor = Math.max(0, Math.min(this.level, floor));
    this.settleLeft = this.o.settle;
  }

  get rung(): Rung { return this.ladder[this.level]; }

  /** start measuring again (race start, resume from pause): the first seconds are not representative */
  restart() { this.t = 0; this.frames = 0; this.settleLeft = this.o.settle; this.slowWindows = 0; this.goodWindows = 0; }

  /** Feed one frame. Returns true when the rung changed (the caller applies `rung` before rendering). */
  sample(dt: number, targetFps: number): boolean {
    if (!(dt > 0)) return false;
    this.sinceProbe += dt;
    if (this.settleLeft > 0) { this.settleLeft -= Math.min(dt, 0.25); return false; }
    // a single long frame (GC, a texture upload, the app coming back) must not count as "slow rendering"
    if (this.avg > 0 && dt > 0.25 && dt > 4 * this.avg) return false;
    this.avg = this.avg > 0 ? this.avg + (Math.min(dt, 0.5) - this.avg) * 0.1 : dt;
    this.t += Math.min(dt, 0.5); this.frames++;
    if (this.t < this.o.window || this.frames < 4) return false;
    const fps = this.frames / this.t; this.fps = fps;
    this.t = 0; this.frames = 0;
    const ratio = fps / targetFps;
    let next = this.level;
    if (ratio < this.o.verySlow) { next = this.level + 2; this.slowWindows = 0; }
    else if (ratio < this.o.slow) { if (++this.slowWindows >= 2) { next = this.level + 1; this.slowWindows = 0; } }
    else this.slowWindows = 0;
    if (ratio >= 0.97) this.goodWindows++; else this.goodWindows = 0;
    if (next > this.level) {
      next = Math.min(this.ladder.length - 1, next);
      // the rung we just probed could not hold the frame rate: do not try it again
      if (this.sinceProbe < this.o.probeTime) this.floor = Math.max(this.floor, Math.min(next, this.level + 1));
      this.goodWindows = 0;
    } else if (this.goodWindows >= this.o.upAfter && this.level > this.floor) {
      next = this.level - 1; this.goodWindows = 0; this.sinceProbe = 0;
    }
    if (next === this.level) return false;
    this.level = next; this.settleLeft = this.o.settle * 0.75;
    return true;
  }
}

// ---------------- persistence: remember what this device could hold ----------------
const KEY = 'kaze-governor-v1';
/** rung to start from for this settings signature: one better than last time (so a phone that was only
 *  hot last session gets its quality back), -1 when nothing is stored */
export function loadGovernorLevel(sig: string): number {
  try { const r = JSON.parse(localStorage.getItem(KEY) || 'null'); return r && r.sig === sig && Number.isFinite(r.level) ? Math.max(0, r.level | 0) : -1; } catch { return -1; }
}
export function saveGovernorLevel(sig: string, level: number) {
  try { localStorage.setItem(KEY, JSON.stringify({ sig, level })); } catch { /* ignore */ }
}
