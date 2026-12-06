// AI drivers: more cars on the same physics and driver aids, driven by a path-following driver that brakes
// for corners. Three styles:
//  - 'lead'  : the tandem leader. Enters the tight corners with a handbrake drift (the drift aid then holds
//              the angle) and slows down when the player falls far behind so the chase stays on.
//  - 'race'  : a racing opponent. Grip line at its own pace, keeps a lane, pulls out to pass slower cars
//              and lifts instead of ramming the car in front.
//  - 'drift' : a drift battle opponent. Like the leader, but at its own pace and without waiting.
import * as THREE from 'three';
import { Vehicle, VehicleInput } from '../sim/vehicle';
import { CarView } from './carView';
import { InputManager } from './input';
import { specById, CarSpec } from '../sim/specs';
import { preset } from '../render/presets';
import { settings } from '../settings';
import type { Track } from '../world/track';

const _l = new THREE.Vector3(), _q = new THREE.Quaternion(), _f = new THREE.Vector3(), _t = new THREE.Vector3();

export interface AiOpts {
  style?: 'lead' | 'race' | 'drift';
  /** tuned spec (default: the stock car) */
  spec?: CarSpec;
  /** corner-speed multiplier ('race' / 'drift') */
  pace?: number;
  /** preferred lateral offset from the road centre (m, + = left) */
  lane?: number;
  /** 'drift': heading change (rad over ~30 m) from which a corner is drifted */
  driftTurn?: number;
  /** most gas the driver gives (0..1) */
  gas?: number;
  /** real headlights (default: only on the tiers that can afford them) */
  lights?: boolean;
  /** 'race': the driver's racing line, metres left (+) of the road centre at every path point */
  line?: Float32Array | null;
  /** 'race' / 'drift': braking the driver plans with (m/s2) */
  brake?: number;
}


export class AiLeader {
  view: CarView;
  vehicle!: Vehicle;
  private input = new InputManager(false);
  private inp: VehicleInput = { throttle: 0, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0 };
  private pi = 0;
  private hbT = 0;
  private stuck = 0;
  private avoid = 0;
  private powerK = 1;
  private baseNm: number[] | null = null;
  readonly style: 'lead' | 'race' | 'drift';
  readonly spec: CarSpec;
  pace: number;
  lane: number;
  holdSlip = 0.1; holdOver = 4; hbTime = 0.35; hbCool = 1.2; driftSteer = 0.55; minKmh = 42;
  /** how far the driver pushes the gas pedal (0..1): the easy opponents don't floor it */
  gas = 1;
  /** rubber band set by the race every frame (1 = none) */
  band = 1;
  private driftTurn: number;
  private lights: boolean | undefined;
  private line: Float32Array | null;
  private brakeAcc: number;
  /** frames spent scraping a wall / rail (calibration) */
  wallFrames = 0;
  /** driver name on the leaderboard */
  name = 'AI';
  /** times the car was put back on the road */
  recoveries = 0;
  private merged: string[] = [];
  readonly prevPos = new THREE.Vector3(); readonly prevQuat = new THREE.Quaternion();
  readonly renderPos = new THREE.Vector3(); readonly renderQuat = new THREE.Quaternion();
  readonly half = new THREE.Vector3();

  constructor(readonly carId: string, readonly paint: string, private track: Track, private allowedSpeed: (i: number, dist: number) => number, opts: AiOpts = {}) {
    this.style = opts.style ?? 'lead';
    this.spec = opts.spec ?? specById(carId);
    this.pace = opts.pace ?? 1; this.lane = opts.lane ?? 0; this.driftTurn = opts.driftTurn ?? 0.55; this.lights = opts.lights; this.gas = opts.gas ?? 1;
    this.line = opts.line ?? null; this.brakeAcc = opts.brake ?? 6.2;
    this.view = new CarView(this.spec);
  }

