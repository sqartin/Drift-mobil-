// Test bench for src/audio/GameAudio.ts — served by Vite at /dev/audio.html
import { GameAudio, type AudioFrame, type AudioVolumes } from '../src/audio/GameAudio';
import { CAR_SPECS, type CarSpec } from '../src/sim/specs';

// the game page sits next to public/audio; this page lives in /dev/, so point one level up
const audio = new GameAudio({ sampleBase: '../audio/' });
(window as unknown as { audio: GameAudio }).audio = audio;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const range = (id: string) => $<HTMLInputElement>(id);
const rpmEl = range('rpm'), thrEl = range('throttle'), loadEl = range('load'), boostEl = range('boost');
const slipEl = range('slip'), speedEl = range('speed');
const limEl = $<HTMLInputElement>('limiter'), followEl = $<HTMLInputElement>('loadFollow');
const surfEl = $<HTMLSelectElement>('surface'), carEl = $<HTMLSelectElement>('car'), ambEl = $<HTMLSelectElement>('amb');
const statusEl = $('status');

function showValue(el: HTMLInputElement) {
  const o = el.parentElement?.querySelector('output');
  if (o) o.textContent = Number(el.value).toFixed(el.step.includes('.') ? 2 : 0);
}
document.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((el) => {
  showValue(el);
  el.addEventListener('input', () => {
    showValue(el);
    if (el === thrEl && followEl.checked) { loadEl.value = thrEl.value; showValue(loadEl); }
    if (el.dataset.vol) audio.setVolumes({ [el.dataset.vol as keyof AudioVolumes]: Number(el.value) });
    if (el === rpmEl || el === thrEl) autoOn(false);
  });
});

// car selector
for (const c of CAR_SPECS) {
  const o = document.createElement('option');
  o.value = c.id; o.textContent = `${c.name} — ${c.engineLabel}`;
  carEl.appendChild(o);
}
let car: CarSpec = CAR_SPECS[0];
function selectCar(id: string) {
  car = CAR_SPECS.find((c) => c.id === id) ?? CAR_SPECS[0];
  audio.setCar(car.sound, car.idleRpm, car.limiter);
  rpmEl.max = String(car.limiter + 300);
  rpmEl.value = String(car.idleRpm); showValue(rpmEl);
}
carEl.addEventListener('change', () => selectCar(carEl.value));
selectCar(carEl.value);

// context controls
let engineOn = true;
let muted = false;
$('unlock').addEventListener('click', async () => {
  await audio.unlock();
  audio.setEngineActive(engineOn);
  await audio.loadSamples();
  if (ambEl.value) audio.setAmbience(ambEl.value as 'forest');
});
$('engineOn').addEventListener('click', (e) => {
  engineOn = !engineOn; audio.setEngineActive(engineOn);
  (e.currentTarget as HTMLElement).classList.toggle('on', engineOn);
});
$('mute').addEventListener('click', (e) => {
  muted = !muted; audio.setMuted(muted); (e.currentTarget as HTMLElement).classList.toggle('on', muted);
});
let paused = false;
$('pause').addEventListener('click', (e) => {
  paused = !paused; if (paused) audio.pause(); else audio.resume();
  (e.currentTarget as HTMLElement).classList.toggle('on', paused);
});
ambEl.addEventListener('change', () => audio.setAmbience((ambEl.value || null) as 'forest' | null));
document.querySelectorAll<HTMLButtonElement>('[data-ui]').forEach((b) => b.addEventListener('click', () => audio.ui(b.dataset.ui as 'click')));

// edge events, consumed by the next frame
const pending = { shift: 0 as -1 | 0 | 1, bov: false, hb: false, impact: 0 };
document.querySelectorAll<HTMLButtonElement>('[data-ev]').forEach((b) => b.addEventListener('click', () => {
  switch (b.dataset.ev) {
    case 'up': pending.shift = 1; break;
    case 'down': pending.shift = -1; break;
    case 'bov': pending.bov = true; break;
    case 'hb': pending.hb = true; break;
    case 'lightHit': pending.impact = 3; break;
    case 'hardHit': pending.impact = 14; break;
  }
}));

// ---- auto rev demo: gear pulls with shifts, limiter bounce, BOV, then a lift-off decel
const autoBtn = $('auto');
let auto = false;
const demo = { phase: 'pull' as 'pull' | 'limiter' | 'shift' | 'decel' | 'idle', t: 0, gear: 0, rpm: 0, thr: 0, boost: 0 };
function autoOn(on: boolean) {
  auto = on; autoBtn.classList.toggle('on', on);
  if (on) Object.assign(demo, { phase: 'idle', t: 0, gear: 0, rpm: car.idleRpm, thr: 0, boost: 0 });
}
autoBtn.addEventListener('click', () => autoOn(!auto));

