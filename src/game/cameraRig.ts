// Camera system: chase (standard / close / far) with a drift-aware framing model, hood, cockpit and a
// cinematic drone camera; smooth blended mode switches, collision with walls and terrain, dynamic FOV,
// player tuning (settings) and drag-to-look.
//
// Design (why it is built this way):
//  - Every smoothed quantity is a critically damped spring (exact exponential solution), so the motion is
//    identical at 20, 30, 60 or 120 fps and never overshoots/oscillates.
//  - The chase camera is placed in a CAR-RELATIVE frame: pivot = car position, offset = f(smoothed yaw,
//    distance, height, slope). Following a world-space target with a lag (the old design) makes the
//    distance grow with speed and snap back on braking; here distance changes only when we want it to.
//  - Drift: the camera yaw sits between the car's nose and its direction of travel (a fraction of the slip
//    angle), with a rate limit, so a slide swings the view smoothly and shows the car side-on, and the look
//    target leads along the travel direction - the car stays near the centre, the road ahead stays visible.
//  - Collision: one occlusion test against tall walls (low guardrails are ignored) and the terrain; the
//    camera is pulled in fast and eases back out slowly; if it would get too close to the car it rises.
import * as THREE from 'three';
import type { CameraMode, Settings } from '../settings';
import { settings } from '../settings';
import type { Vehicle } from '../sim/vehicle';
import { eyePosition, CAM_LEAN } from './cockpit';

export const CAMERA_MODES: CameraMode[] = ['chase', 'close', 'far', 'hood', 'cockpit', 'cinematic'];
export const CAMERA_LABELS: Record<CameraMode, string> = { chase: 'Chase', close: 'Close chase', far: 'Far chase', hood: 'Hood', cockpit: 'Cockpit', cinematic: 'Cinematic' };

/** world queries the camera uses (kept tiny: 1 wall ray + up to 2 ground probes per frame) */
export interface CameraWorld {
  ground(x: number, z: number, yHint: number): number | null;
  wallRay(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number;
  /** extra height needed to clear a low wall the camera stands in (0 = clear) */
  wallClear?(x: number, y: number, z: number): number;
}

interface ChaseProfile {
  dist: number;                  // m behind the car
  roof: number;                  // camera height ABOVE THE CAR'S ROOF (m): elevated rear view
  lookFrac: number;              // look target height as a fraction of the car's height (upper-middle)
  lookAhead: number;             // m the look target leads along the travel direction (at speed)
  fov: number;                   // base vertical FOV (deg)
  drift: number;                 // fraction of the slip angle the camera yaw follows
  yawTime: number;               // yaw smoothing time (s)
}
const PROFILES: Record<'chase' | 'close' | 'far', ChaseProfile> = {
  // pitch down to the look target ~11-12 deg for all three (elevated rear three-quarter view)
  chase: { dist: 6.3, roof: 1.45, lookFrac: 0.72, lookAhead: 2.0, fov: 60, drift: 0.42, yawTime: 0.22 },
  close: { dist: 4.7, roof: 0.85, lookFrac: 0.7, lookAhead: 1.5, fov: 64, drift: 0.5, yawTime: 0.18 },
  far: { dist: 9.0, roof: 2.3, lookFrac: 0.75, lookAhead: 3.0, fov: 64, drift: 0.34, yawTime: 0.28 },
};

// ---------------- critically damped springs (frame-rate independent) ----------------
class Spring {
  v = 0;
  constructor(public x = 0) {}
  /** move toward target with smoothing time `t` (s); optional max rate (units/s) */
  step(target: number, t: number, dt: number, maxRate = Infinity) {
    t = Math.max(1e-4, t);
    const omega = 2 / t, x = omega * dt, e = Math.exp(-x); // exact solution (no polynomial approximation)
    let change = this.x - target;
    const maxChange = maxRate * t;
    change = Math.max(-maxChange, Math.min(maxChange, change));
    const tgt = this.x - change;
    const temp = (this.v + omega * change) * dt;
    this.v = (this.v - omega * temp) * e;
    let out = tgt + (change + temp) * e;
    // no overshoot past the (clamped) target
    if ((target - this.x > 0) === (out > target)) { out = target; this.v = 0; }
    this.x = out;
    return out;
  }
  snap(x: number) { this.x = x; this.v = 0; }
}
class AngleSpring extends Spring {
  step(target: number, t: number, dt: number, maxRate = Infinity) {
    // unwrap target next to the current value
    let d = target - this.x; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    return super.step(this.x + d, t, dt, maxRate);
  }
}
class VecSpring {
  readonly x = new Spring(); readonly y = new Spring(); readonly z = new Spring();
  step(t: THREE.Vector3, time: number, dt: number, out: THREE.Vector3) { return out.set(this.x.step(t.x, time, dt), this.y.step(t.y, time, dt), this.z.step(t.z, time, dt)); }
  snap(v: THREE.Vector3) { this.x.snap(v.x); this.y.snap(v.y); this.z.snap(v.z); }
}

const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const smooth01 = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

const _fwd = new THREE.Vector3(), _f3 = new THREE.Vector3(), _pos = new THREE.Vector3(), _look = new THREE.Vector3(), _pivot = new THREE.Vector3();
const _tmp = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _local = new THREE.Vector3();
const _e = new THREE.Euler(), _UP = new THREE.Vector3(0, 1, 0);

export class CameraRig {
  mode: CameraMode = 'chase';
  world: CameraWorld | null = null;
  /** legacy hook kept for callers that only provide ground */
  set ground(fn: ((x: number, z: number, y: number) => number | null) | null) { this.world = fn ? { ground: fn, wallRay: () => 1 } : null; }

