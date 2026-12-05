// Detailed procedural interiors for the car models that ship as empty shells (AE86, FC, S13, R34, Supra, 350Z,
// FD): bucket seats, rear bench, a moulded dashboard with vents, centre stack + radio, tunnel with shifter and
// handbrake, door cards with armrests/handles/speakers, carpet. Built in the car's local frame around the
// driver's eye (see cockpit.ts eyePosition) and merged into one mesh per material (~6 draw calls).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { eyePosition } from './cockpit';

/** cars whose models have no usable interior */
export const SHELL_CARS = ['ae86', 'fc', 's13', 'r34', 'jza80', 'z33', 'fd'];
/** two-seaters get no rear bench */
const TWO_SEAT = ['z33'];
/** seat fabric: base, centre panel, stitch */
const TRIM: Record<string, [string, string, string]> = {
  ae86: ['#26262a', '#4a4a50', '#9a2a2a'],
  fc: ['#34363c', '#5b5e66', '#8a8d95'],
  s13: ['#3c414b', '#6b717d', '#9aa0aa'],
  r34: ['#1c1e23', '#2e3d5c', '#5a78b8'],
  jza80: ['#2a2521', '#4d4036', '#8a7560'],
  z33: ['#2b2420', '#7a5a3e', '#c89a6a'],
  fd: ['#1b1b1d', '#2c2c30', '#b02a2a'],
};

