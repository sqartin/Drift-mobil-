// Car asset pipeline: Sketchfab GLB -> game-ready GLB.
//  - bakes all node transforms into geometry
//  - orients to +Y up, +Z forward, scales to real-world length
//  - finds the 4 wheels (connected-component analysis) and splits them into
//    separate nodes pivoted at the hub so the game can spin/steer them
//  - tags materials (paint / glass / head / tail / tyre) via per-car config
//  - resizes textures, welds, dedups
// Usage: node tools/build-cars.mjs <srcDir> <outDir> [carId]
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, textureCompress, flatten, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';
import { mat3, mat4, vec3 } from 'gl-matrix';
import fs from 'node:fs';
import path from 'node:path';
import { CARS } from './car-config.mjs';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [srcDir, outDir, only] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });

function bakeWorld(doc) {
  const root = doc.getRoot();
  const scene = root.listScenes()[0];
  const out = [];
  // Collect mesh nodes with world matrices
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (mesh) out.push({ node, mesh, world: node.getWorldMatrix() });
  });
  return out;
}

// Pull triangles out of a primitive into plain arrays (in world space)
function readPrim(prim, world) {
  const pos = prim.getAttribute('POSITION');
  const nor = prim.getAttribute('NORMAL');
  const uv = prim.getAttribute('TEXCOORD_0');
  const idx = prim.getIndices();
  const n = pos.getCount();
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
  const nm = mat3.normalFromMat4(mat3.create(), world);
  const det = mat4.determinant(world);
  const t = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    pos.getElement(i, t);
    const v = vec3.transformMat4(vec3.create(), t, world);
    P.set(v, i * 3);
    if (nor) {
      nor.getElement(i, t);
      const w = vec3.transformMat3(vec3.create(), [t[0], t[1], t[2]], nm);
      vec3.normalize(w, w);
      N.set(w, i * 3);
    }
    if (uv) { uv.getElement(i, t); U[i * 2] = t[0]; U[i * 2 + 1] = t[1]; }
  }
  let I;
  if (idx) { I = new Uint32Array(idx.getCount()); for (let i = 0; i < I.length; i++) I[i] = idx.getScalar(i); }
  else { I = new Uint32Array(n); for (let i = 0; i < n; i++) I[i] = i; }
  if (det < 0) for (let i = 0; i < I.length; i += 3) { const a = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = a; }
  return { P, N, U, I, hasN: !!nor, hasU: !!uv, material: prim.getMaterial() };
}

