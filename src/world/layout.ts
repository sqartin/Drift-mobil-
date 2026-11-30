// Turtle-style road layout: straights and constant-radius arcs.
export type Cmd = ['S', number] | ['T', number, number]; // straight(len) | turn(deg, radius) (+ = left)

export interface Layout { pts: { x: number; z: number }[]; heading: number; x: number; z: number }

/** Heading 0 = +Z, +90deg = +X... we use left-positive turns where left = +X when facing +Z. */
export function runTurtle(cmds: Cmd[], x0 = 0, z0 = 0, h0 = 0, spacing = 8): Layout {
  let x = x0, z = z0, h = h0 * Math.PI / 180;
  const pts = [{ x, z }];
  for (const c of cmds) {
    if (c[0] === 'S') {
      const n = Math.max(1, Math.round(c[1] / spacing));
      for (let i = 0; i < n; i++) { x += Math.sin(h) * c[1] / n; z += Math.cos(h) * c[1] / n; pts.push({ x, z }); }
    } else {
      const ang = c[1] * Math.PI / 180, r = c[2];
      const arc = Math.abs(ang) * r;
      const n = Math.max(2, Math.round(arc / spacing));
      for (let i = 0; i < n; i++) {
        const dh = ang / n;
        const chord = 2 * r * Math.sin(Math.abs(dh) / 2);
        h += dh / 2; x += Math.sin(h) * chord; z += Math.cos(h) * chord; h += dh / 2;
        pts.push({ x, z });
      }
    }
  }
  return { pts, heading: h, x, z };
}

/** Distribute closure error so the last point meets the first (for closed loops). */
export function closeLoop(pts: { x: number; z: number }[]) {
  const ex = pts[pts.length - 1].x - pts[0].x, ez = pts[pts.length - 1].z - pts[0].z;
  let total = 0; const acc = [0];
  for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); acc.push(total); }
  const out = pts.map((p, i) => ({ x: p.x - ex * acc[i] / total, z: p.z - ez * acc[i] / total }));
  out.pop();
  return { pts: out, error: Math.hypot(ex, ez) };
}
