// Unified input: keyboard, gamepad and on-screen touch controls feed one state.
// Steering is shaped (rate limited, speed-sensitive) and optionally countersteer-assisted.
import type { VehicleInput } from '../sim/vehicle';
import { settings } from '../settings';

export interface RawControls {
  steer: number;         // -1..1 analog (touch wheel / gamepad / tilt), right = -1
  steerDigital: number;  // -1/0/1 from buttons/keys
  throttle: number; brake: number; handbrake: number; clutch: number;
}

export class InputManager {
  readonly touch: RawControls = { steer: 0, steerDigital: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0 };
  private keys = new Set<string>();
  private edges = new Set<string>();
  private steerState = 0;
  readonly out: VehicleInput = { throttle: 0, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0 };
  // edge actions for UI-level handling
  camera = false; reset = false; pause = false; lights = false;
  touchShiftUp = false; touchShiftDown = false;
  tilt = 0; private tiltZero: number | null = null;

  /** listen = false: no keyboard / gamepad / tilt listeners (AI drivers, tests) */
  constructor(listen = true) {
    if (!listen || typeof window === 'undefined') return; // headless physics tests / AI
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      this.keys.add(k); this.edges.add(k);
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', () => this.padCount++);
    window.addEventListener('gamepaddisconnected', () => (this.padCount = Math.max(0, this.padCount - 1)));
    window.addEventListener('deviceorientation', (e) => {
      if (e.gamma == null || e.beta == null) return;
      // landscape: beta tilts left/right
      const angle = (window.screen.orientation?.angle ?? 0) === 90 ? e.beta : -e.beta;
      if (this.tiltZero == null) this.tiltZero = angle;
      this.tilt = Math.max(-1, Math.min(1, -(angle - this.tiltZero) / 28));
    });
  }

  recenterTilt() { this.tiltZero = null; }

  private edge(k: string) { const h = this.edges.has(k); return h; }

