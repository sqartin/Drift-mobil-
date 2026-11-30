// Pooled tyre smoke / dust: a fixed-size particle buffer rendered as soft billboards.
import * as THREE from 'three';

const VERT = `
attribute float aSize; attribute float aAlpha; attribute float aRot; attribute vec3 aColor;
varying float vAlpha; varying float vRot; varying vec3 vColor;
uniform float uScale;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * uScale / -mvPosition.z;
  vAlpha = aAlpha * smoothstep(1.5, 5.0, -mvPosition.z); vRot = aRot; vColor = aColor;
  #include <fog_vertex>
}`;
const FRAG = `
uniform sampler2D uTex; uniform vec3 uLight;
varying float vAlpha; varying float vRot; varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float s = sin(vRot), co = cos(vRot);
  vec2 uv = vec2(c.x * co - c.y * s, c.x * s + c.y * co) + 0.5;
  vec4 t = texture2D(uTex, uv);
  // squared falloff: faint tails would otherwise show the sprite square once blending is in linear light (post FX)
  float a = t.a * t.a * vAlpha * 1.7;
  if (a < 0.004) discard;
  // lit from above: bottom slightly darker
  vec3 col = vColor * uLight * (0.8 + 0.25 * (1.0 - gl_PointCoord.y));
  gl_FragColor = vec4(col, a);
  #include <fog_fragment>
}`;

function smokeTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  // layered blobs = billowy puff
  for (let i = 0; i < 14; i++) {
    const x = 64 + (Math.random() - 0.5) * 50, y = 64 + (Math.random() - 0.5) * 50, r = 22 + Math.random() * 26;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.32)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // radial falloff mask
  const img = g.getImageData(0, 0, 128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const d = Math.hypot(x - 64, y - 64) / 64; const i = (y * 128 + x) * 4 + 3;
    img.data[i] *= Math.max(0, 1 - d * d);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); return t;
}

export class SmokeSystem {
  readonly points: THREE.Points;
  private n: number;
  private pos: Float32Array; private vel: Float32Array; private life: Float32Array; private maxLife: Float32Array;
  private size: Float32Array; private grow: Float32Array; private alpha: Float32Array; private rot: Float32Array; private rotV: Float32Array; private color: Float32Array;
  private baseAlpha: Float32Array;
  private head = 0;
  private geo: THREE.BufferGeometry;
  readonly material: THREE.ShaderMaterial;

  constructor(max = 420) {
    this.n = max;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max).fill(1);
    this.size = new Float32Array(max); this.grow = new Float32Array(max); this.alpha = new Float32Array(max); this.baseAlpha = new Float32Array(max);
    this.rot = new Float32Array(max); this.rotV = new Float32Array(max); this.color = new Float32Array(max * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aRot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTex: { value: smokeTexture() }, uScale: { value: 600 }, uLight: { value: new THREE.Color(1, 1, 1) } }]),
    });
    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  setViewport(heightPx: number, fovDeg: number) { this.material.uniforms.uScale.value = heightPx / (2 * Math.tan(fovDeg * Math.PI / 360)); }
  setLight(c: THREE.Color) { (this.material.uniforms.uLight.value as THREE.Color).copy(c); }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, alpha: number, r: number, g: number, b: number) {
    this.emitted = true;
    const i = this.head; this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = 0; this.maxLife[i] = life; this.size[i] = size; this.grow[i] = size * 2.4; this.baseAlpha[i] = alpha;
    this.rot[i] = Math.random() * 6.28; this.rotV[i] = (Math.random() - 0.5) * 1.2;
    this.color[i * 3] = r; this.color[i * 3 + 1] = g; this.color[i * 3 + 2] = b;
  }

  private alive = 0;
  update(dt: number) {
    // nothing alive and nothing newly dead: skip simulation and GPU uploads entirely
    if (this.alive === 0 && !this.emitted) return;
    this.emitted = false;
    const drag = Math.exp(-dt * 1.6);
    let alive = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] >= this.maxLife[i]) { this.alpha[i] = 0; continue; }
      alive++;
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      this.vel[i * 3] *= drag; this.vel[i * 3 + 2] *= drag; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag + 0.45 * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] += this.grow[i] * dt / this.maxLife[i];
      this.rot[i] += this.rotV[i] * dt;
      this.alpha[i] = this.baseAlpha[i] * Math.min(1, t * 8) * (1 - t) * (1 - t);
    }
    const wasAlive = this.alive; this.alive = alive;
    if (alive === 0 && wasAlive === 0) return;
    for (let k = 0; k < this.attrs.length; k++) this.attrs[k].needsUpdate = true;
  }
  private emitted = false;
  private get attrs() { return this._attrs ??= ['position', 'aSize', 'aAlpha', 'aRot', 'aColor'].map((n) => this.geo.getAttribute(n) as THREE.BufferAttribute); }
  private _attrs: THREE.BufferAttribute[] | undefined;

  clear() { this.life.fill(1e9); this.alpha.fill(0); this.alive = 0; this.emitted = true; }
}
