// Per-car steering wheels and instrument clusters for the cockpit view, modelled after each car's real
// interior (shapes, spoke layouts and dial arrangements only - no badges or logos):
//  AE86   3-spoke T with a rectangular horn pad; big centre tach, speedo left, temp/fuel right
//  FC     3-spoke with an oval pad; centre tach, speedo right, oil/temp left
//  S13    4-spoke; tach and speedo side by side, temp/fuel at the ends
//  R34    3-spoke leather with airbag; centre tach, speedo left, boost/temp right
//  Supra  3-spoke with a wide airbag; large centre tach, speedo left, temp/boost right
//  350Z   3-spoke with aluminium inserts; amber-lit cluster, tach centre, speedo right
//  FD     3-spoke leather with airbag; huge centre tach, speedo left, boost/oil right
//  S15 / 180SX (and the default): deep-dish 3-spoke suede drift wheel
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vehicle } from '../sim/vehicle';

/**
 * Dashboard layout relative to the driver's eye (cockpit.ts eyePosition). The dash top is kept low and the
 * dials sit in a recessed bay below it: they are read through the upper half of the steering wheel, like
 * in a real car, so nothing stands in the windscreen.
 */
export const DASH = {
  top: -0.23,          // dash top below the eye
  lipZ: 0.57,          // rear edge of the dash shelf (passenger side / centre)
  faceZ: 0.78,         // dash face
  bayHalf: 0.17,       // half-width of the instrument bay in front of the driver
  gaugeY: -0.305, gaugeZ: 0.713, gaugeTilt: 0.26, gaugeScale: 0.72,
};

/**
 * Moulded dashboard: a side profile extruded across the cabin, with a different profile in front of the
 * driver (no shelf: a small hood over a sloping instrument panel). `inner` = inner door plane (half width),
 * `bottom` = where the lower edge meets the bulkhead.
 */
export function dashGeometry(eye: THREE.Vector3, inner: number, bottom: number): THREE.BufferGeometry {
  const top = eye.y + DASH.top, z = (dz: number) => eye.z + dz, width = inner * 2 - 0.02;
  const lower = (p: THREE.Shape) => {
    p.lineTo(z(DASH.faceZ), top - 0.34);
    p.quadraticCurveTo(z(DASH.faceZ + 0.02), top - 0.42, z(DASH.faceZ + 0.14), top - 0.46);
    p.lineTo(z(1.15), bottom);
    p.closePath();
  };
  const std = new THREE.Shape();
  std.moveTo(z(1.15), top - 0.02);
  std.lineTo(z(DASH.lipZ + 0.06), top + 0.012);
  std.quadraticCurveTo(z(DASH.lipZ - 0.01), top + 0.01, z(DASH.lipZ), top - 0.035);
  std.lineTo(z(DASH.faceZ - 0.02), top - 0.07);
  lower(std);
  const drv = new THREE.Shape();
  drv.moveTo(z(1.15), top - 0.02);
  drv.lineTo(z(0.76), top + 0.026);                                   // hood crest
  drv.quadraticCurveTo(z(0.69), top + 0.03, z(0.685), top + 0.004);   // rounded hood lip
  drv.lineTo(z(0.692), top - 0.004);
  drv.lineTo(z(0.735), top - 0.01);                                   // under the hood
  drv.lineTo(z(0.70), top - 0.14);                                    // instrument panel, leaning back to face the eye
  drv.lineTo(z(0.69), top - 0.165);
  lower(drv);
  const seg = (shape: THREE.Shape, x0: number, x1: number) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments: 6 });
    // shape is in (z, y); the extrusion runs along +Z -> turn it so shape-x becomes car z and it runs along x
    g.rotateY(-Math.PI / 2); g.translate(x1, 0, 0);
    return g;
  };
  const a = Math.max(-width / 2, eye.x - DASH.bayHalf), b = Math.min(width / 2, eye.x + DASH.bayHalf);
  const parts = [seg(drv, a, b)];
  if (a > -width / 2) parts.push(seg(std, -width / 2, a));
  if (b < width / 2) parts.push(seg(std, b, width / 2));
  const merged = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  return merged;
}

