// Cockpit kit for the in-car camera: a 3D steering wheel that turns with the steering, a dashboard top and
// a gauge cluster (tachometer + speedometer with live needles). The car models are single merged meshes
// without a separate (or sometimes any) interior, so the cockpit is built here and parented to the car.
import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';

/** driver's eye in the car's local frame (+X left, +Y up, +Z forward); JDM cars are right-hand drive */
export function eyePosition(size: THREE.Vector3, out: THREE.Vector3) {
  return out.set(-0.36, size.y * 0.82, -0.3);
}

/** steering wheel turns per road-wheel angle (quick drift rack, ~1.3 turns lock to lock at 55 deg) */
const STEER_RATIO = 7.5;

function dialTexture(max: number, step: number, label: string, red: number) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0b0c0e'; g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#2a2d33'; g.lineWidth = 6; g.stroke();
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  for (let v = 0; v <= max + 1e-6; v += step / 2) {
    const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
    const a = a0 + (a1 - a0) * v / max;
    g.strokeStyle = v >= red ? '#ff3b30' : '#e8e8e8'; g.lineWidth = major ? 5 : 2;
    const r0 = major ? 92 : 102;
    g.beginPath(); g.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0); g.lineTo(128 + Math.cos(a) * 114, 128 + Math.sin(a) * 114); g.stroke();
    if (major) {
      g.fillStyle = v >= red ? '#ff3b30' : '#f0f0f0'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(Math.round(v / (max > 1000 ? 1000 : 1))), 128 + Math.cos(a) * 74, 128 + Math.sin(a) * 74);
    }
  }
  g.fillStyle = '#9aa0a8'; g.font = '20px sans-serif'; g.textAlign = 'center'; g.fillText(label, 128, 190);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class Cockpit {
  readonly group = new THREE.Group();
  private wheel = new THREE.Group();
  private tachNeedle: THREE.Mesh;
  private speedNeedle: THREE.Mesh;
  private redline: number;
  private disposables: { dispose(): void }[] = [];

  constructor(size: THREE.Vector3, redline: number, limiter: number) {
    this.redline = limiter;
    const eye = eyePosition(size, new THREE.Vector3());
    const leather = new THREE.MeshStandardMaterial({ color: 0x141416, roughness: 0.85, metalness: 0 });
    const alu = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.9 });
    const dashMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.92, metalness: 0 });
    const stitch = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.6 });
    this.disposables.push(leather, alu, dashMat, stitch);

    // steering wheel: 350 mm deep-dish drift wheel, rim faces the driver
    const rimGeo = new THREE.TorusGeometry(0.175, 0.017, 10, 40);
    const rim = new THREE.Mesh(rimGeo, leather);
    const markGeo = new THREE.BoxGeometry(0.012, 0.03, 0.038);
    const mark = new THREE.Mesh(markGeo, stitch); mark.position.set(0, 0.175, 0); // top-centre marker
    const hubGeo = new THREE.CylinderGeometry(0.045, 0.05, 0.05, 20); hubGeo.rotateX(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, leather); hub.position.z = 0.045;
    const spokeGeo = new THREE.BoxGeometry(0.16, 0.022, 0.012);
    const spokes = new THREE.Group();
    for (const ang of [0, Math.PI, -Math.PI / 2]) {
      const s = new THREE.Mesh(spokeGeo, alu); s.position.set(Math.cos(ang) * 0.085, Math.sin(ang) * 0.085, 0.022); s.rotation.z = ang; spokes.add(s);
    }
    const columnGeo = new THREE.CylinderGeometry(0.03, 0.035, 0.3, 12); columnGeo.rotateX(Math.PI / 2);
    const column = new THREE.Mesh(columnGeo, dashMat); column.position.z = -0.17;
    this.wheel.add(rim, mark, hub, spokes);
    const wheelMount = new THREE.Group();
    wheelMount.add(this.wheel, column);
    // ~0.45 m ahead of the eye, 0.3 m below, tilted toward the driver
    wheelMount.position.set(eye.x, eye.y - 0.3, eye.z + 0.46);
    wheelMount.rotation.x = -0.32;
    wheelMount.rotation.y = Math.PI; // rim faces back toward the driver
    this.disposables.push(rimGeo, markGeo, hubGeo, spokeGeo, columnGeo);

    // dashboard top: a dark shelf spanning the cabin with a binnacle over the gauges
    const dashGeo = new THREE.BoxGeometry(size.x * 0.86, 0.06, 0.42);
    const dash = new THREE.Mesh(dashGeo, dashMat);
    dash.position.set(0, eye.y - 0.17, eye.z + 0.78);
    const hoodGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.32, 20, 1, true, -Math.PI / 2, Math.PI); hoodGeo.rotateX(Math.PI / 2);
    const binnacle = new THREE.Mesh(hoodGeo, new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.92, side: THREE.DoubleSide }));
    binnacle.position.set(eye.x, eye.y - 0.14, eye.z + 0.7);
    this.disposables.push(dashGeo, hoodGeo, binnacle.material as THREE.Material);

    // gauges (unlit dials so they read at night too)
    const maxRpm = Math.ceil(limiter / 1000) * 1000;
    const tachTex = dialTexture(maxRpm, 1000, 'x1000 rpm', redline);
    const spdTex = dialTexture(280, 40, 'km/h', 1e9);
    const dialGeo = new THREE.CircleGeometry(0.068, 40);
    const tach = new THREE.Mesh(dialGeo, new THREE.MeshBasicMaterial({ map: tachTex, toneMapped: false }));
    const spd = new THREE.Mesh(dialGeo, new THREE.MeshBasicMaterial({ map: spdTex, toneMapped: false }));
    const needleGeo = new THREE.BoxGeometry(0.004, 0.06, 0.002); needleGeo.translate(0, 0.024, 0.002);
    const needleMat = new THREE.MeshBasicMaterial({ color: 0xff5a1f, toneMapped: false });
    this.tachNeedle = new THREE.Mesh(needleGeo, needleMat); this.speedNeedle = new THREE.Mesh(needleGeo, needleMat);
    tach.add(this.tachNeedle); spd.add(this.speedNeedle);
    const cluster = new THREE.Group();
    tach.position.set(-0.075, 0, 0); spd.position.set(0.075, 0, 0);
    cluster.add(tach, spd);
    cluster.position.set(eye.x, eye.y - 0.2, eye.z + 0.74);
    cluster.rotation.set(-0.12, Math.PI, 0); // face the driver
    this.disposables.push(tachTex, spdTex, dialGeo, needleGeo, needleMat, tach.material as THREE.Material, spd.material as THREE.Material);
    this.tachMax = maxRpm;

    this.group.add(wheelMount, dash, binnacle, cluster);
    this.group.visible = false;
    this.group.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  }
  private tachMax: number;

  update(v: Vehicle, visible: boolean) {
    this.group.visible = visible;
    if (!visible) return;
    this.wheel.rotation.z = v.steerAngle * STEER_RATIO; // + = left, counter-clockwise as the driver sees it
    // dial sweep: 270 deg from 7:30 o'clock; canvas angle a -> needle rotation
    const sweep = (f: number) => -(Math.PI * 0.75 + Math.PI * 1.5 * Math.min(1, Math.max(0, f))) + Math.PI / 2 - Math.PI;
    this.tachNeedle.rotation.z = sweep(v.rpm / this.tachMax);
    this.speedNeedle.rotation.z = sweep(Math.abs(v.speed) * 3.6 / 280);
    void this.redline;
  }

  dispose() { for (const d of this.disposables) d.dispose(); }
}
