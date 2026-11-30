// Helpers for flat "lot" maps (industrial yard, parking lot).
import * as THREE from 'three';
import { Track, Surface } from '../track';
import { pbrRepeat, PBRSet } from '../../render/assets';
import { canvasTex } from '../props';
import { settings } from '../../settings';
import { preset } from '../../render/presets';

/** Ground slab with BVH collision. */
export function groundSlab(track: Track, w: number, d: number, pbr: PBRSet, tile: number, color = 0xffffff, surface = Surface.Concrete, grip = 0.97, y = 0, cx = 0, cz = 0) {
  const g = new THREE.PlaneGeometry(w, d, 8, 8); g.rotateX(-Math.PI / 2); g.translate(cx, y, cz);
  const set = pbrRepeat(pbr, w / tile, d / tile);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, color }));
  m.receiveShadow = true; track.group.add(m);
  track.addGround(g, grip, surface);
  return m;
}

/** Transparent painted-markings decal over an area, drawn with a 2D canvas (1 px = res metres). */
export function paintDecal(track: Track, w: number, d: number, draw: (g: CanvasRenderingContext2D, px: (m: number) => number) => void, res = 0.06, y = 0.012, cx = 0, cz = 0) {
  // canvas markings follow the texture tier (a 3000x2080 RGBA canvas is ~33 MB of VRAM with mips)
  if (preset(settings().quality).textureTier === 512) res *= 1.8;
  const W = Math.min(4096, Math.ceil(w / res)), H = Math.min(4096, Math.ceil(d / res));
  const sx = W / w;
  const tex = canvasTex(W, H, (g) => {
    g.clearRect(0, 0, W, H);
    g.save(); g.translate(W / 2, H / 2);
    draw(g, (m) => m * sx);
    g.restore();
    // wear: erase random speckles so paint looks old
    const img = g.getImageData(0, 0, W, H);
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > 0) img.data[i] *= 0.55 + Math.random() * 0.45;
    g.putImageData(img, 0, 0);
  });
  tex.anisotropy = 8;
  const geo = new THREE.PlaneGeometry(w, d); geo.rotateX(-Math.PI / 2); geo.translate(cx, y, cz);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  mesh.receiveShadow = true; mesh.renderOrder = 0;
  track.group.add(mesh);
  return mesh;
}

/** Perimeter of one-sided walls around a rectangle (free side inside). */
export function perimeter(track: Track, hw: number, hd: number, cx = 0, cz = 0) {
  const a = [cx - hw, cz - hd], b = [cx + hw, cz - hd], c = [cx + hw, cz + hd], d = [cx - hw, cz + hd];
  // free side (right of travel a->b) faces the interior
  track.addWall(a[0], a[1], b[0], b[1], 3); track.addWall(b[0], b[1], c[0], c[1], 3);
  track.addWall(c[0], c[1], d[0], d[1], 3); track.addWall(d[0], d[1], a[0], a[1], 3);
}

/** Box building with textured walls + roof; returns mesh. Collision added. */
export function building(track: Track, cx: number, cz: number, w: number, d: number, h: number, yaw: number, wallMat: THREE.Material, roofMat: THREE.Material, collide = true) {
  const g = new THREE.BoxGeometry(w, h, d);
  // UVs in metres so tiled textures keep scale
  const uv = g.getAttribute('uv'), n = g.getAttribute('normal'), p = g.getAttribute('position');
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    const u = nx > 0.5 ? p.getZ(i) : p.getX(i), v = ny > 0.5 ? p.getZ(i) : p.getY(i);
    uv.setXY(i, u / 4, v / 4);
  }
  g.translate(0, h / 2, 0);
  const mats = [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat];
  const m = new THREE.Mesh(g, mats);
  m.position.set(cx, 0, cz); m.rotation.y = yaw; m.castShadow = true; m.receiveShadow = true;
  track.group.add(m);
  if (collide) track.addBox(cx, cz, w / 2, d / 2, yaw);
  return m;
}

/** Window-grid facade texture for distant city blocks (emissive at night). */
export function windowTexture(seed: number, lit: number) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return canvasTex(256, 512, (g) => {
    g.fillStyle = '#1a1c20'; g.fillRect(0, 0, 256, 512);
    for (let y = 8; y < 512; y += 24) for (let x = 8; x < 256; x += 20) {
      const on = rnd() < lit;
      const warm = rnd() < 0.7;
      g.fillStyle = on ? (warm ? `rgba(255,${200 + rnd() * 40 | 0},${130 + rnd() * 60 | 0},1)` : 'rgba(190,220,255,1)') : 'rgba(40,46,56,1)';
      g.fillRect(x, y, 12, 14);
    }
  });
}

/** Ring of distant city blocks (visual only). */
export function skyline(track: Track, radius: number, count: number, seed: number, night: boolean) {
  const tex = windowTexture(seed, night ? 0.35 : 0.08);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshStandardMaterial({ color: 0x55585e, map: tex, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? tex : null, emissiveIntensity: night ? 0.9 : 0, roughness: 0.8 });
  const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
  const im = new THREE.InstancedMesh(geo, mat, count);
  let s = seed; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const m = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const a = i / count * Math.PI * 2 + rnd() * 0.05;
    const r = radius + rnd() * radius * 0.5;
    const w = 14 + rnd() * 26, d = 14 + rnd() * 26, h = 18 + rnd() * rnd() * 110;
    m.compose(new THREE.Vector3(Math.cos(a) * r, -1, Math.sin(a) * r), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a), new THREE.Vector3(w, h, d));
    im.setMatrixAt(i, m);
  }
  im.computeBoundingSphere();
  track.group.add(im);
  // UV scale per instance is uniform: texture repeats 1x per face; acceptable for distant blocks
}

/** Instanced simple geometry (e.g. wheel stops, light towers). */
export function instances(track: Track, geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], shadow = false) {
  if (!mats.length) return null;
  const im = new THREE.InstancedMesh(geo, mat, mats.length);
  mats.forEach((m, i) => im.setMatrixAt(i, m)); im.computeBoundingSphere(); im.castShadow = shadow; im.receiveShadow = true;
  track.group.add(im);
  return im;
}

export const M4 = (x: number, y: number, z: number, yaw = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(sx, sy, sz));
