// Visual representation of a car: GLB, paint, rims, wheel animation, lights.
import * as THREE from 'three';
import { loadGLTF } from '../render/assets';
import { settings } from '../settings';
import { preset } from '../render/presets';
import type { CarSpec } from '../sim/specs';
import type { Vehicle, WheelGeom } from '../sim/vehicle';

export interface CarMeta { size: [number, number, number]; wheels: { name: string; center: [number, number, number]; radius: number; width: number }[] }

export const RIM_FINISHES: { id: string; name: string; color: number; metalness: number; roughness: number }[] = [
  { id: 'stock', name: 'Stock', color: 0xffffff, metalness: -1, roughness: -1 },
  { id: 'gunmetal', name: 'Gunmetal', color: 0x3a3d42, metalness: 0.9, roughness: 0.35 },
  { id: 'bronze', name: 'Bronze', color: 0x8a6a2e, metalness: 0.95, roughness: 0.3 },
  { id: 'white', name: 'Gloss White', color: 0xf2f2f2, metalness: 0.2, roughness: 0.25 },
  { id: 'black', name: 'Satin Black', color: 0x111214, metalness: 0.4, roughness: 0.5 },
  { id: 'gold', name: 'Gold', color: 0xc9a23a, metalness: 1, roughness: 0.22 },
  { id: 'chrome', name: 'Chrome', color: 0xffffff, metalness: 1, roughness: 0.06 },
];

const _q = new THREE.Quaternion(), _e = new THREE.Euler();

export class CarView {
  readonly root = new THREE.Group();     // follows the physics body
  readonly body = new THREE.Group();     // body (visual roll/pitch lag)
  readonly wheels: THREE.Object3D[] = [];
  readonly wheelSpin: THREE.Object3D[] = [];
  meta!: CarMeta;
  readonly paintMats: THREE.MeshStandardMaterial[] = [];
  private paintOrig: { map: THREE.Texture | null; color: THREE.Color }[] = [];
  readonly headMats: THREE.MeshStandardMaterial[] = [];
  readonly tailMats: THREE.MeshStandardMaterial[] = [];
  readonly rimMats: THREE.MeshStandardMaterial[] = [];
  private rimOrig: { color: THREE.Color; metalness: number; roughness: number }[] = [];
  headlights: THREE.SpotLight[] = [];
  private tailGlow: THREE.PointLight | null = null;
  private headGlowSprites: THREE.Sprite[] = [];
  private tailGlowSprites: THREE.Sprite[] = [];
  lightsOn = false;
  private headPower = 90;

  constructor(readonly spec: CarSpec) {}