  // chase state
  private yaw = new AngleSpring();
  private dist = new Spring(5.6);
  private height = new Spring(1.7);
  private carY = new Spring();
  private slope = new Spring();
  private pull = new Spring(1);          // collision: fraction of the desired distance allowed
  private raise = new Spring();          // collision: extra height when pulled close / over terrain
  private lookS = new VecSpring();
  private fov = new Spring(60);
  private accel = new Spring();          // smoothed longitudinal acceleration (m/s^2)
  private driftAmt = new Spring();       // 0..1 how much the car is drifting (smoothed)
  private lastSpeed = 0;
  // position jumps of the car that its velocity doesn't explain (collision push-out) are absorbed here
  private prevCar = new THREE.Vector3(); private jx = new Spring(); private jz = new Spring();
  // interior state
  private lagQuat = new THREE.Quaternion();
  private headX = new Spring(); private headY = new Spring(); private slideLook = new Spring();
  // cinematic
  private cineT = 0;
  private cineSide = new Spring(1);
  // transitions
  // blend start pose stored RELATIVE to the car (yaw frame), so it travels with the car during the blend
  private blendFrom = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 60 };
  private lastCarPos = new THREE.Vector3(); private lastCarYaw = 0;
  private cineFlip = 0;
  private blendDur = 0.6;
  private blendT = 1;
  private initialized = false;
  // shake
  private shake = 0; private shakeT = 0;
  // drag-to-look
  orbit = 0; orbitPitch = 0; sinceDrag = 99;
  private orbitS = new AngleSpring(); private orbitPitchS = new Spring();

  constructor(readonly camera: THREE.PerspectiveCamera) {}

  /** hard reset (spawn / respawn / new course): next update snaps without blending */
  reset() { this.initialized = false; }
  bump(amount: number) { this.shake = Math.min(1, this.shake + amount); }

  /** switch mode with a smooth blend from the current view */
  setMode(m: CameraMode) {
    if (m === this.mode) return;
    _q.setFromAxisAngle(_UP, -this.lastCarYaw);
    this.blendFrom.pos.copy(this.camera.position).sub(this.lastCarPos).applyQuaternion(_q);
    this.blendFrom.quat.copy(_q).multiply(this.camera.quaternion);
    this.blendFrom.fov = this.camera.fov;
    this.blendT = 0;
    // in / out of the car is quicker (the camera passes through the cabin)
    const inside = (x: CameraMode) => x === 'hood' || x === 'cockpit';
    this.blendDur = inside(m) || inside(this.mode) ? 0.35 : 0.6;
    this.mode = m;
    this.orbit = 0; this.orbitPitch = 0;
  }

  /** touch / mouse drag: dx, dy in CSS px */
  drag(dx: number, dy: number) {
    const k = settings().camSensitivity;
    this.orbit = wrap(this.orbit - dx * 0.009 * k);
    this.orbitPitch = Math.max(-0.25, Math.min(0.9, this.orbitPitch + dy * 0.006 * k));
    this.sinceDrag = 0;
  }