// connected components over triangles, joining vertices by quantised position
function components(g) {
  const n = g.P.length / 3;
  const key = new Map();
  const canon = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(g.P[i * 3] * 1e4)},${Math.round(g.P[i * 3 + 1] * 1e4)},${Math.round(g.P[i * 3 + 2] * 1e4)}`;
    let c = key.get(k); if (c === undefined) { c = i; key.set(k, i); } canon[i] = c;
  }
  const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  for (let t = 0; t < g.I.length; t += 3) {
    const a = canon[g.I[t]], b = canon[g.I[t + 1]], c = canon[g.I[t + 2]];
    uni(a, b); uni(b, c);
  }
  const triComp = new Int32Array(g.I.length / 3);
  const comps = new Map();
  for (let t = 0; t < g.I.length; t += 3) {
    const r = find(canon[g.I[t]]);
    triComp[t / 3] = r;
    let c = comps.get(r);
    if (!c) { c = { id: r, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9], tris: 0 }; comps.set(r, c); }
    c.tris++;
    for (let k = 0; k < 3; k++) { const v = g.I[t + k]; for (let a = 0; a < 3; a++) { const p = g.P[v * 3 + a]; if (p < c.min[a]) c.min[a] = p; if (p > c.max[a]) c.max[a] = p; } }
  }
  return { triComp, comps };
}

async function decodeTex(tex) {
  const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}
function texel(img, u, v) {
  u = u - Math.floor(u); v = v - Math.floor(v);
  const x = Math.min(img.w - 1, Math.floor(u * img.w)), y = Math.min(img.h - 1, Math.floor(v * img.h));
  const i = (y * img.w + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

async function buildCar(cfg) {
  const src = path.join(srcDir, cfg.src);
  const doc = await io.read(src);
  const root = doc.getRoot();
  const meshNodes = bakeWorld(doc);

  // 1. Read all geometry in world space
  let geos = [];
  for (const { node, mesh, world } of meshNodes) {
    const hidden = (cfg.hideNodes || []).some((h) => node.getName().includes(h) || (node.getParent?.() && false));
    for (const prim of mesh.listPrimitives()) {
      const matName = prim.getMaterial()?.getName() || '';
      if ((cfg.hideMaterials || []).includes(matName)) continue;
      if (hidden) continue;
      if (prim.getMode() !== 4) continue;
      geos.push(readPrim(prim, world));
    }
  }
  // 2. Orientation: apply config rotation (maps source axes to game axes)
  const R = mat4.create();
  for (const [axis, deg] of cfg.rotate || []) {
    const m = mat4.create();
    if (axis === 'x') mat4.fromXRotation(m, deg * Math.PI / 180);
    if (axis === 'y') mat4.fromYRotation(m, deg * Math.PI / 180);
    if (axis === 'z') mat4.fromZRotation(m, deg * Math.PI / 180);
    mat4.multiply(R, m, R);
  }
  for (const g of geos) {
    for (let i = 0; i < g.P.length; i += 3) {
      const v = vec3.transformMat4(vec3.create(), [g.P[i], g.P[i + 1], g.P[i + 2]], R); g.P.set(v, i);
      const w = vec3.transformMat4(vec3.create(), [g.N[i], g.N[i + 1], g.N[i + 2]], R); g.N.set(w, i);
    }
  }
  // 3. Bounds, scale to target length (Z), center X/Z, put lowest point at y=0
  const bmin = [1e9, 1e9, 1e9], bmax = [-1e9, -1e9, -1e9];
  for (const g of geos) for (let i = 0; i < g.P.length; i += 3) for (let a = 0; a < 3; a++) { const p = g.P[i + a]; if (p < bmin[a]) bmin[a] = p; if (p > bmax[a]) bmax[a] = p; }
  const s = cfg.length / (bmax[2] - bmin[2]);
  const cx = (bmin[0] + bmax[0]) / 2, cz = (bmin[2] + bmax[2]) / 2;
  for (const g of geos) for (let i = 0; i < g.P.length; i += 3) {
    g.P[i] = (g.P[i] - cx) * s; g.P[i + 1] = (g.P[i + 1] - bmin[1]) * s; g.P[i + 2] = (g.P[i + 2] - cz) * s;
  }
  const size = [(bmax[0] - bmin[0]) * s, (bmax[1] - bmin[1]) * s, (bmax[2] - bmin[2]) * s];

  // 3b. Split primitives by texture classification (paint / glass) for atlas-textured models
  if (cfg.textureSplit) {
    const ts = cfg.textureSplit; const extra = [];
    for (const g of geos) {
      const tex = g.material?.getBaseColorTexture(); if (!tex) continue;
      const img = await decodeTex(tex);
      const cls = new Uint8Array(g.I.length / 3); // 0 rest, 1 paint, 2 glass
      for (let t = 0; t < cls.length; t++) {
        const vs = [g.I[t * 3], g.I[t * 3 + 1], g.I[t * 3 + 2]];
        const uvs = vs.map((v) => [g.U[v * 2], g.U[v * 2 + 1]]);
        uvs.push([(uvs[0][0] + uvs[1][0] + uvs[2][0]) / 3, (uvs[0][1] + uvs[1][1] + uvs[2][1]) / 3]);
        // pull samples slightly toward centroid to avoid bleeding over UV island edges
        const c = uvs[3]; const samples = uvs.map(([u, v]) => texel(img, c[0] + (u - c[0]) * 0.8, c[1] + (v - c[1]) * 0.8));
        if (samples[3][3] < ts.glassAlpha) cls[t] = 2;
        else if (samples.every((p) => Math.abs(p[0] - ts.paint[0]) + Math.abs(p[1] - ts.paint[1]) + Math.abs(p[2] - ts.paint[2]) < ts.paintTol)) cls[t] = 1;
      }
      const sub = (k, mat) => {
        const tris = []; for (let t = 0; t < cls.length; t++) if (cls[t] === k) tris.push(t);
        const I = new Uint32Array(tris.length * 3); tris.forEach((t, i) => I.set(g.I.subarray(t * 3, t * 3 + 3), i * 3));
        return { ...g, I, material: mat };
      };
      const base = g.material;
      const paintMat = base.clone().setName(base.getName() + '_paint').setBaseColorTexture(null)
        .setBaseColorFactor([ts.paint[0] / 255, ts.paint[1] / 255, ts.paint[2] / 255, 1].map((v, i) => (i < 3 ? Math.pow(v, 2.2) : v))).setAlphaMode('OPAQUE');
      const glassMat = base.clone().setName(base.getName() + '_glass').setAlphaMode('BLEND');
      const restMat = base.clone().setName(base.getName() + '_opaque').setAlphaMode('OPAQUE');
      extra.push(sub(1, paintMat), sub(2, glassMat), sub(0, restMat));
      g.I = new Uint32Array(0);
    }
    geos = geos.filter((g) => g.I.length).concat(extra.filter((g) => g.I.length));
  }

  // 4. Wheel detection. Candidates: roughly round in Y/Z, low, at the sides.
  const allComps = [];
  geos.forEach((g, gi) => {
    const { triComp, comps } = components(g);
    g.triComp = triComp;
    for (const c of comps.values()) allComps.push({ ...c, gi, matName: g.material?.getName() || '' });
  });
  const tyreMats = cfg.tyreMaterials;
  const cands = allComps.filter((c) => {
    const ey = c.max[1] - c.min[1], ez = c.max[2] - c.min[2], ex = c.max[0] - c.min[0];
    const cy = (c.min[1] + c.max[1]) / 2;
    if (tyreMats && !tyreMats.includes(c.matName)) return false;
    return ey > 0.45 && ey < 0.85 && Math.abs(ey - ez) < 0.08 * ey && ex < 0.45 && cy < 0.5 && Math.abs((c.min[0] + c.max[0]) / 2) > 0.4;
  });
  const wheels = [];
  for (const [sx, sz, name] of [[1, 1, 'FL'], [-1, 1, 'FR'], [1, -1, 'RL'], [-1, -1, 'RR']]) {
    const q = cands.filter((c) => Math.sign((c.min[0] + c.max[0]) / 2) === sx && Math.sign((c.min[2] + c.max[2]) / 2) === sz);
    if (!q.length) throw new Error(`${cfg.id}: no wheel candidate for ${name}`);
    // biggest diameter = tyre outer
    q.sort((a, b) => (b.max[1] - b.min[1]) - (a.max[1] - a.min[1]));
    const t = q[0];
    // merge all candidates in quadrant with near-identical center for x extents (tyre may be split)
    const cy = (t.min[1] + t.max[1]) / 2, cz = (t.min[2] + t.max[2]) / 2;
    let xmin = t.min[0], xmax = t.max[0];
    for (const c of q) {
      const ccy = (c.min[1] + c.max[1]) / 2, ccz = (c.min[2] + c.max[2]) / 2;
      if (Math.abs(ccy - cy) < 0.03 && Math.abs(ccz - cz) < 0.03) { xmin = Math.min(xmin, c.min[0]); xmax = Math.max(xmax, c.max[0]); }
    }
    const r = (t.max[1] - t.min[1]) / 2;
    wheels.push({ name, center: [(xmin + xmax) / 2, cy, cz], radius: r, width: xmax - xmin, xmin, xmax });
  }
  // 5. Assign components to wheels: fully inside the wheel cylinder
  const excl = cfg.nonSpinMaterials || [];
  const compWheel = new Map(); // key gi:id -> wheel index
  for (const c of allComps) {
    if (excl.includes(c.matName)) continue;
    wheels.forEach((w, wi) => {
      const tol = 0.015, inset = cfg.hubInset ?? 0.12;
      // the wheel may extend inward (hub, disc) but never outward past the tyre
      const lo = w.center[0] > 0 ? w.xmin - inset : w.xmin;
      const hi = w.center[0] > 0 ? w.xmax : w.xmax + inset;
      if (c.min[0] < lo - tol || c.max[0] > hi + tol) return;
      // radial check: all of bbox within radius
      const dy = Math.max(Math.abs(c.min[1] - w.center[1]), Math.abs(c.max[1] - w.center[1]));
      const dz = Math.max(Math.abs(c.min[2] - w.center[2]), Math.abs(c.max[2] - w.center[2]));
      if (Math.max(dy, dz) <= w.radius * 1.02 + tol) compWheel.set(`${c.gi}:${c.id}`, wi);
    });
  }

  // 6. Build the output document
  const out = new Document();
  const buf = out.createBuffer();
  const matMap = new Map();
  // copy materials via a cheap clone: use doc transfer by writing whole doc? Simpler: rebuild in place.
  // We rebuild inside the source document to keep materials/textures, then strip old nodes.
  const scene = root.listScenes()[0];
  for (const n of [...scene.listChildren()]) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  const carNode = doc.createNode('car');
  scene.addChild(carNode);
  const bodyMesh = doc.createMesh('body');
  const wheelMeshes = wheels.map((w) => doc.createMesh('wheel_' + w.name));
  const buffer = root.listBuffers()[0];

  const emit = (mesh, g, tris, offset, mirror) => {
    if (!tris.length) return;
    const remap = new Map(); const P = [], N = [], U = [], I = [];
    for (const t of tris) {
      const corners = [g.I[t * 3], g.I[t * 3 + 1], g.I[t * 3 + 2]];
      for (const v of corners) {
        let ni = remap.get(v);
        if (ni === undefined) {
          ni = remap.size; remap.set(v, ni);
          P.push(g.P[v * 3] - offset[0], g.P[v * 3 + 1] - offset[1], g.P[v * 3 + 2] - offset[2]);
          N.push(g.N[v * 3], g.N[v * 3 + 1], g.N[v * 3 + 2]);
          U.push(g.U[v * 2], g.U[v * 2 + 1]);
        }
        I.push(ni);
      }
    }
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(remap.size > 65535 ? new Uint32Array(I) : new Uint16Array(I)).setBuffer(buffer))
      .setMaterial(g.material);
    if (g.hasN) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buffer));
    if (g.hasU) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(U)).setBuffer(buffer));
    mesh.addPrimitive(prim);
  };

  const lightMats = new Map();
  const roleOf = (name) => { const e = Object.entries(cfg.materials || {}).find(([, names]) => names.includes(name)); return e ? e[0] : null; };
  geos.forEach((g, gi) => {
    const body = []; const perWheel = wheels.map(() => []);
    for (let t = 0; t < g.I.length / 3; t++) {
      const wi = compWheel.get(`${gi}:${g.triComp[t]}`);
      if (wi === undefined) body.push(t); else perWheel[wi].push(t);
    }
    const role = roleOf(g.material?.getName());
    if (role === 'lights') {
      const front = [], rear = [];
      for (const t of body) { const zc = (g.P[g.I[t * 3] * 3 + 2] + g.P[g.I[t * 3 + 1] * 3 + 2] + g.P[g.I[t * 3 + 2] * 3 + 2]) / 3; (zc > 0 ? front : rear).push(t); }
      const mk = (suffix) => { const key = g.material.getName() + suffix; if (!lightMats.has(key)) lightMats.set(key, g.material.clone().setName(key)); return lightMats.get(key); };
      if (front.length) emit(bodyMesh, { ...g, material: mk('__head') }, front, [0, 0, 0]);
      if (rear.length) emit(bodyMesh, { ...g, material: mk('__tail') }, rear, [0, 0, 0]);
    } else emit(bodyMesh, g, body, [0, 0, 0]);
    perWheel.forEach((tris, wi) => emit(wheelMeshes[wi], g, tris, wheels[wi].center));
  });
  const bodyNode = doc.createNode('body').setMesh(bodyMesh);
  carNode.addChild(bodyNode);
  wheels.forEach((w, i) => carNode.addChild(doc.createNode('wheel_' + w.name).setMesh(wheelMeshes[i]).setTranslation(w.center)));

  // material tagging
  for (const m of root.listMaterials()) {
    const n = m.getName();
    let role = 'other';
    if (n.endsWith('__head')) role = 'head'; else if (n.endsWith('__tail')) role = 'tail';
    else if (n.endsWith('_paint')) role = 'paint'; else if (n.endsWith('_glass')) role = 'glass';
    else role = roleOf(n) || 'other';
    m.setExtras({ ...(m.getExtras() || {}), role });
  }
  const tris = (mesh) => mesh.listPrimitives().reduce((a, p) => a + p.getIndices().getCount() / 3, 0);
  const meta = {
    id: cfg.id, size, wheels: wheels.map((w) => ({ name: w.name, center: w.center, radius: w.radius, width: w.width })),
    tris: { body: tris(bodyMesh), wheels: wheelMeshes.map(tris) },
  };
  carNode.setExtras(meta);
  await doc.transform(
    prune(), dedup({ propertyTypes: ['Accessor', 'Mesh', 'Texture'] }), weld(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [cfg.texSize || 1024, cfg.texSize || 1024], quality: 85 }),
  );
  const file = path.join(outDir, cfg.id + '.glb');
  await io.write(file, doc);
  console.log(cfg.id, 'size', size.map((v) => v.toFixed(2)), 'wheels', wheels.map((w) => `${w.name}@${w.center.map((v) => v.toFixed(2))} r${w.radius.toFixed(3)} w${w.width.toFixed(2)}`).join(' | '), 'tris', JSON.stringify(meta.tris), (fs.statSync(file).size / 1e6).toFixed(2) + 'MB');
}

for (const cfg of CARS) {
  if (only && cfg.id !== only) continue;
  try { await buildCar(cfg); } catch (e) { console.error('FAILED', cfg.id, e.message); }
}