  async load(withLights: boolean) {
    const src = await loadGLTF(this.spec.model);
    const scene = src.clone(true);
    const car = scene.getObjectByName('car') ?? scene;
    this.meta = (car.userData as CarMeta);
    // clone materials so per-car paint doesn't leak between instances
    const matMap = new Map<THREE.Material, THREE.Material>();
    scene.traverse((o: any) => {
      if (!o.isMesh) return;
      const m: THREE.MeshStandardMaterial = o.material;
      if (!matMap.has(m)) {
        let c = m.clone() as THREE.MeshStandardMaterial;
        const role = m.userData.role;
        if (role === 'paint' || role === 'paint2') {
          // upgrade to clear-coated car paint
          const p = new THREE.MeshPhysicalMaterial();
          THREE.MeshStandardMaterial.prototype.copy.call(p, c);
          p.clearcoat = preset(settings().quality).clearcoat ? 1 : 0; p.clearcoatRoughness = 0.06; p.metalness = 0.35; p.roughness = p.clearcoat ? 0.38 : 0.3;
          c = p;
        }
        if (role === 'glass') { c.transparent = true; c.opacity = Math.min(c.opacity, 0.55); c.color.multiplyScalar(0.35); c.roughness = 0.05; c.metalness = 0.2; c.depthWrite = false; }
        // transparent double-sided materials are drawn in two passes by three.js, which flips material.side
        // and forces 2 shader-program re-evaluations per frame each; thin glass looks the same in one pass
        if (c.transparent && c.side === THREE.DoubleSide) c.forceSinglePass = true;
        // a transmissive material (lamp lenses of some models) makes three.js draw the whole opaque scene a
        // second time into a transmission buffer - every frame, for a few square centimetres of glass. The
        // models carry a matching opacity, so plain alpha blending looks the same at a fraction of the cost.
        const ph = c as THREE.MeshPhysicalMaterial;
        if (ph.isMeshPhysicalMaterial && ph.transmission > 0) { ph.transmission = 0; ph.thickness = 0; ph.transparent = true; ph.depthWrite = false; }
        c.userData = { ...m.userData };
        matMap.set(m, c);
      }
      o.material = matMap.get(m);
      o.castShadow = true; o.receiveShadow = true;
    });
    for (const m of matMap.values() as Iterable<THREE.MeshStandardMaterial>) {
      const role = m.userData.role;
      if (role === 'paint') { this.paintMats.push(m); this.paintOrig.push({ map: m.map, color: m.color.clone() }); }
      if (role === 'head') { this.headMats.push(m); m.emissive = new THREE.Color(0xfff3e0); m.emissiveIntensity = 0; }
      if (role === 'tail') { this.tailMats.push(m); m.emissive = new THREE.Color(0xff1a0a); m.emissiveIntensity = 0; }
      if (role === 'rim' || /WHEEL/i.test(m.name)) { this.rimMats.push(m); this.rimOrig.push({ color: m.color.clone(), metalness: m.metalness, roughness: m.roughness }); }
    }
    // wheels: node names wheel_FL etc. Insert a spin pivot under each
    for (const n of ['FL', 'FR', 'RL', 'RR']) {
      const w = car.getObjectByName('wheel_' + n)!;
      const spin = new THREE.Group();
      while (w.children.length) spin.add(w.children[0]);
      if ((w as any).isMesh) {
        // node holds the mesh directly: move it under spin
        const mesh = w as THREE.Mesh;
        const clone = new THREE.Mesh(mesh.geometry, mesh.material); clone.castShadow = true;
        spin.add(clone); (mesh as any).geometry = new THREE.BufferGeometry(); mesh.visible = true;
      }
      w.add(spin);
      alignWheel(spin);
      this.wheels.push(w); this.wheelSpin.push(spin);
      // rim materials on wheels without explicit role: metallic, non-tyre materials
      spin.traverse((o: any) => {
        if (o.isMesh) {
          const m = o.material as THREE.MeshStandardMaterial;
          if (m.userData.role !== 'tyre' && m.metalness > 0.3 && !this.rimMats.includes(m)) { this.rimMats.push(m); this.rimOrig.push({ color: m.color.clone(), metalness: m.metalness, roughness: m.roughness }); }
        }
      });
    }
    const bodyNode = car.getObjectByName('body')!;
    fixBodyMeshes(bodyNode, this.spec.id, this.meta.size[2], [...matMap.values()] as THREE.MeshStandardMaterial[]);
    this.body.add(bodyNode);
    this.root.add(this.body);
    for (const w of this.wheels) this.root.add(w);

    // light sources: glow sprites at head/tail light locations (computed from material bounds)
    const headPts = this.lightAnchors('head'), tailPts = this.lightAnchors('tail');
    const glowTex = glowTexture();
    const mkSprite = (color: number, scale: number) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 })); s.scale.setScalar(scale); return s; };
    for (const p of headPts) { const s = mkSprite(0xfff2dd, 0.48); s.position.copy(p).add(new THREE.Vector3(0, 0, 0.05)); this.body.add(s); this.headGlowSprites.push(s); }
    for (const p of tailPts) { const s = mkSprite(0xff2a12, 0.55); s.position.copy(p).add(new THREE.Vector3(0, 0, -0.05)); this.body.add(s); this.tailGlowSprites.push(s); }
    if (withLights) {
      const fz = this.meta.size[2] / 2;
      // every real light is evaluated for every pixel of the world: the lite tiers use one wider headlight
      // beam instead of two and no tail light source
      const lite = preset(settings().quality).worldDetail === 0;
      this.headPower = lite ? 150 : 90;
      for (const sx of lite ? [0] : [0.55, -0.55]) {
        const sl = new THREE.SpotLight(0xfff1dc, 0, 70, lite ? 0.5 : 0.42, 0.55, 1.6);
        const hp = sx === 0 ? new THREE.Vector3(0, headPts[0]?.y ?? 0.65, headPts[0]?.z ?? fz) : headPts.find((p) => Math.sign(p.x) === Math.sign(sx)) ?? new THREE.Vector3(sx, 0.65, fz);
        sl.position.copy(hp);
        sl.target.position.set(sx * 1.4, -0.4, fz + 20);
        this.body.add(sl, sl.target);
        this.headlights.push(sl);
      }
      if (!lite) {
        this.tailGlow = new THREE.PointLight(0xff1a0a, 0, 6, 2);
        this.tailGlow.position.set(0, 0.6, -this.meta.size[2] / 2 - 0.3);
        this.body.add(this.tailGlow);
      }
    }
    this.setLights(false, 0);
    // blob shadow: a soft dark patch on the ground under the car, shown when no shadow map is drawn
    // (the "perf" tier, or the performance governor dropped the shadow pass)
    const [bw, , bl] = this.meta.size;
    const bg = new THREE.PlaneGeometry(bw * 1.5, bl * 1.26); bg.rotateX(-Math.PI / 2);
    this.blob = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x000000, transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 }));
    this.blob.position.y = this.groundY() + 0.03; this.blob.renderOrder = 1; this.blob.visible = false;
    this.blob.castShadow = false; this.blob.receiveShadow = false;
    this.root.add(this.blob);
  }
  blob!: THREE.Mesh;
  /** ground height in the car's frame with the suspension at rest */
  private groundY() { let y = 0; for (const w of this.meta.wheels) y += w.center[1] - w.radius; return y / Math.max(1, this.meta.wheels.length); }

  /** Approximate light anchor points (one per side) from tagged material geometry. */
  private lightAnchors(role: 'head' | 'tail'): THREE.Vector3[] {
    const left = new THREE.Box3(), right = new THREE.Box3();
    const v = new THREE.Vector3();
    this.body.updateMatrixWorld(true);
    this.body.traverse((o: any) => {
      if (!o.isMesh || o.material.userData.role !== role) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i += 3) { v.fromBufferAttribute(pos, i); (v.x > 0 ? left : right).expandByPoint(v); }
    });
    const out: THREE.Vector3[] = [];
    for (const b of [left, right]) if (!b.isEmpty()) out.push(b.getCenter(new THREE.Vector3()));
    if (!out.length) {
      const [w, h, l] = this.meta.size; const z = role === 'head' ? l / 2 - 0.15 : -l / 2 + 0.1;
      out.push(new THREE.Vector3(w * 0.33, h * 0.5, z), new THREE.Vector3(-w * 0.33, h * 0.5, z));
    }
    return out;
  }

  /** dispose per-instance (cloned) materials; geometry/textures belong to the cached model */
  disposeMaterials() {
    this.root.traverse((o: any) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) m.dispose(); });
    this.blob?.geometry.dispose();
    for (const l of this.headlights) l.dispose();
  }

  wheelGeom(): WheelGeom[] {
    return this.meta.wheels.map((w) => ({ x: w.center[0], y: w.center[1], z: w.center[2], radius: w.radius, width: w.width }));
  }
  get size() { return new THREE.Vector3(...this.meta.size); }

  setPaint(hex: string | null, livery: boolean) {
    this.paintMats.forEach((m, i) => {
      if (livery && this.paintOrig[i].map) { m.map = this.paintOrig[i].map; m.color.set(0xffffff); }
      else { m.map = null; if (hex) m.color.set(hex); else m.color.copy(this.paintOrig[i].color); }
      m.needsUpdate = true;
    });
  }
  get hasLivery() { return this.paintOrig.some((p) => !!p.map); }

  setRims(id: string) {
    const f = RIM_FINISHES.find((r) => r.id === id) ?? RIM_FINISHES[0];
    this.rimMats.forEach((m, i) => {
      if (f.metalness < 0) { m.color.copy(this.rimOrig[i].color); m.metalness = this.rimOrig[i].metalness; m.roughness = this.rimOrig[i].roughness; }
      else { m.color.set(f.color); m.metalness = f.metalness; m.roughness = f.roughness; }
    });
  }

  setLights(on: boolean, brake: number) {
    this.lightsOn = on;
    for (const m of this.headMats) m.emissiveIntensity = on ? 3.5 : 0;
    const tail = (on ? 0.9 : 0) + brake * 3.5;
    for (const m of this.tailMats) m.emissiveIntensity = tail;
    for (const s of this.headGlowSprites) (s.material as THREE.SpriteMaterial).opacity = on ? 0.85 : 0;
    for (const s of this.tailGlowSprites) (s.material as THREE.SpriteMaterial).opacity = Math.min(1, (on ? 0.35 : 0) + brake * 0.8);
    for (const l of this.headlights) l.intensity = on ? this.headPower : 0;
    if (this.tailGlow) this.tailGlow.intensity = tail * 0.25;
  }

  /** Sync visuals from physics. `alpha`-interpolated pose is passed in. */
  sync(v: Vehicle, pos: THREE.Vector3, quat: THREE.Quaternion, dt: number) {
    this.root.position.copy(pos);
    this.root.quaternion.copy(quat);
    let gy = 0;
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i], node = this.wheels[i];
      const g = this.meta.wheels[i];
      // suspension: wheel centre = mount - (rest - compression), relative to modelled centre
      const yOff = w.compression - w.staticComp;
      gy += g.center[1] + yOff - g.radius;
      node.position.set(g.center[0], g.center[1] + yOff, g.center[2]);
      // steer, then a static camber (top of the wheel leans in) - both outside the spin pivot, so the wheel
      // still rolls about its own axle
      const camber = (i < 2 ? CAMBER_FRONT : CAMBER_REAR) * Math.sign(g.center[0]);
      _e.set(0, w.steer, camber, 'YXZ'); _q.setFromEuler(_e);
      node.quaternion.copy(_q);
      this.wheelSpin[i].rotation.x = w.spin;
    }
    // the blob shadow stays on the ground while the body moves on its springs
    if (this.blob.visible) this.blob.position.y = gy / 4 + 0.03;
    void dt;
  }
}

