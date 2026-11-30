// Racing line "aim": animated chevron ribbon on the road ahead, coloured by whether the current speed is
// safe for the upcoming corners (green = fine, yellow = fast, red = brake now).
import * as THREE from 'three';

const N = 46; // points ahead (path points are ~2 m apart -> ~90 m)

export class RacingLine {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(N * 2 * 3);
  private col = new Float32Array(N * 2 * 4);
  private uv = new Float32Array(N * 2 * 2);
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;

  constructor() {
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geo.setIndex(idx);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute vec4 color; varying vec4 vC; varying vec2 vUv;
        void main() { vC = color; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; varying vec4 vC; varying vec2 vUv;
        void main() {
          // chevrons pointing forward: stripes offset by distance from the centre line
          float across = abs(vUv.y - 0.5) * 2.0;
          float k = fract(vUv.x / 2.6 - across * 0.35 - uTime * 1.4);
          float chev = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.42, 0.5, k));
          float edge = 1.0 - smoothstep(0.75, 1.0, across);
          float a = vC.a * (0.45 + 0.55 * chev) * edge;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC.rgb, a);
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  /**
   * path: road centre line, start: nearest index, allowed(i): max speed (m/s) at path point i given braking
   * distance, spd: current speed.
   */
  update(path: THREE.Vector3[], start: number, spd: number, allowed: (i: number, dist: number) => number, time: number) {
    const n = path.length;
    let dist = 0;
    for (let k = 0; k < N; k++) {
      const i = (start + 4 + k) % n, p = path[i], q = path[(i + 1) % n];
      if (k > 0) dist += p.distanceTo(path[(i - 1 + n) % n]);
      const tx = q.x - p.x, tz = q.z - p.z, L = Math.hypot(tx, tz) || 1;
      const lx = tz / L * 0.55, lz = -tx / L * 0.55; // half width 0.55 m
      const o = k * 6;
      this.pos[o] = p.x + lx; this.pos[o + 1] = p.y + 0.07; this.pos[o + 2] = p.z + lz;
      this.pos[o + 3] = p.x - lx; this.pos[o + 4] = p.y + 0.07; this.pos[o + 5] = p.z - lz;
      const over = spd - allowed(i, dist);
      // green -> yellow -> red
      const t = Math.max(0, Math.min(1, over / 6 + 0.5));
      const r = t < 0.5 ? t * 2 : 1, g = t < 0.5 ? 1 : 1 - (t - 0.5) * 1.6, b = 0.15;
      const fade = Math.min(1, k / 2) * (1 - k / N);
      for (const c of [0, 4]) { const ci = k * 8 + c; this.col[ci] = r; this.col[ci + 1] = g; this.col[ci + 2] = b; this.col[ci + 3] = fade; }
      const u = k * 4; this.uv[u] = dist; this.uv[u + 1] = 0; this.uv[u + 2] = dist; this.uv[u + 3] = 1;
    }
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('uv') as THREE.BufferAttribute).needsUpdate = true;
    this.mat.uniforms.uTime.value = time;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
