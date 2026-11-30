// Rigid-body vehicle simulation with raycast suspension, Pacejka-style combined-slip
// tyres (friction ellipse, load sensitivity, relaxation length), limited-slip rear
// differential with independent rear wheels, clutch/gearbox/engine model and optional
// driver aids (traction control, ABS, stability braking) that only act through the
// controls - never by pushing the car body directly.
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
  /** magic-formula shape (C, B) for lateral and longitudinal force */
  shapeLat: [number, number] = [1.5, 1]; shapeLon: [number, number] = [1.5, 1];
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
  compRate = 0;         // m/s suspension compression speed
  absFactor = 1;        // ABS brake pressure modulation (aids)
  aidBrake = 0;         // Nm extra brake torque requested by stability control (aids)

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
const _m4q = new Quaternion();
const _vCg = new Vector3();
const rearT = [0, 0];
/** slip ratio at peak longitudinal force */
const K_PEAK = 0.1;
/** load sensitivity of the friction coefficient */
const LOAD_SENS = 0.12;

/** Magic-formula shape for a curve with peak 1 at s = 1 that approaches `slide` (sliding / peak grip). */
function magicShape(slide: number): [number, number] {
  const C = 2 - (2 / Math.PI) * Math.asin(Math.min(0.97, slide)); // sin(C*pi/2) = slide
  return [C, Math.tan(Math.PI / (2 * C))];
}
const magic = (s: number, c: [number, number]) => Math.sin(c[0] * Math.atan(c[1] * s));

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
  private shiftCooldown = 0;
  /** driver's throttle pedal before driver aids (gearbox kickdown follows the pedal) */
  private pedal = 0;
  /** 0 = raw simulation, 1 = driver aids on (TCS / ABS / stability braking / drift throttle governor).
   *  The aids only modulate throttle and brakes; tyre grip and body dynamics are identical in both modes. */
  arcade = 0;
  /** driver-aid drift mode timer (s): set by the handbrake, kept while the player holds a slide. In drift
   *  mode traction control and stability braking stand back and only an angle governor trims throttle. */
  driftLatch = 0;
  private tcsGain = 1;
  private kickT = 0; private kickCool = 0;
  /** aid-processed controls actually fed to the car this step (telemetry / HUD) */
  readonly aidInput: VehicleInput = { throttle: 0, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0 };
  /** carrier (average rear wheel) speed, rad/s */
  get axleOmega() { return (this.wheels[2].omega + this.wheels[3].omega) / 2; }
  set axleOmega(w: number) { this.wheels[2].omega = this.wheels[3].omega = w; }

  // body collision
  readonly bodyHalf = new Vector3(0.9, 0.6, 2.2);
  lastImpact = 0;          // impact speed of last wall hit (consumed by audio/fx)
  wallContact = false;

  // derived/telemetry
  speed = 0;               // m/s signed forward
  readonly localVel = new Vector3();
  slipAngle = 0;           // body slip angle at the CG (rad), + = velocity points left of the nose
  rearSlip = 0;            // slip angle of the rear axle (rad): the "drift angle" (no geometric part)
  frontTravel = 0;
  /** d(rearSlip)/dt, filtered (rad/s): how fast the slide angle is changing */
  slipRate = 0;         // direction of travel of the front axle relative to the car (rad)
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
      // tyres keep more of their grip sliding straight (locked / spinning) than sideways
      w.shapeLat = magicShape(w.slide); w.shapeLon = magicShape(w.slide + 0.06);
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
    this.gear = 1; this.pendingGear = 1; this.shiftTimer = 0; this.boost = 0; this.driftLatch = 0; this.tcsGain = 1; this.kickT = 0; this.kickCool = 0;
    for (const w of this.wheels) { w.omega = 0; w.slipRatio = 0; w.tanSlip = 0; w.compression = w.prevCompression = w.staticComp; w.compRate = 0; w.contact = false; w.absFactor = 1; w.aidBrake = 0; }
  }

  /** test helper: set rear wheel speed (rad/s) */
  setRearOmega(w: number) { this.axleOmega = w; }

  /** Local -> world point (origin = model ground center). */
  localToWorld(local: Vector3, out: Vector3) { return out.copy(local).applyQuaternion(this.quaternion).add(this.position); }
  get worldCG() { return this.localToWorld(this.cgLocal, _v4); }

  private applyForceAt(force: Vector3, pointWorld: Vector3, cgWorld: Vector3) {
    this.forceAcc.add(force);
    _r.subVectors(pointWorld, cgWorld);
    this.torqueAcc.add(_v3.crossVectors(_r, force));
  }

  /** Velocity of a world point on the body (public, outside step). */
  velocityAt(pointWorld: Vector3, out: Vector3) { return this.pointVelocity(pointWorld, this.localToWorld(this.cgLocal, _vCg), out); }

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

  step(dt: number, rawInput: VehicleInput, world: PhysicsWorld) {
    const spec = this.spec;
    const input = this.driverAids(rawInput, dt);
    this.pedal = rawInput.throttle;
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
        w.compression = Math.min(maxLen - _hit.dist, w.travel * 1.6); // beyond: chassis collision takes over
        w.contactNormal.copy(_hit.normal);
        w.contactPoint.copy(_v1).addScaledVector(_dir, _hit.dist);
        // compression speed from the mount's velocity into the road surface. Unlike a finite difference of
        // the ray length this has no spike on first contact and correctly includes driving over slopes.
        this.pointVelocity(_v1, cgW, _vp);
        const cn = _hit.normal, upN = _up.x * cn.x + _up.y * cn.y + _up.z * cn.z;
        w.compRate = -(_vp.x * cn.x + _vp.y * cn.y + _vp.z * cn.z) / Math.max(0.3, upN);
        w.surface = _hit.surface; w.surfaceGrip = _hit.grip;
        this.groundedWheels++;
      } else {
        w.contact = false;
        w.compRate = 0;
        w.compression = Math.max(0, w.compression - dt * 2.0); // wheel droops (visual)
      }
    }
    // spring/damper + bump stop + anti-roll bars
    const arb = [spec.arbFront, spec.arbRear];
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      if (!w.contact) { w.suspForce = 0; w.load = 0; continue; }
      const vComp = w.compRate;
      // two-stage damper: rebound stiffer than bump; digressive above 0.4 m/s (blow-off) so sharp
      // bumps are absorbed instead of launching the car
      const c = vComp > 0 ? w.damper : w.damper * spec.reboundRatio;
      const av = Math.abs(vComp), knee = 0.4;
      const damp = Math.sign(vComp) * c * (av < knee ? av : knee + (av - knee) * 0.45);
      let f = w.spring * w.compression + damp;
      // progressive rubber bump stop over the last part of travel
      const bs = w.compression - w.travel;
      if (bs > 0) f += w.spring * (6 * bs + 400 * bs * bs) + Math.max(0, vComp) * w.damper * 0.5;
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
    rearT[0] = rearT[1] = 0;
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
      const relaxL = 0.15, relaxY = 0.2;
      w.slipRatio += ((wheelV - vx) - absVx * w.slipRatio) / relaxL * dt;
      w.tanSlip += (vy - absVx * w.tanSlip) / relaxY * dt;
      w.slipRatio = Math.max(-1.5, Math.min(6, w.slipRatio));
      w.tanSlip = Math.max(-40, Math.min(40, w.tanSlip));
      w.slipAngle = Math.atan(w.tanSlip);
      w.longSlipVel = wheelV - vx; w.latSlipVel = vy;

      // ---- tyre force: Pacejka-style magic formula on combined, peak-normalised slip ----
      // sx, sy are the slip ratio / slip angle divided by the slip at which this tyre peaks, so the
      // combined slip s = |(sx, sy)| reaches the friction circle at s = 1. Forces follow the friction
      // ellipse: max longitudinal = muX*Fz, max lateral = muY*Fz, direction from the slip vector.
      const fz0 = spec.mass * GRAV / 4;
      const loadRatio = w.load / fz0;
      // peak slip angle grows a little with load (wider contact patch)
      const peakTan = w.peakTanAlpha * (0.85 + 0.15 * Math.min(2, loadRatio));
      const sx = w.slipRatio / K_PEAK;
      const sy = w.tanSlip / peakTan;
      const s = Math.sqrt(sx * sx + sy * sy);
      // load sensitivity: friction coefficient falls as the tyre is loaded harder
      const muY = w.grip * w.surfaceGrip * Math.max(0.6, 1 - LOAD_SENS * (loadRatio - 1));
      const muX = muY * spec.longGrip;
      let fx = 0, fy = 0;
      if (s > 1e-6) {
        const fLat = magic(s, w.shapeLat), fLon = magic(s, w.shapeLon);
        fx = muX * w.load * fLon * sx / s;
        fy = -muY * w.load * fLat * sy / s;
      }
      // low-speed damping to settle at rest without jitter
      if (absVx < 1.0) { const k = (1 - absVx) * w.load * 0.04; fy -= vy * k; }
      w.fx = fx; w.fy = fy;
      _f.copy(_fwd).multiplyScalar(fx).addScaledVector(_side, fy);
      // apply slightly above contact patch toward roll centre to temper body roll
      _v2.copy(w.contactPoint).addScaledVector(_up, 0.12);
      this.applyForceAt(_f, _v2, cgW);
      // tyre reaction on wheel spin
      if (i >= 2) rearT[i - 2] = -fx * w.radius; else {
        // free-rolling front wheel with brakes
        const brakeT = this.footBrake(input) * spec.brakeTorque * spec.brakeBias / 2 * w.absFactor + w.aidBrake;
        this.integrateWheel(w, -fx * w.radius, brakeT, dt);
      }
    }
    // front wheels not in contact still need brake/spin decay
    for (let i = 0; i < 2; i++) { const w = this.wheels[i]; if (!w.contact) this.integrateWheel(w, 0, this.footBrake(input) * spec.brakeTorque * spec.brakeBias / 2 + 5, dt); }
    this.integrateRear(dt, input, rearT[0], rearT[1]);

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
    this.updateTelemetry(dt);
    void _m3; void _wn;
  }

  /** In auto mode the brake pedal drives the car in reverse gear (mobile convention); throttle brakes. */
  private footBrake(input: VehicleInput) {
    if (this.gear === -1 && this.autoShift) return input.throttle;
    return input.brake;
  }

  /**
   * Collide this car's body with another car's box that moves on its own (the online friend's car, whose
   * physics runs on the other phone). Body sample points inside the other box are pushed out along the
   * nearest face and get an impulse against the relative velocity (other car treated as equal mass and
   * kinematic: each phone resolves its own car, so both cars react). Returns the impact speed.
   */
  collideCar(oPos: Vector3, oQuat: Quaternion, oHalf: Vector3, oVel: Vector3): number {
    const dx = oPos.x - this.position.x, dz = oPos.z - this.position.z;
    const reach = this.bodyHalf.z + oHalf.z + 0.3;
    if (dx * dx + dz * dz > reach * reach || Math.abs(oPos.y - this.position.y) > 2.5) return 0;
    const cgW = this.localToWorld(this.cgLocal, _v4);
    _q.copy(oQuat).invert();
    const hx = this.bodyHalf.x * 0.95, hz = this.bodyHalf.z * 0.97;
    let impact = 0;
    for (let i = 0; i < 10; i++) {
      let lx: number, lz: number;
      if (i < 4) { lx = i & 1 ? hx : -hx; lz = i & 2 ? hz : -hz; }
      else if (i < 6) { lx = 0; lz = i === 4 ? hz : -hz; }
      else { lx = i & 1 ? hx : -hx; lz = i < 8 ? hz * 0.4 : -hz * 0.4; }
      _v1.set(lx, 0.45, lz); this.localToWorld(_v1, _v2);
      // point in the other car's frame (origin = ground centre)
      _v3.subVectors(_v2, oPos).applyQuaternion(_q);
      if (Math.abs(_v3.x) >= oHalf.x || Math.abs(_v3.z) >= oHalf.z || _v3.y < 0 || _v3.y > oHalf.y * 2) continue;
      const px = oHalf.x - Math.abs(_v3.x), pz = oHalf.z - Math.abs(_v3.z);
      if (px < pz) _wn.set(Math.sign(_v3.x), 0, 0); else _wn.set(0, 0, Math.sign(_v3.z));
      const depth = Math.min(px, pz);
      _wn.applyQuaternion(oQuat); _wn.y = 0; _wn.normalize();
      this.position.addScaledVector(_wn, depth * 0.5);
      cgW.addScaledVector(_wn, depth * 0.5);
      this.pointVelocity(_v2, cgW, _vp);
      _vp.sub(oVel);
      const vn = _vp.dot(_wn);
      if (vn >= 0) continue;
      _r.subVectors(_v2, cgW);
      _v3.crossVectors(_r, _wn);
      _v1.copy(_v3).applyQuaternion(_m4q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
      const k = 2 / this.mass + _v3.dot(_v1);
      const jn = -(1 + 0.3) * vn / k;
      _f.copy(_wn).multiplyScalar(jn);
      _v3.copy(_vp).addScaledVector(_wn, -vn); _v3.y = 0;
      const vt = _v3.length();
      if (vt > 1e-3) _f.addScaledVector(_v3, -Math.min(0.3 * jn, vt / k) / vt);
      this.velocity.addScaledVector(_f, 1 / this.mass);
      _v3.crossVectors(_r, _f).applyQuaternion(_m4q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
      _v1.set(0, 1, 0).applyQuaternion(this.quaternion);
      this.angVel.addScaledVector(_v1, _v3.dot(_v1) * 0.6);
      impact = Math.max(impact, -vn);
    }
    if (impact > this.lastImpact) this.lastImpact = impact;
    return impact;
  }

  /** Rollover guard: real cars rarely roll on flat tarmac, but tyre-trip on rails/kerbs in a simplified
   *  sim does. Only beyond ~29 deg of roll: damp the roll rate and add a righting torque. Never acts in
   *  normal driving or drifting (body roll stays well below 10 deg). */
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
    this.shiftCooldown -= dt;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) { this.gear = this.pendingGear; }
    }
    const rpm = this.engineOmega * 30 / Math.PI;
    if (input.shiftUp && this.shiftTimer <= 0 && this.gear < spec.gears.length) this.requestGear(this.gear + 1);
    if (input.shiftDown && this.shiftTimer <= 0 && this.gear > -1) this.requestGear(this.gear - 1);
    // no automatic shifts with the handbrake pulled: the locked rear wheels say nothing about road speed
    if (this.autoShift && this.shiftTimer <= 0 && input.handbrake < 0.5) {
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
          // downshift on road speed, or on wheel speed when that is higher (spinning in a drift)
          const roadW = Math.abs(this.speed) / this.wheels[2].radius * 30 / Math.PI;
          const rpmLower = Math.max(wheelRpm, roadW) * lower;
          const thresh = input.brake > 0.2 ? spec.redline * 0.62 : spec.redline * 0.45;
          if (rpmLower < thresh && coupledRpm < spec.redline * 0.5) this.requestGear(this.gear - 1);
          // kickdown: full throttle well below the power band drops a gear if it lands safely under redline
          else if (this.pedal > 0.9 && Math.abs(this.rearSlip) < 0.15 && rpm < spec.redline * 0.5 && rpmLower < spec.redline * 0.82 && this.shiftCooldown <= 0) { this.requestGear(this.gear - 1); this.shiftCooldown = 1.2; }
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

  /**
   * Rear axle: two independent wheels joined by a limited-slip differential; the carrier is driven by
   * the engine through clutch and gearbox.
   *  - sum mode (carrier speed): engine torque (or clutch torque while slipping) + both tyre torques,
   *    with the engine inertia reflected through the gear ratio when the clutch is locked;
   *  - difference mode: the LSD clutch pack resists a speed difference between the wheels with up to
   *    preload + ramp * |drive torque| (static friction: it locks fully when that is enough);
   *  - brakes / handbrake act per wheel afterwards (friction, never reverse a wheel).
   */
  private integrateRear(dt: number, input: VehicleInput, tL: number, tR: number) {
    const spec = this.spec;
    const rl = this.wheels[2], rr = this.wheels[3];
    const Iw = rl.inertia;
    const G = this.gearRatio;
    const footT = this.footBrake(input) * spec.brakeTorque * (1 - spec.brakeBias) / 2;
    const hbT = input.handbrake * spec.handbrakeTorque / 2;
    const eff = spec.drivetrainEff;
    const idleW = spec.idleRpm * Math.PI / 30;
    const clutchIn = 1 - input.clutch;
    this.clutchWasSlipping = this.clutchSlip;
    this.clutchSlip = false;
    let wc = (rl.omega + rr.omega) / 2;
    let Isum = 2 * Iw, Tdrive = 0, engineLocked = false;

    if (G === 0 || clutchIn < 0.05) {
      // neutral / shifting / clutch pressed: engine free-revving
      this.engineOmega += this.engineTorqueOut / spec.engineInertia * dt;
      // a pressed clutch in gear counts as slipping, so letting it out engages through friction (clutch kick)
      if (G !== 0) this.clutchSlip = true;
    } else {
      const coupled = wc * G; // engine speed if locked
      // auto clutch: slips at launch (holding launch rpm) or when the handbrake is pulled hard
      const launchW = idleW * (1.3 + 2.6 * this.throttleApplied);
      const hbSlip = input.handbrake > 0.5;
      const lowGear = this.gear === 1 || this.gear === -1;
      // a slipping clutch keeps slipping until engine and gearbox speeds meet (also after a clutch kick)
      const stillSyncing = this.clutchWasSlipping && Math.abs(this.engineOmega - coupled) > 12;
      const launching = lowGear && this.throttleApplied > 0.3;
      const slipUntil = launching ? launchW * 0.85 : idleW * 1.6;
      const mustSlip = (Math.abs(coupled) < slipUntil && (lowGear || coupled < idleW)) || stillSyncing || hbSlip || clutchIn < 0.95;
      if (mustSlip) {
        this.clutchSlip = true;
        const cap = (torqueAt(spec, spec.redline * 0.7) * 1.6) * clutchIn * (hbSlip ? 0.15 : 1);
        const slip = this.engineOmega - coupled;
        let Tc: number;
        if (slip > 0 && !hbSlip && clutchIn >= 0.95 && Math.abs(coupled) < launchW * 1.6) {
          // auto launch clutch: hold the engine at the launch rpm (driver feathering the clutch)
          Tc = this.engineTorqueOut + (this.engineOmega - launchW * 0.75) * 8;
          const rearLoad = Math.max(rl.load + rr.load, spec.mass * GRAV * (1 - spec.frontWeight));
          const tractionT = spec.gripRear * spec.longGrip * rearLoad * rl.radius * 1.05 / (Math.abs(G) * eff);
          Tc = Math.max(0, Math.min(cap, tractionT, Tc, slip * 40));
          if (this.engineOmega < idleW * 1.05) Tc = 0;
        } else Tc = Math.max(-cap, Math.min(cap, slip * 40));
        // no creep: at (near) standstill with the throttle closed the auto clutch is open
        if (this.throttleApplied < 0.04 && Math.abs(this.speed) < 2.5 && !hbSlip) Tc = 0;
        this.engineOmega += (this.engineTorqueOut - Tc) / spec.engineInertia * dt;
        this.engineOmega = Math.max(idleW * 0.7, this.engineOmega);
        Tdrive = Tc * G * eff;
      } else {
        engineLocked = true;
        Tdrive = this.engineTorqueOut * G * eff;
        Isum += spec.engineInertia * G * G;
      }
    }
    // sum mode
    wc += (Tdrive + tL + tR) / Isum * dt;
    // difference mode with LSD clutch pack
    const d = spec.diff;
    const ramp = Tdrive * Math.sign(wc || 1) >= 0 ? d.power : d.coast;
    const lockMax = d.type === 'welded' ? 1e6 : d.type === 'open' ? d.preload : d.preload + ramp * Math.abs(Tdrive);
    let delta = rl.omega - rr.omega;
    const Treq = (delta * Iw / dt + (tL - tR)) / 2;
    const Tlock = Math.max(-lockMax, Math.min(lockMax, Treq));
    delta += (tL - tR - 2 * Tlock) / Iw * dt;
    rl.omega = wc + delta / 2; rr.omega = wc - delta / 2;
    // brakes per wheel (engine inertia shares the load while the clutch is locked)
    const Ib = Iw + (engineLocked ? spec.engineInertia * G * G / 2 : 0);
    this.brakeWheel(rl, footT * rl.absFactor + hbT + rl.aidBrake, Ib, dt);
    this.brakeWheel(rr, footT * rr.absFactor + hbT + rr.aidBrake, Ib, dt);
    if (engineLocked) {
      this.engineOmega = this.axleOmega * G;
      if (this.engineOmega < idleW * 0.8) this.engineOmega = idleW * 0.8; // auto clutch takes over next step
    }
    this.engineOmega = Math.max(idleW * 0.6, Math.min(this.engineOmega, spec.limiter * 1.03 * Math.PI / 30));
    rl.spin += rl.omega * dt; rr.spin += rr.omega * dt;
    rl.locked = rl.omega === 0 && input.handbrake > 0.5; rr.locked = rr.omega === 0 && input.handbrake > 0.5;
    this.rpm = this.engineOmega * 30 / Math.PI;
  }

  private brakeWheel(w: Wheel, brakeT: number, I: number, dt: number) {
    const dw = brakeT / I * dt;
    if (Math.abs(w.omega) <= dw) w.omega = 0; else w.omega -= Math.sign(w.omega) * dw;
  }

  /**
   * Driver aids (arcade > 0). Like a real car's electronics they only change what reaches the
   * throttle and brakes; the tyres and body follow the same physics with or without them.
   *  - TCS: closed-loop on rear slip ratio, holds it near the tyre's peak (no wheelspin snap);
   *  - ABS: per-wheel brake release when a wheel approaches lock;
   *  - stability control: brakes the outer front wheel when the rear steps out (a real yaw moment
   *    from tyre forces) and trims throttle;
   *  - drift mode (handbrake / held slide): TCS and stability braking stand back so the car can slide,
   *    and a throttle governor keeps the angle from running away - a binary touch throttle becomes the
   *    modulated foot a drifter would use.
   */
  private driverAids(raw: VehicleInput, dt: number): VehicleInput {
    const o = this.aidInput;
    this.kickT -= dt; this.kickCool -= dt;
    o.throttle = raw.throttle; o.brake = raw.brake; o.handbrake = raw.handbrake; o.steer = raw.steer;
    o.shiftUp = raw.shiftUp; o.shiftDown = raw.shiftDown; o.clutch = raw.clutch;
    const W = this.wheels;
    if (this.arcade <= 0) { for (const w of W) { w.absFactor = 1; w.aidBrake = 0; } this.driftLatch = 0; return o; }
    const a = this.arcade;
    const v = Math.abs(this.speed);
    const beta = this.rearSlip, ab = Math.abs(beta);
    // drift mode latch
    if (raw.handbrake > 0.5 && v > 5) this.driftLatch = 1.6;
    else if (this.driftLatch > 0) {
      if (ab > 0.14 && raw.throttle > 0.2) this.driftLatch = Math.max(this.driftLatch, 0.5);
      this.driftLatch -= dt;
    }
    const drift = this.driftLatch > 0;
    // ABS
    for (const w of W) {
      const lock = w.contact && v > 3 && w.slipRatio < -K_PEAK * 1.2;
      w.absFactor += ((lock ? 0.25 : 1) - w.absFactor) * Math.min(1, dt * (lock ? 60 : 12));
      if (a < 1) w.absFactor = 1 - (1 - w.absFactor) * a;
      w.aidBrake = 0;
    }
    let gain = 1;
    // with the handbrake pulled the clutch is in: the throttle only revs the engine (left alone)
    if (this.gear > 0 && raw.throttle > 0 && raw.handbrake < 0.5) {
      const sr = Math.max(W[2].slipRatio, W[3].slipRatio);
      if (!drift) {
        // TCS: allow slip up to just past the peak (off the line the slipping launch clutch manages
        // traction, and at walking pace the slip ratio is not meaningful)
        const target = K_PEAK * 1.3;
        if (sr > target && v > 3) gain = Math.max(0.05, 1 - (sr - target) * 6);
        // stability: rear stepping out -> trim power and brake the outer front wheel
        const lim = 0.06;
        if (ab > lim && v > 6) {
          gain = Math.min(gain, Math.max(0, 1 - (ab - lim) * 10));
        }
      } else {
        // drift governor: full power up to ~30 deg; beyond, less power so the angle settles; over-rotation
        // (angle and still growing) cuts power, which lets the rear regain grip
        // drift governor = what a drifter's right foot does: it modulates *wheelspin*. A PD term on the
        // slide angle (beyond ~35 deg, or growing fast) lowers the rear slip target so the tyres regain
        // side grip; a collapsing angle raises it so the rear keeps sliding. Throttle then follows the
        // slip error - revs stay up instead of dropping off boost.
        const yawGrow = Math.sign(beta) * this.slipRate; // rad/s, > 0 while the slide angle grows
        const err = ab - 0.6 + yawGrow * 0.22;
        const srAvg = (W[2].slipRatio + W[3].slipRatio) / 2;
        const srT = Math.max(0.05, Math.min(0.9, 0.4 - err * 1.6));
        gain = Math.max(0, Math.min(1, 0.55 + (srT - srAvg) * 2.5));
        // clutch kick: the rear has regripped and the angle is dying - dip the clutch, let the revs flare and
        // drop it again; the slipping clutch spins the rear tyres back up (the real drift technique)
        // (power already full but the slide angle is shrinking, or the rear has fully regripped)
        const dying = yawGrow < -0.2 && ab < 0.65 && this.tcsGain > 0.8;
        if (this.kickCool <= 0 && raw.throttle > 0.5 && (dying || (srAvg < 0.12 && err < -0.08)) && v > 7 && this.rpm < this.spec.redline * 0.85) {
          this.kickT = 0.15; this.kickCool = 0.65;
        }
      }
    }
    // smooth (actuator rate) and apply
    this.tcsGain += (gain - this.tcsGain) * Math.min(1, dt * (gain < this.tcsGain ? 25 : 6));
    o.throttle = raw.throttle * (1 - a + a * this.tcsGain);
    if (this.kickT > 0) { o.clutch = Math.max(o.clutch, a); o.throttle = raw.throttle; }
    // stability braking (not in drift mode, not while the player is braking hard)
    if (!drift && v > 8 && ab > 0.05 && raw.brake < 0.5) {
      const k = Math.min(1, (ab - 0.05) / 0.15);
      // beta > 0: nose is right of travel (rotating right) -> brake the front-left wheel
      const wi = beta > 0 ? 0 : 1;
      W[wi].aidBrake = k * this.spec.brakeTorque * 0.22 * a;
    }
    return o;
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
      this.angVel.addScaledVector(_v1, yawPart * (1 - 0.85 * this.arcade));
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
        const n = _hit.normal;
        const vn = _vp.dot(n);
        if (vn < 0) {
          // rigid contact impulse (restitution 0.1) with Coulomb friction (scraping, mu 0.3)
          _r.subVectors(_v2, cgW);
          _v3.crossVectors(_r, n);
          _v1.copy(_v3).applyQuaternion(_q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
          const k = 1 / this.mass + _v3.dot(_v1);
          const jn = -1.1 * vn / k;
          _f.copy(n).multiplyScalar(jn);
          _v3.copy(_vp).addScaledVector(n, -vn);
          const vt = _v3.length();
          if (vt > 1e-3) _f.addScaledVector(_v3, -Math.min(0.3 * jn, vt / k) / vt);
          this.velocity.addScaledVector(_f, 1 / this.mass);
          _v3.crossVectors(_r, _f).applyQuaternion(_q.copy(this.quaternion).invert()).multiply(this.invInertiaLocal).applyQuaternion(this.quaternion);
          this.angVel.add(_v3);
        }
      }
    }
    void dt;
  }

  private updateTelemetry(dt: number) {
    _carFwd.set(0, 0, 1).applyQuaternion(this.quaternion);
    _v1.copy(this.velocity).applyQuaternion(_q.copy(this.quaternion).invert());
    this.localVel.copy(_v1);
    this.speed = _v1.z;
    const planar = Math.sqrt(_v1.x * _v1.x + _v1.z * _v1.z);
    this.slipAngle = planar > 1.5 ? Math.atan2(_v1.x, Math.abs(_v1.z)) * Math.sign(_v1.z || 1) : 0;
    _v2.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.yawRate = this.angVel.dot(_v2);
    if (planar > 1.5) {
      const vz = Math.abs(_v1.z), sg = Math.sign(_v1.z || 1);
      const zr = this.wheels[2].mount.z - this.cgLocal.z, zf = this.wheels[0].mount.z - this.cgLocal.z;
      const prev = this.rearSlip;
      this.rearSlip = Math.atan2(_v1.x + this.yawRate * zr, vz) * sg;
      this.slipRate += ((this.rearSlip - prev) / dt - this.slipRate) * 0.08;
      this.frontTravel = Math.atan2(_v1.x + this.yawRate * zf, vz) * sg;
    } else this.rearSlip = this.frontTravel = this.slipRate = 0;
    this.airborne = this.groundedWheels === 0;
  }

  /** True if car is on its roof/side. */
  get upsideDown() { return _v1.set(0, 1, 0).applyQuaternion(this.quaternion).y < 0.3; }
}