/**
 * Repairs to the source models, done once per (cached) geometry:
 *  - light materials are split front/back at build time by z sign only, so on some models interior trim that
 *    shares the lamp material got tagged as a lamp (the FD's dashboard lit up white at night and pulled the
 *    headlight glow into the cabin). Lamp triangles must sit near the bumpers; the rest become plain trim.
 *  - the Supra's windscreen is baked into its opaque atlas: from the driver's seat it was a black wall.
 *    Those triangles are moved to the car's glass material.
 */
const _splitCache = new WeakMap<THREE.BufferGeometry, Map<string, [THREE.BufferGeometry, THREE.BufferGeometry | null]>>();
export function splitGeometry(geo: THREE.BufferGeometry, key: string, pred: (c: THREE.Vector3, n: THREE.Vector3) => boolean): [THREE.BufferGeometry, THREE.BufferGeometry | null] {
  let m = _splitCache.get(geo); if (!m) { m = new Map(); _splitCache.set(geo, m); }
  const hit = m.get(key); if (hit) return hit;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute; const idx = geo.index;
  const n = idx ? idx.count : pos.count; const keep: number[] = [], moved: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cen = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    const i0 = idx ? idx.getX(t) : t, i1 = idx ? idx.getX(t + 1) : t + 1, i2 = idx ? idx.getX(t + 2) : t + 2;
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    cen.copy(a).add(b).add(c).divideScalar(3);
    nrm.subVectors(b, a).cross(c.sub(a)).normalize();
    (pred(cen, nrm) ? moved : keep).push(i0, i1, i2);
  }
  let res: [THREE.BufferGeometry, THREE.BufferGeometry | null];
  if (!moved.length) res = [geo, null];
  else {
    const mk = (ix: number[]) => { const g = new THREE.BufferGeometry(); for (const [k, v] of Object.entries(geo.attributes)) g.setAttribute(k, v); g.setIndex(ix); g.computeBoundingBox(); g.computeBoundingSphere(); return g; };
    res = [mk(keep), mk(moved)];
  }
  m.set(key, res);
  return res;
}

