// Mountain pass builder shared by the day touge and the night run.
import * as THREE from 'three';
import { Track, TrackEnv, stage, Surface } from '../track';
import { sampleSpline, smoothHeights, buildRoad, buildRoadside, StationIndex, Station, SideType } from '../road';
import { buildTerrain, makeNoise } from '../terrain';
import { scatterModel, rng, ScatterItem, LodManager } from '../scatter';
import { chevronSigns, curveMirror, wires, placeProps, lampGlowMaterial, LAMP_FIX } from '../props';
import { loadPBR, loadGLTF } from '../../render/assets';
import type { RoadLayout } from './layouts';
import type { GraphicsPreset } from '../../render/presets';

export const LAMP_HEAD = { y: 8.05, z: 3.7 };

export interface MapContext { renderer: THREE.WebGLRenderer; lod: LodManager; envMap: THREE.Texture | null; preset: GraphicsPreset }

export interface MountainOpts {
  layout: RoadLayout;
  seed: number;
  peak: number;          // mountain height (m)
  sigma: number;         // mountain radius
  width: number;         // road width
  night: boolean;
  env: TrackEnv;
  lampEvery: number;     // m between street lamps (0 = hairpins only)
  treeDensity: number;
  grassTint: number;
  /** 'asphalt' touge / circuit, 'gravel' rally stage (loose surface, no markings) */
  surface?: 'asphalt' | 'gravel';
  /** roadside: 'auto' guardrails + retaining walls (touge), 'rally' open with rails only above big drops,
   *  'circuit' concrete walls both sides */
  sideMode?: 'auto' | 'rally' | 'circuit';
  relief?: number;        // ridge noise amplitude multiplier (1 = mountain, ~0.1 = flat circuit)
  rockTint?: number;
  utilityPoles?: boolean; // default true
  restStop?: boolean;     // vending machines + torii at the start (default true)
  marking?: 'touge' | 'highway' | 'none';
  camber?: number;
}

