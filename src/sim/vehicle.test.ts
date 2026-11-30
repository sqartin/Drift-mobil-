import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { Vehicle, PhysicsWorld, RayHit, VehicleInput } from './vehicle';
import { CAR_SPECS, specById } from './specs';

const flat: PhysicsWorld = {
  raycast(o: Vector3, d: Vector3, max: number, hit: RayHit) {
    if (d.y >= -1e-6) return false;
    const t = -o.y / d.y;
    if (t < 0 || t > max) return false;
    hit.dist = t; hit.normal.set(0, 1, 0); hit.grip = 1; hit.surface = 0;
    return true;
  },
  wallPenetration() { return 0; },
};

const wheels = [
  { x: 0.73, y: 0.31, z: 1.25, radius: 0.31, width: 0.25 },
  { x: -0.73, y: 0.31, z: 1.25, radius: 0.31, width: 0.25 },
  { x: 0.73, y: 0.31, z: -1.15, radius: 0.31, width: 0.25 },
  { x: -0.73, y: 0.31, z: -1.15, radius: 0.31, width: 0.25 },
];
const body = new Vector3(1.8, 1.25, 4.4);
const DT = 1 / 240;

function mk(id = 's15') { return new Vehicle(specById(id), wheels, body); }
function input(p: Partial<VehicleInput> = {}): VehicleInput {
  return { throttle: 0, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0, ...p };
}
function run(v: Vehicle, secs: number, inp: VehicleInput | ((t: number) => VehicleInput)) {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    v.step(DT, typeof inp === 'function' ? inp(i * DT) : inp, flat);
    if (!Number.isFinite(v.position.x + v.velocity.x + v.angVel.y + v.rpm)) throw new Error('NaN at step ' + i);
  }
}

