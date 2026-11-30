// Track: scene content + physics queries (ground raycasts via BVH, 2D wall collision).
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { PhysicsWorld, RayHit } from '../sim/vehicle';

export type TimeOfDay = 'day' | 'dusk' | 'night';

export interface TrackEnv {
  time: TimeOfDay;
  hdri: string;
  hdriIntensity: number;     // environment (IBL) intensity
  background: 'hdri' | 'color';
  bgColor: number;
  bgBlur: number;
  sunDir: THREE.Vector3;     // direction TO the sun/moon
  sunColor: number;
  sunIntensity: number;
  hemiSky: number; hemiGround: number; hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  ambience: 'forest' | 'night' | 'industrial' | 'city' | null;
  bloom: number;             // bloom intensity
  headlights: boolean;       // car lights on by default
}

export interface SpawnPoint { pos: THREE.Vector3; heading: number }

/** Point lights placed around the track; a small pool of real lights is moved to the nearest ones. */
export interface LampSpot { pos: THREE.Vector3; color: number; intensity: number; distance: number }

export enum Surface { Asphalt = 0, Concrete = 1, Gravel = 2, Grass = 3 }

interface Ground { bvh: MeshBVH; grip: number; surface: Surface }

interface Seg { ax: number; az: number; bx: number; bz: number; nx: number; nz: number; len: number; thick: number; top: number }

const _ray = new THREE.Ray();

export class Track implements PhysicsWorld {
  readonly group = new THREE.Group();
  readonly grounds: Ground[] = [];
  readonly segs: Seg[] = [];
  private grid = new Map<number, number[]>();
  private readonly cell = 10;
  spawn: SpawnPoint = { pos: new THREE.Vector3(), heading: 0 };
  /** points along the drivable area used to respawn the car (pos + heading) */
  respawns: SpawnPoint[] = [];
  /** road centre line (closed loop) for AI/bots and off-road recovery; empty on open-area maps */
  path: THREE.Vector3[] = [];
  roadHalfWidth = 0;
  lamps: LampSpot[] = [];
  env!: TrackEnv;
  /** Optional per-frame animation hooks (e.g. blinking signs). */
  updaters: ((t: number) => void)[] = [];
  bounds = new THREE.Box3();

  addGround(geometry: THREE.BufferGeometry, grip: number, surface: Surface) {
    // geometry must be in world space; BVH built once
    const g = geometry.index ? geometry : geometry;
    const bvh = new MeshBVH(g, { maxLeafTris: 8 });
    this.grounds.push({ bvh, grip, surface });
    g.computeBoundingBox();
    this.bounds.union(g.boundingBox!);
  }

  /**
   * One-sided wall from a to b. The free (drivable) side is to the RIGHT of a->b for a driver
   * travelling a->b (Y up, so right = forward x up; normal = (-dz, dx)). `thick` is how far behind the
   * wall a point is still pushed back (prevents tunnelling).
   */
  addWall(ax: number, az: number, bx: number, bz: number, thick = 1.5, top = 1e9) {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const s: Seg = { ax, az, bx, bz, nx: -dz / len, nz: dx / len, len, thick, top };
    const idx = this.segs.push(s) - 1;
    const minX = Math.min(ax, bx) - thick, maxX = Math.max(ax, bx) + thick;
    const minZ = Math.min(az, bz) - thick, maxZ = Math.max(az, bz) + thick;
    for (let cx = Math.floor(minX / this.cell); cx <= Math.floor(maxX / this.cell); cx++) {
      for (let cz = Math.floor(minZ / this.cell); cz <= Math.floor(maxZ / this.cell); cz++) {
        const k = cx * 73856093 ^ cz * 19349663;
        let arr = this.grid.get(k); if (!arr) { arr = []; this.grid.set(k, arr); }
        arr.push(idx);
      }
    }
  }

  /** Solid oriented box obstacle (container, building, pillar) as 4 outward-facing walls. */
  addBox(cx: number, cz: number, hx: number, hz: number, angle: number, top = 1e9) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const p = (lx: number, lz: number) => [cx + lx * c + lz * s, cz - lx * s + lz * c];
    const a = p(-hx, -hz), b = p(hx, -hz), d = p(hx, hz), e = p(-hx, hz);
    const t = Math.min(hx, hz) + 0.2;
    // outward normals: each edge's right-hand side (for travel a->b) is outside the box
    this.addWall(a[0], a[1], e[0], e[1], t, top);
    this.addWall(e[0], e[1], d[0], d[1], t, top);
    this.addWall(d[0], d[1], b[0], b[1], t, top);
    this.addWall(b[0], b[1], a[0], a[1], t, top);
  }

  /** Circular obstacle (pole, tree trunk) approximated by an octagon. */
  addPost(cx: number, cz: number, r: number) {
    const n = 8; const pts: number[][] = [];
    for (let i = 0; i < n; i++) { const a = -i / n * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; this.addWall(a[0], a[1], b[0], b[1], r, 1e9); }
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, hit: RayHit): boolean {
    _ray.origin.copy(origin); _ray.direction.copy(dir);
    let best = maxDist; let found = false;
    for (const g of this.grounds) {
      const h = g.bvh.raycastFirst(_ray, THREE.DoubleSide, 0, best);
      if (h && h.distance < best) {
        best = h.distance; found = true;
        hit.dist = h.distance; hit.grip = g.grip; hit.surface = g.surface;
        if (h.face) { hit.normal.copy(h.face.normal); if (hit.normal.dot(dir) > 0) hit.normal.negate(); }
      }
    }
    return found;
  }

  wallPenetration(x: number, z: number, y: number, radius: number, outN: THREE.Vector3): number {
    const k = Math.floor(x / this.cell) * 73856093 ^ Math.floor(z / this.cell) * 19349663;
    const arr = this.grid.get(k);
    if (!arr) return 0;
    let bestDepth = 0;
    for (let i = 0; i < arr.length; i++) {
      const s = this.segs[arr[i]];
      if (y > s.top) continue;
      const px = x - s.ax, pz = z - s.az;
      const t = (px * (s.bx - s.ax) + pz * (s.bz - s.az)) / (s.len * s.len);
      if (t < -0.02 || t > 1.02) continue;
      const d = px * s.nx + pz * s.nz; // signed distance, + = free side
      if (d < radius && d > -s.thick) {
        const depth = radius - d;
        // pick the shallowest correction among overlapping walls (corner handling)
        if (bestDepth === 0 || depth < bestDepth) { bestDepth = depth; outN.set(s.nx, 0, s.nz); }
      }
    }
    return bestDepth;
  }

  /** Height of ground at x,z (raycast from above). */
  heightAt(x: number, z: number, from = 500): number {
    const h: RayHit = { dist: 0, normal: new THREE.Vector3(), grip: 1, surface: 0 };
    if (this.raycast(new THREE.Vector3(x, from, z), new THREE.Vector3(0, -1, 0), from * 2, h)) return from - h.dist;
    return 0;
  }

  nearestRespawn(p: THREE.Vector3): SpawnPoint {
    let best = this.spawn, bd = Infinity;
    for (const r of this.respawns) { const d = r.pos.distanceToSquared(p); if (d < bd) { bd = d; best = r; } }
    return best;
  }

  dispose() {
    this.group.traverse((o: any) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: any) => m.dispose());
    });
  }
}