function fabricTexture(base: string, panel: string, stitch: string) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  g.fillStyle = panel; g.fillRect(36, 0, 56, 128);                    // centre insert
  g.strokeStyle = stitch; g.lineWidth = 1.5; g.setLineDash([3, 3]);
  for (const x of [36, 92]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 128); g.stroke(); }
  g.setLineDash([]); g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
  for (let y = 16; y < 128; y += 22) { g.beginPath(); g.moveTo(38, y); g.lineTo(90, y); g.stroke(); } // quilting
  const img = g.getImageData(0, 0, 128, 128);                        // woven grain
  for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - 0.5) * 18; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function noiseTexture(base: number, amp: number) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!; const img = g.createImageData(64, 64);
  const r = (base >> 16) & 255, gg = (base >> 8) & 255, b = base & 255;
  for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - 0.5) * amp; img.data[i] = r + n; img.data[i + 1] = gg + n; img.data[i + 2] = b + n; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function radioTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 48;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d0e10'; g.fillRect(0, 0, 128, 48);
  g.fillStyle = '#071a12'; g.fillRect(30, 10, 68, 20);
  g.fillStyle = '#5dffb0'; g.font = 'bold 15px monospace'; g.textAlign = 'center'; g.fillText('FM 80.0', 64, 25);
  g.fillStyle = '#3a3c42'; for (let i = 0; i < 6; i++) g.fillRect(14 + i * 17, 36, 12, 6);
  g.fillStyle = '#2a2c30'; g.beginPath(); g.arc(14, 20, 8, 0, 7); g.arc(114, 20, 8, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

type Part = { geo: THREE.BufferGeometry; mat: string };

export class Interior {
  readonly group = new THREE.Group();
  private disposables: { dispose(): void }[] = [];

  constructor(id: string, size: THREE.Vector3) {
    const eye = eyePosition(size, new THREE.Vector3(), id);
    const [base, panel, stitch] = TRIM[id] ?? TRIM.s13;
    const fabricTex = fabricTexture(base, panel, stitch), carpetTex = noiseTexture(0x1a1a1c, 14), radioTex = radioTexture();
    const mats: Record<string, THREE.Material> = {
      fabric: new THREE.MeshStandardMaterial({ map: fabricTex, roughness: 0.95, metalness: 0 }),
      bolster: new THREE.MeshStandardMaterial({ color: new THREE.Color(base).multiplyScalar(0.8), roughness: 0.7, metalness: 0 }),
      plastic: new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.82, metalness: 0 }),
      trim: new THREE.MeshStandardMaterial({ color: 0x2c2d32, roughness: 0.88, metalness: 0, side: THREE.DoubleSide }),
      carpet: new THREE.MeshStandardMaterial({ map: carpetTex, roughness: 1, metalness: 0 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xa9adb3, roughness: 0.3, metalness: 0.9 }),
      vent: new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.9, metalness: 0 }),
      radio: new THREE.MeshBasicMaterial({ map: radioTex, toneMapped: false }),
    };
    this.disposables.push(fabricTex, carpetTex, radioTex, ...Object.values(mats));

    const parts: Part[] = [];
    const add = (geo: THREE.BufferGeometry, mat: string, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1));
      const g = (geo.index ? geo.toNonIndexed() : geo).applyMatrix4(m);
      if (geo.index) geo.dispose();
      parts.push({ geo: g, mat });
    };
    const rbox = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

    const floor = 0.16;
    const top = eye.y - 0.2;           // dash top: low enough to see the gauge pod over the steering wheel
    const lipZ = eye.z + 0.57;         // rear edge of the dash top (over the gauges)
    const faceZ = eye.z + 0.78;        // dash face behind the gauge cluster
    const inner = size.x / 2 - 0.2;    // inner door-card plane
    const width = inner * 2 - 0.02;

    // ---- dashboard: extruded side profile across the car ----
    const prof = new THREE.Shape();
    prof.moveTo(eye.z + 1.15, top - 0.02);
    prof.lineTo(lipZ + 0.06, top + 0.012);
    prof.quadraticCurveTo(lipZ - 0.01, top + 0.01, lipZ, top - 0.035);
    prof.lineTo(faceZ - 0.02, top - 0.07);
    prof.lineTo(faceZ, top - 0.34);
    prof.quadraticCurveTo(faceZ + 0.02, top - 0.42, faceZ + 0.14, top - 0.46);
    prof.lineTo(eye.z + 1.15, floor + 0.12);
    prof.closePath();
    const dashGeo = new THREE.ExtrudeGeometry(prof, { depth: width, bevelEnabled: false, curveSegments: 6 });
    // shape is in (z, y); extrude along +Z -> rotate so shape-x becomes car z and the extrusion runs along x
    dashGeo.rotateY(-Math.PI / 2); dashGeo.translate(width / 2, 0, 0);
    add(dashGeo, 'plastic', 0, 0, 0);
    // soft-touch top pad
    add(rbox(width - 0.06, 0.02, 0.34, 0.009), 'trim', 0, top + 0.004, lipZ + 0.24);

    // gauge pod in front of the driver (the cockpit kit's dials sit at eye.z + 0.72, facing back)
    add(rbox(0.37, 0.2, 0.1, 0.03), 'plastic', eye.x, eye.y - 0.14, eye.z + 0.79);
    add(rbox(0.39, 0.014, 0.13, 0.006), 'plastic', eye.x, eye.y - 0.042, eye.z + 0.74, 0.12);
    // vents: two centre, one at each end, slats in metal
    const vent = (x: number, w: number) => {
      add(box(w, 0.055, 0.02), 'vent', x, top - 0.12, faceZ - 0.005);
      for (let i = 0; i < 4; i++) add(box(w - 0.01, 0.004, 0.012), 'metal', x, top - 0.1 - i * 0.013, faceZ - 0.017);
    };
    vent(-0.07, 0.11); vent(0.07, 0.11); vent(-(inner - 0.12), 0.12); vent(inner - 0.12, 0.12);
    // glovebox on the passenger side
    add(rbox(0.36, 0.13, 0.02, 0.008), 'trim', -eye.x, top - 0.24, faceZ + 0.005);
    add(box(0.06, 0.012, 0.012), 'metal', -eye.x, top - 0.19, faceZ - 0.012);

    // ---- centre stack + tunnel ----
    add(rbox(0.26, top - 0.08 - (floor + 0.2), 0.16, 0.02), 'plastic', 0, (top - 0.08 + floor + 0.2) / 2, faceZ - 0.08);
    add(box(0.17, 0.064, 0.01), 'radio', 0, top - 0.25, faceZ - 0.166);
    for (const kx of [-0.06, 0, 0.06]) { const k = new THREE.CylinderGeometry(0.016, 0.018, 0.022, 14); k.rotateX(Math.PI / 2); add(k, 'metal', kx, top - 0.33, faceZ - 0.17); }
    add(rbox(0.24, 0.2, eye.z + 0.7 - (eye.z - 0.75), 0.03), 'plastic', 0, floor + 0.1, (eye.z + 0.7 + eye.z - 0.75) / 2);
    add(rbox(0.2, 0.05, 0.3, 0.02), 'trim', 0, floor + 0.22, eye.z - 0.45);  // armrest lid
    // shifter: boot, rod, knob
    const sz = eye.z + 0.36;
    add(new THREE.ConeGeometry(0.055, 0.07, 14), 'vent', 0, floor + 0.235, sz);
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8), 'metal', 0, floor + 0.3, sz - 0.02, -0.2);
    add(new THREE.SphereGeometry(0.028, 14, 10), 'vent', 0, floor + 0.38, sz - 0.035);
    // handbrake lever next to the driver
    add(rbox(0.035, 0.035, 0.26, 0.012), 'plastic', eye.x * 0.28, floor + 0.25, eye.z + 0.02, -0.32);
    add(box(0.012, 0.012, 0.03), 'metal', eye.x * 0.28, floor + 0.3, eye.z + 0.14, -0.32);

    // ---- carpet ----
    const carpet = new THREE.PlaneGeometry(width, faceZ + 0.3 - (eye.z - 1.25)); carpet.rotateX(-Math.PI / 2);
    add(carpet, 'carpet', 0, floor, (faceZ + 0.3 + eye.z - 1.25) / 2);

    // ---- front bucket seats ----
    const seatTop = eye.y - 0.68;
    const seat = (x: number) => {
      const cz = eye.z + 0.12;
      add(box(0.3, seatTop - 0.1 - floor, 0.34), 'vent', x, (seatTop - 0.1 + floor) / 2, cz);               // runners / base
      add(rbox(0.46, 0.12, 0.5, 0.04), 'fabric', x, seatTop - 0.06, cz);                                       // cushion
      for (const s of [-1, 1]) add(rbox(0.08, 0.1, 0.46, 0.035), 'bolster', x + s * 0.21, seatTop + 0.0, cz + 0.01); // thigh bolsters
      const tilt = -0.2, bh = 0.62, by = seatTop + 0.3, bz = eye.z - 0.3;
      add(rbox(0.48, bh, 0.12, 0.045), 'fabric', x, by, bz, tilt);                                             // backrest
      for (const s of [-1, 1]) add(rbox(0.08, bh * 0.8, 0.16, 0.035), 'bolster', x + s * 0.23, by - 0.04, bz + 0.03, tilt); // side bolsters
      const hy = by + bh / 2 + 0.1, hz = bz + Math.sin(tilt) * (bh / 2 + 0.1) - 0.02;
      add(rbox(0.26, 0.17, 0.1, 0.045), 'fabric', x, hy, hz, tilt);                                            // headrest
      for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.006, 0.006, 0.08, 6), 'metal', x + s * 0.07, hy - 0.11, hz + 0.01, tilt);
    };
    seat(eye.x); seat(-eye.x);

    // ---- rear bench (2+2 cars) ----
    if (!TWO_SEAT.includes(id)) {
      const rz = eye.z - 0.85, ry = seatTop - 0.04;
      add(rbox(width - 0.2, 0.12, 0.42, 0.04), 'fabric', 0, ry, rz);
      add(rbox(width - 0.2, 0.42, 0.1, 0.04), 'fabric', 0, ry + 0.24, rz - 0.24, -0.3);
      add(box(width - 0.2, ry - 0.06 - floor, 0.4), 'vent', 0, (ry - 0.06 + floor) / 2, rz);
    }

    // ---- door cards ----
    const belt = eye.y - 0.17, dz0 = eye.z - 0.95, dz1 = faceZ;
    const dLen = dz1 - dz0, dMid = (dz0 + dz1) / 2;
    for (const s of [1, -1]) {
      const x = s * inner;
      const card = new THREE.PlaneGeometry(dLen, belt - 0.02 - floor); card.rotateY(Math.PI / 2);
      add(card, 'trim', x, (belt - 0.02 + floor) / 2, dMid);
      add(rbox(0.05, 0.04, dLen * 0.9, 0.015), 'plastic', x - s * 0.02, belt - 0.015, dMid);              // window sill
      add(rbox(0.07, 0.05, 0.42, 0.02), 'plastic', x - s * 0.035, belt - 0.2, eye.z - 0.05);               // armrest
      add(rbox(0.02, 0.025, 0.1, 0.008), 'metal', x - s * 0.012, belt - 0.09, eye.z + 0.28);                // handle
      add(rbox(0.02, 0.04, 0.07, 0.008), 'plastic', x - s * 0.012, belt - 0.15, eye.z + 0.12);              // window switch
      const spk = new THREE.CylinderGeometry(0.07, 0.07, 0.012, 20); spk.rotateZ(Math.PI / 2);
      add(spk, 'vent', x - s * 0.007, floor + 0.16, dz1 - 0.2);
      const ring = new THREE.TorusGeometry(0.072, 0.006, 6, 24); ring.rotateY(Math.PI / 2);
      add(ring, 'metal', x - s * 0.012, floor + 0.16, dz1 - 0.2);
    }

    // ---- merge per material ----
    const byMat = new Map<string, THREE.BufferGeometry[]>();
    for (const p of parts) { for (const k of Object.keys(p.geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) p.geo.deleteAttribute(k); if (!byMat.has(p.mat)) byMat.set(p.mat, []); byMat.get(p.mat)!.push(p.geo); }
    for (const [mat, geos] of byMat) {
      const merged = mergeGeometries(geos, false)!;
      for (const g of geos) g.dispose();
      const mesh = new THREE.Mesh(merged, mats[mat]); mesh.name = 'interior_' + mat;
      mesh.castShadow = false; mesh.receiveShadow = false;
      this.group.add(mesh); this.disposables.push(merged);
    }
    this.group.name = 'interior';
  }

  dispose() { for (const d of this.disposables) d.dispose(); }
}
