// Ghost of your best run on a course: recorded at 15 Hz (position + rotation), saved when a run beats the
// stored best, replayed as a see-through car from the start of the next run.
import * as THREE from 'three';
import { CarView } from './carView';
import { specById } from '../sim/specs';

const HZ = 15, MAX_FRAMES = HZ * 60 * 6;
interface GhostData { car: string; paint: string; score: number; frames: number[]; /** lap time of a time-attack ghost (s) */ time?: number }
/** one ghost per course for free runs (best drift score) and one for the time attack (best lap) */
const key = (map: string, timeAttack = false) => 'kaze-ghost-v1-' + map + (timeAttack ? '-time' : '');

export function loadGhost(map: string, timeAttack = false): GhostData | null {
  try { const r = localStorage.getItem(key(map, timeAttack)); return r ? JSON.parse(r) : null; } catch { return null; }
}

export class GhostRecorder {
  private frames: number[] = [];
  private t = 0;
  /** score when the recording ran full (6 min): a longer run is compared by this, not by its final total -
   *  a 20-minute marathon used to set a ghost score no normal run could beat */
  private capScore: number | null = null;
  reset() { this.frames.length = 0; this.t = 0; this.capScore = null; }
  update(dt: number, p: THREE.Vector3, q: THREE.Quaternion, score = 0) {
    this.t += dt;
    if (this.capScore === null && this.frames.length / 7 >= MAX_FRAMES) this.capScore = score;
    while (this.frames.length / 7 < Math.min(MAX_FRAMES, this.t * HZ)) {
      this.frames.push(+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +q.x.toFixed(3), +q.y.toFixed(3), +q.z.toFixed(3), +q.w.toFixed(3));
    }
  }
  /** keep the run as the course ghost if it beats the stored one */
  saveIfBest(map: string, car: string, paint: string, score: number) {
    const old = loadGhost(map);
    if (this.capScore !== null) score = Math.min(score, this.capScore);
    if (score <= 0 || (old && old.score >= score) || this.frames.length < 7 * HZ * 5) return false;
    try { localStorage.setItem(key(map), JSON.stringify({ car, paint, score, frames: this.frames } satisfies GhostData)); return true; } catch { return false; }
  }
  /** time attack: keep the lap as the course's time ghost if it is the fastest so far */
  saveIfFastest(map: string, car: string, paint: string, time: number, score: number) {
    const old = loadGhost(map, true);
    if (!(time > 0) || (old && (old.time ?? Infinity) <= time) || this.frames.length < 7 * HZ * 5) return false;
    try { localStorage.setItem(key(map, true), JSON.stringify({ car, paint, score, time, frames: this.frames } satisfies GhostData)); return true; } catch { return false; }
  }
}

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
export class GhostCar {
  view: CarView;
  private t = 0;
  constructor(readonly data: GhostData) { this.view = new CarView(specById(data.car)); }
  async load() {
    await this.view.load(false);
    this.view.setPaint(this.data.paint, false);
    // see-through, no shadows, drawn after the scene
    this.view.root.traverse((o: any) => {
      o.castShadow = false; o.receiveShadow = false;
      if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) { m.transparent = true; m.opacity = 0.32; m.depthWrite = false; m.forceSinglePass = true; }
      if (o.isMesh) o.renderOrder = 3;
    });
  }
  reset() { this.t = 0; }
  update(dt: number) {
    this.t += dt;
    const f = this.data.frames, n = f.length / 7;
    const x = this.t * HZ, i = Math.floor(x);
    const root = this.view.root;
    if (i >= n - 1) { root.visible = false; return; }
    root.visible = true;
    const a = i * 7, b = a + 7, k = x - i;
    root.position.set(f[a] + (f[b] - f[a]) * k, f[a + 1] + (f[b + 1] - f[a + 1]) * k, f[a + 2] + (f[b + 2] - f[a + 2]) * k);
    _q1.set(f[a + 3], f[a + 4], f[a + 5], f[a + 6]).normalize(); _q2.set(f[b + 3], f[b + 4], f[b + 5], f[b + 6]).normalize();
    root.quaternion.slerpQuaternions(_q1, _q2, k);
  }
  dispose() { this.view.root.removeFromParent(); this.view.disposeMaterials(); }
}
