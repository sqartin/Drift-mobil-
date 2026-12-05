// Dev harness: loads a map + car without menus. ?map=touge&car=s15&auto=1 (scripted driver for screenshots)
import { Renderer } from '../src/render/renderer';
import { Game } from '../src/game/game';
import { InputManager } from '../src/game/input';
import { updateSettings, QUALITY_PRESETS } from '../src/settings';
const q = new URLSearchParams(location.search);
if (q.get('quality')) updateSettings({ quality: q.get('quality') as any, ...(QUALITY_PRESETS as any)[q.get('quality')!], adaptiveRes: false });
if (q.get('interior')) updateSettings({ detailedInterior: q.get('interior') === '1' });
if (q.get('cam')) updateSettings({ camera: q.get('cam') as any });
const r = new Renderer(document.getElementById('c')!);
const input = new InputManager();
const game = new Game(r, input, null);
const info = document.getElementById('info')!;
(window as any).game = game;
const t0 = performance.now();
await game.load(q.get('map') || 'touge', q.get('car') || 's15', (f) => (info.textContent = 'loading ' + Math.round(f * 100) + '%'));
game.rig.mode = (q.get('cam') as any) || 'chase';
console.log('load ms', Math.round(performance.now() - t0));
let last = performance.now(), frames = 0, fpsT = 0, fps = 0;
(window as any).stepFrames = (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) { drive(dt); game.frame(dt); } };
let simT = 0;
function drive(dt: number) {
  simT += dt;
  if (!q.get('auto')) return;
  if (q.get('handsoff')) { input.touch.handbrake = simT > 4 && simT < 4.4 ? 1 : 0; return; }
  const v = game.vehicle;
  // scripted: accelerate, then flick into a drift
  input.touch.throttle = 1;
  input.touch.handbrake = simT > 3 && simT < 3.4 ? 1 : 0;
  input.touch.steer = simT > 2.8 && simT < 3.6 ? 0.8 : 0;
  void v;
}
function loop(now: number) {
  const dt = (now - last) / 1000; last = now;
  if (!(window as any).manual) { drive(dt); game.frame(dt); }
  frames++; fpsT += dt; if (fpsT > 0.5) { fps = frames / fpsT; frames = 0; fpsT = 0; }
  const v = game.vehicle;
  info.textContent = `fps ${fps.toFixed(0)}  ${(v.speed * 3.6).toFixed(0)} km/h  rpm ${v.rpm.toFixed(0)} g${v.gear}  slip ${(v.slipAngle * 57.3).toFixed(0)}°  score ${game.scorer.total} combo ${game.scorer.comboValue} x${game.scorer.multiplier}\ncalls ${r.renderer.info.render.calls} tris ${r.renderer.info.render.triangles}`;
  requestAnimationFrame(loop);
}
(window as any).ready = true;
requestAnimationFrame(loop);