  async load() {
    // lite tiers: the leader's lamps glow but cast no real light (each real light costs every world pixel)
    await this.view.load(this.lights ?? preset(settings().quality).worldDetail > 0);
    this.view.setPaint(this.paint, false);
    this.merged = mergeCarMeshes(this.view.root);
    const m = this.view.meta.size;
    this.half.set(m[0] / 2, m[1] / 2, m[2] / 2);
    this.vehicle = new Vehicle(this.spec, this.view.wheelGeom(), new THREE.Vector3(...m));
    this.vehicle.arcade = 1;
  }

  /** place ahead of a path index (spawn), `lateral` metres left of the centre line (grid slot) */
  placeAt(pathIndex: number, ahead: number, lateral = 0) {
    const path = this.track.path, n = path.length;
    const i = (((pathIndex + ahead) % n) + n) % n, j = (i + 2) % n;
    const p = path[i], q = path[j];
    const dx = q.x - p.x, dz = q.z - p.z, L = Math.hypot(dx, dz) || 1;
    this.vehicle.reset(new THREE.Vector3(p.x + dz / L * lateral, p.y + 0.3, p.z - dx / L * lateral), Math.atan2(dx, dz));
    this.pi = i; this.hbT = 0; this.stuck = 0; this.avoid = 0;
    this.prevPos.copy(this.vehicle.position); this.prevQuat.copy(this.vehicle.quaternion);
  }

  private nearest() {
    const path = this.track.path, n = path.length, v = this.vehicle;
    let best = Infinity, bi = this.pi;
    const p0 = this.pi; // (searching around this.pi while moving it skipped points and made the index jump)
    for (let k = -15; k <= 25; k++) { const i = (p0 + k + n) % n; const d = path[i].distanceToSquared(v.position); if (d < best) { best = d; bi = i; } }
    this.pi = bi;
    return Math.sqrt(best);
  }

