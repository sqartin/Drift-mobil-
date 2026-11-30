// Physics test track: the 10 handling scenarios, run headless through the real input pipeline
// (InputManager steering shaping + assists) exactly as a touch player would drive.
import { Vector3 } from 'three';
import { Vehicle, PhysicsWorld, RayHit, VehicleInput } from './vehicle';
import { CAR_SPECS, CarSpec } from './specs';
import { InputManager } from '../game/input';
import { updateSettings } from '../settings';

/** wheel geometry/body size as produced by tools/build-cars.mjs (FL, FR, RL, RR) */
const GEOM: Record<string, { x: number[]; zf: number; zr: number; r: number; size: [number, number, number] }> = {
  s15: { x: [0.73, -0.73], zf: 1.25, zr: -1.15, r: 0.311, size: [1.81, 1.22, 4.45] },
  r34: { x: [0.70, -0.72], zf: 1.38, zr: -1.28, r: 0.324, size: [1.88, 1.34, 4.6] },
  ae86: { x: [0.70, -0.70], zf: 1.26, zr: -1.14, r: 0.294, size: [1.84, 1.26, 4.2] },
  fd: { x: [0.73, -0.73], zf: 1.30, zr: -1.14, r: 0.326, size: [1.85, 1.27, 4.29] },
  jza80: { x: [0.79, -0.79], zf: 1.34, zr: -1.28, r: 0.324, size: [1.93, 1.24, 4.52] },
  s13: { x: [0.72, -0.72], zf: 1.30, zr: -1.18, r: 0.311, size: [1.89, 1.28, 4.47] },
  s180: { x: [0.71, -0.71], zf: 1.24, zr: -1.25, r: 0.308, size: [1.92, 1.20, 4.54] },
  fc: { x: [0.77, -0.77], zf: 1.22, zr: -1.23, r: 0.324, size: [1.93, 1.28, 4.32] },
  z33: { x: [0.78, -0.78], zf: 1.34, zr: -1.30, r: 0.369, size: [1.96, 1.36, 4.32] },
};

export function makeCar(spec: CarSpec) {
  const g = GEOM[spec.id];
  const wheels = [[g.x[0], g.zf], [g.x[1], g.zf], [g.x[0], g.zr], [g.x[1], g.zr]].map(([x, z]) => ({ x, y: g.r, z, radius: g.r, width: 0.25 }));
  return new Vehicle(spec, wheels, new Vector3(...g.size));
}

/** heightfield world: flat, or with bumps (amplitude a, wavelength L) */
export function groundWorld(bumps = 0, wavelength = 7): PhysicsWorld {
  const h = (x: number, z: number) => bumps ? bumps * (Math.sin(z * 2 * Math.PI / wavelength) * 0.6 + Math.sin(x * 1.3 + z * 0.9) * 0.4) : 0;
  return {
    raycast(o: Vector3, d: Vector3, max: number, hit: RayHit) {
      if (!bumps) {
        if (d.y >= -1e-6) return false; const t = -o.y / d.y; if (t < 0 || t > max) return false;
        hit.dist = t; hit.normal.set(0, 1, 0); hit.grip = 1; hit.surface = 0; return true;
      }
      let prev = o.y - h(o.x, o.z);
      for (let t = 0.02; t <= max; t += 0.02) {
        const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t, f = y - h(x, z);
        if (f <= 0) {
          const tt = t - 0.02 * f / (f - prev); hit.dist = tt;
          const e = 0.05, nx = -(h(x + e, z) - h(x - e, z)) / (2 * e), nz = -(h(x, z + e) - h(x, z - e)) / (2 * e);
          hit.normal.set(nx, 1, nz).normalize(); hit.grip = 1; hit.surface = 0; return true;
        }
        prev = f;
      }
      return false;
    },
    wallPenetration() { return 0; },
  };
}

const DT = 1 / 240;
export let TRACE: ((t: number, v: Vehicle, inp: VehicleInput) => void) | null = null;
export function setTrace(f: typeof TRACE) { TRACE = f; }
type Drive = (t: number, v: Vehicle, touch: InputManager['touch']) => void;

function run(v: Vehicle, world: PhysicsWorld, secs: number, drive: Drive, each?: (t: number, v: Vehicle, inp: VehicleInput) => void) {
  const im = new InputManager();
  const lock = v.spec.maxSteer * Math.PI / 180;
  for (let i = 0; i < secs * 240; i++) {
    const t = i * DT;
    drive(t, v, im.touch);
    const inp = im.update(DT, v.rearSlip, v.speed, lock, v.frontTravel, v.slipRate);
    v.step(DT, inp, world);
    each?.(t, v, inp);
    TRACE?.(t, v, inp);
  }
}

function launchAt(v: Vehicle, kmh: number, gear: number) {
  v.reset(new Vector3(0, 0.03, 0), 0);
  const s = kmh / 3.6; v.velocity.set(0, 0, s);
  for (const w of v.wheels) w.omega = s / w.radius;
  v.setRearOmega(s / v.wheels[2].radius);
  v.gear = gear; v.pendingGear = gear;
  // settle suspension for a moment at constant speed (no inputs)
}

