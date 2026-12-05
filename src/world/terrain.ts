// Heightfield terrain shaped around a road, with slope-based grass/rock blending.
import * as THREE from 'three';
import { Track, Surface } from './track';
import { StationIndex } from './road';
import type { PBRSet } from '../render/assets';

export interface TerrainOpts {
  center: THREE.Vector2;
  size: number;            // square edge (m)
  res: number;             // vertices per edge
  height: (x: number, z: number) => number; // natural terrain
  index?: StationIndex;    // road to carve
  roadHalf?: number;       // flattened half width (road + shoulder)
  blend?: number;          // blend distance from road edge
  drop?: number;           // terrain sits this far below road at the edge
  roadCamber?: number;     // max bank of the road surface (rad, same as the road builder's camber)
  grass: PBRSet; rock: PBRSet;
  grassTint?: number; rockTint?: number;
  collide?: boolean;
  lite?: boolean;          // cheap shader of the low graphics tiers (3 texture fetches instead of 7, no normal maps)
}

export function terrainMaterial(grass: PBRSet, rock: PBRSet, grassTint = 0xffffff, rockTint = 0xffffff, lite = false) {
  const mat = new THREE.MeshStandardMaterial({ map: grass.map, normalMap: lite ? null : grass.normalMap, roughness: 1, color: grassTint });
  mat.userData.keepMaps = true; // the shader below references its maps by name
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.rockMap = { value: rock.map };
    if (!lite) sh.uniforms.rockNormal = { value: rock.normalMap };
    sh.uniforms.rockTint = { value: new THREE.Color(rockTint) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos; varying vec3 vWNrm; uniform sampler2D rockMap; uniform sampler2D rockNormal; uniform vec3 rockTint;
float tHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(tHash(i),tHash(i+vec2(1,0)),f.x), mix(tHash(i+vec2(0,1)),tHash(i+vec2(1,1)),f.x), f.y); }
float rockW;`)
      .replace('#include <map_fragment>', lite ? `
  // lite: one grass fetch, one noise octave, rock from the two side projections only (it shows on steep faces)
  vec4 gcol = texture2D(map, vWPos.xz / 4.0);
  float macro = tNoise(vWPos.xz * 0.03);
  gcol.rgb *= mix(vec3(0.75, 0.82, 0.62), vec3(1.08, 1.0, 0.86), macro);
  vec3 n = normalize(vWNrm);
  float bx = abs(n.x) / max(abs(n.x) + abs(n.z), 1e-3);
  vec4 rcol = mix(texture2D(rockMap, vWPos.xy / 6.0), texture2D(rockMap, vWPos.zy / 6.0), bx);
  rcol.rgb *= rockTint;
  rockW = smoothstep(0.72, 0.55, n.y + (macro - 0.5) * 0.2);
  diffuseColor *= mix(gcol, rcol, rockW);
