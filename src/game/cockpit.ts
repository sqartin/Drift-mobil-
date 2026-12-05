// Cockpit kit for the in-car camera: a 3D steering wheel that turns with the steering, a dashboard top and
// a gauge cluster (tachometer + speedometer with live needles). The car models are single merged meshes
// without a separate (or sometimes any) interior, so the cockpit is built here and parented to the car.
import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { splitGeometry } from './carView';
import { buildSteeringWheel, Cluster, wheelRim } from './cockpitParts';
import { DriverArms } from './driverArms';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * Per-model cockpit fixes, found by looking at every car from the driver's seat (tools/carinspect.cjs):
 *  - kit: false  -> the model has a real interior (dash, gauges): only our turning steering wheel is added
 *  - wheel       -> where the model's own steering wheel sits; it is cut out (cull) and ours goes there
 *  - cull        -> spheres of model triangles hidden in the cockpit view (a left-hand-drive wheel, etc.)
 *  - hide        -> model materials hidden in the cockpit view (solid placeholder interiors)
 */
interface CockpitProfile { kit?: boolean; wheel?: [number, number, number]; cull?: [number, number, number, number][]; hide?: RegExp; eye?: [number, number, number] }
const PROFILES: Record<string, CockpitProfile> = {
  // these models' own wheels are on the right (RHD): cut out, ours goes on the left in front of the driver
  s180: { kit: false, wheel: [0.36, 0.70, 0.18], cull: [[-0.36, 0.70, 0.18, 0.2]] },
  s15: { kit: false, wheel: [0.36, 0.72, 0.18], cull: [[-0.36, 0.72, 0.18, 0.24]] },
  fd: { wheel: [0.38, 0.72, 0.12], cull: [[0.38, 0.72, 0.12, 0.3]] },  // the model's own (static) wheel is replaced by our turning one
  z33: { hide: /^dummy$/ },                  // black placeholder blocks filling the cabin
};
export const cockpitProfile = (id: string): CockpitProfile => PROFILES[id] ?? {};

/** driver's eye in the car's local frame (+X left, +Y up, +Z forward); the driver sits on the left (left-hand drive) */
export function eyePosition(size: THREE.Vector3, out: THREE.Vector3, id = '') {
  const e = PROFILES[id]?.eye;
  return e ? out.set(e[0], e[1], e[2]) : out.set(0.36, size.y * 0.82, -0.3);
}

/** steering wheel turns per road-wheel angle (quick drift rack, ~1.3 turns lock to lock at 55 deg) */
const STEER_RATIO = 7.5;

export class Cockpit {
  readonly group = new THREE.Group();
  private wheel = new THREE.Group();
  private clusterObj!: Cluster;
  private arms: DriverArms;
  private redline: number;
  private disposables: { dispose(): void }[] = [];

  private prof: CockpitProfile;
  private interior: { on: boolean; glass: { m: THREE.Material; op: number }[]; hidden: THREE.Object3D[]; swaps: { o: THREE.Mesh; a: THREE.BufferGeometry; b: THREE.BufferGeometry }[]; sprites: THREE.Object3D[] } | null = null;

