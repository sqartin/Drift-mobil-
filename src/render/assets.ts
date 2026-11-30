// Asset loading with caching: GLB models, PBR texture sets, HDR environments.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { settings } from '../settings';
import { preset } from './presets';

const gltfLoader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();
const rgbeLoader = new RGBELoader();
const cache = new Map<string, Promise<any>>();
// Some static hosts (e.g. the Claude artifact host) only serve standard web types; the artifact build
// publishes .glb/.hdr under a served binary extension. Loaders parse bytes, so the name doesn't matter.
const binUrl = (u: string) => (import.meta.env.VITE_BIN_SUFFIX ? u + import.meta.env.VITE_BIN_SUFFIX : u);

export type Progress = (done: number, total: number) => void;
let pending = 0, done = 0;
let progressCb: Progress | null = null;
export function trackProgress(cb: Progress | null) { progressCb = cb; pending = 0; done = 0; }
function track<T>(p: Promise<T>): Promise<T> {
  pending++; progressCb?.(done, pending);
  return p.finally(() => { done++; progressCb?.(done, pending); });
}

export function loadGLTF(url: string): Promise<THREE.Group> {
  if (!cache.has(url)) cache.set(url, track(gltfLoader.loadAsync(binUrl(url))).then((g) => g.scene));
  return cache.get(url)!;
}

/** Instance of a cached model (geometry/materials shared). */
export async function modelInstance(url: string): Promise<THREE.Group> {
  const src = await loadGLTF(url);
  return src.clone(true);
}

export function loadTexture(url: string, srgb = false, repeat = 1): Promise<THREE.Texture> {
  const key = url + (srgb ? '#srgb' : '');
  if (!cache.has(key)) {
    cache.set(key, track(texLoader.loadAsync(url)).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = preset(settings().quality).anisotropy;
      t.repeat.set(repeat, repeat);
      return t;
    }));
  }
  return cache.get(key)!;
}

export interface PBRSet { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap?: THREE.Texture; aoMap?: THREE.Texture }

/**
 * PBR set from public/env/tex{512}/<name>_{diff,nor,rough,ao}.jpg. The texture tier (512 / 1024) comes from the
 * graphics preset; roughness/AO maps are only downloaded and uploaded when the material actually uses them.
 */
export async function loadPBR(name: string, maps: { rough?: boolean; ao?: boolean } = { rough: true }): Promise<PBRSet> {
  const dir = preset(settings().quality).textureTier === 512 ? 'env/tex512' : 'env/tex';
  const base = `${dir}/${name}`;
  const [map, normalMap, roughnessMap, aoMap] = await Promise.all([
    loadTexture(`${base}_diff.jpg`, true), loadTexture(`${base}_nor.jpg`),
    maps.rough ? loadTexture(`${base}_rough.jpg`) : Promise.resolve(undefined),
    maps.ao ? loadTexture(`${base}_ao.jpg`) : Promise.resolve(undefined),
  ]);
  return { map, normalMap, roughnessMap, aoMap };
}

/** Clone a PBR set with a given UV repeat (textures share the image). */
export function pbrRepeat(set: PBRSet, rx: number, ry = rx): PBRSet {
  const c = (t: THREE.Texture) => { const n = t.clone(); n.repeat.set(rx, ry); n.needsUpdate = true; return n; };
  return { map: c(set.map), normalMap: c(set.normalMap), roughnessMap: set.roughnessMap && c(set.roughnessMap), aoMap: set.aoMap && c(set.aoMap) };
}

export function loadHDR(url: string): Promise<THREE.DataTexture> {
  if (!cache.has(url)) cache.set(url, track(rgbeLoader.loadAsync(binUrl(url))).then((t) => { t.mapping = THREE.EquirectangularReflectionMapping; return t; }));
  return cache.get(url)!;
}

/** Dispose GPU resources (geometries, materials, textures) of an object tree. */
export function disposeObject(root: THREE.Object3D, textures = true) {
  root.traverse((o: any) => {
    o.geometry?.dispose?.();
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of ms) { if (textures) for (const k in m) { const t = m[k]; if (t && t.isTexture) t.dispose(); } m.dispose(); }
  });
}

/**
 * Unload cached assets whose URL starts with `prefix` (textures, HDRs, models): frees GPU memory and drops
 * CPU references so the next load starts clean. Used when leaving a course and for car models no longer shown.
 */
export async function releaseAssets(prefix: string, keep: (url: string) => boolean = () => false) {
  for (const [key, p] of [...cache.entries()]) {
    if (!key.startsWith(prefix) || keep(key)) continue;
    cache.delete(key);
    try {
      const v: any = await p;
      if (v?.isTexture) v.dispose();
      else if (v?.isObject3D) disposeObject(v);
    } catch { /* failed load: nothing to free */ }
  }
}
