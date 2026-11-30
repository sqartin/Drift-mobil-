// Skid marks: a ring buffer of quads per wheel, projected on the ground, fading with age.
import * as THREE from 'three';

function skidTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64);
  const img = g.getImageData(0, 0, 64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const edge = Math.min(x, 63 - x) / 10;
    const groove = 0.75 + 0.25 * Math.sin(x * 1.7);
    const n = 0.65 + Math.random() * 0.35;
    img.data[(y * 64 + x) * 4 + 3] = 255 * Math.min(1, edge) * groove * n;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

interface Trail { lastL: THREE.Vector3; lastR: THREE.Vector3; active: boolean }

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private max: number;
  private pos: Float32Array; private uv: Float32Array; private alpha: Float32Array;
  private head = 0;
  private trails: Trail[] = [];
  private geo: THREE.BufferGeometry;
  private dirty = false;

  constructor(maxQuads = 2400) {
    this.max = maxQuads;
    this.pos = new Float32Array(maxQuads * 4 * 3);
    this.uv = new Float32Array(maxQuads * 4 * 2);
    this.alpha = new Float32Array(maxQuads * 4);
    const idx = new Uint32Array(maxQuads * 6);
    for (let q = 0; q < maxQuads; q++) { const b = q * 4; idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], q * 6); }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    for (let q = 0; q < maxQuads; q++) this.uv.set([0, 0, 1, 0, 0, 1, 1, 1], q * 8); // static: never re-uploaded
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshBasicMaterial({ map: skidTexture(), transparent: true, depthWrite: false, color: 0x050505, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAlpha; varying float vA;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvA = aAlpha;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vA;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vA;');
    };
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    for (let i = 0; i < 4; i++) this.trails.push({ lastL: new THREE.Vector3(), lastR: new THREE.Vector3(), active: false });
  }

  /**
   * Add a segment for wheel `i` at contact point p with lateral axis `side` (unit, horizontal),
   * half-width hw and intensity 0..1. Call each frame; intensity 0 breaks the trail.
   */
  add(i: number, p: THREE.Vector3, side: THREE.Vector3, hw: number, intensity: number, normal: THREE.Vector3) {
    const tr = this.trails[i];
    const lx = p.x + side.x * hw + normal.x * 0.02, ly = p.y + side.y * hw + normal.y * 0.02, lz = p.z + side.z * hw + normal.z * 0.02;
    const rx = p.x - side.x * hw + normal.x * 0.02, ry = p.y - side.y * hw + normal.y * 0.02, rz = p.z - side.z * hw + normal.z * 0.02;
    if (intensity <= 0.02) { tr.active = false; return; }
    if (!tr.active) { tr.lastL.set(lx, ly, lz); tr.lastR.set(rx, ry, rz); tr.active = true; return; }
    const dx = lx - tr.lastL.x, dz = lz - tr.lastL.z;
    if (dx * dx + dz * dz < 0.09) return; // segment every ~30 cm
    const q = this.head; this.head = (this.head + 1) % this.max;
    const b = q * 4;
    const P = this.pos, o = b * 3;
    P[o] = tr.lastL.x; P[o + 1] = tr.lastL.y; P[o + 2] = tr.lastL.z; P[o + 3] = tr.lastR.x; P[o + 4] = tr.lastR.y; P[o + 5] = tr.lastR.z;
    P[o + 6] = lx; P[o + 7] = ly; P[o + 8] = lz; P[o + 9] = rx; P[o + 10] = ry; P[o + 11] = rz;
    if (this.minQ < 0 || q < this.minQ) this.minQ = q;
    if (q > this.maxQ) this.maxQ = q;
    const a = Math.min(0.85, intensity);
    this.alpha[b] = this.alpha[b + 1] = this.alpha[b + 2] = this.alpha[b + 3] = a;
    tr.lastL.set(lx, ly, lz); tr.lastR.set(rx, ry, rz);
    this.dirty = true;
  }

  break() { for (const t of this.trails) t.active = false; }

  private minQ = -1; private maxQ = -1; private fullUpload = false;
  /** uploads only the quads written since the last frame (partial bufferSubData) */
  update() {
    if (!this.dirty) return;
    this.dirty = false;
    const pa = this.geo.getAttribute('position') as THREE.BufferAttribute, aa = this.geo.getAttribute('aAlpha') as THREE.BufferAttribute;
    pa.clearUpdateRanges(); aa.clearUpdateRanges();
    if (!this.fullUpload && this.minQ >= 0) {
      const n = this.maxQ - this.minQ + 1;
      pa.addUpdateRange(this.minQ * 12, n * 12); aa.addUpdateRange(this.minQ * 4, n * 4);
    }
    pa.needsUpdate = true; aa.needsUpdate = true;
    this.minQ = -1; this.maxQ = -1; this.fullUpload = false;
  }

  clear() { this.alpha.fill(0); this.pos.fill(0); this.dirty = true; this.fullUpload = true; this.break(); this.update(); }
}
