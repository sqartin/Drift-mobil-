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

/** Load profiling + cooperative yielding: records the time since the previous mark and gives the browser a
 *  frame, so map building never blocks the main thread in one multi-second chunk. */
export const loadProfile: { name: string; ms: number; at: number }[] = [];
let lastMark = 0;
export function markStart() { loadProfile.length = 0; lastMark = performance.now(); }
export async function stage(name: string) {
  const now = performance.now();
  loadProfile.push({ name, ms: Math.round(now - lastMark), at: Math.round(now) });
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  lastMark = performance.now();
}

export enum Surface { Asphalt = 0, Concrete = 1, Gravel = 2, Grass = 3 }

interface Ground { geometry: THREE.BufferGeometry; grip: number; surface: Surface }

interface Seg { ax: number; az: number; bx: number; bz: number; nx: number; nz: number; len: number; thick: number; top: number; vis: number }

const _ray = new THREE.Ray();

export class Track implements PhysicsWorld {
  readonly group = new THREE.Group();
  /** the world is lit without the environment map (GraphicsPreset.worldEnv = false, see render/lite.ts) */
  liteWorld = false;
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
  /** grip of the main road surface (1 asphalt, ~0.72 gravel): corner speeds for the AI / guide line */
  roadGrip = 1;
  lamps: LampSpot[] = [];
  env!: TrackEnv;
  /** Optional per-frame animation hooks (e.g. blinking signs). */
  updaters: ((t: number) => void)[] = [];
  /** knock-over traffic cones (maps that have them) */
  cones: import('./cones').ConeField | null = null;
  bounds = new THREE.Box3();

  addGround(geometry: THREE.BufferGeometry, grip: number, surface: Surface) {
    // geometry must be in world space; all grounds are merged into ONE BVH on finalize()
    this.grounds.push({ geometry, grip, surface });
    geometry.computeBoundingBox();
    this.bounds.union(geometry.boundingBox!);
    this.groundBVH = null;
  }

  private groundBVH: MeshBVH | null = null;
  private groundSurface: Uint8Array = new Uint8Array(0);   // per merged vertex -> ground index
  private groundGrip: Float32Array = new Float32Array(0);
  private groundKind: Uint8Array = new Uint8Array(0);

