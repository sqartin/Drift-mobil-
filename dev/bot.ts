// Automated play-tester: drives like a mobile player (holds gas, steers at a look-ahead point via the
// touch-wheel input path incl. assists) and reports how often the car leaves the road, hits walls or spins.
import * as THREE from 'three';
import { Renderer } from '../src/render/renderer';
import { Game } from '../src/game/game';
import { InputManager } from '../src/game/input';
import { updateSettings } from '../src/settings';
const q = new URLSearchParams(location.search);
updateSettings({ quality: 'low', shadows: false, postFx: false, autoShift: true, drivingMode: (q.get('drive') as any) || 'arcade' });
const r = new Renderer(document.getElementById('c')!);
const input = new InputManager();
const game = new Game(r, input, null);
game.simOnly = true;
await game.load(q.get('map') || 'touge', q.get('car') || 's15', () => {});
const v = () => game.vehicle;
const fps = +(q.get('fps') || 60);
const secs = +(q.get('secs') || 60);
const mode = q.get('mode') || 'lap';     // lap | accel
const style = q.get('style') || 'smooth'; // smooth | twitchy (over-steers like a nervous touch player)
const path = game.track.path;
let idx = 0, progress = 0, offTime = 0, wallHits = 0, spins = 0, respawns = 0, maxKmh = 0, t100 = -1;
let sinceWall = 99; let lastWall = false, spun = false, driftT = 0, maxBeta = 0;
const res: any = {};
let first = true;
function nearest(p: THREE.Vector3) {
  let best = idx, bd = Infinity;
  const pd = (i: number) => (path[i].x - p.x) ** 2 + (path[i].z - p.z) ** 2;
  if (first) { for (let i = 0; i < path.length; i++) { const d = pd(i); if (d < bd) { bd = d; best = i; } } first = false; idx = best; return { i: best, d: Math.sqrt(bd) }; }
  for (let k = -30; k <= 60; k++) { const i = (idx + k + path.length) % path.length; const d = pd(i); if (d < bd) { bd = d; best = i; } }
  return { i: best, d: Math.sqrt(bd) };
}
const dt = 1 / fps;
for (let f = 0; f < secs * fps; f++) {
  const car = v();
  input.touch.throttle = 1;
  if (style === 'handsoff' || style === 'ebrake') {
    // the player only taps E-BRAKE in corners (ebrake) or does nothing at all (handsoff)
    input.touch.throttle = 0; input.touch.steer = 0;
    if (path.length) { const n0 = nearest(car.position); const st = (n0.i - idx + path.length) % path.length; if (st < path.length / 2) progress += st; idx = n0.i; if (n0.d > game.track.roadHalfWidth + 1.0) offTime += dt; }
    const kappa = (() => { const a = path[idx], b = path[(idx + 6) % path.length], c = path[(idx + 12) % path.length]; let d = Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z); while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; return Math.abs(d); })();
    input.touch.handbrake = style === 'ebrake' && kappa > 0.35 && Math.abs(car.slipAngle) < 0.2 && Math.abs(car.speed) > 12 ? 1 : 0;
  } else if (mode === 'lap' && path.length) {
    const n = nearest(car.position);
    const step = (n.i - idx + path.length) % path.length;
    if (step < path.length / 2) progress += step; idx = n.i;
    if (n.d > game.track.roadHalfWidth + 1.0) offTime += dt;
    const ahead = path[(idx + Math.round(8 + Math.abs(car.speed) * 0.55)) % path.length];
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion);
    const to = ahead.clone().sub(car.position);
    let err = Math.atan2(to.x, to.z) - Math.atan2(fwd.x, fwd.z);
    while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
    // touch wheel input in [-1,1] (left positive); twitchy players use big, late inputs
    const gain = style === 'twitchy' ? 4.5 : 2.2;
    input.touch.steer = Math.max(-1, Math.min(1, err * gain));
    // brake into very tight corners like a player would (only smooth style)
    input.touch.brake = 0;
    if (style === 'drift') input.touch.handbrake = Math.abs(err) > 0.35 && Math.abs(car.slipAngle) < 0.2 && Math.abs(car.speed) > 11 ? 1 : 0;
  } else {
    input.touch.steer = 0;
  }
  const kmh = Math.abs(car.speed) * 3.6;
  if (t100 < 0 && kmh >= 100) t100 = f * dt;
  maxKmh = Math.max(maxKmh, kmh);
  if (car.wallContact && !lastWall) { wallHits++; if (q.get('walllog') && path.length) { const a = path[idx], b = path[(idx + 3) % path.length], c = path[(idx + 6) % path.length]; const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z); let d = h2 - h1; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283; const tx = b.x - a.x, tz = b.z - a.z, L = Math.hypot(tx, tz); const lat = ((car.position.x - a.x) * tz - (car.position.z - a.z) * tx) / L; console.log('L W t', (f * dt).toFixed(1), 'kmh', kmh.toFixed(0), 'R', (12 / Math.max(1e-3, Math.abs(d))).toFixed(0), 'lat', lat.toFixed(1), 'beta', (car.slipAngle * 57.3).toFixed(0), 'brake', input.touch.brake, 'thrApplied', car.throttleApplied.toFixed(2)); } } lastWall = car.wallContact;
  const beta = Math.abs(car.slipAngle);
  if (beta > 1.6 && !spun) { spins++; spun = true; }
  if (q.get('slidelog') && beta > 0.25 && kmh > 25 && f % 6 === 0) console.log('L S t', (f * dt).toFixed(2), 'kmh', kmh.toFixed(0), 'cg', (car.slipAngle * 57.3).toFixed(0), 'rear', (car.rearSlip * 57.3).toFixed(0), 'wall', car.wallContact, 'sinceWall', sinceWall.toFixed(2), 'hb', input.touch.handbrake, 'steer', input.touch.steer.toFixed(2), 'wa', (car.steerAngle * 57.3).toFixed(0), 'thr', car.aidInput.throttle.toFixed(2), 'g', car.gear, 'ground', car.groundedWheels);
  sinceWall = car.wallContact ? 0 : sinceWall + dt;
  if (beta > 0.25 && kmh > 25) driftT += dt; maxBeta = Math.max(maxBeta, beta); if (beta < 0.5) spun = false;
  if (q.get('trace') && f % fps === 0 && path.length) { const a = path[idx], b = path[(idx + 1) % path.length]; const tx = b.x - a.x, tz = b.z - a.z, L = Math.hypot(tx, tz); const lat = ((car.position.x - a.x) * tz - (car.position.z - a.z) * tx) / L; const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion); const relH = (Math.atan2(fwd.x, fwd.z) - Math.atan2(tx, tz)) * 57.3; console.log('L', (f * dt).toFixed(0), 'idx', idx, 'lat', lat.toFixed(2), 'relHeading', ((relH + 540) % 360 - 180).toFixed(0), 'kmh', kmh.toFixed(0), 'steerIn', input.touch.steer.toFixed(2), 'steerOut', car.steerAngle.toFixed(2), 'wall', car.wallContact); }
  if (q.get('trace') && f % fps === 0) console.log('T', (f * dt).toFixed(0), 'kmh', kmh.toFixed(1), 'g', car.gear, 'rpm', car.rpm.toFixed(0), 'thr', car.throttleApplied.toFixed(2), 'clutchSlip', car.clutchSlip, 'contacts', car.wheels.map((w) => w.contact ? 1 : 0).join(''), 'wall', car.wallContact, 'y', car.position.y.toFixed(1), 'pitch', (Math.asin(new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion).y) * 57.3).toFixed(1), 'slipR', car.wheels[2].slipRatio.toFixed(2), 'load', car.wheels.map((w) => w.load.toFixed(0)).join('/'), 'surf', car.wheels.map((w) => w.surface).join(''));
  const before = car.position.clone();
  game.frame(dt);
  if (car.position.distanceTo(before) > 8) respawns++;
}
Object.assign(res, { drive: q.get('drive') || 'arcade', map: q.get('map'), car: q.get('car'), style, fps, secs, progressM: Math.round(progress * 2), offRoadPct: +(offTime / secs * 100).toFixed(1), wallHits, spins, respawns, maxKmh: Math.round(maxKmh), t100: +t100.toFixed(2), score: game.scorer.total, driftSec: +driftT.toFixed(1), maxDriftDeg: Math.round(maxBeta * 57.3), simTime: +game.sessionTime.toFixed(1) });
(window as any).result = res;
{
  const car = v(); const a = path[idx], b = path[(idx + 1) % path.length];
  const t = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize(); const l = new THREE.Vector3(t.z, 0, -t.x);
  const out: any[] = [];
  for (const lat of [-3, -5.2, -5.6, -5.9, -6.5, -7.5, -8.5]) {
    const p = a.clone().addScaledVector(l, lat); const n = new THREE.Vector3();
    const d = game.track.wallPenetration(p.x, p.z, p.y + 0.4, 0.05, n);
    out.push([lat, +d.toFixed(2), +(n.x * l.x + n.z * l.z).toFixed(2)]);
  }
  (window as any).result.wallProbe = out; (window as any).result.carLat = car.position.clone().sub(a).dot(l).toFixed(2);
}