  /** driver: called once per frame; playerGap = metres the player is behind along the path (leader only);
   *  others = every car on the road (racing styles: passing and not ramming) */
  drive(dt: number, playerGap: number, others: Vehicle[] | null = null) {
    const path = this.track.path, n = path.length, v = this.vehicle;
    const off = this.nearest();
    const spd = Math.abs(v.speed), kmh = spd * 3.6;
    const lead = this.style === 'lead';
    // traffic: a slower car close ahead in our lane -> pull out to the free side, lift if there is no room yet
    let limit = Infinity;
    if (others) {
      _q.copy(v.quaternion).invert(); _f.set(0, 0, 1).applyQuaternion(v.quaternion);
      let want = 0;
      for (const o of others) {
        if (o === v) continue;
        _l.subVectors(o.position, v.position).applyQuaternion(_q);
        if (_l.z < 1 || _l.z > 9 + spd * 0.6 || Math.abs(_l.x) > 2.7) continue;
        const os = o.velocity.dot(_f);
        if (os > spd + 2) continue; // pulling away
        want = _l.x >= 0 ? -2.9 : 2.9;
        if (_l.z < 5.5 + Math.max(0, spd - os) * 0.7 && Math.abs(_l.x) < 1.95) limit = Math.min(limit, Math.max(3, os + 0.5));
      }
      this.avoid += (want - this.avoid) * Math.min(1, dt * (want ? 3 : 0.9));
    }
    // steer at a look-ahead point (shifted sideways to our lane / around traffic, inside the road)
    const la = Math.round((7 + spd * 0.45) / 2);
    const ti = (this.pi + la) % n;
    _t.copy(path[ti]);
    const room = Math.max(0, this.track.roadHalfWidth - 1.5);
    const lat = Math.max(-room, Math.min(room, this.lane + this.avoid + (this.line ? this.line[ti] : 0)));
    if (lat) { const u = path[(ti + 1) % n], dx = u.x - _t.x, dz = u.z - _t.z, L = Math.hypot(dx, dz) || 1; _t.x += dz / L * lat; _t.z -= dx / L * lat; }
    _l.subVectors(_t, v.position).applyQuaternion(_q.copy(v.quaternion).invert());
    const steerReq = Math.max(-1, Math.min(1, Math.atan2(_l.x, _l.z) * 2.2));
    // corner ahead: total heading change over the next ~30 m
    const a = path[this.pi], b = path[(this.pi + 6) % n], c = path[(this.pi + 15) % n];
    let turn = Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z);
    while (turn > Math.PI) turn -= 2 * Math.PI; while (turn < -Math.PI) turn += 2 * Math.PI;
    // speed: corner speed model (+ a bit, it drifts through), slower when the player is far behind
    let vmax = Infinity;
    const tc = this.input.touch;
    if (lead) {
      for (let k = 2; k < 40; k += 2) vmax = Math.min(vmax, this.allowedSpeed((this.pi + k) % n, k * 2));
      vmax = vmax * 1.08 * (playerGap > 45 ? 0.6 : playerGap > 25 ? 0.85 : 1);
      tc.throttle = spd < vmax ? 1 : 0;
      tc.brake = spd > vmax + 3 ? Math.min(1, (spd - vmax) / 8) : 0;
    } else {
      // racing: the corner speed of every point ahead (its own pace) and the braking distance to it on this
      // surface - the car arrives at the corner at its speed instead of a little over it
      const f = this.pace * this.band, ab = 2 * this.brakeAcc * Math.min(1, this.track.roadGrip);
      for (let k = 0; k < 46; k += 2) { const vs = this.allowedSpeed((this.pi + k) % n, 0) * f; vmax = Math.min(vmax, Math.sqrt(vs * vs + ab * k * 2)); }
      vmax = Math.min(vmax, limit);
      tc.throttle = Math.max(0, Math.min(this.gas, (vmax - spd) * 0.9 + 0.15));
      tc.brake = spd > vmax + 0.6 ? Math.min(1, (spd - vmax) / 4) : 0;
      if (tc.brake > 0) tc.throttle = 0;
      // drifting: a slide lives on throttle (the car's drift governor then holds the angle) - stay on the gas
      // through the corner unless the car is far too fast for it
      if (this.style === 'drift' && v.driftLatch > 0 && Math.abs(v.rearSlip) > this.holdSlip) {
        const over = spd - vmax;
        tc.throttle = over < this.holdOver ? 1 : 0.35;
        tc.brake = over > this.holdOver + 3 ? 0.5 : 0;
      }
    }
    // drift entry: tight corner, enough speed, not already sliding -> short handbrake pull into the turn
    this.hbT -= dt;
    if (this.style !== 'race' && Math.abs(turn) > this.driftTurn && kmh > this.minKmh && Math.abs(v.rearSlip) < 0.15 && this.hbT < -this.hbCool) this.hbT = this.hbTime;
    tc.handbrake = this.hbT > 0 ? 1 : 0;
    tc.steer = this.hbT > 0 ? Math.sign(turn) * 0.8 : steerReq * (v.driftLatch > 0 ? this.driftSteer : 1);
    const out = this.input.update(dt, v.rearSlip, v.speed, v.spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
    Object.assign(this.inp, out);
    if (v.wallContact) this.wallFrames++;
    // recovery: off the road or stuck -> back on the line ahead of where it was
    if (off > this.track.roadHalfWidth + 3 || v.upsideDown) this.stuck += dt * 2;
    else if (spd < 1.5 && tc.throttle > 0 && limit === Infinity) this.stuck += dt; // (not while queueing behind a car) else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck > 2.5) {
      // back onto the road at a spot no other car stands on (two cars recovered into each other would lock up)
      let a = 4;
      if (others) for (; a < 29; a += 5) { const t = path[(this.pi + a) % n]; if (!others.some((o) => o !== v && (o.position.x - t.x) ** 2 + (o.position.z - t.z) ** 2 < 49)) break; }
      this.placeAt(this.pi, a); this.recoveries++;
    }
  }

  /** engine power relative to the car's own tune (the race's catch-up boost); cheap: only rewrites the curve on a change */
  setPower(k: number) {
    if (Math.abs(k - this.powerK) < 0.01) return;
    if (!this.baseNm) this.baseNm = this.spec.torqueCurve.map((p) => p.nm);
    this.powerK = k;
    this.spec.torqueCurve.forEach((p, i) => { p.nm = this.baseNm![i] * k; });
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
  dispose() { this.view.root.removeFromParent(); this.view.disposeMaterials(); releaseMerged(this.merged); this.merged = []; }
}

