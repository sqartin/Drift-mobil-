// Rigid-body vehicle simulation with raycast suspension, Pacejka-style combined-slip
// tyres with relaxation length, welded rear differential, clutch/gearbox/engine model.
//
// Frames: world is Y-up. Car local frame: +Z forward, +X left, +Y up.
// Fixed time step (default 1/240 s) driven by an accumulator in the game loop.
// No allocations in step(): all temporaries are preallocated.

import { Quaternion, Vector3, Matrix3 } from 'three';
import { CarSpec, torqueAt } from './specs';

export interface RayHit { dist: number; normal: Vector3; grip: number; surface: number }

/** World queries the car needs. Implemented by tracks. */
export interface PhysicsWorld {
  /** Cast a ray; on hit fill `hit` and return true. dir is unit length. */
  raycast(origin: Vector3, dir: Vector3, maxDist: number, hit: RayHit): boolean;
  /** 2D wall collision for a point (world XZ) with radius. Fills outN (xz, y=0) and returns depth (>0 if penetrating). */
  wallPenetration(x: number, z: number, y: number, radius: number, outN: Vector3): number;
}

export interface WheelGeom { x: number; y: number; z: number; radius: number; width: number }

export interface VehicleInput {
  throttle: number;   // 0..1
  brake: number;      // 0..1
  handbrake: number;  // 0..1
  steer: number;      // -1 (right) .. 1 (left)
  shiftUp: boolean;   // edge-triggered
  shiftDown: boolean;
  clutch: number;     // 0..1 manual clutch (clutch kick); 0 = engaged
}

export class Wheel {
  // static
  readonly mount = new Vector3(); // local, at hub height with suspension at rest
  radius = 0.31; width = 0.25;
  readonly front: boolean; readonly left: boolean;
  inertia = 1.2;
  restLength = 0.32; // ray length from mount (top of travel) to wheel center at rest
  spring = 50000; damper = 4000; travel = 0.14;
  grip = 1.1; slide = 0.75; peakTanAlpha = Math.tan(7 * Math.PI / 180);
  // dynamic
  steer = 0;            // rad
  omega = 0;            // rad/s
  spin = 0;             // accumulated rotation (visual)
  compression = 0;      // m (0 = fully extended)
  prevCompression = 0;
  contact = false;
  load = 0;             // N
  slipRatio = 0;        // relaxed
  tanSlip = 0;          // relaxed tan(alpha)
  slipAngle = 0;        // rad (display)
  longSlipVel = 0;      // m/s contact patch long. sliding speed
  latSlipVel = 0;
  fx = 0; fy = 0;       // last tyre forces (wheel frame)
  surface = 0;          // surface id under wheel
  surfaceGrip = 1;
  readonly contactPoint = new Vector3();
  readonly contactNormal = new Vector3(0, 1, 0);
  suspForce = 0;
  locked = false;
  staticComp = 0;

  constructor(front: boolean, left: boolean) { this.front = front; this.left = left; }

  /** Wheel center distance below mount along car -Y. */
  get centerOffset() { return this.restLength - this.compression; }
  /** Sliding intensity 0..1+ for smoke/skids/audio. */
  get slideAmount() { return this.contact ? Math.sqrt(this.longSlipVel * this.longSlipVel + this.latSlipVel * this.latSlipVel) : 0; }
}

const GRAV = 9.81;
const AIR = 1.2;

// preallocated temps
const _v1 = new Vector3(), _v2 = new Vector3(), _v3 = new Vector3(), _v4 = new Vector3();
const _fwd = new Vector3(), _side = new Vector3(), _up = new Vector3(), _carFwd = new Vector3(), _carLeft = new Vector3();
const _r = new Vector3(), _vp = new Vector3(), _f = new Vector3(), _dir = new Vector3(), _org = new Vector3();
const _q = new Quaternion(), _m3 = new Matrix3(), _hit: RayHit = { dist: 0, normal: new Vector3(), grip: 1, surface: 0 };
const _wn = new Vector3();

export class Vehicle {
  readonly spec: CarSpec;
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  readonly angVel = new Vector3();
  readonly wheels: Wheel[];
  mass: number;
  readonly invInertiaLocal = new Vector3(); // diagonal, local axes (x pitch, y yaw, z roll)
  readonly cgLocal = new Vector3();         // CG relative to model origin (ground center) in local frame
  readonly forceAcc = new Vector3();
  readonly torqueAcc = new Vector3();

  // drivetrain state
  engineOmega = 0;
  axleOmega = 0;           // rear axle (welded diff)
  gear = 1;                // -1 reverse, 0 neutral, 1..n
  shiftTimer = 0;
  pendingGear = 1;
  boost = 0;               // 0..1 turbo spool
  throttleApplied = 0;
  limiterCut = 0;
  clutchSlip = false;
  private clutchWasSlipping = false;
  autoShift = true;
  engineTorqueOut = 0;
  rpm = 0;
  justShifted = 0;         // +1 up, -1 down; consumed by audio
  bovEvent = false;
  limiterHit = false;
  stalledReverseTimer = 0;
  /** 0 = pure simulation, 1 = arcade driving aids (grippier rear, stability control, drift on demand) */
  arcade = 0;
  /** seconds left in a "drift window" opened by the handbrake (arcade); slides are allowed while > 0 */
  driftLatch = 0;

