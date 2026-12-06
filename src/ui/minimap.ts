// HUD mini map: heading-up, centred on the car. The course (road ribbon on touge maps, walls/barriers on
// open-area maps) is pre-rendered once into an offscreen canvas; each update only blits it rotated.
import type { Track } from '../world/track';

const SIZE = 132;        // CSS px
const RANGE = 150;       // metres from centre to edge of the map
const PPM = 1.6;         // offscreen pixels per metre

export class Minimap {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private map: HTMLCanvasElement | null = null;
  private minX = 0; private minZ = 0;
  private dpr = Math.min(2, window.devicePixelRatio || 1);
  private timer = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('canvas');
    this.el.className = 'minimap';
    this.el.width = this.el.height = Math.round(SIZE * this.dpr);
    this.ctx = this.el.getContext('2d')!;
    parent.appendChild(this.el);
  }

  setTrack(track: Track | null) {
    this.map = null;
    if (!track) return;
    const path = track.path, segs = track.segs;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const grow = (x: number, z: number) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); };
    for (const p of path) grow(p.x, p.z);
    if (!path.length) for (const s of segs) { grow(s.ax, s.az); grow(s.bx, s.bz); }
    if (!isFinite(minX)) return;
    const pad = 30;
    minX -= pad; minZ -= pad; maxX += pad; maxZ += pad;
    const w = Math.min(4096, Math.ceil((maxX - minX) * PPM)), h = Math.min(4096, Math.ceil((maxZ - minZ) * PPM));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    // world x -> canvas x, world z -> canvas y (flipped later by the rotation transform)
    const X = (x: number) => (x - minX) * PPM, Y = (z: number) => (z - minZ) * PPM;
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (path.length) {
      const road = () => { g.beginPath(); g.moveTo(X(path[0].x), Y(path[0].z)); for (let i = 1; i < path.length; i++) g.lineTo(X(path[i].x), Y(path[i].z)); g.closePath(); };
      road(); g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = (track.roadHalfWidth * 2 + 5) * PPM; g.stroke();
      road(); g.strokeStyle = 'rgba(236,235,230,.92)'; g.lineWidth = Math.max(3, track.roadHalfWidth * 2 * PPM); g.stroke();
      // start / finish mark
      const a = path[0], b = path[1];
      const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L, hw = track.roadHalfWidth + 2;
      g.strokeStyle = '#f0392b'; g.lineWidth = 3 * PPM;
      g.beginPath(); g.moveTo(X(a.x + nx * hw), Y(a.z + nz * hw)); g.lineTo(X(a.x - nx * hw), Y(a.z - nz * hw)); g.stroke();
    } else {
      // open area: barriers, containers, buildings
      g.strokeStyle = 'rgba(236,235,230,.85)'; g.lineWidth = 2.2 * PPM;
      g.beginPath();
      for (const s of segs) { g.moveTo(X(s.ax), Y(s.az)); g.lineTo(X(s.bx), Y(s.bz)); }
      g.stroke();
    }
    this.map = c; this.minX = minX; this.minZ = minZ;
  }

  /** x, z: car position; heading: yaw (rad, atan2(fwd.x, fwd.z)) */
  update(dt: number, x: number, z: number, heading: number, friends: Map<number, { position: { x: number; z: number }; visible: boolean; color: string }> | null = null, bots: { vehicle: { position: { x: number; z: number } }; paint: string }[] | null = null) {
    this.timer -= dt;
    if (this.timer > 0) return; // 20 Hz is plenty for a mini map
    this.timer = 0.05;
    const g = this.ctx, S = SIZE * this.dpr, half = S / 2;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, S, S);
    g.fillStyle = 'rgba(12,14,18,.55)'; g.fillRect(0, 0, S, S);
    if (this.map) {
      const k = half / (RANGE * PPM); // canvas px per offscreen px
      // heading-up: the offscreen map has world x -> canvas x, world z -> canvas y. Rotating by
      // (heading + pi) puts the car's forward (sin h, cos h) at the top and its left (+X side) on the left.
      g.setTransform(1, 0, 0, 1, half, half);
      g.rotate(Math.PI + heading);
      g.scale(k, k);
      g.drawImage(this.map, -(x - this.minX) * PPM, -(z - this.minZ) * PPM);
      // online friends: a dot in each player's colour, pinned to the rim when out of range
      if (friends) for (const f of friends.values()) {
        if (!f.visible) continue;
        let fx = f.position.x - x, fz = f.position.z - z; const d = Math.hypot(fx, fz), lim = RANGE * 0.9;
        if (d > lim) { fx *= lim / d; fz *= lim / d; }
        g.fillStyle = f.color; g.strokeStyle = 'rgba(0,0,0,.7)'; g.lineWidth = 1.5 * this.dpr / k;
        g.beginPath(); g.arc(fx * PPM, fz * PPM, 5.5 * this.dpr / k, 0, Math.PI * 2); g.fill(); g.stroke();
      }
      // race opponents: dots in their paint colour
      if (bots) for (const b of bots) {
        const p = b.vehicle.position;
        let fx = p.x - x, fz = p.z - z; const d = Math.hypot(fx, fz), lim = RANGE * 0.9;
        if (d > lim) { fx *= lim / d; fz *= lim / d; }
        g.fillStyle = b.paint; g.strokeStyle = 'rgba(0,0,0,.75)'; g.lineWidth = 1.5 * this.dpr / k;
        g.beginPath(); g.arc(fx * PPM, fz * PPM, 4.6 * this.dpr / k, 0, Math.PI * 2); g.fill(); g.stroke();
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    // car marker
    const s = 7 * this.dpr;
    g.fillStyle = '#ffb21a'; g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 1.5 * this.dpr;
    g.beginPath(); g.moveTo(half, half - s * 1.3); g.lineTo(half + s * 0.85, half + s); g.lineTo(half, half + s * 0.5); g.lineTo(half - s * 0.85, half + s); g.closePath(); g.fill(); g.stroke();
  }
}