type Pad = { shape: 'rect' | 'oval' | 'airbag' | 'round'; w: number; h: number; d: number };
interface WheelStyle { spokes: number[]; spokeW: [number, number]; spokeT: number; spokeMat: 'black' | 'alu' | 'leather'; pad: Pad; rimR: number; tube: number; hubZ: number; rim: 'leather' | 'suede'; marker?: number; inserts?: boolean }
const T3 = [0, Math.PI, -Math.PI / 2];
const LOW3 = [-0.12, Math.PI + 0.12, -Math.PI / 2];
const WHEELS: Record<string, WheelStyle> = {
  ae86: { spokes: T3, spokeW: [0.05, 0.03], spokeT: 0.02, spokeMat: 'black', pad: { shape: 'rect', w: 0.12, h: 0.085, d: 0.035 }, rimR: 0.18, tube: 0.015, hubZ: 0.03, rim: 'leather' },
  fc: { spokes: LOW3, spokeW: [0.055, 0.03], spokeT: 0.02, spokeMat: 'black', pad: { shape: 'oval', w: 0.13, h: 0.09, d: 0.035 }, rimR: 0.182, tube: 0.016, hubZ: 0.03, rim: 'leather' },
  s13: { spokes: [-0.38, Math.PI + 0.38, -1.25, -(Math.PI - 1.25)], spokeW: [0.04, 0.026], spokeT: 0.018, spokeMat: 'black', pad: { shape: 'round', w: 0.1, h: 0.1, d: 0.035 }, rimR: 0.183, tube: 0.016, hubZ: 0.03, rim: 'leather' },
  r34: { spokes: LOW3, spokeW: [0.06, 0.032], spokeT: 0.022, spokeMat: 'leather', pad: { shape: 'airbag', w: 0.13, h: 0.1, d: 0.055 }, rimR: 0.18, tube: 0.018, hubZ: 0.035, rim: 'leather', marker: 0xc8102e },
  jza80: { spokes: LOW3, spokeW: [0.07, 0.034], spokeT: 0.022, spokeMat: 'black', pad: { shape: 'airbag', w: 0.16, h: 0.12, d: 0.06 }, rimR: 0.185, tube: 0.018, hubZ: 0.035, rim: 'leather' },
  z33: { spokes: LOW3, spokeW: [0.06, 0.032], spokeT: 0.022, spokeMat: 'black', pad: { shape: 'airbag', w: 0.15, h: 0.1, d: 0.055 }, rimR: 0.18, tube: 0.018, hubZ: 0.035, rim: 'leather', inserts: true },
  fd: { spokes: LOW3, spokeW: [0.06, 0.03], spokeT: 0.022, spokeMat: 'leather', pad: { shape: 'airbag', w: 0.14, h: 0.105, d: 0.055 }, rimR: 0.178, tube: 0.017, hubZ: 0.035, rim: 'leather' },
  dish: { spokes: T3, spokeW: [0.045, 0.028], spokeT: 0.006, spokeMat: 'alu', pad: { shape: 'round', w: 0.085, h: 0.085, d: 0.03 }, rimR: 0.175, tube: 0.017, hubZ: -0.06, rim: 'suede', marker: 0xd01020 },
};