  // body collision
  readonly bodyHalf = new Vector3(0.9, 0.6, 2.2);
  lastImpact = 0;          // impact speed of last wall hit (consumed by audio/fx)
  wallContact = false;

  // derived/telemetry
  speed = 0;               // m/s signed forward
  readonly localVel = new Vector3();
  slipAngle = 0;           // body slip angle (rad), +left
  yawRate = 0;
  steerAngle = 0;          // rad at road wheel (center)
  airborne = false;
  groundedWheels = 0;

  constructor(spec: CarSpec, wheelGeom: WheelGeom[], bodySize: Vector3) {
    this.spec = spec;
    this.mass = spec.mass;
    this.bodyHalf.set(bodySize.x / 2, bodySize.y / 2, bodySize.z / 2);
    // wheelGeom order: FL, FR, RL, RR
    this.wheels = wheelGeom.map((g, i) => {
      const w = new Wheel(i < 2, i % 2 === 0);
      w.radius = g.radius; w.width = g.width;
      w.restLength = spec.suspTravel * 0.55 + 0.02; // static sag accounted below
      w.mount.set(g.x, g.y + w.restLength, g.z);
      w.travel = spec.suspTravel;
      w.spring = w.front ? spec.springFront : spec.springRear;
      w.damper = w.front ? spec.damperFront : spec.damperRear;
      w.grip = w.front ? spec.gripFront : spec.gripRear;
      w.slide = w.front ? spec.tyreSlideFront : spec.tyreSlideRear;
      w.peakTanAlpha = Math.tan((w.front ? spec.peakSlipAngleFront : spec.peakSlipAngleRear) * Math.PI / 180);
      w.inertia = w.front ? 1.1 : 1.3;
      return w;
    });
    // CG: along wheelbase by weight distribution, at cgHeight
    const zf = (wheelGeom[0].z + wheelGeom[1].z) / 2, zr = (wheelGeom[2].z + wheelGeom[3].z) / 2;
    this.cgLocal.set(0, spec.cgHeight, zr + (zf - zr) * spec.frontWeight);
    // Mounts: the suspension must hold the static load with the wheel at the model's
    // modelled position -> preload the mount upward by the static compression
    for (const w of this.wheels) {
      const axleLoad = (w.front ? spec.frontWeight : 1 - spec.frontWeight) * spec.mass * GRAV / 2;
      const staticComp = axleLoad / w.spring;
      w.restLength += staticComp;
      w.staticComp = staticComp;
    }
    // inertia: box approx, then scaled
    const l = bodySize.z, wd = bodySize.x, h = bodySize.y * 0.8, m = spec.mass;
    const ix = m / 12 * (h * h + l * l) * 0.9, iy = m / 12 * (wd * wd + l * l) * spec.yawInertiaScale * 0.95, iz = m / 12 * (wd * wd + h * h) * 0.85;
    this.invInertiaLocal.set(1 / ix, 1 / iy, 1 / iz);
    this.reset(new Vector3(), 0);
  }

  reset(pos: Vector3, heading: number) {
    this.position.copy(pos);
    this.quaternion.setFromAxisAngle(_v1.set(0, 1, 0), heading);
    this.velocity.set(0, 0, 0); this.angVel.set(0, 0, 0);
    this.engineOmega = this.spec.idleRpm * Math.PI / 30;
    this.axleOmega = 0; this.gear = 1; this.pendingGear = 1; this.shiftTimer = 0; this.boost = 0; this.driftLatch = 0;
    for (const w of this.wheels) { w.omega = 0; w.slipRatio = 0; w.tanSlip = 0; w.compression = w.prevCompression = w.staticComp; w.contact = false; }
  }

  /** Local -> world point (origin = model ground center). */
  localToWorld(local: Vector3, out: Vector3) { return out.copy(local).applyQuaternion(this.quaternion).add(this.position); }
  get worldCG() { return this.localToWorld(this.cgLocal, _v4); }

  private applyForceAt(force: Vector3, pointWorld: Vector3, cgWorld: Vector3) {
    this.forceAcc.add(force);
    _r.subVectors(pointWorld, cgWorld);
    this.torqueAcc.add(_v3.crossVectors(_r, force));
  }

  /** Velocity of a world point on the rigid body. */
  private pointVelocity(pointWorld: Vector3, cgWorld: Vector3, out: Vector3) {
    _r.subVectors(pointWorld, cgWorld);
    return out.crossVectors(this.angVel, _r).add(this.velocity);
  }

  get gearRatio() {
    const s = this.spec;
    if (this.gear > 0) return s.gears[this.gear - 1] * s.finalDrive;
    if (this.gear < 0) return -s.reverse * s.finalDrive;
    return 0;
  }