describe('vehicle sim', () => {
  it('settles at rest on flat ground near the modelled ride height', () => {
    const v = mk();
    run(v, 3, input());
    expect(Math.abs(v.position.y)).toBeLessThan(0.03);
    expect(v.velocity.length()).toBeLessThan(0.05);
    expect(v.angVel.length()).toBeLessThan(0.05);
    // weight distribution reflected in loads
    const front = v.wheels[0].load + v.wheels[1].load, rear = v.wheels[2].load + v.wheels[3].load;
    expect(front / (front + rear)).toBeGreaterThan(0.5);
    expect(front / (front + rear)).toBeLessThan(0.6);
  });

  for (const spec of CAR_SPECS) {
    it(`${spec.id}: accelerates plausibly and upshifts`, () => {
      const v = new Vehicle(spec, wheels, body);
      run(v, 0.5, input());
      let t100 = -1;
      const n = Math.round(14 / DT);
      for (let i = 0; i < n; i++) {
        v.step(DT, input({ throttle: 1 }), flat);
        if (t100 < 0 && v.speed * 3.6 >= 100) t100 = i * DT;
      }
      expect(t100).toBeGreaterThan(2.8);
      expect(t100).toBeLessThan(9.5);
      expect(Math.max(v.gear, v.pendingGear)).toBeGreaterThanOrEqual(3);
      expect(Math.abs(v.position.x)).toBeLessThan(3); // tracks straight
      console.log(`${spec.id} 0-100 ${t100.toFixed(2)}s, 14s: ${(v.speed * 3.6).toFixed(0)} km/h gear ${v.gear}`);
    });
  }

  it('brakes from 100 km/h in a plausible distance', () => {
    const v = mk();
    v.velocity.set(0, 0, 100 / 3.6);
    for (const w of v.wheels) w.omega = (100 / 3.6) / w.radius;
    v.axleOmega = (100 / 3.6) / 0.31;
    v.gear = 4; v.pendingGear = 4;
    const z0 = v.position.z;
    let i = 0;
    v.step(DT, input({ brake: 1 }), flat);
    while (v.speed > 0.3 && i < 2400) { v.step(DT, input({ brake: 1 }), flat); i++; }
    const dist = v.position.z - z0;
    expect(dist).toBeGreaterThan(28);
    expect(dist).toBeLessThan(55);
  });

  it('handbrake + steer at speed initiates a sustained, throttle-held drift', () => {
    const v = mk('s15');
    v.velocity.set(0, 0, 70 / 3.6);
    for (const w of v.wheels) w.omega = (70 / 3.6) / w.radius;
    v.axleOmega = (70 / 3.6) / 0.31; v.gear = 2; v.pendingGear = 2;
    run(v, 0.2, input({ throttle: 0.5 }));
    // initiate: steer left + handbrake
    run(v, 0.45, input({ steer: 0.6, handbrake: 1, throttle: 0.3 }));
    // hold: simple driver: front wheels track the velocity vector (countersteer = beta),
    // plus correction toward a target angle and throttle modulation
    let maxAngle = 0, sumAngle = 0, samples = 0;
    const lock = v.spec.maxSteer * Math.PI / 180;
    const target = 0.6; // rad, car rotated left of travel -> beta negative
    run(v, 4, (t) => {
      const beta = v.slipAngle;
      const err = beta + target; // <0 over-rotated
      const steer = Math.max(-1, Math.min(1, (beta + err * 0.8) / lock));
      const throttle = Math.max(0.25, Math.min(1, 0.75 + err * 1.5));
      if (t > 1) { maxAngle = Math.max(maxAngle, Math.abs(beta)); sumAngle += Math.abs(beta); samples++; }
      return input({ throttle, steer });
    });
    const avgDeg = (sumAngle / samples) * 180 / Math.PI;
    console.log('drift avg angle', avgDeg.toFixed(1), 'max', (maxAngle * 180 / Math.PI).toFixed(1), 'speed', (v.speed * 3.6).toFixed(0), 'rpm', v.rpm.toFixed(0), 'gear', v.gear);
    expect(avgDeg).toBeGreaterThan(15);
    expect(maxAngle * 180 / Math.PI).toBeLessThan(75);
    expect(v.speed * 3.6).toBeGreaterThan(25);
    expect(v.upsideDown).toBe(false);
  });

  it('grip driving: gentle steering at speed does not spin the car', () => {
    const v = mk('r34');
    v.velocity.set(0, 0, 60 / 3.6);
    for (const w of v.wheels) w.omega = (60 / 3.6) / w.radius;
    v.axleOmega = (60 / 3.6) / 0.31; v.gear = 3; v.pendingGear = 3;
    let maxBeta = 0;
    run(v, 4, () => { maxBeta = Math.max(maxBeta, Math.abs(v.slipAngle)); return input({ throttle: 0.2, steer: 0.12 }); });
    expect(maxBeta * 180 / Math.PI).toBeLessThan(8);
    expect(Math.abs(v.yawRate)).toBeGreaterThan(0.2);
  });

  it('a car tipped onto two wheels falls back onto all four', () => {
    const v = mk();
    v.position.y = 0.4;
    v.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), 0.95); // ~55 deg roll
    run(v, 4, input());
    const up = new Vector3(0, 1, 0).applyQuaternion(v.quaternion);
    expect(up.y).toBeGreaterThan(0.95);
  });

  it('reverses when holding brake at standstill', () => {
    const v = mk();
    run(v, 1, input());
    run(v, 3, input({ brake: 1 }));
    expect(v.gear).toBe(-1);
    expect(v.speed).toBeLessThan(-1);
  });
});

describe('online car contact', () => {
  it('pushes out of the friend\'s car without launching or spinning', () => {
    const a = mk('s15');
    run(a, 1, input());
    const other = { pos: new Vector3(1.2, 0, 0), q: new (a.quaternion.constructor as any)(), half: new Vector3(0.9, 0.62, 2.2), vel: new Vector3() };
    // drive A sideways into a parked car next to it
    a.velocity.set(4, 0, 0);
    let maxImpact = 0;
    for (let i = 0; i < 240; i++) {
      a.step(DT, input(), flat);
      maxImpact = Math.max(maxImpact, a.collideCar(other.pos, other.q, other.half, other.vel));
    }
    const gap = Math.abs(a.position.x - other.pos.x);
    expect(maxImpact).toBeGreaterThan(1);
    expect(gap).toBeGreaterThan(1.7);           // no overlap left (half widths 0.9 + 0.9)
    expect(Math.abs(a.velocity.y)).toBeLessThan(0.5);
    expect(Math.abs(a.angVel.y)).toBeLessThan(1);
    expect(a.upsideDown).toBe(false);
  });
});
