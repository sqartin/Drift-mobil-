// Instanced scattering with spatial chunks (frustum culling) and impostor LOD for trees.
import * as THREE from 'three';
import { Track } from './track';

export interface ScatterItem { pos: THREE.Vector3; rotY: number; scale: number }

interface Part { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; matrix: THREE.Matrix4 }

function collectParts(model: THREE.Object3D): Part[] {
  const parts: Part[] = [];
  model.updateMatrixWorld(true);
  model.traverse((o: any) => { if (o.isMesh) parts.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone() }); });
  return parts;
}

/**
 * Render a model into a 2-view impostor texture (front + side) used by crossed quads.
 */
function makeImpostor(renderer: THREE.WebGLRenderer, model: THREE.Object3D, env: THREE.Texture | null) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const W = 256, H = 256;
  const rt = new THREE.WebGLRenderTarget(W * 2, H, { colorSpace: THREE.SRGBColorSpace, samples: 0 });
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.add(new THREE.HemisphereLight(0xdde8ff, 0x3a4a2a, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1); scene.add(sun);
  const holder = new THREE.Group(); holder.add(model.clone(true)); scene.add(holder);
  const half = Math.max(size.x, size.z) / 2, hh = size.y / 2;
  const cam = new THREE.OrthographicCamera(-half, half, hh, -hh, 0.1, 100);
  const prevTarget = renderer.getRenderTarget(); const prevClear = renderer.getClearAlpha();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevVp = renderer.getViewport(new THREE.Vector4()), prevSc = renderer.getScissor(new THREE.Vector4());
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  for (let v = 0; v < 2; v++) {
    const ang = v * Math.PI / 2;
    cam.position.set(center.x + Math.sin(ang) * 50, center.y, center.z + Math.cos(ang) * 50); cam.lookAt(center);
    renderer.setViewport(v * W, 0, W, H); renderer.setScissor(v * W, 0, W, H); renderer.setScissorTest(true);
    renderer.render(scene, cam);
  }
  renderer.setScissorTest(false);
  renderer.setRenderTarget(prevTarget);
  renderer.setViewport(prevVp); renderer.setScissor(prevSc);
  renderer.setClearColor(prevColor, prevClear);
  rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  // crossed quads geometry, UVs mapped to halves of the atlas
  const geos: THREE.BufferGeometry[] = [];
  for (let v = 0; v < 2; v++) {
    const g = new THREE.PlaneGeometry(half * 2, size.y);
    g.translate(0, center.y, 0);
    if (v === 1) g.rotateY(Math.PI / 2);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 0.5 + v * 0.5);
    geos.push(g);
  }
  const merged = mergeTwo(geos[0], geos[1]);
  const mat = new THREE.MeshStandardMaterial({ map: rt.texture, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1, transparent: false });
  return { geometry: merged, material: mat };
}

function mergeTwo(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const aa = a.getAttribute(name), bb = b.getAttribute(name);
    const arr = new Float32Array(aa.array.length + bb.array.length); arr.set(aa.array as Float32Array); arr.set(bb.array as Float32Array, aa.array.length);
    out.setAttribute(name, new THREE.BufferAttribute(arr, aa.itemSize));
  }
  const ia = a.index!.array, ib = b.index!.array, off = a.getAttribute('position').count;
  const idx = new Uint16Array(ia.length + ib.length); idx.set(ia); for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + off;
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export interface LodChunk { center: THREE.Vector3; near: THREE.Object3D[]; far: THREE.Object3D[] }

/** Impostor material: instances closer than uNear to the camera are collapsed (the real mesh is drawn there). */
function impostorMaterial(base: THREE.MeshStandardMaterial, near: { value: number }) {
  const m = base.clone();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNear = near;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uNear;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      { vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        if (distance(ip.xz, cameraPosition.xz) < uNear) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`);
  };
  m.customProgramCacheKey = () => 'impostor';
  return m;
}

/** Manages near/far switching for chunked scatter sets. */
export class LodManager {
  chunks: LodChunk[] = [];
  nearDist = 80;
  chunkRadius = 100;
  readonly nearUniform = { value: 80 };
  update(cam: THREE.Vector3) {
    this.nearUniform.value = this.nearDist;
    const r = this.nearDist + this.chunkRadius;
    const nd2 = r * r;
    for (const c of this.chunks) {
      const near = c.center.distanceToSquared(cam) < nd2;
      for (const o of c.near) o.visible = near;
      for (const o of c.far) o.visible = !near;
    }
  }
}

/**
 * Scatter a model as instanced meshes split into chunks. With `impostor`, far chunks use
 * camera-facing crossed quads baked from the model.
 */
export function scatterModel(track: Track, model: THREE.Object3D, items: ScatterItem[], opts: {
  chunk?: number; castShadow?: boolean; impostor?: { renderer: THREE.WebGLRenderer; env: THREE.Texture | null; lod: LodManager };
  collideRadius?: number;
}) {
  if (!items.length) return;
  const chunk = opts.chunk ?? 120;
  const parts = collectParts(model);
  const imp = opts.impostor ? makeImpostor(opts.impostor.renderer, model, opts.impostor.env) : null;
  const groups = new Map<string, ScatterItem[]>();
  for (const it of items) {
    const k = `${Math.floor(it.pos.x / chunk)},${Math.floor(it.pos.z / chunk)}`;
    let a = groups.get(k); if (!a) { a = []; groups.set(k, a); } a.push(it);
    if (opts.collideRadius) track.addPost(it.pos.x, it.pos.z, opts.collideRadius * it.scale);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const arr of groups.values()) {
    const center = new THREE.Vector3();
    arr.forEach((it) => center.add(it.pos)); center.divideScalar(arr.length);
    const near: THREE.Object3D[] = [], far: THREE.Object3D[] = [];
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], local: THREE.Matrix4 | null, shadow: boolean) => {
      const im = new THREE.InstancedMesh(geo, mat, arr.length);
      arr.forEach((it, i) => {
        q.setFromAxisAngle(up, it.rotY); s.setScalar(it.scale);
        m.compose(it.pos, q, s); if (local) m.multiply(local);
        im.setMatrixAt(i, m);
      });
      im.computeBoundingSphere();
      im.castShadow = shadow; im.receiveShadow = true;
      track.group.add(im);
      return im;
    };
    for (const p of parts) near.push(inst(p.geometry, p.material, p.matrix, !!opts.castShadow));
    if (opts.impostor) opts.impostor.lod.chunks.push({ center, near, far });
  }
  if (imp && opts.impostor) {
    const im = new THREE.InstancedMesh(imp.geometry, impostorMaterial(imp.material, opts.impostor.lod.nearUniform), items.length);
    items.forEach((it, i) => { q.setFromAxisAngle(up, it.rotY); s.setScalar(it.scale); m.compose(it.pos, q, s); im.setMatrixAt(i, m); });
    im.computeBoundingSphere(); im.frustumCulled = false; im.receiveShadow = false;
    track.group.add(im);
  }
}

/** Deterministic PRNG. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
