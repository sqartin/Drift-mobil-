// Road layouts for the spline maps (turtle commands -> closed loops).
import { runTurtle, closeLoop, Cmd } from '../layout';

export interface RoadLayout { pts: { x: number; z: number }[]; closed: boolean; length: number; error: number }

function loop(cmds: Cmd[], x0: number, z0: number, h0: number): RoadLayout {
  const t = runTurtle(cmds, x0, z0, h0);
  const c = closeLoop(t.pts);
  let length = 0; for (let i = 1; i < c.pts.length; i++) length += Math.hypot(c.pts[i].x - c.pts[i - 1].x, c.pts[i].z - c.pts[i - 1].z);
  return { pts: c.pts, closed: true, length, error: c.error };
}

// Kuroyama Pass: fast valley sweepers, a hairpin ladder up the mountain face, ridge esses, descent.
export const TOUGE = loop([
  ['S', 140], ['T', 35, 160], ['S', 90], ['T', -55, 90], ['S', 70],
  ['T', 180, 18], ['S', 95], ['T', -180, 18], ['S', 95], ['T', 180, 18], ['S', 85],
  ['T', -80, 55], ['S', 60], ['T', 60, 70], ['T', -45, 60], ['S', 120],
  ['T', 95, 40], ['S', 80], ['T', -60, 75], ['T', 70, 45], ['S', 140], ['T', 85, 60],
  ['S', 190], ['T', -45, 90], ['S', 150], ['T', 120, 70], ['S', 60],
], 0, 0, 0);

// Hakuro Night Run: tighter and more technical; an inward hairpin pair and linked esses.
export const NIGHT = loop([
  ['S', 120], ['T', 90, 45], ['S', 80], ['T', -40, 50], ['T', 60, 40], ['S', 60], ['T', 90, 35], ['S', 50],
  ['T', -180, 16], ['S', 60], ['T', 180, 16], ['S', 70], ['T', -60, 45], ['T', 80, 40], ['S', 100],
  ['T', 100, 55], ['S', 50], ['T', -50, 40], ['S', 60], ['T', 90, 50], ['S', 30],
], 0, 0, 0);

export const LAYOUTS: Record<string, RoadLayout> = { touge: TOUGE, night: NIGHT };