export async function buildMountain(ctx: MapContext, o: MountainOpts): Promise<Track> {
  const track = new Track();
  track.env = o.env;
  const R = rng(o.seed);
  const N = makeNoise(o.seed);
  const rally = o.surface === 'gravel', sideMode = o.sideMode ?? 'auto', relief = o.relief ?? 1;
  const [asphalt0, gravel, concrete, grass, rock] = await Promise.all([
    rally ? loadPBR('gravel_dirt') : loadPBR(o.night ? 'asphalt_worn' : 'asphalt_clean', { rough: true, ao: true }), loadPBR('gravel_dirt'), loadPBR('concrete_slab'), loadPBR('grass', {}), loadPBR('rock_cliff', {}),
  ]);
  const asphalt = asphalt0;
  track.roadGrip = rally ? 0.72 : 1;

  await stage('textures');
  // --- mountain centred on the hairpin ladder (highest curvature) ---
  const pts0 = o.layout.pts.map((p) => new THREE.Vector3(p.x, 0, p.z));
  let st = sampleSpline(pts0, true, 2);
  const tight = st.filter((s) => Math.abs(s.k) > 1 / 25);
  const c = new THREE.Vector2();
  (tight.length ? tight : st).forEach((s) => c.add(new THREE.Vector2(s.p.x, s.p.z))); c.divideScalar(Math.max(1, (tight.length || st.length)));
  const box = new THREE.Box2(); st.forEach((s) => box.expandByPoint(new THREE.Vector2(s.p.x, s.p.z)));
  const mid = box.getCenter(new THREE.Vector2());
  // push the peak a little beyond the hairpins, away from the loop centre
  const peakC = c.clone().add(c.clone().sub(mid).normalize().multiplyScalar(120));
  const natural = (x: number, z: number) => {
    const d2 = (x - peakC.x) ** 2 + (z - peakC.y) ** 2;
    const main = o.peak * Math.exp(-d2 / (2 * o.sigma * o.sigma));
    const ridges = (N.fbm(x * 0.004, z * 0.004, 5) * 45 + N.fbm(x * 0.018, z * 0.018, 3) * 7) * relief;
    // far mountains rise again toward the edges for a closed-in valley skyline
    const dm = Math.hypot(x - mid.x, z - mid.y);
    const rim = Math.max(0, dm - 650) * 0.35;
    return main + ridges + rim;
  };
  for (const s of st) s.p.y = natural(s.p.x, s.p.z);
  smoothHeights(st, 30, true, 4);
  // re-sample with smoothed heights to get clean tangents/curvature
  st = sampleSpline(st.filter((_, i) => i % 3 === 0).map((s) => s.p.clone()), true, 2);
  const index = new StationIndex(st, 20);

  await stage('layout');
  // --- terrain ---
  const size = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) + 900;
  const hw = o.width / 2, shoulder = 1.2;
  const res = ctx.preset.terrainRes;
  const terr = buildTerrain(track, {
    center: mid, size, res, height: natural, index, roadHalf: hw + shoulder + 1.3, blend: 24, drop: 0.07, roadCamber: o.camber ?? 0.035, // just under the flush paved shoulder (no trench)
    grass, rock, grassTint: o.grassTint, rockTint: o.rockTint ?? 0xd8d2c8, lite: ctx.preset.worldDetail < 2,
  });

  await stage('terrain');
  // --- sides from terrain relation ---
  const sideType = (_s: number, side: 'left' | 'right', stn: Station): SideType => {
    const sg = side === 'left' ? 1 : -1;
    const x = stn.p.x + stn.l.x * sg * (hw + 12), z = stn.p.z + stn.l.z * sg * (hw + 12);
    const dh = natural(x, z) - stn.p.y;
    if (sideMode === 'circuit') return 'wall';
    // rally: open roadside (the terrain itself), a rail only where the ground falls away steeply
    if (sideMode === 'rally') return dh < -5 ? 'rail' : 'none';
    if (dh > 3.5) return 'wall';
    return 'rail';
  };
  // stabilise side runs (avoid flicker) with a majority filter over ~30 m
  const raw = { left: st.map((s) => sideType(s.s, 'left', s)), right: st.map((s) => sideType(s.s, 'right', s)) };
  const filt = (arr: SideType[]) => arr.map((_, i) => {
    let w = 0; for (let j = -8; j <= 8; j++) if (arr[(i + j + arr.length) % arr.length] === 'wall') w++;
    if (sideMode === 'rally') { let r = 0; for (let j = -8; j <= 8; j++) if (arr[(i + j + arr.length) % arr.length] === 'rail') r++; return r > 8 ? 'rail' : 'none'; }
    return w > 8 ? 'wall' : 'rail';
  }) as SideType[];
  const sides = { left: filt(raw.left), right: filt(raw.right) };
  const stIndexOf = new Map(st.map((s, i) => [s, i]));
  const railMat = new THREE.MeshStandardMaterial({ color: 0xe9ebec, metalness: 0.55, roughness: 0.32, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ color: 0xdfe2e4, metalness: 0.5, roughness: 0.4 });
  const reflectorMat = new THREE.MeshStandardMaterial({ color: 0xffa31a, emissive: 0xff8a00, emissiveIntensity: o.night ? 0.6 : 0.1, roughness: 0.3 });
  buildRoad(track, st, {
    width: o.width, closed: true, shoulder, step: 2, marking: o.marking ?? (rally ? 'none' : 'touge'), camber: o.camber ?? 0.035,
    surface: rally ? Surface.Gravel : Surface.Asphalt, grip: rally ? 0.72 : 1,
    sides: (_s, side, stn) => sides[side][stIndexOf.get(stn)!],
  }, { asphalt, gravel, concrete, railMat, postMat, reflectorMat }, o.night);
  // a slope from the edge of the shoulder to the terrain, so a car can drive back onto the road
  buildRoadside(track, st, { closed: true, edge: hw + shoulder + 1.2, camber: o.camber ?? 0.035, ground: terr.sample, material: terr.mesh.material as THREE.Material, index });

  // start line: the flattest, straightest stretch (a steep uphill start makes launches miserable)
  let spawnI = 0, spawnCost = Infinity;
  for (let i = 0; i < st.length; i++) {
    let grade = 0, curv = 0;
    for (let k = 0; k < 25; k++) { const a = st[(i + k) % st.length]; grade = Math.max(grade, Math.abs(a.t.y)); curv = Math.max(curv, Math.abs(a.k)); }
    const cost = grade * 10 + curv * 40;
    if (cost < spawnCost) { spawnCost = cost; spawnI = i; }
  }
  track.spawn = { pos: st[spawnI].p.clone().add(new THREE.Vector3(0, 0.3, 0)), heading: Math.atan2(st[spawnI].t.x, st[spawnI].t.z) };

  await stage('road');
  // --- corner furniture: chevrons on the outside of tight corners, curve mirrors at hairpin apexes ---
  const chev: { pos: THREE.Vector3; yaw: number }[] = [];
  const mirrors: { pos: THREE.Vector3; yaw: number }[] = [];
  let lastChev = -100, lastMirror = -1000;
  for (let i = 0; i < st.length; i++) {
    const s = st[i];
    if (Math.abs(s.k) > 1 / 70 && s.s - lastChev > 9) {
      lastChev = s.s;
      const out = -Math.sign(s.k); // outside of the corner
      const off = out * (hw + shoulder + 1.0);
      const p = s.p.clone().addScaledVector(s.l, off); p.y = s.p.y - 0.1;
      // face back toward approaching cars (heading reversed)
      chev.push({ pos: p, yaw: Math.atan2(s.t.x, s.t.z) + Math.PI });
    }
    if (Math.abs(s.k) > 1 / 22 && s.s - lastMirror > 60) {
      lastMirror = s.s;
      const out = -Math.sign(s.k);
      const p = s.p.clone().addScaledVector(s.l, out * (hw + shoulder + 1.6)); p.y = s.p.y - 0.1;
      mirrors.push({ pos: p, yaw: Math.atan2(-s.l.x * out, -s.l.z * out) });
    }
  }
  chevronSigns(track, chev);
  for (const m of mirrors) { const g = curveMirror(ctx.envMap); g.position.copy(m.pos); g.rotation.y = m.yaw; track.group.add(g); track.addPost(m.pos.x, m.pos.z, 0.15); }

  await stage('furniture');
  // --- street lamps (light pool positions) ---
  await loadGLTF('env/props/street_lamp.glb');
  const lampItems: { pos: THREE.Vector3; yaw: number }[] = [];
  let lastLamp = -1000;
  for (let i = 0; i < st.length; i++) {
    const s = st[i];
    const hairpin = Math.abs(s.k) > 1 / 25;
    if ((o.lampEvery > 0 && s.s - lastLamp > o.lampEvery) || (hairpin && s.s - lastLamp > 45)) {
      lastLamp = s.s;
      const side = hairpin ? -Math.sign(s.k) : (i % 2 ? 1 : -1);
      const p = s.p.clone().addScaledVector(s.l, side * (hw + shoulder + 1.3)); p.y = s.p.y - 0.15;
      // lamp arm points toward the road
      lampItems.push({ pos: p, yaw: Math.atan2(-s.l.x * side, -s.l.z * side) });
    }
  }
  await placeProps(track, 'env/props/street_lamp.glb', lampItems, { shadow: false, collide: { r: 0.18 }, local: LAMP_FIX });
  const glow = lampGlowMaterial(o.night ? 0xffc27a : 0x777777, o.night ? 6 : 0.0);
  const bulbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.06, 0.25), glow, Math.max(1, lampItems.length));
  lampItems.forEach((it, i) => {
    // light head near the end of the arm (model is 4.3 m deep; head ~3.6 m along local +Z from the pole)
    const head = new THREE.Vector3(0, LAMP_HEAD.y, LAMP_HEAD.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), it.yaw).add(it.pos);
    bulbs.setMatrixAt(i, new THREE.Matrix4().compose(head, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.yaw), new THREE.Vector3(1, 1, 1)));
    track.lamps.push({ pos: head.clone().add(new THREE.Vector3(0, -0.3, 0)), color: 0xffb466, intensity: o.night ? 55 : 0, distance: 24 });
  });
  bulbs.count = lampItems.length; bulbs.computeBoundingSphere(); track.group.add(bulbs);

  await stage('lamps');
  // --- utility poles + wires on the outer side of some sections ---
  await loadGLTF('env/props/utility_pole.glb');
  const polePos: THREE.Vector3[] = [], poleItems: { pos: THREE.Vector3; yaw: number }[] = [];
  let lastPole = -1000; let run = 0;
  for (let i = 0; i < st.length; i++) {
    const s = st[i];
    const along = o.utilityPoles !== false && Math.floor(s.s / 400) % 2 === 0; // alternating stretches
    if (!along) { if (run) { polePos.push(new THREE.Vector3(NaN)); run = 0; } continue; }
    if (s.s - lastPole > 38 && Math.abs(s.k) < 1 / 60) {
      lastPole = s.s; run++;
      const sideSg = sides.right[i] === 'wall' ? 1 : -1;
      const p = s.p.clone().addScaledVector(s.l, sideSg * (hw + shoulder + 2.4)); p.y = terr.sample(p.x, p.z);
      p.y = Math.max(p.y, s.p.y - 3);
      poleItems.push({ pos: p, yaw: Math.atan2(s.t.x, s.t.z) }); polePos.push(p);
    }
  }
  await placeProps(track, 'env/props/utility_pole.glb', poleItems, { shadow: true, collide: { r: 0.22 } });
  // wire runs split by NaN markers
  let runPts: THREE.Vector3[] = [];
  for (const p of polePos.concat([new THREE.Vector3(NaN)])) {
    if (Number.isNaN(p.x)) { wires(track, runPts, [9.6, 8.4]); runPts = []; } else runPts.push(p);
  }

  await stage('poles');
  // --- trees ---
  const treeModels = ['env/props/tree_conifer_dense.glb', 'env/props/tree_spruce.glb', 'env/props/tree_pine_tall.glb'];
  const lists: ScatterItem[][] = [[], [], []];
  const tries = Math.round(9000 * o.treeDensity * ctx.preset.treeDensity);
  const half = size / 2 - 20;
  for (let i = 0; i < tries; i++) {
    const x = mid.x + (R() * 2 - 1) * half, z = mid.y + (R() * 2 - 1) * half;
    const near = index.nearest(x, z, 5);
    const d = Math.abs(near.lat);
    if (near.i >= 0 && d < hw + shoulder + 6) continue;
    if (near.i < 0 && R() < 0.6) continue; // sparser far from the road (cells beyond lookup)
    const forest = N.fbm(x * 0.006 + 31, z * 0.006 - 7, 3);
    if (forest < -0.12) continue;
    const y = terr.sample(x, z);
    const slope = Math.abs(terr.sample(x + 2, z) - y) + Math.abs(terr.sample(x, z + 2) - y);
    if (slope > 2.6) continue;
    const kind = forest > 0.25 ? 0 : R() < 0.65 ? 1 : 2;
    lists[kind].push({ pos: new THREE.Vector3(x, y - 0.3, z), rotY: R() * Math.PI * 2, scale: 0.75 + R() * 0.55 });
  }
  for (let k = 0; k < 3; k++) {
    const model = await loadGLTF(treeModels[k]);
    scatterModel(track, model, lists[k], { chunk: 60, castShadow: true, impostor: { renderer: ctx.renderer, env: ctx.envMap, lod: ctx.lod }, collideRadius: 0.35 });
  }

  await stage('trees');
  // --- rocks on steep cut slopes ---
  const rockItems: { pos: THREE.Vector3; yaw: number; scale: number }[] = [];
  for (let i = 0; i < st.length; i += 11) {
    const s = st[i];
    for (const sg of [1, -1]) {
      if (sides[sg > 0 ? 'left' : 'right'][i] !== 'wall' || R() > 0.45) continue;
      const p = s.p.clone().addScaledVector(s.l, sg * (hw + shoulder + 5 + R() * 6));
      p.y = terr.sample(p.x, p.z) - 0.6;
      rockItems.push({ pos: p, yaw: R() * 6.28, scale: 0.8 + R() * 1.2 });
    }
  }
  const rocksA = rockItems.filter((_, i) => i % 2 === 0), rocksB = rockItems.filter((_, i) => i % 2 === 1);
  await placeProps(track, 'env/props/rock_cliff_a.glb', rocksA, { shadow: true });
  await placeProps(track, 'env/props/rock_cliff_b.glb', rocksB, { shadow: true });

  await stage('rocks');
  // --- start area: roadside rest spot with vending machines, stone lanterns & a torii up the slope ---
  if (o.restStop !== false) {
    const s = st[Math.floor(st.length * 0.985)];
    const side = sides.left[Math.floor(st.length * 0.985)] === 'wall' ? -1 : 1;
    const base = s.p.clone().addScaledVector(s.l, side * (hw + shoulder + 3.2)); base.y = s.p.y - 0.12;
    const face = Math.atan2(-s.l.x * side, -s.l.z * side);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(5, 0.3, 9), new THREE.MeshStandardMaterial({ map: concrete.map, normalMap: concrete.normalMap, color: 0xb8b2a8 }));
    pad.position.copy(base).add(new THREE.Vector3(0, -0.1, 0)); pad.rotation.y = face; pad.receiveShadow = true; track.group.add(pad);
    const along = new THREE.Vector3(s.t.x, 0, s.t.z).normalize();
    await placeProps(track, 'env/props/vending_machine_drinks.glb', [{ pos: base.clone().addScaledVector(along, -0.6).addScaledVector(s.l, side * 1.4), yaw: face }], { shadow: true, collide: { hx: 0.3, hz: 0.5 } });
    await placeProps(track, 'env/props/vending_machine_snacks.glb', [{ pos: base.clone().addScaledVector(along, 0.6).addScaledVector(s.l, side * 1.4), yaw: face }], { shadow: true, collide: { hx: 0.5, hz: 0.6 } });
    if (o.night) track.lamps.push({ pos: base.clone().add(new THREE.Vector3(0, 1.6, 0)).addScaledVector(s.l, side * 0.4), color: 0xdfefff, intensity: 18, distance: 9 });
    const tp = base.clone().addScaledVector(s.l, side * 14).addScaledVector(along, 12); tp.y = terr.sample(tp.x, tp.z);
    await placeProps(track, 'env/props/torii_gate.glb', [{ pos: tp, yaw: face + Math.PI / 2 }], { shadow: true });
    const lan = [-3, 3].map((dz) => { const p = base.clone().addScaledVector(along, 12 + dz).addScaledVector(s.l, side * 9); p.y = terr.sample(p.x, p.z); return { pos: p, yaw: face }; });
    await placeProps(track, 'env/props/stone_lantern.glb', lan, { shadow: true, collide: { r: 0.3 } });
    await placeProps(track, 'env/props/road_signs_jp.glb', [{ pos: s.p.clone().addScaledVector(s.l, -side * (hw + shoulder + 1.2)).add(new THREE.Vector3(0, -0.1, 0)), yaw: Math.atan2(s.t.x, s.t.z) + Math.PI }], { shadow: true });
  }
  await stage('restStop');
  return track;
}