const deg = (r: number) => r * 180 / Math.PI;
const heading = (v: Vehicle) => { const q = v.quaternion; return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)); };

export interface ScenarioResult { [k: string]: number | boolean | string }

export function runScenarios(spec: CarSpec, opts: { assists: boolean; only?: string }) {
  updateSettings({ drivingMode: opts.assists ? 'arcade' : 'sim', steerAssist: opts.assists ? 0.7 : 0, analogPedals: false });
  const flat = groundWorld(0), R: Record<string, ScenarioResult> = {};
  const v = makeCar(spec);
  v.arcade = opts.assists ? 1 : 0;
  const tick = (fn: Drive) => fn;
  // speed holding: a touch player only has an on/off gas button (aids do the modulation); a raw-sim
  // player is assumed to have an analog pedal and modulates it
  const hold = (c: Vehicle, kmh: number) => opts.assists ? (c.speed * 3.6 < kmh ? 1 : 0) : Math.max(0, Math.min(1, 0.3 + (kmh - c.speed * 3.6) * 0.08));

  // 1. straight-line acceleration (full throttle from standstill)
  v.reset(new Vector3(0, 0.3, 0), 0);
  { let t60 = -1, t100 = -1, maxBeta = 0, maxYaw = 0;
    run(v, flat, 14, tick((t, _v, tc) => { tc.throttle = 1; tc.steer = 0; }), (t, c) => {
      const k = c.speed * 3.6; if (t60 < 0 && k >= 60) t60 = t; if (t100 < 0 && k >= 100) t100 = t;
      maxBeta = Math.max(maxBeta, Math.abs(c.rearSlip)); maxYaw = Math.max(maxYaw, Math.abs(c.yawRate)); });
    R.accel = { t0_60: +t60.toFixed(2), t0_100: +t100.toFixed(2), maxSlideDeg: +deg(maxBeta).toFixed(1), maxYawRate: +maxYaw.toFixed(2) }; }

  // 2. hard braking from 100 km/h
  launchAt(v, 100, 4);
  { const z0 = v.position.z, h0 = heading(v); let maxBeta = 0, stopT = -1, stopZ = 0;
    run(v, flat, 6, tick((t, _v, tc) => { tc.throttle = 0; tc.brake = stopT < 0 ? 1 : 0; tc.steer = 0; }), (t, c) => {
      if (stopT < 0 && c.speed < 0.3) { stopT = t; stopZ = c.position.z; } maxBeta = Math.max(maxBeta, Math.abs(c.rearSlip)); });
    R.braking = { distM: +(stopZ - z0).toFixed(1), timeS: +stopT.toFixed(2), maxSlideDeg: +deg(maxBeta).toFixed(1), headingChangeDeg: +Math.abs(deg(heading(v) - h0)).toFixed(1) }; }

  // 3. low-speed cornering: 25 km/h, full lock, light throttle
  launchAt(v, 25, 1);
  { let rs = 0, n = 0, maxBeta = 0;
    run(v, flat, 5, tick((t, c, tc) => { tc.steer = 1; tc.throttle = hold(c, 25); }), (t, c) => {
      if (t > 2.5) { rs += Math.abs(c.speed / Math.max(0.05, Math.abs(c.yawRate))); n++; maxBeta = Math.max(maxBeta, Math.abs(c.rearSlip)); } });
    R.lowSpeedCorner = { radiusM: +(rs / n).toFixed(1), maxSlideDeg: +deg(maxBeta).toFixed(1) }; }

  // 4. high-speed cornering: 110 km/h, steer ramped to a firm 35 % input, throttle holds speed
  launchAt(v, 110, 4);
  { let g = 0, n = 0, maxBeta = 0, spun = false;
    run(v, flat, 6, tick((t, c, tc) => { tc.steer = Math.min(0.35, t * 0.25); tc.throttle = hold(c, 110); }), (t, c) => {
      if (t > 3) { g += Math.abs(c.yawRate * c.speed) / 9.81; n++; } maxBeta = Math.max(maxBeta, Math.abs(c.rearSlip)); if (Math.abs(c.rearSlip) > 1.2) spun = true; });
    R.highSpeedCorner = { latG: +(g / n).toFixed(2), maxSlideDeg: +deg(maxBeta).toFixed(1), spun, endKmh: Math.round(v.speed * 3.6) }; }

  // 5. sudden steering input: full lock for 0.5 s at 80 km/h, gas held, then let go
  launchAt(v, 80, 3);
  { let maxBeta = 0, settle = -1, spun = false;
    run(v, flat, 5, tick((t, _c, tc) => { tc.throttle = 1; tc.steer = t > 0.5 && t < 1.0 ? 1 : 0; }), (t, c) => {
      maxBeta = Math.max(maxBeta, Math.abs(c.rearSlip)); if (Math.abs(c.rearSlip) > 1.2) spun = true;
      if (t > 1.0 && settle < 0 && Math.abs(c.rearSlip) < 0.05 && Math.abs(c.yawRate) < 0.1) settle = t - 1.0; });
    R.suddenSteer = { peakSlideDeg: +deg(maxBeta).toFixed(1), settleS: +settle.toFixed(2), spun }; }

  // 6. throttle-induced oversteer: 45 km/h in 2nd, steady 45 % steer, then full throttle
  launchAt(v, 45, 2);
  { let maxBeta = 0, before = 0;
    run(v, flat, 5, tick((t, c, tc) => { tc.steer = 0.45; tc.throttle = t > 2 ? 1 : hold(c, 45) * 0.6; }), (t, c) => {
      if (t < 2 && t > 1.5) before = Math.max(before, Math.abs(c.rearSlip)); if (t > 2) maxBeta = Math.max(maxBeta, Math.abs(c.rearSlip)); });
    R.powerOversteer = { slideBeforeDeg: +deg(before).toFixed(1), slideOnPowerDeg: +deg(maxBeta).toFixed(1) }; }

  // 7-9. handbrake initiation -> countersteer hold with throttle taps -> recovery
  launchAt(v, 70, 2);
  { let at1s = 0, spun = false, sum = 0, sq = 0, n = 0, recover = -1;
    const target = 0.6; let foot = 0.6, kick = 0, kickCool = 0;
    run(v, flat, 9, tick((t, c, tc) => {
      const b = c.rearSlip;
      if (t < 0.6) { tc.handbrake = t > 0.1 ? 1 : 0; tc.steer = 0.7; tc.throttle = 0.6; }
      else if (t < 6) {
        tc.handbrake = 0;
        if (opts.assists) {
          // touch player in a left-hander: keeps a little steering toward the corner and the gas held;
          // the countersteer assist and the drift throttle governor do the fine work
          tc.steer = 0.35; tc.throttle = 1;
        } else {
          // skilled sim driver (analog controls): countersteers to the front axle's travel direction plus
          // the front tyres' working slip toward the corner, more countersteer when over-rotating, and
          // modulates wheelspin with the throttle (angle beyond target / growing -> less spin)
          const grow = Math.sign(b) * c.slipRate;
          const err = Math.abs(b) - target + grow * 0.22;
          const into = -Math.sign(b) * 0.11 * Math.max(-1.5, 1 - Math.max(0, err) * 3);
          tc.steer = Math.max(-1, Math.min(1, (c.frontTravel + into) / (c.spec.maxSteer * Math.PI / 180)));
          const sr = (c.wheels[2].slipRatio + c.wheels[3].slipRatio) / 2;
          const srT = Math.max(0.05, Math.min(0.9, 0.4 - err * 1.6));
          foot += (Math.max(0, Math.min(1, 0.55 + (srT - sr) * 2.5)) - foot) * Math.min(1, DT * 8);
          tc.throttle = foot;
          // clutch kick when the angle dies with the power already on
          if (kick > 0) { kick -= DT; tc.clutch = 1; tc.throttle = 1; } else { tc.clutch = 0; kickCool -= DT; }
          if (kick <= 0 && kickCool <= 0 && grow < -0.2 && Math.abs(b) < 0.65 && foot > 0.8) { kick = 0.12; kickCool = 0.6; }
        }
      } else { tc.throttle = 0; tc.steer = 0; tc.clutch = 0; }
    }), (t, c) => {
      const ab = Math.abs(c.rearSlip);
      if (Math.abs(t - 1.0) < DT) at1s = ab;
      if (ab > 1.4) spun = true;
      if (t > 2 && t < 6) { sum += ab; sq += ab * ab; n++; }
      if (t > 6 && recover < 0 && ab < 0.09) recover = t - 6;
    });
    const mean = sum / n;
    R.handbrake = { slideAfter1sDeg: +deg(at1s).toFixed(1), spun };
    R.driftHold = { meanAngleDeg: +deg(mean).toFixed(1), stdDeg: +deg(Math.sqrt(Math.max(0, sq / n - mean * mean))).toFixed(1), spun };
    R.recovery = { secondsToGrip: +recover.toFixed(2) }; }

  // 10. uneven surface: 90 km/h straight over bumps
  const bumpy = groundWorld(0.06, 6);
  launchAt(v, 90, 4);
  { let air = 0, n = 0, maxPitch = 0; const h0 = heading(v);
    run(v, bumpy, 5, tick((t, c, tc) => { tc.steer = 0; tc.throttle = hold(c, 90); }), (_t, c) => {
      n++; if (c.groundedWheels < 2) air++;
      const f = new Vector3(0, 0, 1).applyQuaternion(c.quaternion); maxPitch = Math.max(maxPitch, Math.abs(Math.asin(f.y))); });
    R.bumps = { airbornePct: +(air / n * 100).toFixed(1), maxPitchDeg: +deg(maxPitch).toFixed(1), headingDriftDeg: +Math.abs(deg(heading(v) - h0)).toFixed(1) }; }
  return R;
}

export function runAll(assists: boolean) { return Object.fromEntries(CAR_SPECS.map((s) => [s.id, runScenarios(s, { assists })])); }