  constructor(size: THREE.Vector3, redline: number, limiter: number, private carRoot: THREE.Object3D | null = null, id = '', hasInterior = false) {
    this.redline = limiter;
    this.prof = cockpitProfile(id);
    const eye = eyePosition(size, new THREE.Vector3(), id);
    const dashMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.92, metalness: 0 });
    this.disposables.push(dashMat);

    // steering wheel modelled on the car's own (cockpitParts.ts)
    const sw = buildSteeringWheel(id); this.wheel.add(sw.wheel); this.disposables.push(sw);
    const shroudGeo = new RoundedBoxGeometry(0.11, 0.09, 0.2, 2, 0.03); shroudGeo.translate(0, -0.01, -0.2);
    const shroud = new THREE.Mesh(shroudGeo, dashMat); this.disposables.push(shroudGeo);
    const columnGeo = new THREE.CylinderGeometry(0.03, 0.035, 0.3, 12); columnGeo.rotateX(Math.PI / 2);
    const column = new THREE.Mesh(columnGeo, dashMat); column.position.z = -0.17;
    const wheelMount = new THREE.Group();
    wheelMount.add(this.wheel, column, shroud);
    // ~0.45 m ahead of the eye, 0.3 m below, tilted toward the driver
    const wp = this.prof.wheel;
    if (wp) wheelMount.position.set(wp[0], wp[1], wp[2]); else wheelMount.position.set(eye.x, eye.y - 0.3, eye.z + 0.46);
    wheelMount.rotation.x = -0.32;
    wheelMount.rotation.y = Math.PI; // rim faces back toward the driver
    this.disposables.push(columnGeo);

    // dashboard top: a dark shelf spanning the cabin with a binnacle over the gauges
    const dashGeo = new THREE.BoxGeometry(size.x * 0.86, 0.06, 0.42);
    const dash = new THREE.Mesh(dashGeo, dashMat);
    dash.position.set(0, eye.y - 0.23, eye.z + 0.78);
    // gauge pod with a visor, the cluster sits in front of it above the dash line
    const binnacle = new THREE.Group();
    const podGeo = new RoundedBoxGeometry(0.37, 0.2, 0.1, 2, 0.03), visorGeo = new RoundedBoxGeometry(0.39, 0.014, 0.13, 2, 0.006);
    const pod = new THREE.Mesh(podGeo, dashMat); pod.position.set(eye.x, eye.y - 0.14, eye.z + 0.79);
    const visor = new THREE.Mesh(visorGeo, dashMat); visor.position.set(eye.x, eye.y - 0.042, eye.z + 0.74); visor.rotation.x = 0.12;
    binnacle.add(pod, visor);
    this.disposables.push(dashGeo, podGeo, visorGeo);

    // gauges modelled on the car's own cluster (unlit dials so they read at night too)
    const cl = new Cluster(id, redline, limiter); this.clusterObj = cl; this.disposables.push(cl);
    const cluster = cl.group;
    cluster.position.set(eye.x, eye.y - 0.135, eye.z + 0.725);
    cluster.rotation.set(-0.12, Math.PI, 0); // face the driver

    this.group.add(wheelMount);
    if (hasInterior) { cluster.position.set(eye.x, eye.y - 0.135, eye.z + 0.725); this.group.add(cluster); } // the interior's dash hoods the gauges
    else if (this.prof.kit !== false) {
      this.group.add(dash, binnacle, cluster);
      // shell-only models: close the cabin below the window line (lower dash, door cards) so the inside of the
      // body panels, the wheel arches and the tyres don't show from the seat
      const trim = new THREE.MeshStandardMaterial({ color: 0x232428, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
      const belt = eye.y - 0.23, floor = 0.12, dashZ = eye.z + 0.57;
      const faceGeo = new THREE.PlaneGeometry(size.x * 0.86, belt - floor);
      const face = new THREE.Mesh(faceGeo, dashMat); face.position.set(0, (belt + floor) / 2, dashZ);
      const doorLen = dashZ - (eye.z - 0.95);
      const doorGeo = new THREE.PlaneGeometry(doorLen, belt - 0.02 - floor); doorGeo.rotateY(Math.PI / 2);
      const halfIn = size.x / 2 - 0.2;
      for (const sx of [1, -1]) { const d = new THREE.Mesh(doorGeo, trim); d.position.set(sx * halfIn, (belt - 0.02 + floor) / 2, dashZ - doorLen / 2); this.group.add(d); }
      this.group.add(face);
      this.disposables.push(trim, faceGeo, doorGeo);
      (dashMat as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    }
    // the driver's arms: right hand on the wheel, left arm out of the window
    wheelMount.updateMatrixWorld(true);
    const belt = hasInterior ? eye.y - 0.165 : this.prof.kit === false ? eye.y - 0.2 : eye.y - 0.23;
    this.arms = new DriverArms({ eye, halfWidth: size.x / 2, belt, rim: wheelRim(id), wheelMount });
    this.group.add(this.arms.group);
    carRoot?.add(this.arms.outside); // the left arm on the window sill is on the car in every camera
    this.group.visible = false;
    this.group.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  }

  /** the car seen from inside: clear windscreen, no headlight flares, model fixes from the profile */
  private setInterior(on: boolean) {
    if (!this.carRoot) return;
    if (!this.interior) {
      const it = { on: false, glass: [] as { m: THREE.Material; op: number }[], hidden: [] as THREE.Object3D[], swaps: [] as { o: THREE.Mesh; a: THREE.BufferGeometry; b: THREE.BufferGeometry }[], sprites: [] as THREE.Object3D[] };
      const seen = new Set<THREE.Material>();
      this.carRoot.traverse((o: any) => {
        if (this.group === o || !o.parent) return;
        if (o.isSprite && o.material?.blending === THREE.AdditiveBlending && o.position.z > 0) { it.sprites.push(o); return; }
        if (!o.isMesh || /^wheel/.test(o.name)) return;
        let p = o; while (p) { if (p === this.group) return; p = p.parent; }
        const m = o.material as THREE.MeshStandardMaterial;
        if (m.userData?.role === 'glass' && !seen.has(m)) { seen.add(m); it.glass.push({ m, op: m.opacity }); }
        if (this.prof.hide?.test(m.name)) it.hidden.push(o);
        if (this.prof.cull && o.geometry?.index) {
          const sph = this.prof.cull;
          const [keep, cut] = splitGeometry(o.geometry, 'cockpit', (c) => sph.some(([x, y, z, r]) => (c.x - x) ** 2 + (c.y - y) ** 2 + (c.z - z) ** 2 < r * r));
          if (cut) it.swaps.push({ o, a: o.geometry, b: keep });
        }
      });
      this.interior = it;
    }
    const it = this.interior;
    if (it.on === on) return;
    it.on = on;
    for (const g of it.glass) g.m.opacity = on ? Math.min(g.op, 0.14) : g.op;
    for (const o of it.hidden) o.visible = !on;
    for (const s of it.swaps) s.o.geometry = on ? s.b : s.a;
    for (const s of it.sprites) s.visible = !on;
  }

  update(v: Vehicle, visible: boolean, dt = 1 / 60) {
    this.group.visible = visible;
    this.setInterior(visible);
    this.arms.updateOutside(dt, v.speed, v.yawRate * v.speed);
    if (!visible) return;
    this.wheel.rotation.z = v.steerAngle * STEER_RATIO; // + = left, counter-clockwise as the driver sees it
    this.arms.update(this.wheel.rotation.z);
    this.clusterObj.update(v);
    void this.redline;
  }

  dispose() { this.setInterior(false); this.arms.dispose(); for (const d of this.disposables) d.dispose(); }
}