function stepDemo(dt: number, f: AudioFrame) {
  const d = demo;
  d.t += dt;
  const lim = car.limiter;
  f.limiter = false;
  switch (d.phase) {
    case 'idle':
      d.thr = 0; d.rpm += (car.idleRpm - d.rpm) * Math.min(1, dt * 3);
      if (d.t > 1.5) { d.phase = 'pull'; d.t = 0; d.gear = 0; d.rpm = 3000; }
      break;
    case 'pull': {
      d.thr = 1;
      const rate = 5200 / (1 + d.gear * 0.75);
      d.rpm += rate * dt;
      if (d.rpm >= lim - 40) { d.rpm = lim - 40; d.phase = d.gear === 1 ? 'limiter' : 'shift'; d.t = 0; }
      break;
    }
    case 'limiter':
      d.thr = 1; f.limiter = true;
      d.rpm = lim - 120 + Math.sin(d.t * 90) * 100;
      if (d.t > 0.6) { d.phase = 'shift'; d.t = 0; }
      break;
    case 'shift':
      if (d.t <= dt) { // first frame of the shift
        d.thr = 0;
        if (car.turbo && d.boost > 0.3) f.bov = true;
      }
      if (d.t > car.shiftTime) {
        if (d.gear >= car.gears.length - 2) { d.phase = 'decel'; d.t = 0; break; }
        const r = car.gears[d.gear + 1] / car.gears[d.gear];
        d.gear++; d.rpm *= r; f.shift = 1; d.phase = 'pull'; d.t = 0;
      } else d.rpm -= 1500 * dt;
      break;
    case 'decel':
      d.thr = 0; d.rpm -= 1300 * dt;
      if (d.rpm <= car.idleRpm + 50) { d.phase = 'idle'; d.t = 0; }
      break;
  }
  // turbo spool model
  const t = car.turbo;
  if (t) {
    const target = d.thr > 0.5 ? Math.min(1, Math.max(0, (d.rpm - t.spoolRpm * 0.7) / (t.spoolRpm * 0.6))) : 0;
    d.boost += (target - d.boost) * Math.min(1, dt * (target > d.boost ? t.spoolRate * 0.6 : 8));
  } else d.boost = 0;
  f.rpm = d.rpm; f.throttle = d.thr; f.load = d.thr; f.boost = d.boost;
  rpmEl.value = String(Math.round(d.rpm)); showValue(rpmEl);
  thrEl.value = String(d.thr); showValue(thrEl);
  boostEl.value = String(d.boost.toFixed(2)); showValue(boostEl);
}

const frame: AudioFrame = { rpm: 900, throttle: 0, load: 0, boost: 0, limiter: false, speed: 0, slip: 0, surface: 'asphalt', shift: 0, bov: false, handbrake: false, impact: 0 };
let last = performance.now();
let statusT = 0;
function loop(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frame.rpm = Number(rpmEl.value);
  frame.throttle = Number(thrEl.value);
  frame.load = Number(loadEl.value);
  frame.boost = Number(boostEl.value);
  frame.limiter = limEl.checked;
  frame.speed = Number(speedEl.value);
  frame.slip = Number(slipEl.value);
  frame.surface = surfEl.value as AudioFrame['surface'];
  frame.shift = pending.shift; frame.bov = pending.bov; frame.handbrake = pending.hb; frame.impact = pending.impact;
  pending.shift = 0; pending.bov = false; pending.hb = false; pending.impact = 0;
  if (auto) stepDemo(dt, frame);
  audio.update(dt, frame);
  statusT -= dt;
  if (statusT <= 0) {
    statusT = 0.25;
    const ctx = audio.context;
    statusEl.textContent = ctx
      ? `context: ${ctx.state} @ ${ctx.sampleRate} Hz  engine: ${audio.engineMode}  latency: ${((ctx.baseLatency || 0) * 1000).toFixed(1)} ms\n` +
        `rpm ${frame.rpm.toFixed(0)}  thr ${frame.throttle.toFixed(2)}  boost ${frame.boost.toFixed(2)}  limiter ${frame.limiter ? 'ON' : 'off'}`
      : 'not unlocked — press "Unlock audio"';
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
