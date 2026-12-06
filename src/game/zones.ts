// Drift zones: judged sections of each course. Mountain maps: the sharpest corners (found from the path
// curvature), marked with a glowing arch at the entry. Open maps: clear circular areas, marked with a ring on
// the ground. Points scored inside a zone (live combo + banked) give 1-3 stars when you leave it.
import * as THREE from 'three';
import type { Track } from '../world/track';
import type { DriftScorer } from './drift';
import type { Vehicle } from '../sim/vehicle';
import { t } from '../i18n';

export interface Zone {
  id: number;
  kind: 'path' | 'circle';
  i0: number; i1: number;           // path index range (path zones)
  cx: number; cz: number; r: number; // circle zones
  thresholds: [number, number, number];
  best: number;                     // best stars so far (from the profile)
}

export interface ZoneEvent { zone: number; stars: number; points: number }

export class ZoneSystem {
  readonly zones: Zone[] = [];
  readonly group = new THREE.Group();
  /** zone the car is in (-1 none), and its running points */
  current = -1;
  points = 0;
  private lastTotal = 0;
  private visited = new Set<number>();
  /** stars per zone earned in this run (best per zone) */
  readonly runStars: number[] = [];
  onFinish: (e: ZoneEvent) => void = () => {};
  private mats: THREE.Material[] = []; private geos: THREE.BufferGeometry[] = []; private texs: THREE.Texture[] = [];

  constructor(private track: Track, bestStars: Record<string, number>) {
    if (track.path.length) this.buildPathZones(); else this.buildCircleZones();
    for (const z of this.zones) { z.best = bestStars[z.id] ?? 0; this.runStars[z.id] = 0; }
    this.buildVisuals();
  }