  /**
   * Produce vehicle input. `slipAngle` = rear-axle slip angle (rad, + = sliding left; detects a slide),
   * `travelAngle` = front-axle direction of travel relative to the car (rad; countersteer target),
   * `slipRate` (rad/s, rate of change of the slide angle), `speed` (m/s); `lockRad` is the car's steering lock.
   */
  update(dt: number, slipAngle: number, speed: number, lockRad: number, travelAngle = slipAngle, slipRate = 0): VehicleInput {
    const s = settings();
    const k = this.keys;
    const gp = this.gamepad();
    // throttle / brake / handbrake
    let thr = Math.max(this.touch.throttle, k.has('w') || k.has('arrowup') ? 1 : 0);
    let brk = Math.max(this.touch.brake, k.has('s') || k.has('arrowdown') ? 1 : 0);
    let hb = Math.max(this.touch.handbrake, k.has(' ') ? 1 : 0);
    let clutch = Math.max(this.touch.clutch, k.has('c') && !k.has('control') ? 0 : 0, k.has('shift') ? 1 : 0);
    let analog = 0, digital = this.touch.steerDigital;
    if (k.has('a') || k.has('arrowleft')) digital += 1;
    if (k.has('d') || k.has('arrowright')) digital -= 1;
    if (gp) {
      const ax = gp.axes[0] ?? 0;
      if (Math.abs(ax) > 0.08) analog = -Math.sign(ax) * (Math.abs(ax) - 0.08) / 0.92;
      thr = Math.max(thr, gp.buttons[7]?.value ?? 0);
      brk = Math.max(brk, gp.buttons[6]?.value ?? 0);
      hb = Math.max(hb, gp.buttons[0]?.pressed || gp.buttons[2]?.pressed ? 1 : 0);
      clutch = Math.max(clutch, gp.buttons[1]?.pressed ? 1 : 0);
      if (gp.buttons[5]?.pressed) this.edges.add('gp-up'); if (gp.buttons[4]?.pressed) this.edges.add('gp-down');
    }
    if (s.steering === 'tilt') analog = this.tilt;
    else if (Math.abs(this.touch.steer) > 0.001) analog = this.touch.steer;

    // target steering in normalised units (driver's request, -1..1)
    let target: number;
    const vKmh = Math.abs(speed) * 3.6;
    const sens = s.steerSensitivity;
    if (Math.abs(analog) > 0.001) {
      // analog: progressive curve
      target = Math.sign(analog) * Math.pow(Math.abs(analog), 1.35) * sens;
    } else {
      target = Math.max(-1, Math.min(1, digital)) * sens;
    }
    // Steering model (assist > 0):
    //  - speed-sensitive range: full input asks for the lock that uses the front tyres' grip at this
    //    speed (yaw demand L*a/v^2 plus the peak slip angle), so a full swipe at 120 km/h is not a
    //    spin-inducing 55 deg of lock; at parking speeds full input is full lock;
    //  - in a slide the wheels are referenced to the direction of travel: the countersteer assist aligns
    //    them with the velocity (blending in from ~4 deg of slip), and the player's input steers relative
    //    to that - into the corner tightens the drift, away from it straightens the car;
    //  - the result stays inside [beta - range, beta + range]: no cranking past the tyres' usable slip.
    // assist = 0 is raw steering (input * lock).
    const assist = s.steerAssist;
    if (assist > 0) {
      const v = Math.max(3, Math.abs(speed));
      const range = Math.min(lockRad, 2.5 * 9.81 * 1.4 / (v * v) + 0.11);
      const ab = speed > 1 ? Math.abs(slipAngle) : 0;
      const travel = speed > 1 ? travelAngle : 0;
      const slide = Math.min(1, Math.max(0, (ab - 0.07) / 0.12));
      // assist weight; full from assist 0.6
      const sw = Math.min(1, assist / 0.6) * slide * slide * (3 - 2 * slide) * Math.min(1, vKmh / 25);
      // countersteer target in a slide: front wheels along the travel direction plus the front tyres'
      // working slip angle toward the corner (that front force is what holds a drift's balance; zero
      // input keeps the drift, steering away straightens the car, steering in adds angle)
      // over-rotation (angle beyond ~35 deg or growing fast) turns it into extra countersteer
      const grow = Math.sign(slipAngle) * slipRate;
      const over = Math.max(0, ab - 0.6 + grow * 0.22);
      const into = -Math.sign(slipAngle) * 0.11 * Math.max(-1.5, 1 - over * 3);
      const beta = travel + into * sw;
      // in a slide the player's input range is relative and narrower (fine control of the angle)
      const relRange = range * (1 - sw) + Math.min(range, 0.3) * sw;
      const rel = target * (relRange / lockRad) + (1 - Math.min(1, assist * 1.8)) * target * (1 - relRange / lockRad);
      let ang = sw * beta + rel * lockRad;
      const lo = beta - range, hi = beta + range;
      const k = Math.min(1, assist * 1.8);
      ang = ang + (Math.max(lo, Math.min(hi, ang)) - ang) * k;
      target = ang / lockRad;
    }
    target = Math.max(-1, Math.min(1, target));
    // rate limiting: faster self-centering, slower for keyboard/buttons
    const isDigital = Math.abs(analog) < 0.001;
    // steering rack speed: returning is quick, turning in slows a little with speed
    const rack = 1 - 0.4 * Math.min(1, vKmh / 120);
    const rate = (Math.abs(target) < Math.abs(this.steerState) || Math.sign(target) !== Math.sign(this.steerState) ? 7 : (isDigital ? 3.2 : 9) * rack) * dt;
    this.steerState += Math.max(-rate, Math.min(rate, target - this.steerState));

    const o = this.out;
    o.throttle = thr; o.brake = brk; o.handbrake = hb; o.clutch = clutch; o.steer = this.steerState;
    o.shiftUp = this.edge('e') || this.edge('gp-up') || this.touchShiftUp;
    o.shiftDown = this.edge('q') || this.edge('gp-down') || this.touchShiftDown;
    this.camera = this.edge('v') || (gp?.buttons[3]?.pressed ?? false) && this.edgeGp(3);
    this.reset = this.edge('r') || (gp ? this.edgeGp(8) : false);
    this.pause = this.edge('escape') || this.edge('p') || (gp ? this.edgeGp(9) : false);
    this.lights = this.edge('l');
    this.touchShiftUp = this.touchShiftDown = false;
    this.edges.clear();
    return o;
  }

  private gpPrev = new Map<number, boolean>();
  /** connected gamepad, without per-frame allocation when none was ever connected */
  private padCount = 0;
  private gamepad(): Gamepad | null {
    if (this.padCount === 0 || !navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i++) { const p = pads[i]; if (p && p.connected) return p; }
    return null;
  }
  private edgeGp(i: number) {
    const gp = this.gamepad();
    const now = !!gp?.buttons[i]?.pressed; const was = this.gpPrev.get(i) ?? false; this.gpPrev.set(i, now);
    return now && !was;
  }

  /** forget presses made while nobody was reading them (menus, pause): they used to fire on the first frame
   *  of the next run - an Esc pressed in a menu paused the new run at once */
  flushEdges() { this.edges.clear(); this.touchShiftUp = this.touchShiftDown = false; this.pause = this.camera = this.reset = this.lights = false; }
  /** Esc / P / gamepad Start since the last call - for the pause screen, where update() does not run */
  pollPause() {
    const p = this.edges.has('escape') || this.edges.has('p') || (this.padCount > 0 && this.edgeGp(9));
    this.edges.delete('escape'); this.edges.delete('p');
    return p;
  }
  clear() { this.keys.clear(); Object.assign(this.touch, { steer: 0, steerDigital: 0, throttle: 0, brake: 0, handbrake: 0, clutch: 0 }); this.steerState = 0; }
}