  /** Merge every ground into one position-only geometry + BVH (one raycast per wheel instead of one per ground). */
  private buildGroundBVH() {
    let nv = 0, ni = 0;
    for (const g of this.grounds) { nv += g.geometry.getAttribute('position').count; ni += g.geometry.index ? g.geometry.index.count : g.geometry.getAttribute('position').count; }
    const pos = new Float32Array(nv * 3), idx = new Uint32Array(ni), surf = new Uint8Array(nv);
    let vo = 0, io = 0;
    this.grounds.forEach((g, gi) => {
      const p = g.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) { pos[(vo + i) * 3] = p.getX(i); pos[(vo + i) * 3 + 1] = p.getY(i); pos[(vo + i) * 3 + 2] = p.getZ(i); surf[vo + i] = gi; }
      if (g.geometry.index) { const a = g.geometry.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo; io += a.length; }
      else { for (let i = 0; i < p.count; i++) idx[io + i] = vo + i; io += p.count; }
      vo += p.count;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.groundBVH = new MeshBVH(geo, { maxLeafTris: 8 });
    this.groundSurface = surf;
    this.groundGrip = Float32Array.from(this.grounds.map((g) => g.grip));
    this.groundKind = Uint8Array.from(this.grounds.map((g) => g.surface));
  }

  /**
   * Call once after the map is built: merges ground collision, freezes static transforms (no per-frame
   * matrix updates for thousands of objects) and gives instanced shadow casters their own depth
   * materials. three.js renders all casters with one shared depth material; mixing instanced and
   * non-instanced casters flips its program state on every draw (measured: ~13 MB/8 s of allocations
   * from program-parameter re-evaluation).
   */
  finalize(shadowCasters: 'none' | 'props' | 'all' = 'all') {
    this.buildGroundBVH();
    // shadow-caster policy from the graphics preset (the car always casts)
    if (shadowCasters !== 'all') this.group.traverse((o: any) => { if (o.castShadow && (shadowCasters === 'none' || o.userData.shadowClass === 'tree')) o.castShadow = false; });
    this.group.updateMatrixWorld(true);
    this.splitForCulling(320);
    this.group.updateMatrixWorld(true);
    this.group.traverse((o) => { o.matrixAutoUpdate = false; });
    this.group.matrixWorldAutoUpdate = false;
    // see CarView: avoid the two-pass transparent path that re-evaluates shader programs every frame
    this.group.traverse((o: any) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) if (m.transparent && m.side === THREE.DoubleSide) m.forceSinglePass = true; });
    const depthInst = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    const depthInstColor = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.group.traverse((o: any) => {
      if (!o.isInstancedMesh || !o.castShadow) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.map && m.alphaTest > 0) return; // alpha-tested (foliage): three caches a per-material depth variant
      o.customDepthMaterial = o.instanceColor ? depthInstColor : depthInst;
    });
    this.ownedMaterials.push(depthInst, depthInstColor);
  }
  /** stats for the perf report */
  cullingStats = { meshesSplit: 0, meshCells: 0, instancedSplit: 0, instancedCells: 0 };

  /**
   * Splits map-spanning meshes into spatial cells so frustum culling (main + shadow pass) can skip them.
   * Sub-meshes share the original BufferAttributes (uploaded once); only the index is per cell.
   */
  private splitForCulling(cell: number) {
    const meshes: THREE.Mesh[] = [];
    this.group.traverse((o: any) => { if (o.isMesh && o.frustumCulled !== false && o.geometry?.index) meshes.push(o); });
    const tmp = new THREE.Vector3();
    for (const m of meshes) {
      const geo = m.geometry as THREE.BufferGeometry;
      if ((m as any).isInstancedMesh) {
        // the spread of the instances matters here, not the size of one instance's geometry
        const im = m as THREE.InstancedMesh;
        if (!im.boundingSphere) im.computeBoundingSphere();
        // only worth extra draw calls when the batch carries real vertex work (posts/reflectors stay one draw)
        const trisTotal = (geo.index ? geo.index.count / 3 : geo.getAttribute('position').count / 3) * im.count;
        if (im.boundingSphere!.radius >= cell * 0.5 && trisTotal > 8000) this.splitInstanced(im, cell * 0.6);
        continue;
      }
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      if (geo.boundingSphere!.radius < cell * 0.9 || Array.isArray(m.material) || geo.groups.length > 1) continue;
      if (!m.matrixWorld.equals(new THREE.Matrix4()) && m.parent !== this.group) continue; // world-space geometry only
      const pos = geo.getAttribute('position'), idx = geo.index!.array;
      const cells = new Map<string, number[]>();
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t], b = idx[t + 1], c = idx[t + 2];
        const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
        const k = `${Math.floor(cx / cell)},${Math.floor(cz / cell)}`;
        let arr = cells.get(k); if (!arr) { arr = []; cells.set(k, arr); }
        arr.push(a, b, c);
      }
      if (cells.size < 2) continue;
      const parent = m.parent!;
      for (const tri of cells.values()) {
        const sub = new THREE.BufferGeometry();
        for (const name in geo.attributes) sub.setAttribute(name, geo.attributes[name]);
        sub.setIndex(new THREE.BufferAttribute(pos.count > 65535 ? new Uint32Array(tri) : new Uint16Array(tri), 1));
        const box = new THREE.Box3();
        for (let i = 0; i < tri.length; i++) box.expandByPoint(tmp.fromBufferAttribute(pos, tri[i]));
        sub.boundingBox = box; sub.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        const sm = new THREE.Mesh(sub, m.material);
        sm.castShadow = m.castShadow; sm.receiveShadow = m.receiveShadow; sm.renderOrder = m.renderOrder; sm.name = m.name; sm.userData = m.userData;
        sm.position.copy(m.position); sm.quaternion.copy(m.quaternion); sm.scale.copy(m.scale);
        parent.add(sm);
      }
      parent.remove(m);
      this.cullingStats.meshesSplit++; this.cullingStats.meshCells += cells.size;
    }
  }

  private splitInstanced(im: THREE.InstancedMesh, cell: number) {
    if (im.count < 8) return;
    const groups = new Map<string, number[]>();
    const mtx = new THREE.Matrix4(), p = new THREE.Vector3();
    for (let i = 0; i < im.count; i++) {
      im.getMatrixAt(i, mtx); p.setFromMatrixPosition(mtx);
      const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
      let a = groups.get(k); if (!a) { a = []; groups.set(k, a); } a.push(i);
    }
    if (groups.size < 2) return;
    const parent = im.parent!; const col = new THREE.Color();
    for (const ids of groups.values()) {
      const sub = new THREE.InstancedMesh(im.geometry, im.material, ids.length);
      ids.forEach((id, j) => { im.getMatrixAt(id, mtx); sub.setMatrixAt(j, mtx); if (im.instanceColor) { im.getColorAt(id, col); sub.setColorAt(j, col); } });
      sub.computeBoundingSphere();
      sub.castShadow = im.castShadow; sub.receiveShadow = im.receiveShadow; sub.userData = im.userData; sub.renderOrder = im.renderOrder; sub.visible = im.visible;
      if ((im as any).customDepthMaterial) (sub as any).customDepthMaterial = (im as any).customDepthMaterial;
      parent.add(sub);
    }
    parent.remove(im);
    this.cullingStats.instancedSplit++; this.cullingStats.instancedCells += groups.size;
  }

  readonly ownedMaterials: THREE.Material[] = [];
  readonly ownedTargets: { dispose(): void }[] = [];

  /**
   * One-sided wall from a to b. The free (drivable) side is to the RIGHT of a->b for a driver
   * travelling a->b (Y up, so right = forward x up; normal = (-dz, dx)). `thick` is how far behind the
   * wall a point is still pushed back (prevents tunnelling).
   */
  addWall(ax: number, az: number, bx: number, bz: number, thick = 1.5, top = 1e9, visualTop = 1e9) {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const s: Seg = { ax, az, bx, bz, nx: -dz / len, nz: dx / len, len, thick, top, vis: visualTop };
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
    // posts (trees, poles) are too thin to hide the car: they never occlude the camera (visualTop 0)
    for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; this.addWall(a[0], a[1], b[0], b[1], r, 1e9, 0); }
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, hit: RayHit): boolean {
    if (!this.groundBVH) this.buildGroundBVH();
    _ray.origin.copy(origin); _ray.direction.copy(dir);
    const h = this.groundBVH!.raycastFirst(_ray, THREE.DoubleSide, 0, maxDist);
    if (!h || h.distance > maxDist || !h.face) return false;
    const gi = this.groundSurface[h.face.a];
    hit.dist = h.distance; hit.grip = this.groundGrip[gi]; hit.surface = this.groundKind[gi];
    hit.normal.copy(h.face.normal); if (hit.normal.dot(dir) > 0) hit.normal.negate();
    return true;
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

  private camStamp = new Uint32Array(0); private camStampId = 0;
  /**
   * Camera occlusion against walls: first crossing of the segment a->b (world, with heights) with a wall
   * that is taller than the line at that point (low guardrails do not block a camera above them).
   * Returns the fraction 0..1 along a->b, or 1 if clear. Only grid cells along the segment are visited.
   */
  cameraRay(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    if (this.camStamp.length < this.segs.length) this.camStamp = new Uint32Array(this.segs.length + 64);
    const id = ++this.camStampId;
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(L / (this.cell * 0.5)));
    let best = 1;
    for (let k = 0; k <= steps; k++) {
      const x = ax + dx * k / steps, z = az + dz * k / steps;
      const arr = this.grid.get(Math.floor(x / this.cell) * 73856093 ^ Math.floor(z / this.cell) * 19349663);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) {
        const si = arr[i];
        if (this.camStamp[si] === id) continue;
        this.camStamp[si] = id;
        const s = this.segs[si];
        // 2D segment intersection: a + t*(b-a) = s.a + u*(s.b-s.a)
        const ex = s.bx - s.ax, ez = s.bz - s.az;
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-9) continue;
        const qx = s.ax - ax, qz = s.az - az;
        const t = (qx * ez - qz * ex) / den, u = (qx * dz - qz * dx) / den;
        if (t < 0 || t >= best || u < 0 || u > 1) continue;
        const y = ay + (by - ay) * t;
        const wallBase = this.groundGuess(s);
        if (y - wallBase < s.vis) best = t;
      }
    }
    return best;
  }
  /** How much higher a camera at (x,y,z) must be to clear a wall it is standing in (0 if clear). */
  cameraClearance(x: number, y: number, z: number): number {
    const arr = this.grid.get(Math.floor(x / this.cell) * 73856093 ^ Math.floor(z / this.cell) * 19349663);
    if (!arr) return 0;
    let need = 0;
    for (let i = 0; i < arr.length; i++) {
      const s = this.segs[arr[i]];
      if (s.vis > 50 || s.vis <= 0) continue; // tall walls are handled by pulling in; posts never block
      const px = x - s.ax, pz = z - s.az, t = (px * (s.bx - s.ax) + pz * (s.bz - s.az)) / (s.len * s.len);
      if (t < 0 || t > 1) continue;
      const d = px * s.nx + pz * s.nz;
      if (d > 0.3 || d < -1.2) continue;
      const h = y - this.groundGuess(s);
      if (h < s.vis + 0.25) need = Math.max(need, s.vis + 0.25 - h);
    }
    return need;
  }
  /** ground height near a wall (cached per segment) for its visual height test */
  private segBase = new Map<Seg, number>();
  private groundGuess(s: Seg) {
    let b = this.segBase.get(s);
    if (b === undefined) { b = this.heightAt((s.ax + s.bx) / 2 + s.nx * 0.5, (s.az + s.bz) / 2 + s.nz * 0.5); this.segBase.set(s, b); }
    return b;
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
    for (const m of this.ownedMaterials) m.dispose();
    for (const t of this.ownedTargets) t.dispose();
    for (const g of this.grounds) g.geometry.dispose();
    this.groundBVH?.geometry.dispose();
    this.group.traverse((o: any) => {
      if (o.isInstancedMesh) o.dispose();
      // textures are not freed by material.dispose(); cached ones are released by releaseAssets()
      const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of ms) for (const k in m) { const t = m[k]; if (t && t.isTexture) t.dispose(); }
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: any) => m.dispose());
    });
  }
}
