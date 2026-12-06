// Spline road construction: stations, road ribbon with shader markings, shoulders,
// guardrails / concrete walls (visual + collision).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Track, Surface } from './track';
import type { PBRSet } from '../render/assets';

export interface Station {
  p: THREE.Vector3;   // centre line point
  t: THREE.Vector3;   // unit tangent (3D)
  l: THREE.Vector3;   // unit left vector (horizontal)
  s: number;          // arc length
  k: number;          // signed curvature (1/m, + = left turn)
}

export type SideType = 'rail' | 'wall' | 'cliff' | 'open' | 'none';

export interface RoadOpts {
  width: number;
  closed: boolean;
  shoulder: number;      // gravel shoulder width each side
  step: number;          // station spacing (m)
  sides?: (s: number, side: 'left' | 'right', st: Station) => SideType;
  marking: 'touge' | 'highway' | 'none';
  camber?: number;       // max bank angle (rad) into corners
  surface?: Surface;     // what the tyres feel (default asphalt); gravel = rally stage
  grip?: number;         // surface grip multiplier (default 1)
}

export function sampleSpline(points: THREE.Vector3[], closed: boolean, step: number): Station[] {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal', 0.5);
  const len = curve.getLength();
  const n = Math.max(8, Math.round(len / step));
  const out: Station[] = [];
  for (let i = 0; i <= (closed ? n - 1 : n); i++) {
    const u = i / n;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    const l = new THREE.Vector3(t.z, 0, -t.x).normalize().negate(); // left of tangent (Y up)
    // left = up x tangent
    l.set(t.z, 0, -t.x).normalize();
    out.push({ p, t, l, s: u * len, k: 0 });
  }
  // curvature from heading change
  for (let i = 0; i < out.length; i++) {
    const a = out[(i - 1 + out.length) % out.length], b = out[(i + 1) % out.length];
    if (!closed && (i === 0 || i === out.length - 1)) continue;
    const h1 = Math.atan2(a.t.x, a.t.z), h2 = Math.atan2(b.t.x, b.t.z);
    let dh = h2 - h1; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    out[i].k = dh / (step * 2);
  }
  return out;
}

/** Smooth station heights with a moving average (limits grade changes). */
export function smoothHeights(st: Station[], radius: number, closed: boolean, passes = 3) {
  for (let p = 0; p < passes; p++) {
    const ys = st.map((s) => s.p.y);
    for (let i = 0; i < st.length; i++) {
      let sum = 0, cnt = 0;
      for (let j = -radius; j <= radius; j++) {
        let k = i + j;
        if (closed) k = (k + st.length) % st.length; else if (k < 0 || k >= st.length) continue;
        sum += ys[k]; cnt++;
      }
      st[i].p.y = sum / cnt;
    }
  }
  // recompute 3D tangents
  for (let i = 0; i < st.length; i++) {
    const a = st[Math.max(0, i - 1)], b = st[Math.min(st.length - 1, i + 1)];
    const ia = closed ? st[(i - 1 + st.length) % st.length] : a, ib = closed ? st[(i + 1) % st.length] : b;
    st[i].t.subVectors(ib.p, ia.p).normalize();
  }
}

/** Road surface material: PBR asphalt + procedural lane markings and tyre wear (shader). */
export function makeRoadMaterial(pbr: PBRSet, width: number, marking: RoadOpts['marking'], night: boolean) {
  const mat = new THREE.MeshStandardMaterial({
    map: pbr.map, normalMap: pbr.normalMap, roughnessMap: pbr.roughnessMap, aoMap: pbr.aoMap,
    roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.8, 0.8), color: night ? 0x9a9a9a : 0xb8b8b8,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uHalfW = { value: width / 2 };
    sh.uniforms.uMark = { value: marking === 'touge' ? 1 : marking === 'highway' ? 2 : 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 roadCoord;\nvarying vec2 vRoad;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRoad = roadCoord;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vRoad; uniform float uHalfW; uniform float uMark;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),f.x), f.y); }