  private buildPathZones() {
    const path = this.track.path, n = path.length;
    // heading change over +-10 points (~40 m): the path is smooth, so corners are spread over many points
    const turn = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = path[(i - 10 + n) % n], b = path[i], c = path[(i + 10) % n];
      let d = Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z);
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      turn[i] = Math.abs(d);
    }
    const order = Array.from(turn.keys()).sort((a, b) => turn[b] - turn[a]);
    const picked: number[] = [];
    const sep = Math.max(40, Math.floor(n / 10));
    for (const i of order) {
      if (picked.length >= 6 || turn[i] < 0.3) break;
      if (picked.every((p) => Math.min(Math.abs(p - i), n - Math.abs(p - i)) > sep)) picked.push(i);
    }
    picked.sort((a, b) => a - b);
    picked.forEach((c, k) => {
      const half = 14; // +-28 m around the apex
      const lenM = half * 2 * 2;
      const s = lenM / 56;
      this.zones.push({ id: k, kind: 'path', i0: (c - half + n) % n, i1: (c + half) % n, cx: 0, cz: 0, r: 0, thresholds: [Math.round(300 * s), Math.round(800 * s), Math.round(1600 * s)], best: 0 });
    });
  }

  private buildCircleZones() {
    // clear areas on the drivable pad: no walls within the radius
    const b = this.track.bounds, n = new THREE.Vector3(), r = 13;
    const cand: { x: number; z: number; free: number }[] = [];
    for (let x = b.min.x + 25; x <= b.max.x - 25; x += 8) for (let z = b.min.z + 25; z <= b.max.z - 25; z += 8) {
      let ok = true;
      for (let a = 0; a < 12 && ok; a++) for (const rr of [0, r * 0.5, r]) { const px = x + Math.cos(a / 12 * Math.PI * 2) * rr, pz = z + Math.sin(a / 12 * Math.PI * 2) * rr; if (this.track.wallPenetration(px, pz, 0.5, 1.5, n) > 0) { ok = false; break; } }
      if (ok && Math.abs(this.track.heightAt(x, z) - this.track.spawn.pos.y) < 1.5) cand.push({ x, z, free: Math.hypot(x - this.track.spawn.pos.x, z - this.track.spawn.pos.z) });
    }
    // three zones, spread out, nearest first
    cand.sort((a, b) => a.free - b.free);
    const pick: typeof cand = [];
    for (const c of cand) { if (pick.length >= 3) break; if (c.free > 18 && pick.every((p) => Math.hypot(p.x - c.x, p.z - c.z) > 34)) pick.push(c); }
    pick.forEach((c, k) => this.zones.push({ id: k, kind: 'circle', i0: 0, i1: 0, cx: c.x, cz: c.z, r, thresholds: [900, 2600, 5500], best: 0 }));
  }

  private buildVisuals() {
    const T = this.track;
    const glow = new THREE.MeshBasicMaterial({ color: 0xffa21a, toneMapped: false });
    const post = new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.6 });
    this.mats.push(glow, post);
    for (const z of this.zones) {
      if (z.kind === 'path') {
        const p = T.path[z.i0], q = T.path[(z.i0 + 1) % T.path.length];
        const tx = q.x - p.x, tz = q.z - p.z, L = Math.hypot(tx, tz) || 1, lx = -tz / L, lz = tx / L;
        const w = T.roadHalfWidth + 0.9;
        const g = new THREE.Group();
        const postGeo = new THREE.BoxGeometry(0.18, 5.2, 0.18); postGeo.translate(0, 2.6, 0);
        const beamGeo = new THREE.BoxGeometry(w * 2 + 0.2, 0.7, 0.12);
        const tex = bannerTexture(t('DRIFT ZONE {0}', z.id + 1)); this.texs.push(tex);
        const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
        this.mats.push(beam.material as THREE.Material); this.geos.push(postGeo, beamGeo);
        const a = new THREE.Mesh(postGeo, post), c = new THREE.Mesh(postGeo, post);
        a.position.set(-w, 0, 0); c.position.set(w, 0, 0); beam.position.set(0, 5.0, 0);
        const stripGeo = new THREE.BoxGeometry(0.2, 4.6, 0.2); stripGeo.translate(0, 2.3, 0); this.geos.push(stripGeo);
        const s1 = new THREE.Mesh(stripGeo, glow), s2 = new THREE.Mesh(stripGeo, glow); s1.position.set(-w, 0, 0.12); s2.position.set(w, 0, 0.12);
        g.add(a, c, beam, s1, s2);
        g.position.set(p.x, p.y, p.z); g.rotation.y = Math.atan2(lx, lz) - Math.PI / 2;
        this.group.add(g);
      } else {
        const y = T.heightAt(z.cx, z.cz) + 0.03;
        const ringGeo = new THREE.RingGeometry(z.r - 0.35, z.r, 64); ringGeo.rotateX(-Math.PI / 2); this.geos.push(ringGeo);
        const mat = new THREE.MeshBasicMaterial({ color: 0xffa21a, transparent: true, opacity: 0.55, toneMapped: false, depthWrite: false });
        this.mats.push(mat);
        const ring = new THREE.Mesh(ringGeo, mat); ring.position.set(z.cx, y, z.cz); ring.renderOrder = 2;
        const tex = bannerTexture(t('ZONE {0}', z.id + 1)); this.texs.push(tex);
        const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, toneMapped: false, depthWrite: false }));
        this.mats.push(sign.material); sign.scale.set(6, 1.1, 1); sign.position.set(z.cx, y + 3.2, z.cz);
        this.group.add(ring, sign);
      }
    }
    this.group.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  }

  /** which zone contains the car (path index from the game's road tracker) */
  private zoneAt(v: Vehicle, pathIdx: number) {
    for (const z of this.zones) {
      if (z.kind === 'path') {
        const inRange = z.i0 <= z.i1 ? pathIdx >= z.i0 && pathIdx <= z.i1 : pathIdx >= z.i0 || pathIdx <= z.i1;
        if (inRange) return z.id;
      } else if (Math.hypot(v.position.x - z.cx, v.position.z - z.cz) < z.r) return z.id;
    }
    return -1;
  }

  update(v: Vehicle, scorer: DriftScorer, pathIdx: number) {
    const live = scorer.total + scorer.current * scorer.multiplier;
    const gain = live - this.lastTotal; this.lastTotal = live;
    const z = this.zoneAt(v, pathIdx);
    if (z !== this.current) {
      if (this.current >= 0) this.finish(this.current);
      this.current = z; this.points = 0;
      if (z >= 0) this.visited.add(z);
    } else if (z >= 0 && gain > 0) this.points += gain;
  }

  private finish(id: number) {
    const zone = this.zones[id];
    const p = Math.round(this.points);
    const stars = p >= zone.thresholds[2] ? 3 : p >= zone.thresholds[1] ? 2 : p >= zone.thresholds[0] ? 1 : 0;
    this.runStars[id] = Math.max(this.runStars[id] ?? 0, stars);
    this.onFinish({ zone: id, stars, points: p });
  }

  /** the run ends inside a zone: its points count (they used to be dropped without stars) */
  leave() { if (this.current >= 0) { this.finish(this.current); this.current = -1; this.points = 0; } }

  reset() { this.current = -1; this.points = 0; this.lastTotal = 0; this.visited.clear(); for (const z of this.zones) this.runStars[z.id] = 0; }

  dispose() { this.group.removeFromParent(); this.mats.forEach((m) => m.dispose()); this.geos.forEach((g) => g.dispose()); this.texs.forEach((t) => t.dispose()); }
}

function bannerTexture(text: string) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#121316'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#ffa21a'; g.fillRect(0, 0, 512, 8); g.fillRect(0, 88, 512, 8);
  g.font = 'bold italic 52px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff';
  g.fillText(text, 256, 50, 492);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