  step(dt: number, input: VehicleInput, world: PhysicsWorld) {
    const spec = this.spec;
    this.forceAcc.set(0, -GRAV * this.mass, 0);
    this.torqueAcc.set(0, 0, 0);

    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    _carFwd.set(0, 0, 1).applyQuaternion(this.quaternion);
    _carLeft.set(1, 0, 0).applyQuaternion(this.quaternion);
    const cg = _v4; this.localToWorld(this.cgLocal, cg);
    const cgW = _org.copy(cg); // stable copy for this step

    // ---- speed & steering ----
    this.speed = this.velocity.x * _carFwd.x + this.velocity.y * _carFwd.y + this.velocity.z * _carFwd.z;
    const steerLock = spec.maxSteer * Math.PI / 180;
    this.steerAngle = input.steer * steerLock;
    // Ackermann: inner wheel steers more. wheelbase & track from geometry
    const wb = this.wheels[0].mount.z - this.wheels[2].mount.z;
    const track = this.wheels[0].mount.x - this.wheels[1].mount.x;
    if (Math.abs(this.steerAngle) > 1e-4) {
      const R = wb / Math.tan(Math.abs(this.steerAngle));
      const inner = Math.atan(wb / (R - track / 2)), outer = Math.atan(wb / (R + track / 2));
      const sgn = Math.sign(this.steerAngle);
      // steer>0 turns left: left wheel is inner. Blend 60% Ackermann (drift cars run reduced/parallel)
      const a = 0.6;
      const l = sgn > 0 ? inner : outer, r = sgn > 0 ? outer : inner;
      this.wheels[0].steer = sgn * (Math.abs(this.steerAngle) * (1 - a) + l * a);
      this.wheels[1].steer = sgn * (Math.abs(this.steerAngle) * (1 - a) + r * a);
    } else { this.wheels[0].steer = this.wheels[1].steer = 0; }
    this.wheels[2].steer = this.wheels[3].steer = 0;

    // ---- suspension ----
    _dir.copy(_up).negate();
    this.groundedWheels = 0;
    for (const w of this.wheels) {
      this.localToWorld(w.mount, _v1);
      const maxLen = w.restLength + w.radius;
      w.prevCompression = w.compression;
      if (world.raycast(_v1, _dir, maxLen + 0.05, _hit) && _hit.dist <= maxLen) {
        w.contact = true;
        let comp = maxLen - _hit.dist;
        if (comp > w.travel + w.restLength * 0) comp = Math.min(comp, w.travel * 1.6); // bump stop region
        w.compression = comp;
        w.contactNormal.copy(_hit.normal);
        w.contactPoint.copy(_v1).addScaledVector(_dir, _hit.dist);
        w.surface = _hit.surface; w.surfaceGrip = _hit.grip;
        this.groundedWheels++;
      } else {
        w.contact = false;
        w.compression = Math.max(0, w.compression - dt * 2.0); // extend
      }
    }
    // spring/damper + bump stop + anti-roll bars
    const arb = [spec.arbFront, spec.arbRear];
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      if (!w.contact) { w.suspForce = 0; w.load = 0; continue; }
      const vComp = (w.compression - w.prevCompression) / dt;
      let f = w.spring * w.compression + w.damper * vComp;
      if (w.compression > w.travel) f += (w.compression - w.travel) * w.spring * 8; // bump stop
      const other = this.wheels[i ^ 1];
      f += (w.compression - (other.contact ? other.compression : 0)) * arb[i >> 1];
      f = Math.max(0, f);
      w.suspForce = f;
      // Load along contact normal component of car up
      const cn = w.contactNormal;
      w.load = f * Math.max(0, _up.x * cn.x + _up.y * cn.y + _up.z * cn.z);
      _f.copy(_up).multiplyScalar(f);
      this.applyForceAt(_f, w.contactPoint, cgW);
    }

    // ---- engine & drivetrain ----
    this.updateDrivetrain(dt, input);

    // ---- tyres ----
    let rearFx = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      // wheel heading
      _q.setFromAxisAngle(_v1.set(0, 1, 0), w.steer);
      _fwd.set(0, 0, 1).applyQuaternion(_q).applyQuaternion(this.quaternion);
      if (!w.contact) {
        w.fx = w.fy = 0; w.longSlipVel = w.latSlipVel = 0;
        w.slipRatio *= 0.9; w.tanSlip *= 0.9;
        continue;
      }
      // project wheel axes onto contact plane
      const cn = w.contactNormal;
      _fwd.addScaledVector(cn, -(_fwd.x * cn.x + _fwd.y * cn.y + _fwd.z * cn.z)).normalize();
      _side.crossVectors(w.contactNormal, _fwd).normalize(); // points to car left
      this.pointVelocity(w.contactPoint, cgW, _vp);
      const vx = _vp.x * _fwd.x + _vp.y * _fwd.y + _vp.z * _fwd.z, vy = _vp.x * _side.x + _vp.y * _side.y + _vp.z * _side.z;
      const absVx = Math.abs(vx);
      const wheelV = w.omega * w.radius;
      // relaxation-length transient slip (stable at standstill)
      const relaxL = 0.2, relaxY = 0.32;
      w.slipRatio += ((wheelV - vx) - absVx * w.slipRatio) / relaxL * dt;
      w.tanSlip += (vy - absVx * w.tanSlip) / relaxY * dt;
      w.slipRatio = Math.max(-1.5, Math.min(6, w.slipRatio));
      w.tanSlip = Math.max(-40, Math.min(40, w.tanSlip));
      w.slipAngle = Math.atan(w.tanSlip);
      w.longSlipVel = wheelV - vx; w.latSlipVel = vy;

