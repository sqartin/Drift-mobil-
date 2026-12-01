// Camera while accelerating 0 -> ~220 km/h on flat ground, reproducing the game's frame loop: fixed 240 Hz
// physics, uneven phone frame times (13-22 ms), render interpolation. Reports distance pumping, FOV and the
// high-frequency shake of the car on screen (2nd difference of its projected position, px on 1600x720).
import { Vector3, Quaternion, PerspectiveCamera } from 'three';
import { makeCar, groundWorld } from '../../src/sim/scenarios';
import { specById } from '../../src/sim/specs';
import { CameraRig } from '../../src/game/cameraRig';
const w = groundWorld(+(process.argv[4] || 0), 9);
const car = process.argv[2] || 'jza80';
const v = makeCar(specById(car)); v.arcade = 1; v.reset(new Vector3(0, 0.03, 0), 0);
const cam = new PerspectiveCamera(60, 1600 / 720, 0.1, 2000);
const rig = new CameraRig(cam); rig.mode = (process.argv[3] as any) || 'chase';
const size = new Vector3(1.93, 1.24, 4.52);
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const DT = 1 / 240; let acc = 0; const prevP = new Vector3(), prevQ = new Quaternion(), rp = new Vector3(), rq = new Quaternion();
const d: number[] = [], pts: number[][] = [], fovs: number[] = [], pitch: number[] = [], yaw: number[] = [], hy: number[] = []; let lastGear = 1, shifts = 0;
for (let f = 0; f < 60 * 16; f++) {
  const dt = process.argv[5] === "hitch" && rnd() < 0.05 ? 0.045 : 0.013 + rnd() * 0.009; acc += dt;
  while (acc >= DT) { prevP.copy(v.position); prevQ.copy(v.quaternion); v.step(DT, { throttle: 1, brake: 0, handbrake: 0, steer: 0, shiftUp: false, shiftDown: false, clutch: 0 }, w); acc -= DT; }
  const a = acc / DT; rp.lerpVectors(prevP, v.position, a); rq.slerpQuaternions(prevQ, v.quaternion, a);
  rig.update(dt, v, rp, rq, size);
  cam.updateMatrixWorld();
  d.push(Math.hypot(cam.position.x - rp.x, cam.position.z - rp.z)); fovs.push(cam.fov);
  const fw = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion); pitch.push(Math.asin(fw.y) * 57.3); yaw.push(Math.atan2(fw.x, fw.z) * 57.3); hy.push(cam.position.y);
  const c = rp.clone().add(new Vector3(0, 0.6, 0)).project(cam); pts.push([c.x * 800, c.y * 360]);
  if (v.gear !== lastGear && v.gear > 0) { shifts++; lastGear = v.gear; }
  if (f % 120 === 0) console.log(`${(f / 60).toFixed(0)}s ${Math.round(v.speed * 3.6)} km/h gear ${v.gear} dist ${d[d.length - 1].toFixed(2)} fov ${cam.fov.toFixed(1)}`);
}
let swing = 0; for (let i = 0; i + 60 < d.length; i++) { const s = d.slice(i, i + 60); swing = Math.max(swing, Math.max(...s) - Math.min(...s)); }
let s = 0, mx = 0, big = 0; for (let i = 2; i < pts.length; i++) { const a = Math.hypot(pts[i][0] - 2 * pts[i - 1][0] + pts[i - 2][0], pts[i][1] - 2 * pts[i - 1][1] + pts[i - 2][1]); s += a; mx = Math.max(mx, a); if (a > 2) big++; }
const j2 = (a: number[]) => { let m = 0, sum = 0; for (let i = 2; i < a.length; i++) { const x = Math.abs(a[i] - 2 * a[i - 1] + a[i - 2]); m = Math.max(m, x); sum += x; } return `${(sum / (a.length - 2)).toFixed(4)}/${m.toFixed(4)}`; };
console.log(`horizon shake (view pitch jerk deg/frame mean/max) ${j2(pitch)} | yaw ${j2(yaw)} | camera height jerk m ${j2(hy)}`);
console.log(`${rig.mode}: shifts ${shifts} | distance swing within 1 s ${swing.toFixed(2)} m | car shake mean ${(s / (pts.length - 2)).toFixed(2)} px, max ${mx.toFixed(1)}, frames > 2 px ${big}`);
