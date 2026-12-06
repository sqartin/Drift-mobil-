// Drift scoring: rewards sustained, controlled angle at speed; combos chain drifts.
import type { Vehicle } from '../sim/vehicle';
import { t, num } from '../i18n';

export type DriftEventKind = 'start' | 'transition' | 'banked' | 'lost' | 'tier' | 'proximity';
export interface DriftEvent { kind: DriftEventKind; text: string; value?: number }

/** Something the player can drift near for bonus (future tandem leader / ghost car). */
export interface ProximityTarget { distanceTo(x: number, z: number): number; label: string }

export class DriftScorer {
  total = 0;
  current = 0;            // points in the active combo (before multiplier)
  multiplier = 1;
  comboTime = 0;          // continuous drifting time in this combo
  angle = 0;              // deg, signed (+ = sliding left)
  active = false;         // currently sliding
  grace = 0;              // time since slide stopped (combo survives briefly)
  bestCombo = 0;
  maxAngle = 0;
  driftDistance = 0;
  private lastDir = 0;
  private tierShown = 0;
  private proxTimer = 0;
  /** after a spin no new combo starts until the car points the right way again */
  private spinLock = 0;
  /** lowest angle in each of the last five tenths of a second of sliding (for the held max angle) */
  private angWin: number[] = [];
  private angT = 0;
  private angLow = Infinity;
  events: DriftEvent[] = [];
  proximityTargets: ProximityTarget[] = [];
  /** wall distance supplied by the game each frame (m), for near-wall bonus */
  wallDistance = Infinity;
  quality = 0;            // 0..1 smoothness indicator for the HUD

  static readonly MIN_ANGLE = 12;     // deg
  static readonly MIN_SPEED = 22;     // km/h
  static readonly GRACE = 1.25;       // s

  reset() {
    this.total = 0; this.current = 0; this.multiplier = 1; this.comboTime = 0; this.active = false; this.grace = 0;
    this.bestCombo = 0; this.maxAngle = 0; this.driftDistance = 0; this.events.length = 0; this.tierShown = 0; this.spinLock = 0;
    this.angWin.length = 0; this.angT = 0; this.angLow = Infinity;
  }

  update(dt: number, v: Vehicle) {
    this.events.length = 0;
    const kmh = Math.hypot(v.velocity.x, v.velocity.z) * 3.6;
    const ang = v.slipAngle * 180 / Math.PI;
    this.angle = ang;
    const abs = Math.abs(ang);
    const sliding = abs > DriftScorer.MIN_ANGLE && kmh > DriftScorer.MIN_SPEED && v.groundedWheels >= 3 && v.speed > 0;

    // spin-out ends the combo but keeps its points (banked); a crash into a wall still loses them
    if (this.current > 0 && (abs > 105 || v.speed < -0.5)) { this.bank(); this.events.push({ kind: 'lost', text: t('SPIN OUT') }); this.spinLock = 0.6; return; }
    if (this.current > 0 && v.wallContact && v.lastImpact > 2.5) { this.lose(t('CRASH')); return; }
    // still spinning (or rolling backwards): wait until the car is pointing forward again
    if (this.spinLock > 0) {
      if (abs > 90 || v.speed < 0) this.spinLock = 0.6; else this.spinLock -= dt;
      this.active = false; this.quality *= 0.98;
      return;
    }

    if (sliding) {
      if (!this.active && this.current === 0) this.events.push({ kind: 'start', text: '' });
      this.active = true; this.grace = 0;
      const dir = Math.sign(ang);
      if (this.lastDir !== 0 && dir !== this.lastDir && this.comboTime > 0.4) {
        this.multiplier = Math.min(8, this.multiplier + 0.5);
        this.events.push({ kind: 'transition', text: t('TRANSITION') });
      }
      this.lastDir = dir;
      // angle factor peaks 35-60 deg, penalise beyond 80
      const af = abs < 60 ? Math.min(1, (abs - DriftScorer.MIN_ANGLE + 4) / 38) : Math.max(0.25, 1 - (abs - 60) / 45);
      const sf = Math.min(2.2, kmh / 60);
      // smoothness: low yaw acceleration = controlled
      this.quality += ((1 - Math.min(1, Math.abs(v.yawRate) > 2.6 ? (Math.abs(v.yawRate) - 2.6) : 0)) - this.quality) * Math.min(1, dt * 3);
      let pts = af * sf * 140 * dt * (0.6 + 0.4 * this.quality);
      // near-wall bonus (DRIFT86-style "close to the wall")
      if (this.wallDistance < 1.6) {
        pts *= 1.6;
        this.proxTimer += dt;
        if (this.proxTimer > 0.35) { this.events.push({ kind: 'proximity', text: t('NEAR WALL') }); this.proxTimer = -1.5; }
      }
      for (const t of this.proximityTargets) {
        const d = t.distanceTo(v.position.x, v.position.z);
        if (d < 6) pts *= 1 + (6 - d) / 6;
      }
      this.current += pts;
      this.comboTime += dt;
      this.driftDistance += kmh / 3.6 * dt;
      // the max angle is an angle you HELD: the lowest one of the last half second, 90 deg at most. (The
      // peak of a single frame let a handbrake flick or a spin complete "hold a 55 deg drift".)
      this.angT += dt; if (abs < this.angLow) this.angLow = abs;
      if (this.angT >= 0.1) {
        const w = this.angWin; w.push(this.angLow); if (w.length > 5) w.shift();
        this.angT = 0; this.angLow = Infinity;
        if (w.length === 5) { let m = 90; for (let i = 0; i < 5; i++) if (w[i] < m) m = w[i]; if (m > this.maxAngle) this.maxAngle = m; }
      }
      // multiplier grows with sustained time
      const target = 1 + Math.floor(this.comboTime / 2.0) * 0.5;
      if (target > this.multiplier) this.multiplier = Math.min(8, target);
      const tiers = [[1500, 'GOOD DRIFT'], [4000, 'GREAT DRIFT'], [9000, 'AWESOME'], [18000, 'INSANE'], [35000, 'LEGENDARY']] as const;
      for (let i = this.tierShown; i < tiers.length; i++) {
        if (this.current * this.multiplier >= tiers[i][0]) { this.events.push({ kind: 'tier', text: t(tiers[i][1]) }); this.tierShown = i + 1; }
      }
    } else {
      this.active = false; this.angWin.length = 0; this.angT = 0; this.angLow = Infinity;
      if (this.current > 0) {
        this.grace += dt;
        if (this.grace > DriftScorer.GRACE) this.bank();
      }
      this.quality *= 0.98;
    }
  }

  /** bank the running combo now (end of a timed challenge) */
  finalize() { if (this.current > 0) this.bank(); }

  private bank() {
    const value = Math.round(this.current * this.multiplier);
    this.total += value;
    this.bestCombo = Math.max(this.bestCombo, value);
    this.events.push({ kind: 'banked', text: '+' + num(value), value });
    this.clearCombo();
  }

  private lose(why: string) {
    this.events.push({ kind: 'lost', text: why, value: Math.round(this.current * this.multiplier) });
    this.clearCombo();
  }

  private clearCombo() { this.current = 0; this.multiplier = 1; this.comboTime = 0; this.grace = 0; this.lastDir = 0; this.tierShown = 0; this.active = false; }

  get comboValue() { return Math.round(this.current * this.multiplier); }
  /** fraction of grace time left for the HUD's combo timer bar */
  get comboTimer() { return this.current > 0 ? 1 - this.grace / DriftScorer.GRACE : 0; }
}
