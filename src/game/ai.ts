// AI tandem leader: a second car on the same physics and driver aids, driven by a path-following driver that
// brakes for corners and enters the tight ones with a handbrake drift (the drift aid then holds the angle).
// It leads; it slows down when the player falls far behind so the chase stays on.
import * as THREE from 'three';
import { Vehicle, VehicleInput } from '../sim/vehicle';
import { CarView } from './carView';
import { InputManager } from './input';
import { specById } from '../sim/specs';
import { preset } from '../render/presets';
import { settings } from '../settings';
import type { Track } from '../world/track';

const _l = new THREE.Vector3(), _q = new THREE.Quaternion();

export class AiLeader {
  view: CarView;
  vehicle!: Vehicle;
  private input = new InputManager(false);
  private inp: VehicleInput = { throttle: 0, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0 };
  private pi = 0;
  private hbT = 0;
  private stuck = 0;
  readonly prevPos = new THREE.Vector3(); readonly prevQuat = new THREE.Quaternion();
  readonly renderPos = new THREE.Vector3(); readonly renderQuat = new THREE.Quaternion();
  readonly half = new THREE.Vector3();

  constructor(readonly carId: string, readonly paint: string, private track: Track, private allowedSpeed: (i: number, dist: number) => number) {
    this.view = new CarView(specById(carId));
  }

  async load() {
    // lite tiers: the leader's lamps glow but cast no real light (each real light costs every world pixel)
    await this.view.load(preset(settings().quality).worldDetail > 0);
    this.view.setPaint(this.paint, false);
    const m = this.view.meta.size;
    this.half.set(m[0] / 2, m[1] / 2, m[2] / 2);
    this.vehicle = new Vehicle(specById(this.carId), this.view.wheelGeom(), new THREE.Vector3(...m));
    this.vehicle.arcade = 1;
  }

  /** place ahead of a path index (spawn) */
  placeAt(pathIndex: number, ahead: number) {
    const path = this.track.path, n = path.length;
    const i = (pathIndex + ahead) % n, j = (i + 2) % n;
    const p = path[i], q = path[j];
    this.vehicle.reset(new THREE.Vector3(p.x, p.y + 0.3, p.z), Math.atan2(q.x - p.x, q.z - p.z));
    this.pi = i; this.hbT = 0; this.stuck = 0;
    this.prevPos.copy(this.vehicle.position); this.prevQuat.copy(this.vehicle.quaternion);
  }

  private nearest() {
    const path = this.track.path, n = path.length, v = this.vehicle;
    let best = Infinity;
    for (let k = -15; k <= 25; k++) { const i = (this.pi + k + n) % n; const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; this.pi = i; } }
    return Math.sqrt(best);
  }

  /** driver: called once per frame; playerGap = metres the player is behind along the path */
  drive(dt: number, playerGap: number) {
    const path = this.track.path, n = path.length, v = this.vehicle;
    const off = this.nearest();
    const spd = Math.abs(v.speed), kmh = spd * 3.6;
    // steer at a look-ahead point
    const la = Math.round((7 + spd * 0.45) / 2);
    const t = path[(this.pi + la) % n];
    _l.subVectors(t, v.position).applyQuaternion(_q.copy(v.quaternion).invert());
    const steerReq = Math.max(-1, Math.min(1, Math.atan2(_l.x, _l.z) * 2.2));
    // corner ahead: total heading change over the next ~30 m
    const a = path[this.pi], b = path[(this.pi + 6) % n], c = path[(this.pi + 15) % n];
    let turn = Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z);
    while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
    // speed: corner speed model (+ a bit, it drifts through), slower when the player is far behind
    let vmax = Infinity;
    for (let k = 2; k < 40; k += 2) vmax = Math.min(vmax, this.allowedSpeed((this.pi + k) % n, k * 2));
    vmax = vmax * 1.08 * (playerGap > 45 ? 0.6 : playerGap > 25 ? 0.85 : 1);
    const tc = this.input.touch;
    tc.throttle = spd < vmax ? 1 : 0;
    tc.brake = spd > vmax + 3 ? Math.min(1, (spd - vmax) / 8) : 0;
    // drift entry: tight corner, enough speed, not already sliding -> short handbrake pull into the turn
    this.hbT -= dt;
    if (Math.abs(turn) > 0.55 && kmh > 42 && Math.abs(v.rearSlip) < 0.15 && this.hbT < -1.2) this.hbT = 0.35;
    tc.handbrake = this.hbT > 0 ? 1 : 0;
    tc.steer = this.hbT > 0 ? Math.sign(turn) * 0.8 : steerReq * (v.driftLatch > 0 ? 0.55 : 1);
    const out = this.input.update(dt, v.rearSlip, v.speed, v.spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
    Object.assign(this.inp, out);
    // recovery: off the road or stuck -> back on the line ahead of where it was
    if (off > this.track.roadHalfWidth + 3 || v.upsideDown) this.stuck += dt * 2;
    else if (spd < 1.5 && tc.throttle > 0) this.stuck += dt; else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck > 2.5) this.placeAt(this.pi, 4);
  }

  step(dt: number) { this.prevPos.copy(this.vehicle.position); this.prevQuat.copy(this.vehicle.quaternion); this.vehicle.step(dt, this.inp, this.track); }

  sync(alpha: number, dt: number) {
    const v = this.vehicle;
    if (this.prevPos.distanceToSquared(v.position) < 25) { this.renderPos.lerpVectors(this.prevPos, v.position, alpha); this.renderQuat.slerpQuaternions(this.prevQuat, v.quaternion, alpha); }
    else { this.renderPos.copy(v.position); this.renderQuat.copy(v.quaternion); }
    this.view.sync(v, this.renderPos, this.renderQuat, dt);
    this.view.setLights(this.track.env.headlights, this.inp.brake > 0.1 ? 1 : 0);
  }

  get pathIndex() { return this.pi; }
  dispose() { this.view.root.removeFromParent(); this.view.disposeMaterials(); }
}