type DialKind = 'tach' | 'speed' | 'temp' | 'fuel' | 'boost' | 'oil' | 'volt';
interface Dial { k: DialKind; x: number; y: number; r: number }
interface ClusterStyle { dials: Dial[]; ink: string; red: string; needle: number; speedMax: number; face: string }
const CLUSTERS: Record<string, ClusterStyle> = {
  ae86: { face: '#0a0a0b', ink: '#f2f2f2', red: '#ff3b30', needle: 0xff6a1a, speedMax: 220,
    dials: [{ k: 'speed', x: -0.112, y: -0.004, r: 0.052 }, { k: 'tach', x: 0, y: 0, r: 0.066 }, { k: 'temp', x: 0.1, y: 0.022, r: 0.028 }, { k: 'fuel', x: 0.1, y: -0.034, r: 0.028 }] },
  fc: { face: '#09090a', ink: '#eeeeee', red: '#ff3020', needle: 0xff2a1a, speedMax: 220,
    dials: [{ k: 'oil', x: -0.1, y: 0.022, r: 0.027 }, { k: 'temp', x: -0.1, y: -0.034, r: 0.027 }, { k: 'tach', x: 0, y: 0, r: 0.068 }, { k: 'speed', x: 0.112, y: -0.004, r: 0.05 }] },
  s13: { face: '#0b0b0c', ink: '#f0f0f0', red: '#ff3b30', needle: 0xff7a1a, speedMax: 220,
    dials: [{ k: 'temp', x: -0.138, y: -0.012, r: 0.026 }, { k: 'tach', x: -0.065, y: 0, r: 0.06 }, { k: 'speed', x: 0.065, y: 0, r: 0.06 }, { k: 'fuel', x: 0.138, y: -0.012, r: 0.026 }] },
  r34: { face: '#060607', ink: '#f4f4f4', red: '#ff2a22', needle: 0xff3020, speedMax: 260,
    dials: [{ k: 'speed', x: -0.11, y: -0.004, r: 0.052 }, { k: 'tach', x: 0, y: 0, r: 0.066 }, { k: 'boost', x: 0.1, y: 0.022, r: 0.028 }, { k: 'temp', x: 0.1, y: -0.034, r: 0.028 }] },
  jza80: { face: '#070708', ink: '#ffffff', red: '#ff3a2a', needle: 0xff8a1a, speedMax: 260,
    dials: [{ k: 'speed', x: -0.115, y: -0.004, r: 0.054 }, { k: 'tach', x: 0, y: 0.002, r: 0.072 }, { k: 'temp', x: 0.105, y: 0.022, r: 0.027 }, { k: 'boost', x: 0.105, y: -0.034, r: 0.027 }] },
  z33: { face: '#080605', ink: '#ffa53a', red: '#ff3a1a', needle: 0xfff0e0, speedMax: 260,
    dials: [{ k: 'fuel', x: -0.1, y: 0.022, r: 0.027 }, { k: 'temp', x: -0.1, y: -0.034, r: 0.027 }, { k: 'tach', x: 0, y: 0, r: 0.068 }, { k: 'speed', x: 0.11, y: -0.004, r: 0.052 }] },
  fd: { face: '#060606', ink: '#ffffff', red: '#ff2a22', needle: 0xff2a1a, speedMax: 260,
    dials: [{ k: 'speed', x: -0.115, y: -0.006, r: 0.05 }, { k: 'tach', x: 0, y: 0.002, r: 0.075 }, { k: 'boost', x: 0.108, y: 0.022, r: 0.027 }, { k: 'oil', x: 0.108, y: -0.034, r: 0.027 }] },
  default: { face: '#0b0c0e', ink: '#e8e8e8', red: '#ff3b30', needle: 0xff5a1f, speedMax: 280,
    dials: [{ k: 'tach', x: -0.075, y: 0, r: 0.066 }, { k: 'speed', x: 0.075, y: 0, r: 0.066 }] },
};

const A0 = Math.PI * 0.75, A1 = Math.PI * 2.25;          // big dials: 270 deg from 7:30
const S0 = Math.PI * 0.75, S1 = Math.PI * 1.25;          // small dials: 90 deg on the left side