function fixBodyMeshes(bodyNode: THREE.Object3D, id: string, length: number, mats: THREE.MeshStandardMaterial[]) {
  const meshes: THREE.Mesh[] = []; bodyNode.traverse((o: any) => { if (o.isMesh) meshes.push(o); });
  const inert = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const glass = mats.find((m) => m.userData.role === 'glass');
  const lampZ = length / 2 - 0.9;
  for (const o of meshes) {
    const mat = o.material as THREE.MeshStandardMaterial; const role = mat.userData.role;
    let pred: ((c: THREE.Vector3, n: THREE.Vector3) => boolean) | null = null, to: THREE.Material | null = null, key = '';
    if (role === 'head' || role === 'tail') {
      pred = (c) => Math.abs(c.z) < lampZ; key = 'lamp';
      if (!inert.has(mat)) { const m2 = mat.clone(); m2.userData = { ...mat.userData, role: 'other' }; m2.name = mat.name + '__trim'; inert.set(mat, m2); }
      to = inert.get(mat)!;
    } else if (id === 'jza80' && /opaque/i.test(mat.name) && glass) {
      pred = (c, n) => (Math.abs(c.x) < 0.64 && c.y > 0.88 && c.y < 1.2 && c.z > 0.05 && c.z < 0.78 && Math.abs(n.y) > 0.6) // windscreen
        || (Math.abs(c.x) > 0.55 && Math.abs(n.x) > 0.75 && c.y > 0.93 && c.y < 1.17 && c.z > -1.0 && c.z < 0.5); // door glass
      key = 'screen';
      to = glass;
    }
    if (!pred || !to) continue;
    const [keep, moved] = splitGeometry(o.geometry, key, pred);
    if (!moved) continue;
    o.geometry = keep;
    const extra = new THREE.Mesh(moved, to); extra.name = o.name + '_' + key; extra.castShadow = o.castShadow; extra.receiveShadow = o.receiveShadow;
    extra.position.copy(o.position); extra.quaternion.copy(o.quaternion); extra.scale.copy(o.scale);
    o.parent!.add(extra);
  }
}