      // combined slip, normalised to peak
      const kPeak = 0.11;
      const sx = w.slipRatio / kPeak;
      const sy = w.tanSlip / w.peakTanAlpha;
      const s = Math.sqrt(sx * sx + sy * sy);
      // arcade: grippy rear normally; inside a handbrake-opened drift window the rear behaves like drift tyres
      const drifting = this.driftLatch > 0;
      // arcade: high-grip tyres (rear more than front = stable); inside a handbrake drift window the rear
      // drops to normal grip so drifting is still possible on demand
      const rearMul = drifting ? 1 + 0.02 * this.arcade : 1 + 0.4 * this.arcade;
      const mu0 = w.grip * w.surfaceGrip * (w.front ? 1 + 0.25 * this.arcade : rearMul);
      const fz0 = spec.mass * GRAV / 4;
      const mu = mu0 * (1 - 0.1 * (w.load / fz0 - 1)); // load sensitivity
      // magic formula with peak at s=1; slide ratio sets C
      const slideK = Math.min(0.95, w.slide + (w.front ? 0.12 : drifting ? 0.08 : 0.2) * this.arcade);
      const C = 2 - (2 / Math.PI) * Math.asin(slideK); // sin(C*pi/2) = slide
      const B = Math.tan(Math.PI / (2 * C));
      const fNorm = s < 1e-6 ? 0 : Math.sin(C * Math.atan(B * s));
      const F = mu * w.load * fNorm;
      // semi-slick drift tyres: more longitudinal than lateral grip (traction / braking)
      let fx = s < 1e-6 ? 0 : F * sx / s * 1.22;
      let fy = s < 1e-6 ? 0 : -F * sy / s;
      // low-speed damping to settle at rest without jitter
      if (absVx < 1.0) { const k = (1 - absVx) * w.load * 0.04; fy -= vy * k; }
      w.fx = fx; w.fy = fy;
      _f.copy(_fwd).multiplyScalar(fx).addScaledVector(_side, fy);
      // apply slightly above contact patch toward roll centre to temper body roll
      _v2.copy(w.contactPoint).addScaledVector(_up, 0.12);
      this.applyForceAt(_f, _v2, cgW);
      // tyre reaction on wheel spin
      if (i >= 2) rearFx += fx; else {
        // free-rolling front wheel with brakes
        const brakeT = this.footBrake(input) * spec.brakeTorque * spec.brakeBias / 2;
        this.integrateWheel(w, -fx * w.radius, brakeT, dt);
      }
    }
    // front wheels not in contact still need brake/spin decay
    for (let i = 0; i < 2; i++) { const w = this.wheels[i]; if (!w.contact) this.integrateWheel(w, 0, this.footBrake(input) * spec.brakeTorque * spec.brakeBias / 2 + 5, dt); }
    this.integrateRearAxle(dt, input, rearFx);

    // ---- aero & rolling resistance ----
    const v2 = this.velocity.lengthSq();
    if (v2 > 1e-4) {
      const v = Math.sqrt(v2);
      _f.copy(this.velocity).multiplyScalar(-0.5 * AIR * spec.cdA * v - 12 * (this.groundedWheels > 0 ? 1 : 0) / Math.max(v, 1));
      this.forceAcc.add(_f);
      if (this.groundedWheels > 0) this.forceAcc.addScaledVector(_up, -spec.downforce * this.speed * this.speed);
    }

    // ---- integrate rigid body ----
    this.velocity.addScaledVector(this.forceAcc, dt / this.mass);
    // angular: world inv inertia = R * Iinv_local * R^T
    _v1.copy(this.torqueAcc).applyQuaternion(_q.copy(this.quaternion).invert());
    _v1.multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
    this.angVel.addScaledVector(_v1, dt);
    this.angVel.multiplyScalar(1 - 0.02 * dt);

    // move CG, then rotate about CG so that position (model origin) follows
    cgW.addScaledVector(this.velocity, dt);
    const av = this.angVel, wl = Math.sqrt(av.x * av.x + av.y * av.y + av.z * av.z);
    if (wl > 1e-8) {
      _q.setFromAxisAngle(_v1.copy(this.angVel).divideScalar(wl), wl * dt);
      this.quaternion.premultiply(_q).normalize();
    }
    _v1.copy(this.cgLocal).applyQuaternion(this.quaternion);
    this.position.subVectors(cgW, _v1);

    this.collideBody(world, dt);
    this.antiTip(dt);
    if (this.arcade > 0) this.stabilityControl(dt, input);
    this.updateTelemetry();
    void _m3; void _wn;
  }

  /** In auto mode the brake pedal drives the car in reverse gear (mobile convention); throttle brakes. */
  private footBrake(input: VehicleInput) {
    if (this.gear === -1 && this.autoShift) return input.throttle;
    return input.brake;
  }

  /** Arcade-safe roll limiter: real cars rarely roll on flat tarmac; tyre-trip on rails/kerbs in a
   *  simplified sim does. Beyond ~30 deg of roll, damp the roll rate and add a righting torque. */
  /** Arcade stability: without a drift window the car stays near grip; with one, slides are allowed up to
   *  ~45 deg and anything beyond is gently caught. Also damps yaw oscillation (the "ice" feeling). */
  private stabilityControl(dt: number, input: VehicleInput) {
    const a = this.arcade;
    const beta = this.slipAngle, ab = Math.abs(beta);
    if (input.handbrake > 0.5 && Math.abs(this.speed) > 4) this.driftLatch = 2.5;
    else if (this.driftLatch > 0) {
      // the window stays open while the player holds the slide, closes after it ends
      if (ab > 0.2 && input.throttle > 0.3) this.driftLatch = Math.max(this.driftLatch, 0.8);
      this.driftLatch -= dt;
    }
    if (Math.abs(this.speed) < 2 || this.groundedWheels < 3) return;
    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    const betaMax = this.driftLatch > 0 ? 0.8 : 0.12;
    const excess = ab - betaMax;
    // positive yaw turns the nose left; beta > 0 means the nose points right of travel -> correct with +sign(beta)
    if (excess > 0) this.angVel.addScaledVector(_up, Math.sign(beta) * Math.min(excess, 0.6) * 9 * a * dt);
    // drift hold assist: in a drift window with the gas down, ease the car toward ~35 deg of angle
    if (this.driftLatch > 0 && input.throttle > 0.4 && ab > 0.08 && ab < 0.68) {
      this.angVel.addScaledVector(_up, -Math.sign(beta) * (0.68 - ab) * 4.2 * a * dt);
    }
    if (this.driftLatch <= 0) {
      // grip driving: damp yaw rate that isn't explained by the steering (kills fishtailing)
      const v = Math.max(3, Math.abs(this.speed));
      const wb = this.wheels[0].mount.z - this.wheels[2].mount.z;
      const expected = v * Math.tan(this.steerAngle) / wb * Math.sign(this.speed);
      const yaw = this.angVel.dot(_up);
      this.angVel.addScaledVector(_up, (expected - yaw) * Math.min(1, 2.2 * a * dt));
    }
  }

  private antiTip(dt: number) {
    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    _carFwd.set(0, 0, 1).applyQuaternion(this.quaternion);
    const rollSin = _v1.set(1, 0, 0).applyQuaternion(this.quaternion).y; // left-side height component
    const roll = Math.asin(Math.max(-1, Math.min(1, rollSin)));
    if (Math.abs(roll) < 0.5) return;
    const k = Math.min(1, (Math.abs(roll) - 0.5) / 0.5);
    // damp roll rate, then add a righting rate. A positive rotation about the forward axis raises the
    // left (+X) side, so the righting term is -roll.
    const rollRate = this.angVel.dot(_carFwd);
    this.angVel.addScaledVector(_carFwd, -rollRate * Math.min(1, dt * 12 * k));
    this.angVel.addScaledVector(_carFwd, -roll * 4 * k * dt);
  }

  private integrateWheel(w: Wheel, torque: number, brakeTorque: number, dt: number) {
    w.omega += torque / w.inertia * dt;
    const dw = brakeTorque / w.inertia * dt;
    if (Math.abs(w.omega) <= dw) { w.omega = 0; w.locked = brakeTorque > 0; } else { w.omega -= Math.sign(w.omega) * dw; w.locked = false; }
    w.spin += w.omega * dt;
  }

  private updateDrivetrain(dt: number, input: VehicleInput) {
    const spec = this.spec;
    // shifting
    this.justShifted = 0;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) { this.gear = this.pendingGear; }
    }
    const rpm = this.engineOmega * 30 / Math.PI;
    if (input.shiftUp && this.shiftTimer <= 0 && this.gear < spec.gears.length) this.requestGear(this.gear + 1);
    if (input.shiftDown && this.shiftTimer <= 0 && this.gear > -1) this.requestGear(this.gear - 1);
    if (this.autoShift && this.shiftTimer <= 0) {
      const wheelRpm = Math.abs(this.axleOmega) * 30 / Math.PI;
      if (this.gear >= 1) {
        const ratio = spec.gears[this.gear - 1] * spec.finalDrive;
        const coupledRpm = wheelRpm * ratio;
        // upshift near the limiter. During drifts wheel speed (not car speed) drives rpm,
        // so a sustained drift will bounce the limiter in a low gear like a real welded car.
        // road-speed rpm: avoids upshifting on pure wheelspin at launch
        const roadRpm = Math.abs(this.speed) / this.wheels[2].radius * 30 / Math.PI * ratio;
        if (this.gear < spec.gears.length && rpm > spec.redline * 0.985 && coupledRpm > spec.redline * 0.95 && roadRpm > spec.redline * 0.72 && input.throttle > 0.3) this.requestGear(this.gear + 1);
        else if (this.gear > 1) {
          const lower = spec.gears[this.gear - 2] * spec.finalDrive;
          const rpmLower = wheelRpm * lower;
          const thresh = input.brake > 0.2 ? spec.redline * 0.62 : spec.redline * 0.45;
          if (rpmLower < thresh && coupledRpm < spec.redline * 0.5) this.requestGear(this.gear - 1);
        }
      }
      // reverse handling: hold brake when (nearly) stopped -> reverse; throttle when stopped in reverse -> 1st
      const vF = this.speed;
      if (this.gear >= 1 && input.brake > 0.5 && input.throttle < 0.1 && Math.abs(vF) < 0.6) {
        this.stalledReverseTimer += dt;
        if (this.stalledReverseTimer > 0.35) { this.gear = -1; this.pendingGear = -1; this.stalledReverseTimer = 0; }
      } else if (this.gear === -1 && input.throttle > 0.1 && Math.abs(vF) < 0.8) { this.gear = 1; this.pendingGear = 1; }
      else this.stalledReverseTimer = 0;
    }
    // In reverse the brake pedal acts as throttle (arcade convention on mobile)
    let throttle = input.throttle;
    if (this.arcade > 0 && this.driftLatch <= 0 && Math.abs(this.speed) > 4 && this.gear > 0) {
      // traction control: keep rear slip near the grip peak instead of spinning the tyres
      const sr = Math.max(this.wheels[2].slipRatio, this.wheels[3].slipRatio);
      if (sr > 0.1) throttle *= Math.max(0.12, 1 - (sr - 0.1) * 4 * this.arcade);
      // stability control: cut power when the rear starts to step out
      const ab = Math.abs(this.slipAngle);
      if (ab > 0.06) throttle *= Math.max(0.1, 1 - (ab - 0.06) * 8 * this.arcade);
    }
    if (this.gear === -1 && this.autoShift) throttle = input.brake;

    // limiter
    if (rpm > spec.limiter) this.limiterCut = 0.06;
    if (this.limiterCut > 0) { this.limiterCut -= dt; throttle = 0; this.limiterHit = true; } else this.limiterHit = false;
    if (this.shiftTimer > 0) throttle *= 0.0;
    this.throttleApplied += (throttle - this.throttleApplied) * Math.min(1, dt * 18);

    // turbo
    if (spec.turbo) {
      const t = spec.turbo;
      const rpmFactor = Math.max(0, Math.min(1, (rpm - t.spoolRpm * 0.55) / (t.spoolRpm * 0.55)));
      const target = this.throttleApplied * rpmFactor;
      const prev = this.boost;
      this.boost += (target - this.boost) * Math.min(1, dt * (target > this.boost ? t.spoolRate : (this.shiftTimer > 0 ? 1.2 : 4)));
      if (prev > 0.55 && this.throttleApplied < 0.15 && input.throttle < 0.1 && !this.bovEvent && this.boost < prev) this.bovEvent = true;
    }
    const naFrac = spec.turbo ? 1 / (1 + spec.turbo.maxBoost) : 1;
    const boostMul = spec.turbo ? naFrac + (1 - naFrac) * this.boost : 1;
    const full = torqueAt(spec, Math.max(rpm, spec.idleRpm * 0.8)) * boostMul;
    // idle governor keeps engine alive
    const idleAssist = rpm < spec.idleRpm ? (spec.idleRpm - rpm) * 0.25 : 0;
    const drag = spec.engineBrake * rpm / 1000 * (1 - this.throttleApplied) + 8;
    this.engineTorqueOut = full * this.throttleApplied + idleAssist - drag;
  }

  requestGear(g: number) {
    const spec = this.spec;
    if (g > spec.gears.length || g < -1 || g === this.gear) return;
    this.justShifted = g > this.gear ? 1 : -1;
    this.pendingGear = g;
    this.gear = 0; // neutral while shifting
    this.shiftTimer = spec.shiftTime;
  }

  private integrateRearAxle(dt: number, input: VehicleInput, rearFx: number) {
    const spec = this.spec;
    const rl = this.wheels[2], rr = this.wheels[3];
    const R = (rl.radius + rr.radius) / 2;
    const tyreT = -rearFx * R;
    const axleI = rl.inertia + rr.inertia;
    const G = this.gearRatio;
    const brakeT = this.footBrake(input) * spec.brakeTorque * (1 - spec.brakeBias) + input.handbrake * spec.handbrakeTorque;
    const eff = spec.drivetrainEff;
    const idleW = spec.idleRpm * Math.PI / 30;
    const clutchIn = 1 - input.clutch;
    this.clutchWasSlipping = this.clutchSlip;
    this.clutchSlip = false;

    if (G === 0 || clutchIn < 0.05) {
      // neutral / shifting / clutch pressed: engine free-revving
      this.engineOmega += this.engineTorqueOut / spec.engineInertia * dt;
      this.axleFree(tyreT, brakeT, axleI, dt);
    } else {
      const coupled = this.axleOmega * G; // engine speed if locked
      // auto clutch: slips below ~1.4x idle (launch) or when the handbrake is pulled hard
      // launch rpm rises with throttle (≈3.5k rpm at full throttle) so turbo engines make torque off the line
      const launchW = idleW * (1.3 + 2.6 * this.throttleApplied);
      const hbSlip = input.handbrake > 0.5;
      const lowGear = this.gear === 1 || this.gear === -1;
      // keep slipping until engine and gearbox speeds meet (no torque cliff on lock-up)
      const stillSyncing = this.clutchWasSlipping && Math.abs(this.engineOmega - coupled) > 12 && Math.abs(coupled) < launchW * 1.6;
      // launch control: on a full-throttle start the clutch keeps slipping (engine held near launch rpm,
      // turbo spooling) until the gearbox catches up, instead of locking at low rpm and bogging
      const launching = lowGear && this.throttleApplied > 0.3;
      const slipUntil = launching ? launchW * 0.85 : idleW * 1.6;
      const mustSlip = (Math.abs(coupled) < slipUntil && (lowGear || coupled < idleW)) || stillSyncing || hbSlip || clutchIn < 0.95;
      if (mustSlip) {
        this.clutchSlip = true;
        const cap = (torqueAt(spec, spec.redline * 0.7) * 1.6) * clutchIn * (hbSlip ? 0.15 : 1);
        // clutch torque from engine to axle (engine side), sign of slip
        const slip = this.engineOmega - coupled;
        let Tc: number;
        if (slip > 0 && !hbSlip && clutchIn >= 0.95) {
          // auto launch clutch: hold the engine at the launch rpm (driver feathering the clutch)
          Tc = this.engineTorqueOut + (this.engineOmega - launchW * 0.75) * 8;
          // only pass the torque the rear tyres can put down (slipping clutch = traction control)
          const rearLoad = Math.max(rl.load + rr.load, spec.mass * GRAV * (1 - spec.frontWeight));
          const tractionT = spec.gripRear * rearLoad * R * 1.08 / (Math.abs(G) * eff);
          Tc = Math.max(0, Math.min(cap, tractionT, Tc, slip * 40));
          if (this.engineOmega < idleW * 1.05) Tc = 0;
        } else Tc = Math.max(-cap, Math.min(cap, slip * 40));
        // no creep: at (near) standstill with the throttle closed the auto clutch is open
        if (this.throttleApplied < 0.04 && Math.abs(this.speed) < 2.5 && !hbSlip) Tc = 0;
        this.engineOmega += (this.engineTorqueOut - Tc) / spec.engineInertia * dt;
        this.axleFree(tyreT + Tc * G * eff, brakeT, axleI, dt);
        this.engineOmega = Math.max(idleW * 0.7, this.engineOmega);
      } else {
        // locked: engine + axle rotate together
        const Itot = axleI + spec.engineInertia * G * G;
        const T = tyreT + this.engineTorqueOut * G * eff;
        this.axleOmega += T / Itot * dt;
        const dw = brakeT / Itot * dt;
        if (Math.abs(this.axleOmega) <= dw) this.axleOmega = 0; else this.axleOmega -= Math.sign(this.axleOmega) * dw;
        this.engineOmega = this.axleOmega * G;
        if (this.engineOmega < idleW * 0.8) this.engineOmega = idleW * 0.8; // auto clutch will take over next step
      }
    }
    this.engineOmega = Math.max(idleW * 0.6, Math.min(this.engineOmega, spec.limiter * 1.03 * Math.PI / 30));
    rl.omega = rr.omega = this.axleOmega;
    rl.spin += this.axleOmega * dt; rr.spin = rl.spin;
    rl.locked = rr.locked = input.handbrake > 0.5 && Math.abs(this.axleOmega) < 0.5;
    this.rpm = this.engineOmega * 30 / Math.PI;
  }

  private axleFree(T: number, brakeT: number, I: number, dt: number) {
    this.axleOmega += T / I * dt;
    const dw = brakeT / I * dt;
    if (Math.abs(this.axleOmega) <= dw) this.axleOmega = 0; else this.axleOmega -= Math.sign(this.axleOmega) * dw;
  }

  private collideBody(world: PhysicsWorld, dt: number) {
    // Sample points around the body footprint at bumper height; push out of walls with impulses.
    const hx = this.bodyHalf.x * 0.95, hz = this.bodyHalf.z * 0.97;
    this.wallContact = false;
    const cgW = this.localToWorld(this.cgLocal, _v4);
    for (let i = 0; i < 10; i++) {
      // 4 corners + 6 edge points
      let lx: number, lz: number;
      if (i < 4) { lx = i & 1 ? hx : -hx; lz = i & 2 ? hz : -hz; }
      else if (i < 6) { lx = 0; lz = i === 4 ? hz : -hz; }
      else { lx = i & 1 ? hx : -hx; lz = i < 8 ? hz * 0.4 : -hz * 0.4; }
      _v1.set(lx, 0.45, lz + 0).add(_v2.set(0, 0, 0));
      _v1.set(lx, 0.45, lz + (this.cgLocal.z * 0));
      this.localToWorld(_v1, _v2);
      const depth = world.wallPenetration(_v2.x, _v2.z, _v2.y, 0.05, _wn);
      if (depth <= 0) continue;
      this.wallContact = true;
      // positional correction
      this.position.addScaledVector(_wn, depth * 0.8);
      cgW.addScaledVector(_wn, depth * 0.8);
      // impulse
      this.pointVelocity(_v2, cgW, _vp);
      const vn = _vp.dot(_wn);
      if (vn >= 0) continue;
      _r.subVectors(_v2, cgW);
      // effective mass along normal
      _v3.crossVectors(_r, _wn);
      _v1.copy(_v3).applyQuaternion(_q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
      const k = 1 / this.mass + _v3.dot(_v1);
      // arcade: softer, slidier barriers so glancing hits don't stop or spin the car
      const e = 0.25 - 0.17 * this.arcade;
      const jn = -(1 + e) * vn / k;
      // friction along tangent
      _f.copy(_vp).addScaledVector(_wn, -vn); _f.y = 0;
      const vt = _f.length();
      _f.copy(_wn).multiplyScalar(jn);
      if (vt > 1e-3) {
        const jt = Math.min((0.35 - 0.27 * this.arcade) * jn, vt / k);
        _v3.copy(_vp).addScaledVector(_wn, -vn); _v3.y = 0; _v3.normalize();
        _f.addScaledVector(_v3, -jt);
      }
      this.velocity.addScaledVector(_f, 1 / this.mass);
      _v3.crossVectors(_r, _f).applyQuaternion(_q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
      // limit roll/pitch kick from wall hits: mostly yaw
      _v1.set(0, 1, 0).applyQuaternion(this.quaternion);
      const yawPart = _v3.dot(_v1);
      // wall hits only yaw the car (rails are at bumper height; roll/pitch kicks tipped cars over)
      this.angVel.addScaledVector(_v1, yawPart * (1 - 0.65 * this.arcade));
      if (-vn > this.lastImpact) this.lastImpact = -vn;
    }
    // chassis vs ground (rollover / bottoming): only needed when the car isn't sitting normally on four
    // planted wheels within suspension travel (saves 8 raycasts per substep almost all the time)
    _up.set(0, 1, 0).applyQuaternion(this.quaternion);
    let planted = this.groundedWheels === 4 && _up.y > 0.8;
    if (planted) for (let i = 0; i < 4; i++) if (this.wheels[i].compression > this.wheels[i].travel * 1.05) planted = false;
    if (planted) return;
    _dir.set(0, -1, 0);
    for (let i = 0; i < 8; i++) {
      _v1.set(i & 1 ? hx : -hx, i & 4 ? this.bodyHalf.y * 2 * 0.9 : 0.12, i & 2 ? hz : -hz);
      this.localToWorld(_v1, _v2);
      _v3.copy(_v2); _v3.y += 1.0;
      if (world.raycast(_v3, _dir, 1.0 + 0.3, _hit) && _hit.dist < 1.0) {
        const depth = 1.0 - _hit.dist;
        this.position.y += depth * 0.5; cgW.y += depth * 0.5;
        this.pointVelocity(_v2, cgW, _vp);
        const vn = _vp.dot(_hit.normal);
        if (vn < 0) {
          _r.subVectors(_v2, cgW);
          _f.copy(_hit.normal).multiplyScalar(-vn * this.mass * 0.25);
          _f.addScaledVector(_vp.addScaledVector(_hit.normal, -vn), -this.mass * 0.05);
          this.velocity.addScaledVector(_f, 1 / this.mass);
          _v3.crossVectors(_r, _f).applyQuaternion(_q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
          this.angVel.addScaledVector(_v3, 1);
        }
      }
    }
    void dt;
  }

  private updateTelemetry() {
    _carFwd.set(0, 0, 1).applyQuaternion(this.quaternion);
    _v1.copy(this.velocity).applyQuaternion(_q.copy(this.quaternion).invert());
    this.localVel.copy(_v1);
    this.speed = _v1.z;
    const planar = Math.sqrt(_v1.x * _v1.x + _v1.z * _v1.z);
    this.slipAngle = planar > 1.5 ? Math.atan2(_v1.x, Math.abs(_v1.z)) * Math.sign(_v1.z || 1) : 0;
    _v2.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.yawRate = this.angVel.dot(_v2);
    this.airborne = this.groundedWheels === 0;
  }

  /** True if car is on its roof/side. */
  get upsideDown() { return _v1.set(0, 1, 0).applyQuaternion(this.quaternion).y < 0.3; }
}
