// Procedural Japanese roadside details + helpers for placing GLB props.
import * as THREE from 'three';
import { Track } from './track';
import { loadGLTF } from '../render/assets';

/** Canvas texture helper */
export function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

let chevronTex: THREE.Texture | null = null;
/** Japanese curve delineator (矢羽根): white arrow on blue, reflective. */
export function chevronMaterial() {
  chevronTex ??= canvasTex(128, 192, (c) => {
    c.fillStyle = '#1b4fb8'; c.fillRect(0, 0, 128, 192);
    c.strokeStyle = '#fff'; c.lineWidth = 6; c.strokeRect(6, 6, 116, 180);
    c.fillStyle = '#fff'; c.beginPath(); c.moveTo(30, 40); c.lineTo(90, 96); c.lineTo(30, 152); c.lineTo(52, 152); c.lineTo(108, 96); c.lineTo(52, 40); c.closePath(); c.fill();
  });
  return new THREE.MeshStandardMaterial({ map: chevronTex, roughness: 0.35, metalness: 0.1, emissive: 0xffffff, emissiveMap: chevronTex, emissiveIntensity: 0.06 });
}

/** Chevron sign on a pole; faces the road (facing = yaw so +Z of sign faces oncoming traffic). */
export function chevronSigns(track: Track, items: { pos: THREE.Vector3; yaw: number }[]) {
  if (!items.length) return;
  const sign = new THREE.PlaneGeometry(0.55, 0.8); sign.translate(0, 1.6, 0.03);
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6); pole.translate(0, 0.8, 0);
  const smat = chevronMaterial();
  const pmat = new THREE.MeshStandardMaterial({ color: 0xbfc3c6, metalness: 0.6, roughness: 0.4 });
  const a = new THREE.InstancedMesh(sign, smat, items.length), b = new THREE.InstancedMesh(pole, pmat, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  items.forEach((it, i) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), it.yaw); m.compose(it.pos, q, new THREE.Vector3(1, 1, 1)); a.setMatrixAt(i, m); b.setMatrixAt(i, m); });
  a.computeBoundingSphere(); b.computeBoundingSphere(); b.castShadow = true;
  track.group.add(a, b);
}

/** Orange curve mirror (カーブミラー) with convex reflective disc. */
export function curveMirror(env: THREE.Texture | null) {
  const g = new THREE.Group();
  const orange = new THREE.MeshStandardMaterial({ color: 0xf26b1d, roughness: 0.45, metalness: 0.2 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 3.2, 8), orange); pole.position.y = 1.6; g.add(pole);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.04, 6, 24), orange); rim.position.set(0, 3.05, 0.12); g.add(rim);
  const back = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), orange); back.position.set(0, 3.05, 0.1); back.rotation.y = Math.PI; g.add(back);
  const mirror = new THREE.Mesh(new THREE.SphereGeometry(0.9, 20, 12, 0, Math.PI * 2, 0, 0.5), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.05, envMap: env ?? undefined }));
  mirror.rotation.x = Math.PI / 2; mirror.position.set(0, 3.05, -0.69); g.add(mirror);
  const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.12, 20, 1, true, -Math.PI / 2, Math.PI), orange);
  visor.rotation.x = Math.PI / 2; visor.position.set(0, 3.05, 0.16); g.add(visor);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

/** Sagging wires between utility poles (Japanese overhead lines). */
export function wires(track: Track, poles: THREE.Vector3[], heights: number[], color = 0x16181a) {
  if (poles.length < 2) return;
  const pos: number[] = [];
  for (let i = 0; i < poles.length - 1; i++) {
    const a = poles[i], b = poles[i + 1];
    if (a.distanceTo(b) > 70) continue;
    for (const h of heights) for (const lat of [-0.7, 0.0, 0.7]) {
      const N = 10;
      const dir = new THREE.Vector3().subVectors(b, a); dir.y = 0; dir.normalize();
      const side = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(lat);
      for (let k = 0; k < N; k++) {
        for (const kk of [k, k + 1]) {
          const t = kk / N;
          const p = new THREE.Vector3().lerpVectors(a, b, t).add(side);
          p.y += h - Math.sin(Math.PI * t) * 0.9;
          pos.push(p.x, p.y, p.z);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
  track.group.add(l);
}

/** Place many copies of a GLB prop as GPU instances: one draw call per sub-mesh. */
export async function placeProps(track: Track, url: string, items: { pos: THREE.Vector3; yaw: number; scale?: number }[], opts: { shadow?: boolean; collide?: { hx: number; hz: number } | { r: number }; local?: THREE.Matrix4 } = {}) {
  if (!items.length) return [] as THREE.Object3D[];
  const src = await loadGLTF(url);
  src.updateMatrixWorld(true);
  const parts: { geo: THREE.BufferGeometry; mat: THREE.Material | THREE.Material[]; local: THREE.Matrix4 }[] = [];
  src.traverse((o: any) => { if (o.isMesh) parts.push({ geo: o.geometry, mat: o.material, local: o.matrixWorld.clone() }); });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const out: THREE.Object3D[] = [];
  for (const p of parts) {
    const im = new THREE.InstancedMesh(p.geo, p.mat, items.length);
    items.forEach((it, i) => { q.setFromAxisAngle(up, it.yaw); sc.setScalar(it.scale ?? 1); m.compose(it.pos, q, sc); if (opts.local) m.multiply(opts.local); m.multiply(p.local); im.setMatrixAt(i, m); });
    im.computeBoundingSphere();
    im.castShadow = !!opts.shadow; im.receiveShadow = true;
    track.group.add(im); out.push(im);
  }
  for (const it of items) {
    if (opts.collide) {
      const s = it.scale ?? 1;
      if ('r' in opts.collide) track.addPost(it.pos.x, it.pos.z, opts.collide.r * s);
      else track.addBox(it.pos.x, it.pos.z, opts.collide.hx * s, opts.collide.hz * s, it.yaw);
    }
  }
  return out;
}

/** street_lamp.glb: pole sits at local z=+1.70 with the arm toward -Z. This moves the pole to the origin, arm toward +Z. */
export const LAMP_FIX = new THREE.Matrix4().makeRotationY(Math.PI).multiply(new THREE.Matrix4().makeTranslation(0, 0, -1.7));

/** Emissive glowing lamp head (no real light; the light pool provides lighting). */
export function lampGlowMaterial(color: number, intensity = 4) {
  return new THREE.MeshStandardMaterial({ color: 0x222222, emissive: color, emissiveIntensity: intensity, roughness: 0.4 });
}