// ---- fewer draw calls for the AI cars
// A car model is 20-90 meshes (the 180SX: 90 meshes that use 6 materials). Nobody opens a bot's doors, so the
// meshes that share a parent and a material are baked into one mesh: 3 opponents cost ~60 draw calls instead
// of ~200. The baked geometry is shared by the bots that drive the same model (reference counted).
const mergedGeo = new Map<string, { geo: THREE.BufferGeometry; refs: number }>();
const _mv = new THREE.Vector3(), _nm = new THREE.Matrix3();

function mergeCarMeshes(root: THREE.Object3D): string[] {
  const keys: string[] = [], parents: THREE.Object3D[] = [];
  root.traverse((o) => { if (o.children.some((c: any) => c.isMesh)) parents.push(o); });
  for (const p of parents) {
    const by = new Map<THREE.Material, THREE.Mesh[]>();
    for (const c of p.children as any[]) {
      if (!c.isMesh || !c.visible || c.children.length || Array.isArray(c.material) || c.isSkinnedMesh || c.isInstancedMesh) continue;
      const g = c.geometry as THREE.BufferGeometry;
      if (!g.attributes.position || g.attributes.position.count === 0 || g.morphAttributes.position) continue;
      if (!by.has(c.material)) by.set(c.material, []);
      by.get(c.material)!.push(c);
    }
    for (const [mat, list] of by) {
      if (list.length < 2) continue;
      for (const m of list) m.updateMatrix();
      const key = list.map((m) => m.geometry.uuid + ':' + m.matrix.elements.map((e) => e.toFixed(4)).join(',')).join('|');
      let e = mergedGeo.get(key);
      if (!e) { e = { geo: bake(list), refs: 0 }; mergedGeo.set(key, e); }
      e.refs++; keys.push(key);
      const mesh = new THREE.Mesh(e.geo, mat);
      mesh.name = list[0].name; mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow;
      for (const m of list) p.remove(m);
      p.add(mesh);
    }
  }
  return keys;
}

function bake(list: THREE.Mesh[]): THREE.BufferGeometry {
  const names = ['position', 'normal', 'uv'].filter((k) => list.every((m) => m.geometry.attributes[k]));
  let nv = 0, ni = 0;
  for (const m of list) { const g = m.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  const arrays = names.map((k) => new Float32Array(nv * (k === 'uv' ? 2 : 3)));
  const index = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0;
  for (const m of list) {
    const g = m.geometry, cnt = g.attributes.position.count, mat = m.matrix;
    _nm.getNormalMatrix(mat);
    names.forEach((k, a) => {
      const src = g.attributes[k], dst = arrays[a];
      for (let i = 0; i < cnt; i++) {
        if (k === 'uv') { dst[(vo + i) * 2] = src.getX(i); dst[(vo + i) * 2 + 1] = src.getY(i); continue; }
        _mv.fromBufferAttribute(src as THREE.BufferAttribute, i);
        if (k === 'position') _mv.applyMatrix4(mat); else _mv.applyMatrix3(_nm).normalize();
        dst[(vo + i) * 3] = _mv.x; dst[(vo + i) * 3 + 1] = _mv.y; dst[(vo + i) * 3 + 2] = _mv.z;
      }
    });
    // a mirrored part (negative scale) turns its triangles inside out: swap two corners
    const flip = mat.determinant() < 0, n = g.index ? g.index.count : cnt;
    for (let i = 0; i < n; i++) {
      const j = flip && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i;
      index[io++] = (g.index ? g.index.getX(j) : j) + vo;
    }
    vo += cnt;
  }
  names.forEach((k, a) => out.setAttribute(k, new THREE.BufferAttribute(arrays[a], k === 'uv' ? 2 : 3)));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}

function releaseMerged(keys: string[]) {
  for (const k of keys) { const e = mergedGeo.get(k); if (e && --e.refs <= 0) { e.geo.dispose(); mergedGeo.delete(k); } }
}