  update(dt: number, v: Vehicle, carPos: THREE.Vector3, carQuat: THREE.Quaternion, size: THREE.Vector3, _driverSide = -1) {
    if (dt <= 0) return;
    const S = settings(), cam = this.camera;
    const sm = S.camSmoothing;
    // ---- vehicle state ----
    _fwd.set(0, 0, 1).applyQuaternion(carQuat);
    const pitch = Math.asin(Math.max(-0.6, Math.min(0.6, _fwd.y)));
    _fwd.y = 0; _fwd.normalize();
    const heading = Math.atan2(_fwd.x, _fwd.z);
    const vx = v.velocity.x, vz = v.velocity.z, spd = Math.hypot(vx, vz), kmh = spd * 3.6;
    const fwdSpeed = v.speed;
    // slide angle, faded in with speed and out when going backwards: no hard thresholds, so a crash or a
    // stop doesn't make the camera target jump
    const slipW = smooth01(1.5, 6, spd) * smooth01(-2, 0.5, fwdSpeed);
    const slip = spd > 0.3 ? Math.max(-1.0, Math.min(1.0, wrap(Math.atan2(vx, vz) - heading))) * slipW : 0;
    const rawAcc = (fwdSpeed - this.lastSpeed) / dt; this.lastSpeed = fwdSpeed;
    if (!this.initialized) { this.accel.snap(0); this.driftAmt.snap(0); }
    const acc = this.accel.step(Math.max(-15, Math.min(15, rawAcc)), 0.35, dt);
    // drift framing reacts only to REAL sliding (rear-axle slip), not to the geometric angle of an ordinary
    // corner - otherwise every normal turn swings the camera and the car looks like it is sliding
    const realSlide = smooth01(0.08, 0.22, Math.abs(v.rearSlip));
    const slipF = slip * realSlide;
    const drift = this.driftAmt.step(smooth01(0.08, 0.35, Math.abs(v.rearSlip)) * (spd > 4 ? 1 : 0), 0.25, dt);
    // drag-to-look: hold while dragging, ease back 1.5 s after release
    this.sinceDrag += dt;
    if (this.sinceDrag > 1.5) { this.orbit = 0; this.orbitPitch = 0; }
    const orbit = this.orbitS.step(this.orbit, this.sinceDrag < 0.2 ? 0.05 : 0.45 * sm, dt);
    const orbitPitch = this.orbitPitchS.step(this.orbitPitch, this.sinceDrag < 0.2 ? 0.05 : 0.45 * sm, dt);
    // road slope from the road surface under the tyres (contact normals), NOT the body pitch: the body rocks
    // with acceleration squat, gear shifts and small bumps, and at 6 m behind the car every 0.5 deg of that
    // moved the camera ~5 cm up and down (the shaking at speed)
    let nSum = 0, nf = 0, groundY = 0;
    for (const w of v.wheels) if (w.contact) { const n = w.contactNormal; nf += -(n.x * _fwd.x + n.z * _fwd.z) / Math.max(0.3, n.y); groundY += w.contactPoint.y; nSum++; }
    const roadPitch = nSum ? Math.atan(nf / nSum) : pitch;
    this.slope.step(Math.max(-0.5, Math.min(0.5, roadPitch)), 0.45 * sm, dt);
    // road height under the car (wheel contacts), offset to the car origin: no suspension bounce
    const roadY = nSum ? groundY / nSum : carPos.y;

    // ---- absorb non-physical jumps of the car position (wall push-out); real respawns (> 3 m) cut ----
    if (!this.initialized) { this.prevCar.copy(carPos); this.jx.snap(0); this.jz.snap(0); }
    const ex = carPos.x - (this.prevCar.x + vx * dt), ez = carPos.z - (this.prevCar.z + vz * dt);
    // only real jumps: frame-time variation (the car's drawn pose vs velocity * frame dt) stays well below this
    const jerr = Math.hypot(ex, ez), jtol = 0.12 + spd * 0.006;
    if (jerr > 3) { this.jx.snap(0); this.jz.snap(0); }
    else if (jerr > jtol) { this.jx.x -= ex; this.jz.x -= ez; }
    this.prevCar.copy(carPos);
    const jox = this.jx.step(0, 0.12, dt), joz = this.jz.step(0, 0.12, dt);
    const m = this.mode;
    let fovTarget: number;
    if (m === 'chase' || m === 'close' || m === 'far') {
      const P = PROFILES[m];
      // ---- yaw: between the nose and the travel direction while drifting ----
      const driftK = Math.min(1.5, S.camDrift);
      const yawTarget = heading + slipF * P.drift * driftK + orbit;
      // tighter follow at speed, softer at parking speeds; rotation setting scales the tightness;
      // a rate limit prevents snaps when the slide flips direction
      const speedK = 1.35 - 0.55 * smooth01(10, 120, kmh);
      const yawTime = P.yawTime * speedK * sm * (1.6 - S.camRotation) * (1 + 0.35 * drift);
      if (!this.initialized) this.yaw.snap(yawTarget);
      const yawS = this.yaw.step(yawTarget, yawTime, dt, this.sinceDrag < 0.2 ? 20 : 2.6 + 1.2 * S.camRotation);
      // ---- distance & height ----
      const baseDist = P.dist * S.camDistance;
      // distance widens smoothly with speed only (no acceleration term: gear shifts made it pump in and out)
      const distTarget = baseDist + 0.7 * smooth01(40, 180, kmh) + 0.25 * drift;
      const camH = (size.y + P.roof) * S.camHeight; // above the ground under the car = roofline + margin
      if (!this.initialized) { this.dist.snap(distTarget); this.height.snap(camH); this.carY.snap(roadY); this.slope.snap(roadPitch); }
      const distS = this.dist.step(distTarget, 0.4 * sm, dt);
      const heightS = this.height.step(camH, 0.35 * sm, dt);
      const carYS = this.carY.step(roadY, 0.16 * sm, dt); // road height under the car: hills yes, bounce no
      // slope frame: on a downhill the camera rises with the road behind (only while looking from behind)
      const behind = Math.max(0, Math.cos(orbit));
      const tilt = this.slope.x * behind;
      const ce = Math.cos(orbitPitch), se = Math.sin(orbitPitch);
      _pivot.set(carPos.x + jox, carYS, carPos.z + joz);
      const place = (frac: number) => {
        const d = distS * frac;
        const hd = d * Math.cos(tilt) * ce;
        let vy = heightS + d * se - d * Math.sin(tilt) * ce + this.raise.x;
        // never below the roofline + 0.5 m (uphill slope frame / smoothing can't drop it to bumper height),
        // unless the player drags the view down
        if (orbitPitch >= 0) vy = Math.max(vy, size.y + 0.5);
        _pos.set(_pivot.x - Math.sin(yawS) * hd, _pivot.y + vy, _pivot.z - Math.cos(yawS) * hd);
      };
      // ---- collision / occlusion: test the desired spot, then place at the allowed distance (same frame) ----
      place(1);
      place(this.collide(_pivot, _pos, distS, dt, sm));
      // ---- look target: ahead along the direction of travel (blend of nose and travel while sliding) ----
      const lead = P.lookAhead * (0.45 + 0.55 * smooth01(5, 90, kmh)) * (1 + 0.4 * drift * driftK);
      const lookYaw = heading + slipF * (0.55 + 0.25 * driftK) * Math.min(1, driftK + 0.3);
      _look.set(_pivot.x + Math.sin(lookYaw) * lead * Math.cos(tilt), carYS + size.y * P.lookFrac + Math.sin(tilt) * lead, _pivot.z + Math.cos(lookYaw) * lead * Math.cos(tilt));
      if (Math.abs(orbit) > 0.35) _look.set(_pivot.x, carYS + 0.8, _pivot.z); // orbiting around: look at the car
      // smoothed RELATIVE to the car: a world-space spring on a moving target trails it by speed x time
      // (2-3 m at speed) and jumps on long frames - that was the shaking at speed
      _tmp.subVectors(_look, _pivot);
      if (!this.initialized) this.lookS.snap(_tmp);
      this.lookS.step(_tmp, 0.08 * sm, dt, _tmp); _look.addVectors(_pivot, _tmp);
      cam.position.copy(_pos);
      cam.up.copy(_UP);
      cam.lookAt(_look);
      // ---- FOV: subtle speed widening, a touch of drift, back down smoothly when braking ----
      fovTarget = P.fov + S.camFov + 7 * smooth01(30, 200, kmh) + 2.5 * drift * Math.min(1, driftK);
    } else if (m === 'hood' || m === 'cockpit') {
      // attached to the body; rotation smoothed so bumps / snaps don't shake the view
      if (!this.initialized) { this.lagQuat.copy(carQuat); this.headX.snap(0); this.headY.snap(0); this.slideLook.snap(0); }
      // a head / bonnet camera absorbs body jolts (bumps, kerbs): rotation follows with ~0.1 s smoothing
      const k = 1 - Math.exp(-dt / ((m === 'hood' ? 0.08 : 0.11) * sm));
      this.lagQuat.slerp(carQuat, k);
      const local = m === 'hood' ? _local.set(0, size.y * 0.82, size.z * 0.3) : eyePosition(size, _local);
      if (m === 'cockpit') {
        local.z += CAM_LEAN;
        // head moves a little with lateral / longitudinal g (subtle), clamped
        const lat = v.yawRate * spd;
        local.x += this.headX.step(Math.max(-0.035, Math.min(0.035, -lat * 0.004)), 0.15, dt);
        local.y += this.headY.step(Math.max(-0.02, Math.min(0.02, -acc * 0.0015)), 0.15, dt);
      }
      cam.position.copy(local.applyQuaternion(carQuat)).add(carPos);
      _m.lookAt(_tmp.set(0, 0, 0), _f3.set(0, -0.09, 1), _UP); _q.setFromRotationMatrix(_m);
      cam.quaternion.copy(this.lagQuat).multiply(_q);
      // look toward the travel direction in a slide (driver's eyes), drag to look around
      const look = this.slideLook.step(slip * (m === 'cockpit' ? 0.35 : 0.22) * Math.min(1.5, S.camDrift), 0.25 * sm, dt);
      cam.rotateY(look + orbit * 0.9);
      cam.rotateX(-orbitPitch * 0.5);
      fovTarget = (m === 'hood' ? 66 : 70) + S.camFov + 5 * smooth01(30, 200, kmh);
    } else {
      // ---- cinematic drone: slow swing around the car, low and long lens; favours the outside of a drift ----
      this.cineT += dt;
      const t = this.cineT;
      this.cineFlip = Math.max(0, this.cineFlip - dt);
      let want = slip !== 0 && drift > 0.3 ? -Math.sign(slip) : Math.sign(Math.sin(t * 0.07)) || 1;
      // a wall on this side pulled the camera in: swing to the open side for a while
      if (this.pull.x < 0.7 && this.cineFlip <= 0) this.cineFlip = 4;
      if (this.cineFlip > 0) want = -Math.sign(this.cineSide.x || 1);
      const side = this.cineSide.step(want, 1.2 * sm, dt);
      const ang = heading + Math.PI + side * (0.55 + 0.35 * Math.sin(t * 0.21)) + orbit;
      if (!this.initialized) { this.yaw.snap(ang); this.carY.snap(roadY); }
      const a = this.yaw.step(ang, 0.9 * sm, dt, 0.9);
      const dist = (7.5 + 1.5 * Math.sin(t * 0.13)) * S.camDistance;
      const carYS = this.carY.step(carPos.y, 0.15 * sm, dt);
      _pivot.set(carPos.x + jox, carYS, carPos.z + joz);
      const ch = (1.0 + 0.5 * Math.sin(t * 0.11)) * S.camHeight;
      _pos.set(_pivot.x + Math.sin(a) * dist, carYS + ch, _pivot.z + Math.cos(a) * dist);
      const fr = this.collide(_pivot, _pos, dist, dt, sm);
      _pos.set(_pivot.x + Math.sin(a) * dist * fr, carYS + ch + this.raise.x, _pivot.z + Math.cos(a) * dist * fr);
      _look.set(_pivot.x + vx * 0.25, carYS + 0.7, _pivot.z + vz * 0.25);
      _tmp.subVectors(_look, _pivot);
      if (!this.initialized) this.lookS.snap(_tmp);
      this.lookS.step(_tmp, 0.2 * sm, dt, _tmp); _look.addVectors(_pivot, _tmp);
      cam.position.copy(_pos); cam.up.copy(_UP); cam.lookAt(_look);
      fovTarget = 46 + S.camFov * 0.6 + 4 * smooth01(40, 200, kmh);
    }
    // ---- FOV spring (faster on the way down = braking returns smoothly but promptly) ----
    fovTarget = Math.max(40, Math.min(100, fovTarget));
    if (!this.initialized) this.fov.snap(fovTarget);
    const fovS = this.fov.step(fovTarget, (fovTarget < this.fov.x ? 0.45 : 0.8) * sm, dt);

    // ---- shake: impacts + light high-speed rumble, deterministic noise, scaled by the setting ----
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.shakeT += dt;
    // low-frequency (8-15 Hz) and small: felt, not a blur; interior views shake less
    // impacts only (the old high-speed rumble read as the camera trembling at speed)
    const amp = (this.shake * 0.035) * S.camShake * (m === 'cinematic' ? 0.3 : m === 'hood' || m === 'cockpit' ? 0.5 : 1);
    if (amp > 1e-4) {
      const t = this.shakeT;
      cam.position.x += (Math.sin(t * 13.7) + Math.sin(t * 8.9) * 0.5) * amp;
      cam.position.y += (Math.sin(t * 15.3) + Math.sin(t * 10.1) * 0.5) * amp * 0.7;
    }

    // ---- blended transition between modes ----
    let fov = fovS;
    if (!this.initialized) { this.blendT = 1; this.initialized = true; }
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendDur);
      const e = this.blendT * this.blendT * (3 - 2 * this.blendT);
      _q.setFromAxisAngle(_UP, heading);
      _tmp.copy(this.blendFrom.pos).applyQuaternion(_q).add(carPos);
      cam.position.lerpVectors(_tmp, cam.position, e);
      _q2.copy(cam.quaternion); _q.multiply(this.blendFrom.quat); cam.quaternion.slerpQuaternions(_q, _q2, e);
      fov = this.blendFrom.fov + (fovS - this.blendFrom.fov) * e;
    }
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    this.lastCarPos.copy(carPos); this.lastCarYaw = heading;
    void _e;
  }

  /**
   * Occlusion: pull the camera in front of tall walls (fast) and ease back out (slow); keep it above the
   * terrain along the line of sight; if pulled closer than ~2.6 m to the car, raise it instead so it never
   * enters the car body.
   */
  private collide(pivot: THREE.Vector3, pos: THREE.Vector3, dist: number, dt: number, sm: number): number {
    const w = this.world;
    let allow = 1, raise = 0;
    if (w) {
      const eyeY = pivot.y + 1.35;
      const t = w.wallRay(pivot.x, eyeY, pivot.z, pos.x, pos.y, pos.z);
      if (t < 1) {
        const L = Math.hypot(pos.x - pivot.x, pos.z - pivot.z);
        allow = Math.max(0.15, (t * L - 0.4) / Math.max(1e-3, L));
      }
      // terrain at the camera and half way along the line of sight
      if (w.wallClear) raise = Math.max(raise, w.wallClear(pos.x, pos.y, pos.z));
      const g1 = w.ground(pos.x, pos.z, pos.y);
      if (g1 !== null && pos.y < g1 + 0.8) raise = Math.max(raise, g1 + 0.8 - pos.y);
      const mx = (pivot.x + pos.x) / 2, mz = (pivot.z + pos.z) / 2, my = (eyeY + pos.y) / 2;
      const g2 = w.ground(mx, mz, my);
      if (g2 !== null && my < g2 + 0.4) raise = Math.max(raise, (g2 + 0.4 - my) * 2);
    }
    // never closer than ~2.6 m to the car: rise over it instead
    const minFrac = Math.min(1, 2.6 / Math.max(2.6, dist));
    if (allow < minFrac) raise += (minFrac - allow) * dist * 0.8;
    // in fast, out slow (smooth recovery after passing the obstacle)
    if (!this.initialized) { this.pull.snap(allow); this.raise.snap(Math.min(4, raise)); }
    this.pull.step(allow, allow < this.pull.x ? 0.1 : 0.6 * sm, dt);
    this.raise.step(Math.min(4, raise), raise > this.raise.x ? 0.08 : 0.5 * sm, dt);
    // this frame never goes beyond what is visible, nor closer than the minimum
    return Math.max(minFrac, Math.min(this.pull.x, allow));
  }
}

export type { Settings };