function bigDial(max: number, step: number, unit: number, label: string, red: number, s: ClusterStyle) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(128, 110, 10, 128, 128, 128); grd.addColorStop(0, '#1a1b1e'); grd.addColorStop(1, s.face);
  g.fillStyle = grd; g.beginPath(); g.arc(128, 128, 127, 0, Math.PI * 2); g.fill();
  if (red < max) { // red zone band
    const ar = A0 + (A1 - A0) * red / max;
    g.strokeStyle = s.red; g.globalAlpha = 0.85; g.lineWidth = 9; g.beginPath(); g.arc(128, 128, 110, ar, A1); g.stroke(); g.globalAlpha = 1;
  }
  const minor = step / 5;
  for (let v = 0; v <= max + 1e-6; v += minor) {
    const k = Math.round(v / minor), major = k % 5 === 0, half = k % 5 === 0 ? false : k % 5 === 2.5;
    const a = A0 + (A1 - A0) * v / max;
    g.strokeStyle = v >= red ? s.red : s.ink; g.lineWidth = major ? 4.5 : half ? 2.5 : 1.6;
    const r0 = major ? 94 : 105;
    g.beginPath(); g.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0); g.lineTo(128 + Math.cos(a) * 116, 128 + Math.sin(a) * 116); g.stroke();
    if (major) {
      g.fillStyle = v >= red ? s.red : s.ink; g.font = `bold ${max >= 200 ? 24 : 28}px "Helvetica Neue", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(Math.round(v / unit)), 128 + Math.cos(a) * 74, 128 + Math.sin(a) * 74);
    }
  }
  g.fillStyle = s.ink; g.globalAlpha = 0.7; g.font = '15px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center';
  g.fillText(label, 128, 178); g.globalAlpha = 1;
  g.strokeStyle = '#000'; g.lineWidth = 3; g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.stroke();
  return tex(c);
}

function smallDial(lo: string, hi: string, label: string, redHigh: boolean, s: ClusterStyle) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = s.face; g.beginPath(); g.arc(64, 64, 63, 0, Math.PI * 2); g.fill();
  for (let i = 0; i <= 4; i++) {
    const a = S0 + (S1 - S0) * i / 4;
    g.strokeStyle = redHigh && i === 4 ? s.red : s.ink; g.lineWidth = i % 2 ? 2 : 4;
    g.beginPath(); g.moveTo(64 + Math.cos(a) * 44, 64 + Math.sin(a) * 44); g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56); g.stroke();
  }
  g.fillStyle = s.ink; g.font = 'bold 16px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(lo, 64 + Math.cos(S0) * 30 + 6, 64 + Math.sin(S0) * 30 - 4);
  g.fillStyle = redHigh ? s.red : s.ink; g.fillText(hi, 64 + Math.cos(S1) * 30 + 6, 64 + Math.sin(S1) * 30 + 4);
  g.fillStyle = s.ink; g.globalAlpha = 0.65; g.font = '11px Arial, sans-serif'; g.fillText(label, 76, 92); g.globalAlpha = 1;
  return tex(c);
}

function tex(c: HTMLCanvasElement) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }

/** canvas angle -> needle rotation (needle mesh points +Y; dial faces the viewer) */
const needleRot = (a: number) => -a - Math.PI / 2;

export class Cluster {
  readonly group = new THREE.Group();
  private needles: { m: THREE.Object3D; k: DialKind; a0: number; a1: number; max: number }[] = [];
  private disposables: { dispose(): void }[] = [];
  private oilT = 0;

  constructor(id: string, redline: number, limiter: number) {
    const s = CLUSTERS[id] ?? CLUSTERS.default;
    const tachMax = Math.max(8000, Math.ceil((limiter + 400) / 1000) * 1000);
    const needleMat = new THREE.MeshBasicMaterial({ color: s.needle, toneMapped: false });
    const capMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.5, metalness: 0.4 });
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x2a2b30, roughness: 0.35, metalness: 0.8 });
    const faceMat = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9 });
    this.disposables.push(needleMat, capMat, bezelMat, faceMat);
    // cluster face plate behind the dials
    let minX = 1, maxX = -1, minY = 1, maxY = -1;
    for (const d of s.dials) { minX = Math.min(minX, d.x - d.r); maxX = Math.max(maxX, d.x + d.r); minY = Math.min(minY, d.y - d.r); maxY = Math.max(maxY, d.y + d.r); }
    const plateGeo = new THREE.PlaneGeometry(maxX - minX + 0.025, maxY - minY + 0.022);
    const plate = new THREE.Mesh(plateGeo, faceMat); plate.position.set((minX + maxX) / 2, (minY + maxY) / 2, -0.004);
    this.group.add(plate); this.disposables.push(plateGeo);

    for (const d of s.dials) {
      let t: THREE.Texture, a0 = A0, a1 = A1, max = 1;
      if (d.k === 'tach') { t = bigDial(tachMax, 1000, 1000, 'x1000r/min', redline, s); max = tachMax; }
      else if (d.k === 'speed') { t = bigDial(s.speedMax, s.speedMax > 200 ? 40 : 20, 1, 'km/h', 1e9, s); max = s.speedMax; }
      else {
        a0 = S0; a1 = S1;
        const lab: Record<string, [string, string, string, boolean]> = { temp: ['C', 'H', 'TEMP', true], fuel: ['E', 'F', 'FUEL', false], boost: ['-1', '+1', 'BOOST', true], oil: ['0', '8', 'OIL', false], volt: ['8', '16', 'VOLT', false] };
        const [lo, hi, label, rh] = lab[d.k];
        t = smallDial(lo, hi, label, rh, s);
      }
      const faceM = new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
      const geo = new THREE.CircleGeometry(d.r, 40);
      const dial = new THREE.Mesh(geo, faceM); dial.position.set(d.x, d.y, 0);
      const bezelGeo = new THREE.TorusGeometry(d.r + 0.002, 0.0028, 6, 40);
      const bezel = new THREE.Mesh(bezelGeo, bezelMat); bezel.position.z = 0.001; dial.add(bezel);
      // tapered needle with a short tail + centre cap
      const L = d.r * (a0 === A0 ? 0.86 : 0.8), w = Math.max(0.0016, d.r * 0.05);
      const sh = new THREE.Shape(); sh.moveTo(-w, -d.r * 0.18); sh.lineTo(w, -d.r * 0.18); sh.lineTo(w * 0.35, L); sh.lineTo(-w * 0.35, L); sh.closePath();
      const ng = new THREE.ShapeGeometry(sh); ng.translate(0, 0, 0.002);
      const needle = new THREE.Mesh(ng, needleMat); dial.add(needle);
      const capGeo = new THREE.CircleGeometry(d.r * 0.13, 16); capGeo.translate(0, 0, 0.003);
      dial.add(new THREE.Mesh(capGeo, capMat));
      this.group.add(dial);
      this.needles.push({ m: needle, k: d.k, a0, a1, max });
      this.disposables.push(t, faceM, geo, bezelGeo, ng, capGeo);
    }
  }

  update(v: Vehicle, dt = 1 / 60) {
    this.oilT += (Math.min(1, 0.25 + v.rpm / 9000) - this.oilT) * Math.min(1, dt * 3);
    for (const n of this.needles) {
      let f = 0;
      switch (n.k) {
        case 'tach': f = v.rpm / n.max; break;
        case 'speed': f = Math.abs(v.speed) * 3.6 / n.max; break;
        case 'temp': f = 0.5; break;
        case 'fuel': f = 0.72; break;
        case 'boost': f = 0.35 + v.boost * 0.6; break;
        case 'oil': f = this.oilT * 0.85; break;
        case 'volt': f = 0.62; break;
      }
      f = Math.min(1, Math.max(0, f));
      const a = n.a0 + (n.a1 - n.a0) * f; // small dials: S0 lower-left (lo) to S1 upper-left (hi)
      n.m.rotation.z = needleRot(a);
    }
  }

  dispose() { for (const d of this.disposables) d.dispose(); }
}

/** builds the turning part of the steering wheel; +Z faces the driver, angle 0 = driver's right */
export function buildSteeringWheel(id: string): { wheel: THREE.Group; dispose(): void } {
  const st = WHEELS[id] ?? WHEELS.dish;
  const wheel = new THREE.Group(); const disp: { dispose(): void }[] = [];
  const leather = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.55, metalness: 0.05 });
  const suede = new THREE.MeshStandardMaterial({ color: 0x1c1c1f, roughness: 1, metalness: 0 });
  const black = new THREE.MeshStandardMaterial({ color: 0x2b2c31, roughness: 0.45, metalness: 0.2 });
  const thread = new THREE.MeshStandardMaterial({ color: 0x6a6a70, roughness: 0.8 });
  const stitchRed = new THREE.MeshStandardMaterial({ color: 0xb01a22, roughness: 0.7 });
  const alu = new THREE.MeshStandardMaterial({ color: 0xb4b8bf, roughness: 0.28, metalness: 0.95 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, roughness: 0.12, metalness: 1 });
  disp.push(leather, suede, black, alu, chrome, thread, stitchRed);
  const mats = { leather, black, alu };
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(geo, m); wheel.add(o); disp.push(geo); return o; };

  // rim (slightly oval cross-section, fuller at the thumb grips)
  const rimGeo = new THREE.TorusGeometry(st.rimR, st.tube, 12, 64);
  const pos = rimGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ang = Math.atan2(y, x), grip = Math.exp(-((Math.abs(Math.cos(ang)) - 1) ** 2) * 60) * Math.max(0, Math.sin(ang) + 0.6);
    const rr = Math.hypot(x, y), k = 1 + 0.25 * grip;
    const off = (rr - st.rimR) * k; pos.setXYZ(i, Math.cos(ang) * (st.rimR + off), Math.sin(ang) * (st.rimR + off), z * k * 1.15);
  }
  rimGeo.computeVertexNormals();
  add(rimGeo, st.rim === 'suede' ? suede : leather);
  // stitching seam on the inside of the rim (red on sport wheels)
  for (const zs of [1, -1]) {
    const sg = new THREE.TorusGeometry(st.rimR - st.tube * 0.55, 0.0012, 4, 96); sg.translate(0, 0, zs * st.tube * 0.62);
    add(sg, st.marker || st.rim === 'suede' ? stitchRed : thread);
  }
  if (st.marker) { const m = add(new THREE.BoxGeometry(0.014, st.tube * 2.3, st.tube * 2.3), new THREE.MeshStandardMaterial({ color: st.marker, roughness: 0.7 })); m.position.set(0, st.rimR, 0); disp.push(m.material as THREE.Material); }

  // spokes: tapered, sheared from the hub depth out to the rim plane
  const hubR = Math.max(st.pad.w, st.pad.h) * 0.42;
  for (const ang of st.spokes) {
    const len = st.rimR - hubR + st.tube * 0.5;
    const g = new THREE.BoxGeometry(len, 1, st.spokeT, 4, 1, 1);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const u = (p.getX(i) + len / 2) / len;              // 0 at hub, 1 at rim
      const w = st.spokeW[0] + (st.spokeW[1] - st.spokeW[0]) * u;
      p.setXYZ(i, hubR + u * len, p.getY(i) * w, p.getZ(i) + st.hubZ * (1 - u));
    }
    g.rotateZ(ang); g.computeVertexNormals();
    add(g, mats[st.spokeMat]);
    if (st.spokeMat === 'alu' && st.spokeT < 0.008) { // drilled drift-wheel spokes: dark holes
      for (const u of [0.35, 0.65]) { const hg = new THREE.CircleGeometry(st.spokeW[0] * 0.22, 12); const r = hubR + u * len; hg.translate(Math.cos(ang) * r, Math.sin(ang) * r, st.hubZ * (1 - u) + st.spokeT / 2 + 0.0005); add(hg, black); }
    }
    if (st.inserts && Math.abs(Math.sin(ang)) < 0.5) { // brushed inserts on the side spokes
      const ig = new THREE.BoxGeometry(len * 0.6, st.spokeW[1] * 0.55, 0.002); ig.translate(hubR + len * 0.45, 0, st.hubZ * 0.55 + st.spokeT / 2 + 0.001); ig.rotateZ(ang); add(ig, alu);
    }
  }

  // centre pad / horn
  const pd = st.pad; let pad: THREE.BufferGeometry;
  if (pd.shape === 'rect' || pd.shape === 'airbag') pad = new RoundedBoxGeometry(pd.w, pd.h, pd.d, 3, Math.min(pd.h, pd.d) * (pd.shape === 'airbag' ? 0.45 : 0.3));
  else { pad = new THREE.CylinderGeometry(pd.w / 2, pd.w / 2 * 1.04, pd.d, 28); pad.rotateX(Math.PI / 2); if (pd.shape === 'oval') pad.scale(1, pd.h / pd.w, 1); }
  pad.translate(0, pd.shape === 'airbag' ? -0.006 : 0, st.hubZ + pd.d / 2 - 0.008);
  add(pad, pd.shape === 'round' && st.rim === 'suede' ? black : leather);
  const pz = st.hubZ + pd.d - 0.008, py = pd.shape === 'airbag' ? -0.006 : 0;
  if (pd.shape === 'airbag') { // tear seam + horn marks either side
    const seam = new THREE.BoxGeometry(pd.w * 0.7, 0.0018, 0.002); seam.translate(0, py + pd.h * 0.22, pz + 0.0008); add(seam, black);
    for (const sx of [-1, 1]) { const h = new THREE.BoxGeometry(0.012, 0.007, 0.002); h.translate(sx * pd.w * 0.36, py - pd.h * 0.25, pz - 0.004); add(h, alu); }
  } else if (pd.shape === 'rect' || pd.shape === 'oval') { // horn buttons on the side spokes
    for (const sx of [-1, 1]) { const h = new RoundedBoxGeometry(0.03, 0.014, 0.006, 2, 0.003); h.translate(sx * (pd.w / 2 + 0.03), 0, st.hubZ + 0.012); add(h, chrome); }
  } else if (st.rim === 'suede') { // dish wheel: hub bolts ring
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; const b = new THREE.CylinderGeometry(0.0045, 0.0045, 0.006, 8); b.rotateX(Math.PI / 2); b.translate(Math.cos(a) * pd.w * 0.62, Math.sin(a) * pd.w * 0.62, st.hubZ + 0.004); add(b, chrome); }
  }
  const badge = new THREE.CircleGeometry(0.012, 20); badge.translate(0, pd.shape === 'airbag' ? -0.006 : 0, st.hubZ + pd.d - 0.007);
  add(badge, chrome);
  return { wheel, dispose: () => disp.forEach((d) => d.dispose()) };
}

/** rim radius and tube of the car's steering wheel (where the driver's hand grips it) */
export function wheelRim(id: string) { const st = WHEELS[id] ?? WHEELS.dish; return { r: st.rimR, tube: st.tube }; }