const CAMBER_FRONT = 2.5 * Math.PI / 180, CAMBER_REAR = 1.2 * Math.PI / 180;

/**
 * Some models have their wheels baked turned or tilted (S13 fronts 25 deg of steer, Z33 fronts 15 deg, S180
 * 3 deg toe on all four). Spun about the X axis such a wheel wobbles around instead of rolling. Find the real
 * axle (the direction the tyre disc is thinnest in) and re-orient + re-centre the mesh so it lines up with X.
 */
function alignWheel(spin: THREE.Object3D) {
  spin.updateMatrixWorld(true);
  const inv = spin.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = new THREE.Vector3();
  const pts: THREE.Vector3[] = [];
  spin.traverse((o: any) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const pa = o.geometry.attributes.position as THREE.BufferAttribute;
    M.multiplyMatrices(inv, o.matrixWorld);
    const stepN = Math.max(1, Math.floor(pa.count / 4000));
    for (let i = 0; i < pa.count; i += stepN) pts.push(v.fromBufferAttribute(pa, i).applyMatrix4(M).clone());
  });
  if (pts.length < 20) return;
  const c = new THREE.Vector3(); for (const p of pts) c.add(p); c.divideScalar(pts.length);
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) { const d = [p.x - c.x, p.y - c.y, p.z - c.z]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a * 3 + b] += d[a] * d[b]; }
  // smallest-variance direction: power iteration on (trace*I - C)
  const tr = C[0] + C[4] + C[8]; let e = new THREE.Vector3(1, 0.05, 0.05).normalize();
  for (let it = 0; it < 100; it++) {
    const n = new THREE.Vector3(tr * e.x - (C[0] * e.x + C[1] * e.y + C[2] * e.z), tr * e.y - (C[3] * e.x + C[4] * e.y + C[5] * e.z), tr * e.z - (C[6] * e.x + C[7] * e.y + C[8] * e.z));
    e = n.normalize();
  }
  if (e.x < 0) e.negate();
  if (e.x > Math.cos(0.6 * Math.PI / 180)) return; // already straight
  const R = new THREE.Quaternion().setFromUnitVectors(e, new THREE.Vector3(1, 0, 0));
  // re-centre the disc on the axle (y/z) after the rotation
  let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { v.copy(p).applyQuaternion(R); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); }
  const fix = new THREE.Group();
  fix.quaternion.copy(R); fix.position.set(0, -(y0 + y1) / 2, -(z0 + z1) / 2);
  while (spin.children.length) fix.add(spin.children[0]);
  spin.add(fix);
}

let _glow: THREE.Texture | null = null;
let _blob: THREE.Texture | null = null;
/** soft rounded patch (alpha) for the blob shadow, shared by all cars */
function blobTexture() {
  if (_blob) return _blob;
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  // layered rounded rectangles = a soft falloff without canvas filters; fully dark under the body
  for (let i = 0; i < 12; i++) {
    const k = i / 11, ix = 1 + k * 13, iy = 2 + k * 18;
    g.fillStyle = 'rgba(255,255,255,0.2)';
    g.beginPath(); (g as any).roundRect(ix, iy, 64 - ix * 2, 128 - iy * 2, 12); g.fill();
  }
  _blob = new THREE.CanvasTexture(c); _blob.colorSpace = THREE.SRGBColorSpace; return _blob;
}
function glowTexture() {
  if (_glow) return _glow;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  _glow = new THREE.CanvasTexture(c); return _glow;
}