` : `
  vec2 guv = vWPos.xz / 4.0;
  vec4 gcol = texture2D(map, guv) * 0.6 + texture2D(map, guv * 0.23) * 0.4;
  float macro = tNoise(vWPos.xz * 0.02) * 0.6 + tNoise(vWPos.xz * 0.07) * 0.4;
  gcol.rgb *= mix(vec3(0.75, 0.82, 0.62), vec3(1.08, 1.0, 0.86), macro);
  // triplanar-ish rock on steep faces
  vec3 n = normalize(vWNrm);
  vec3 bw = pow(abs(n), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
  vec4 rcol = texture2D(rockMap, vWPos.zy / 6.0) * bw.x + texture2D(rockMap, vWPos.xz / 6.0) * bw.y + texture2D(rockMap, vWPos.xy / 6.0) * bw.z;
  rcol.rgb *= rockTint;
  rockW = smoothstep(0.72, 0.55, n.y + (macro - 0.5) * 0.2);
  diffuseColor *= mix(gcol, rcol, rockW);
`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(1.0, 0.85, rockW);');
    if (!lite) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `
  {
    vec3 gn = texture2D(normalMap, vWPos.xz / 4.0).xyz * 2.0 - 1.0;
    vec3 rn = texture2D(rockNormal, vWPos.xz / 6.0).xyz * 2.0 - 1.0;
    vec3 tn = normalize(mix(gn * vec3(0.7, 0.7, 1.0), rn, rockW));
    // perturb geometric normal in view space (cheap, no tangents)
    vec3 t = normalize(cross(normal, vec3(0.0, 0.0, 1.0)) + 1e-4);
    vec3 b = cross(normal, t);
    normal = normalize(t * tn.x + b * tn.y + normal * tn.z);
  }
`);
  };
  mat.customProgramCacheKey = () => (lite ? 'terrain-lite' : 'terrain');
  return mat;
}

export function buildTerrain(track: Track, o: TerrainOpts) {
  const n = o.res, size = o.size, step = size / (n - 1);
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const roadHalf = o.roadHalf ?? 6, blend = o.blend ?? 22, drop = o.drop ?? 0.35;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = o.center.x - size / 2 + i * step, z = o.center.y - size / 2 + j * step;
    let h = o.height(x, z);
    if (o.index) {
      const near = o.index.nearest(x, z, 3);
      if (near.i >= 0) {
        const st = o.index.st[near.i];
        const ry = st.p.y - drop;
        const d = Math.abs(near.lat);
        // embankment: blend from road height to natural terrain
        const t = THREE.MathUtils.smoothstep(d, roadHalf, roadHalf + blend);
        // cut slopes are steeper than fills: if terrain is above road, blend faster
        const tt = h > ry ? Math.min(1, t * 1.6) : t;
        h = ry + (h - ry) * tt;
        // keep every vertex whose cells can reach the road band below the road: terrain triangles are large
        // (10-20 m), and a cut-slope vertex just outside the band would make its triangle rise across the
        // shoulder / road edge
        if (d < roadHalf + step * 2) {
          // a terrain triangle is 10-20 m wide: where the road dips (a sag) between its vertices, a vertex
          // that is just under the road at its own station still lifts the flat triangle above the asphalt
          // further along (grass showing through the road). Keep it under the LOWEST road point it can reach.
          const st = o.index.st, N = st.length, cam = o.roadCamber ?? 0, reach = step * 2 + roadHalf, K = Math.ceil(reach / 1.5) + 2;
          let lo = st[near.i].p.y;
          for (let k = -K; k <= K; k++) {
            const q = st[(near.i + k + N) % N].p;
            if (Math.hypot(q.x - x, q.z - z) >= reach) continue;
            // banked corners: the road surface on this vertex's side of the centre line (the low side of a
            // banked corner is below the centre line point)
            const sq = st[(near.i + k + N) % N], bank = cam ? Math.max(-cam, Math.min(cam, sq.k * 25 * cam)) : 0;
            const lat = Math.max(-roadHalf, Math.min(roadHalf, (x - q.x) * sq.l.x + (z - q.z) * sq.l.z));
            const y = q.y + Math.sin(bank) * lat - Math.abs(Math.sin(bank)) * 1.5;
            if (y < lo) lo = y;
          }
          h = Math.min(h, ry - 0.05, lo - drop - 0.05);
        }
      }
    }
    const k = j * n + i;
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
    uv[k * 2] = x / 8; uv[k * 2 + 1] = z / 8;
  }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, terrainMaterial(o.grass, o.rock, o.grassTint, o.rockTint, !!o.lite));
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  track.group.add(mesh);
  if (o.collide !== false) track.addGround(g, 0.6, Surface.Grass);
  return { mesh, sample: (x: number, z: number) => sampleGrid(pos, n, o.center, size, x, z) };
}

function sampleGrid(pos: Float32Array, n: number, c: THREE.Vector2, size: number, x: number, z: number) {
  const step = size / (n - 1);
  const fx = (x - (c.x - size / 2)) / step, fz = (z - (c.y - size / 2)) / step;
  const i = Math.max(0, Math.min(n - 2, Math.floor(fx))), j = Math.max(0, Math.min(n - 2, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - i)), tz = Math.min(1, Math.max(0, fz - j));
  const h = (ii: number, jj: number) => pos[(jj * n + ii) * 3 + 1];
  return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - tz) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * tz;
}

/** Simple value-noise fBm for terrain shapes. */
export function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const grad = (h: number, x: number, y: number) => { const u = (h & 1) ? x : -x, v = (h & 2) ? y : -y; return (h & 4) ? u + v * 0.5 : u * 0.5 + v; };
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const noise2 = (x: number, y: number) => {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
    x -= Math.floor(x); y -= Math.floor(y);
    const u = fade(x), v = fade(y);
    const a = perm[X] + Y, b = perm[X + 1] + Y;
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(grad(perm[a], x, y), grad(perm[b], x - 1, y), u),
      THREE.MathUtils.lerp(grad(perm[a + 1], x, y - 1), grad(perm[b + 1], x - 1, y - 1), u), v);
  };
  const fbm = (x: number, y: number, oct = 5) => { let a = 0, f = 1, amp = 1, sum = 0; for (let i = 0; i < oct; i++) { a += noise2(x * f, y * f) * amp; sum += amp; f *= 2.03; amp *= 0.5; } return a / sum; };
  return { noise2, fbm, rnd };
}