float lineMask(float x, float c, float w){ float d = abs(x - c); float aa = fwidth(x) * 1.2; return 1. - smoothstep(w*0.5 - aa, w*0.5 + aa, d); }
`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{
  float lat = vRoad.x, s = vRoad.y;
  // tyre-polished wheel tracks + random patching
  float tracks = 0.0;
  for (int i = -1; i <= 1; i += 2) { float c = float(i) * uHalfW * 0.5; tracks += exp(-pow((abs(lat - c) - 0.75) / 0.35, 2.)); }
  float patchN = smoothstep(0.62, 0.7, vnoise(vec2(lat * 0.15, s * 0.02)));
  float grime = vnoise(vec2(lat * 1.3, s * 0.35)) * 0.5 + vnoise(vec2(lat * 4.0, s * 1.5)) * 0.25;
  diffuseColor.rgb *= 1.0 - tracks * 0.09 - patchN * 0.18 + (grime - 0.4) * 0.12;
  float m = 0.0; vec3 mc = vec3(0.92);
  if (uMark > 0.5) {
    float edge = lineMask(abs(lat), uHalfW - 0.25, 0.15);
    m = max(m, edge);
    if (uMark < 1.5) {
      // Japanese mountain road: solid orange centre line (no overtaking)
      float ctr = lineMask(lat, 0.0, 0.15);
      if (ctr > 0.0) { mc = mix(mc, vec3(0.95, 0.55, 0.08), ctr); }
      m = max(m, ctr);
    } else {
      float dash = step(0.5, fract(s / 10.0));
      m = max(m, lineMask(lat, 0.0, 0.12) * dash);
    }
    // worn paint
    m *= smoothstep(0.15, 0.55, vnoise(vec2(lat * 6.0, s * 0.9)) * 0.6 + vnoise(vec2(s * 0.05, lat)) * 0.6);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, mc, m * 0.85);
  vMarkRough = m;
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.55, vMarkRough);')
      .replace('void main() {', 'float vMarkRough = 0.0;\nvoid main() {');
  };
  mat.customProgramCacheKey = () => 'road-' + marking;
  return mat;
}

/** Ribbon between lateral offsets [a,b] following stations. Returns world-space geometry. */
export function ribbon(st: Station[], closed: boolean, a: number, b: number, yA: number, yB: number, cols: number,
  uvScale: number, opts: { camber?: number; roadCoord?: boolean; lift?: (s: Station, lat: number) => number } = {}) {
  const rows = st.length + (closed ? 1 : 0);
  const pos = new Float32Array(rows * (cols + 1) * 3);
  const uv = new Float32Array(rows * (cols + 1) * 2);
  const rc = opts.roadCoord ? new Float32Array(rows * (cols + 1) * 2) : null;
  const idx: number[] = [];
  let sAcc = 0;
  for (let r = 0; r < rows; r++) {
    const s = st[r % st.length];
    if (r > 0) sAcc += s.p.distanceTo(st[(r - 1) % st.length].p);
    const bank = opts.camber ? Math.max(-opts.camber, Math.min(opts.camber, s.k * 25 * opts.camber)) : 0;
    for (let c = 0; c <= cols; c++) {
      const f = c / cols;
      const lat = a + (b - a) * f;
      const y = yA + (yB - yA) * f + Math.sin(bank) * lat + (opts.lift ? opts.lift(s, lat) : 0);
      const i = r * (cols + 1) + c;
      pos[i * 3] = s.p.x + s.l.x * lat; pos[i * 3 + 1] = s.p.y + y; pos[i * 3 + 2] = s.p.z + s.l.z * lat;
      uv[i * 2] = lat / uvScale; uv[i * 2 + 1] = sAcc / uvScale;
      if (rc) { rc[i * 2] = lat; rc[i * 2 + 1] = sAcc; }
    }
  }
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) {
    const i0 = r * (cols + 1) + c, i1 = i0 + 1, i2 = i0 + cols + 1, i3 = i2 + 1;
    // winding so that normals face +Y when b > a (left of tangent)
    idx.push(i0, i1, i2, i1, i3, i2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (rc) g.setAttribute('roadCoord', new THREE.BufferAttribute(rc, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // ensure up-facing
  const n = g.getAttribute('normal');
  if (n.count && (n.getY(0) < 0)) { g.index!.array.reverse(); g.computeVertexNormals(); }
  return g;
}

/** Extrude a 2D profile (lateral, up) along an offset polyline. Profile points are relative to the offset line. */
export function extrudeAlong(st: Station[], closed: boolean, offset: number, profile: [number, number][], uvScale: number, from = 0, to = st.length - 1, dir = 1) {
  const pts: { x: number; y: number; z: number; lx: number; lz: number; s: number }[] = [];
  let sAcc = 0;
  const last = closed && to === st.length - 1 && from === 0 ? st.length : to;
  for (let i = from; i <= last; i++) {
    const s = st[i % st.length];
    if (pts.length) { const p = pts[pts.length - 1]; sAcc += Math.hypot(s.p.x + s.l.x * offset - p.x, s.p.z + s.l.z * offset - p.z); }
    pts.push({ x: s.p.x + s.l.x * offset, y: s.p.y, z: s.p.z + s.l.z * offset, lx: s.l.x * dir, lz: s.l.z * dir, s: sAcc });
  }
  const np = profile.length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  // cumulative profile length for v coordinate
  const pl = [0]; for (let j = 1; j < np; j++) pl.push(pl[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]));
  for (const p of pts) for (let j = 0; j < np; j++) {
    const [lat, up] = profile[j];
    pos.push(p.x + p.lx * lat, p.y + up, p.z + p.lz * lat);
    uv.push(p.s / uvScale, pl[j] / uvScale);
  }
  for (let r = 0; r < pts.length - 1; r++) for (let j = 0; j < np - 1; j++) {
    const i0 = r * np + j, i1 = i0 + 1, i2 = i0 + np, i3 = i2 + 1;
    idx.push(i0, i2, i1, i1, i2, i3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export interface RoadBuild { stations: Station[]; road: THREE.Mesh; collision: THREE.BufferGeometry }

interface SideRun { side: 'left' | 'right'; type: SideType; from: number; to: number }

function sideRuns(st: Station[], opts: RoadOpts): SideRun[] {
  const runs: SideRun[] = [];
  for (const side of ['left', 'right'] as const) {
    let cur: SideRun | null = null;
    for (let i = 0; i < st.length; i++) {
      const t = opts.sides ? opts.sides(st[i].s, side, st[i]) : 'rail';
      if (!cur || cur.type !== t) { if (cur) { cur.to = i; runs.push(cur); } cur = { side, type: t, from: i, to: i }; }
    }
    if (cur) { cur.to = st.length - 1; runs.push(cur); }
  }
  return runs;
}

export interface RoadMaterials {
  asphalt: PBRSet; gravel: PBRSet; concrete: PBRSet;
  railMat: THREE.Material; postMat: THREE.Material; reflectorMat: THREE.Material;
}

/** Build the road and its sides into `track`. */
export function buildRoad(track: Track, st: Station[], opts: RoadOpts, mats: RoadMaterials, night: boolean): RoadBuild {
  const W = opts.width, hw = W / 2;
  // flat across the width (banked by the camber only): no crown dip at the edges for tyres to catch on
  const roadGeo = ribbon(st, opts.closed, -hw, hw, 0, 0, 6, 5, { camber: opts.camber, roadCoord: true });
  const roadMat = makeRoadMaterial(mats.asphalt, W, opts.marking, night);
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.receiveShadow = true;
  road.name = 'road';
  track.group.add(road);
  track.addGround(roadGeo, opts.grip ?? 1.0, opts.surface ?? Surface.Asphalt);

  // paved shoulders, flush with the road and running on under the guardrail (+1.2 m), so the edge of the
  // road is a continuous flat surface up to the barrier - no step or trench for the wheels to drop into.
  // Only the last 0.4 m (beyond the rail line) eases 4 cm down to meet the terrain.
  const sh = opts.shoulder;
  if (sh > 0) {
    const gm = new THREE.MeshStandardMaterial({ map: mats.asphalt.map, normalMap: mats.asphalt.normalMap, roughnessMap: mats.asphalt.roughnessMap, color: 0xb4b0aa });
    const camber = opts.camber;
    const out = hw + sh + 1.2;
    const left = ribbon(st, opts.closed, hw - 0.02, out - 0.4, -0.004, -0.004, 1, 3, { camber });
    const leftEdge = ribbon(st, opts.closed, out - 0.4, out, -0.004, -0.04, 1, 3, { camber });
    const right = ribbon(st, opts.closed, -out + 0.4, -hw + 0.02, -0.004, -0.004, 1, 3, { camber });
    const rightEdge = ribbon(st, opts.closed, -out, -out + 0.4, -0.04, -0.004, 1, 3, { camber });
    const g = mergeGeometries([left, leftEdge, right, rightEdge])!;
    const m = new THREE.Mesh(g, gm); m.receiveShadow = true; track.group.add(m);
    track.addGround(g, opts.grip ?? 1.0, opts.surface ?? Surface.Asphalt);
  }

  // sides
  const railOff = hw + sh + 0.35;
  const posts: THREE.Matrix4[] = [], refl: THREE.Matrix4[] = [];
  const railGeos: THREE.BufferGeometry[] = [], wallGeos: THREE.BufferGeometry[] = [];
  // Japanese W-beam guardrail profile (lateral outward, up)
  const W_PROFILE: [number, number][] = [[0.02, 0.48], [0.0, 0.53], [0.05, 0.6], [0.0, 0.67], [0.0, 0.73], [0.05, 0.8], [0.0, 0.87], [0.02, 0.9]];
  for (const run of sideRuns(st, opts)) {
    if (run.to - run.from < 1) continue;
    const sgn = run.side === 'left' ? 1 : -1;
    const off = sgn * railOff;
    if (run.type === 'rail') {
      const prof = W_PROFILE.map(([l, u]) => [sgn * l, u] as [number, number]);
      railGeos.push(extrudeAlong(st, opts.closed, off, sgn > 0 ? prof : prof.slice().reverse(), 1, run.from, run.to));
      let acc = 0;
      for (let i = run.from; i <= run.to; i++) {
        const s = st[i];
        if (i > run.from) acc += s.p.distanceTo(st[i - 1].p);
        if (i === run.from || acc >= 4) {
          acc = 0;
          const m = new THREE.Matrix4().compose(new THREE.Vector3(s.p.x + s.l.x * (off + sgn * 0.12), s.p.y + 0.0, s.p.z + s.l.z * (off + sgn * 0.12)), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(s.t.x, s.t.z)), new THREE.Vector3(1, 1, 1));
          posts.push(m);
          if (posts.length % 2 === 0) refl.push(new THREE.Matrix4().compose(new THREE.Vector3(s.p.x + s.l.x * (off - sgn * 0.04), s.p.y + 0.95, s.p.z + s.l.z * (off - sgn * 0.04)), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(s.t.x, s.t.z) + (sgn > 0 ? -Math.PI / 2 : Math.PI / 2)), new THREE.Vector3(1, 1, 1)));
        }
      }
    } else if (run.type === 'wall') {
      // concrete retaining wall 1.1 m, slight batter
      const prof: [number, number][] = [[0, -0.2], [0, 1.1], [0.35, 1.15], [0.45, -0.2]].map(([l, u]) => [sgn * l, u] as [number, number]);
      wallGeos.push(extrudeAlong(st, opts.closed, off - sgn * 0.2, sgn > 0 ? prof : prof.slice().reverse(), 3, run.from, run.to));
    }
    if (run.type !== 'open' && run.type !== 'none') {
      // collision: free side faces the road
      const cOff = run.type === 'rail' ? off - sgn * 0.05 : run.type === 'wall' ? off - sgn * 0.2 : off + sgn * 0.5;
      const last = opts.closed && run.to === st.length - 1 ? st.length : run.to;
      for (let i = run.from; i < last; i++) {
        const a = st[i], b = st[(i + 1) % st.length];
        const ax = a.p.x + a.l.x * cOff, az = a.p.z + a.l.z * cOff, bx = b.p.x + b.l.x * cOff, bz = b.p.z + b.l.z * cOff;
        // Track.addWall keeps the free side on the RIGHT of a->b. Left rail: road is to the right of the
        // travel direction -> a->b. Right rail: road is to the left -> b->a.
        // visual height ~1.2 m (rails and retaining walls): a chase camera above them is not occluded
        if (sgn > 0) track.addWall(ax, az, bx, bz, 2.5, 1e9, 1.15); else track.addWall(bx, bz, ax, az, 2.5, 1e9, 1.15);
      }
    }
  }
  if (railGeos.length) {
    const g = mergeGeometries(railGeos)!;
    const m = new THREE.Mesh(g, mats.railMat); m.castShadow = true; m.receiveShadow = true; track.group.add(m);
  }
  if (wallGeos.length) {
    const g = mergeGeometries(wallGeos)!;
    const cm = new THREE.MeshStandardMaterial({ map: mats.concrete.map, normalMap: mats.concrete.normalMap, roughnessMap: mats.concrete.roughnessMap, color: 0xc9c4bb });
    const m = new THREE.Mesh(g, cm); m.castShadow = true; m.receiveShadow = true; track.group.add(m);
  }
  if (posts.length) {
    const pg = new THREE.BoxGeometry(0.1, 1.0, 0.1); pg.translate(0, 0.42, 0);
    const im = new THREE.InstancedMesh(pg, mats.postMat, posts.length);
    posts.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = true; im.computeBoundingSphere();
    track.group.add(im);
  }
  if (refl.length) {
    const rg = new THREE.PlaneGeometry(0.09, 0.09);
    const im = new THREE.InstancedMesh(rg, mats.reflectorMat, refl.length);
    refl.forEach((m, i) => im.setMatrixAt(i, m)); im.computeBoundingSphere();
    track.group.add(im);
  }
  track.path = st.map((s) => s.p.clone());
  track.roadHalfWidth = hw + opts.shoulder;
  // respawn points every ~25 m
  let acc = 1e9;
  for (let i = 0; i < st.length; i++) {
    acc += i > 0 ? st[i].p.distanceTo(st[i - 1].p) : 0;
    if (acc > 25) { acc = 0; track.respawns.push({ pos: st[i].p.clone().add(new THREE.Vector3(0, 0.4, 0)), heading: Math.atan2(st[i].t.x, st[i].t.z) }); }
  }
  return { stations: st, road, collision: roadGeo };
}

/** Roadside slope: a strip of ground from the edge of the paved shoulder down (or up) to the terrain, drawn with
 *  the terrain's own material and collided as grass. The terrain is made of 10-20 m triangles and can only get
 *  so close to a bending, climbing road; without this a car that left the road met a step of up to a metre at
 *  the edge - above the wheels' reach, so it drove in under the road instead of back onto it. The slope is at
 *  most about 1 in 3, at least 1.2 m wide, never reaches past the middle of a tight corner or onto another part
 *  of the course (hairpins), and its outer edge sinks a few centimetres into the terrain. */
export function buildRoadside(track: Track, st: Station[], o: { closed: boolean; edge: number; camber?: number; ground: (x: number, z: number) => number; material: THREE.Material; index: StationIndex }) {
  const N = st.length, cam = o.camber ?? 0;
  const pos: number[] = [], idx: number[] = [];
  const COLS = 4;
  for (const sg of [1, -1]) {
    // width per station from the height to cover, limited by corners and other road nearby, then smoothed
    const edgeY = (s: Station) => { const bank = cam ? Math.max(-cam, Math.min(cam, s.k * 25 * cam)) : 0; return s.p.y + Math.sin(bank) * sg * o.edge - 0.04; };
    const at = (s: Station, w: number) => ({ x: s.p.x + s.l.x * sg * (o.edge + w), z: s.p.z + s.l.z * sg * (o.edge + w) });
    const own = (i: number, x: number, z: number) => { const q = o.index.nearest(x, z, 2); if (q.i < 0) return true; let d = Math.abs(q.i - i); if (o.closed) d = Math.min(d, N - d); return d < 12; };
    const raw = st.map((s, i) => {
      const p4 = at(s, 3), gap = Math.abs(edgeY(s) - o.ground(p4.x, p4.z));
      let w = Math.min(6, Math.max(1.2, gap * 3 + 0.8));
      // inside of a corner: stay well short of the corner centre
      if (s.k * sg > 0) w = Math.min(w, Math.max(0.6, 0.55 / Math.abs(s.k) - o.edge));
      // never onto another part of the course
      while (w > 0.6) { const p = at(s, w); if (own(i, p.x, p.z)) break; w *= 0.7; }
      return Math.max(0.6, w);
    });
    const ws = raw.map((_, i) => {
      let sum = 0, cnt = 0;
      for (let j = -4; j <= 4; j++) { let k = i + j; if (o.closed) k = (k + N) % N; else if (k < 0 || k >= N) continue; sum += raw[k]; cnt++; }
      return Math.min(raw[i] * 1.5, sum / cnt);
    });
    const base = pos.length / 3;
    const rows = N + (o.closed ? 1 : 0);
    for (let r = 0; r < rows; r++) {
      const i = r % N, s = st[i], y0 = edgeY(s), w = ws[i];
      const pe = at(s, w), y1 = o.ground(pe.x, pe.z) - 0.06;
      for (let c = 0; c <= COLS; c++) {
        const f = c / COLS, lat = sg * (o.edge - 0.05 + (w + 0.05) * f);
        // a gentle S: flat-ish where it leaves the shoulder and where it meets the ground
        const e = f * f * (3 - 2 * f) * 0.6 + f * 0.4;
        pos.push(s.p.x + s.l.x * lat, y0 + (y1 - y0) * e, s.p.z + s.l.z * lat);
      }
    }
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < COLS; c++) {
      const a = base + r * (COLS + 1) + c, b = a + 1, d = a + COLS + 1, e = d + 1;
      if (sg > 0) idx.push(a, b, d, b, e, d); else idx.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  // up-facing on both sides (the terrain shader lights it by its normal)
  const nr = g.getAttribute('normal');
  let down = 0; for (let k = 0; k < nr.count; k++) if (nr.getY(k) < 0) down++;
  if (down > nr.count / 2) { (g.index!.array as Uint32Array | Uint16Array).reverse(); g.computeVertexNormals(); }
  const m = new THREE.Mesh(g, o.material); m.receiveShadow = true; m.name = 'roadside';
  track.group.add(m);
  track.addGround(g, 0.6, Surface.Grass);
  return m;
}

/** Spatial lookup of nearest station (for terrain shaping and scatter exclusion). */
export class StationIndex {
  private grid = new Map<number, number[]>();
  constructor(readonly st: Station[], readonly cell = 20) {
    st.forEach((s, i) => {
      const k = this.key(Math.floor(s.p.x / cell), Math.floor(s.p.z / cell));
      let a = this.grid.get(k); if (!a) { a = []; this.grid.set(k, a); } a.push(i);
    });
  }
  private key(x: number, z: number) { return x * 73856093 ^ z * 19349663; }
  /** nearest station within radius cells; returns index and planar distance, signed lateral offset */
  nearest(x: number, z: number, rings = 2): { i: number; d: number; lat: number } {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let bi = -1, bd = Infinity;
    for (let dx = -rings; dx <= rings; dx++) for (let dz = -rings; dz <= rings; dz++) {
      const a = this.grid.get(this.key(cx + dx, cz + dz)); if (!a) continue;
      for (const i of a) { const s = this.st[i]; const d = (s.p.x - x) ** 2 + (s.p.z - z) ** 2; if (d < bd) { bd = d; bi = i; } }
    }
    if (bi < 0) return { i: -1, d: Infinity, lat: 0 };
    const s = this.st[bi];
    const lat = (x - s.p.x) * s.l.x + (z - s.p.z) * s.l.z;
    // refine planar distance using the segment to the next station
    return { i: bi, d: Math.sqrt(bd), lat };
  }
}
