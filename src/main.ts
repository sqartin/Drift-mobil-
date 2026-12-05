// App controller: boot, screen flow, main loop.
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import '@fontsource/barlow-condensed/latin-700-italic.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-600.css';
// Japanese glyphs use the device's system font (Hiragino / Noto CJK) to keep the download small
import './ui/styles.css';
import { Renderer } from './render/renderer';
import { Studio } from './menu/studio';
import { Game } from './game/game';
import { InputManager } from './game/input';
import { Hud, TouchControls } from './ui/hud';
import { Menus } from './ui/menus';
import { GameAudio } from './audio/GameAudio';
import { settings, updateSettings, onSettings, Settings } from './settings';
import { trackProgress } from './render/assets';
import { specById } from './sim/specs';
import { NetSession } from './net/session';
import { profile, finishRun, dailyCheck, owns, completeTutorial, onProfile } from './game/profile';
import { Tutorial } from './ui/tutorial';
import { PhotoMode } from './ui/photo';
import { t, num } from './i18n';

const stage = document.getElementById('stage')!;
const ui = document.getElementById('ui')!;
const boot = document.getElementById('boot')!;
const bootBar = boot.querySelector('.loadbar i') as HTMLElement;
const bootMsg = boot.querySelector('.loadmsg') as HTMLElement;
// static boot / rotate-device texts from index.html
bootMsg.textContent = t('Starting');
{
  const rot = document.querySelector('#rotate > div')?.children;
  if (rot && rot.length >= 3) { rot[1].textContent = t('ROTATE YOUR DEVICE'); rot[2].textContent = t('Landscape · 横向き'); }
}

const renderer = new Renderer(stage);
const studio = new Studio(renderer.renderer);
const input = new InputManager();
const audio = new GameAudio();
const hud = new Hud(ui);
const controls = new TouchControls(ui, input);
let game: Game | null = null;
let mode: 'menu' | 'loading' | 'game' | 'paused' = 'menu';
let revving = false;
let revRpm = 0;

function applyAudioVolumes(s: Settings) { audio.setVolumes({ master: s.volMaster, engine: s.volEngine, sfx: s.volSfx, ambience: s.volAmbience, ui: 0.7 }); }
applyAudioVolumes(settings());
onSettings(applyAudioVolumes);

const menus = new Menus(ui, {
  showCar: (id) => studio.showCar(id).then(() => { audio.setCar(specById(id).sound, specById(id).idleRpm, specById(id).limiter); }),
  refreshLook: () => { studio.applyLook(); if (game) { const s = settings(); const id = game.spec.id; game.view.setPaint(s.paints[id] ?? game.spec.defaultPaint, !!s.liveries[id]); game.view.setRims(s.rims[id] ?? 'stock'); } },
  studioMode: (m) => {
    const o = studio.orbitTarget;
    if (m === 'menu') Object.assign(o, { dist: 9.2, height: 1.5, look: 0.5, side: -1.6 });
    if (m === 'cars') Object.assign(o, { dist: 8.4, height: 1.25, look: 0.55, side: -1.1 });
    if (m === 'garage') Object.assign(o, { dist: 8.0, height: 1.6, look: 0.5, side: 1.3 });
  },
  studioDrag: (dx) => studio.drag(dx), studioRelease: () => studio.release(),
  play: (mapId, carId) => startGame(mapId, carId),
  playOnline: (mapId) => { net.setLocal(menus.localInfo()); net.startRace(mapId); void startGame(mapId, settings().car, 'host'); },
  resume: () => setPaused(false), restart: () => { game?.restart(); setPaused(false); }, quit: () => endRun(),
  camera: () => { game?.cycleCamera(); setPaused(false); },
  settingsChanged: (prev) => {
    const s = settings();
    const gfx: (keyof Settings)[] = ['quality', 'resolutionScale', 'shadows', 'postFx', 'motionBlur', 'ao', 'adaptiveRes', 'fpsCap'];
    if (gfx.some((k) => prev[k] !== s[k])) {
      // choosing a quality yourself clears the automatic GPU safety fallback
      if (prev.quality !== s.quality && s.gpuSafe) updateSettings({ gpuSafe: 0 });
      renderer.applySettings(settings());
      // rebuilding the render buffers clears the screen: while paused the game only draws one frame, so
      // draw it again - otherwise the view behind the pause/settings menu stays black
      pausedRendered = false;
    }
    if (prev.camera !== s.camera && game) game.rig.setMode(s.camera);
    controls.applySettings();
    if (s.steering === 'tilt' && prev.steering !== 'tilt') requestTilt();
  },
  ui: (k) => audio.ui(k),
  revEngine: (on) => { revving = on; audio.setEngineActive(true); },
  editControls: () => { const back = menus.current; menus.show('none'); controls.startEdit(() => menus.show(back)); },
  photo: () => startPhoto(),
});
// the selected car must be one you own (a profile reset / old save may point at a locked car)
function ensureOwnedCar() { if (!owns(settings().car)) updateSettings({ car: profile().owned[0] ?? 'ae86' }); }
ensureOwnedCar();
onProfile(() => ensureOwnedCar());

// ---------------- photo mode / tutorial ----------------
const photoMode = new PhotoMode(ui, renderer.canvas, () => { hud.show(true); menus.showPause(runStats()); });
function startPhoto() {
  if (!game || mode !== 'paused') return;
  menus.show('none'); hud.show(false);
  photoMode.start();
}
const tutorial = new Tutorial(ui, () => completeTutorial());

// ---------------- camera drag (look around) ----------------
// a finger (or mouse) dragged on the open 3D view - not on the wheel/pedals, which capture their own
// touches - orbits the chase camera / turns the head in the car; it eases back behind after 1.5 s
{
  const cv = renderer.canvas; cv.style.touchAction = 'none';
  let id: number | null = null, lx = 0, ly = 0;
  cv.addEventListener('pointerdown', (e) => { if ((mode !== 'game' && !photoMode.active) || !game || id !== null) return; id = e.pointerId; lx = e.clientX; ly = e.clientY; cv.setPointerCapture?.(e.pointerId); });
  cv.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id || !game) return;
    game.rig.drag(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY;
  });
  const up = (e: PointerEvent) => { if (e.pointerId === id) id = null; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

// ---------------- online (2 players) ----------------
const net = new NetSession(menus.localInfo());
menus.net = net;
net.onStatus = () => { if (menus.current === 'online') menus.renderOnline(); };
net.onHello = (info) => { if (menus.current === 'online') menus.renderOnline(); game?.onFriendHello(info); };
net.onSnapshot = (sn, at) => game?.remote?.push(sn, at);
net.onLeave = () => { if (menus.current === 'online') menus.renderOnline(); if (game?.remote) { game.friendLeft(); hud.event({ kind: 'lost', text: t('FRIEND LEFT') } as any); } };
// guest: the host started a run -> load the same course (from any screen, also mid-run)
net.onStart = (mapId) => { if (net.role === 'guest') { updateSettings({ map: mapId }); void startGame(mapId, settings().car, 'guest'); } };
// keep our car info current for the friend (car / paint changes in the garage)
onSettings(() => { if (net.connectedNow) net.setLocal(menus.localInfo()); });

async function requestTilt() {
  const D = (window as any).DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') { try { await D.requestPermission(); } catch { /* denied */ } }
  input.recenterTilt();
}

async function startGame(mapId: string, carId: string, online: 'host' | 'guest' | null = null) {
  mode = 'loading';
  menus.show('none');
  boot.classList.remove('hide');
  bootMsg.textContent = t('Loading course');
  bootBar.style.width = '0%';
  boot.querySelector('.tap-start')?.remove();
  audio.setEngineActive(false);
  if (game) { game.dispose(); game = null; }
  renderer.prepareRace();
  const g = new Game(renderer, input, audio);
  g.onEvent = (e) => hud.event(e);
  g.mode = online ? 'free' : settings().playMode;
  g.raceDifficulty = settings().raceDifficulty; g.raceLength = settings().raceLength;
  // medal challenge over (time up / lap done): show the results
  g.onChallengeEnd = () => { if (game === g && (mode === 'game' || mode === 'paused')) endRun(); };
  // guest starts a few car lengths behind the host
  if (online === 'guest') g.spawnOffset = 10;
  try {
    await g.load(mapId, carId, (f) => { bootBar.style.width = Math.round(f * 100) + '%'; });
  } catch (e) {
    console.error(e);
    bootMsg.textContent = t('Failed to load course — {0}', (e as Error).message);
    return;
  }
  game = g;
  if (online && net.connectedNow && net.remote) await g.attachOnline(net, net.remote);
  renderer.beginRace();
  game.rig.mode = settings().camera;
  hud.setCar(g.spec.redline, g.spec.limiter, !!g.spec.turbo);
  hud.minimap.setTrack(g.track);
  audio.setEngineActive(true);
  boot.classList.add('hide');
  hud.show(true); controls.show(true);
  mode = 'game';
  if (!profile().tutorialDone && !online) tutorial.start();
  try { await (screen.orientation as any)?.lock?.('landscape'); } catch { /* not allowed outside fullscreen */ }
}

function runStats() {
  const s = game!.scorer;
  return { score: s.total, best: s.bestCombo, maxAngle: s.maxAngle, distance: s.driftDistance, time: game!.sessionTime };
}

function setPaused(p: boolean) {
  if (!game) return;
  if (p && mode === 'game') {
    mode = 'paused'; game.paused = true; audio.setEngineActive(false); controls.show(false); input.clear();
    menus.showPause(runStats());
  } else if (!p && mode === 'paused') {
    mode = 'game'; game.paused = false; audio.setEngineActive(true); controls.show(true); menus.show('none');
  }
}

function endRun() {
  if (!game) return;
  // a drift still running when the run ends is banked into the total (it used to be dropped)
  game.scorer.finalize();
  const st = runStats();
  const mapId = settings().map;
  const prevBest = settings().best[mapId] ?? 0;
  const newBest = st.score > prevBest;
  if (newBest) updateSettings({ best: { ...settings().best, [mapId]: st.score } });
  photoMode.stop(); tutorial.stop();
  // rewards (xp, money, missions, achievements, daily tasks, records) and the course ghost
  const rewards = finishRun(game.runResult(true));
  const s = settings();
  const ghostSaved = game.saveGhost(s.paints[game.spec.id] ?? game.spec.defaultPaint);
  game.dispose(); game = null;
  hud.show(false); controls.show(false);
  audio.setEngineActive(false); audio.setAmbience(null);
  mode = 'menu';
  menus.showResults(st, newBest, rewards, ghostSaved);
}
/** results -> back: in an online room return to the room screen */
menus.afterResults = () => (net.status === 'connected' || net.status === 'waiting' ? 'online' : 'menu');

hud.onPause = () => setPaused(true);
hud.onCamera = () => game?.cycleCamera();
hud.onReset = () => game?.respawn();
hud.perfSource = () => {
  if (!game) return null;
  const pf = game.perf, n = Math.max(1, pf.frames), info = renderer.renderer.info.render;
  const r = { cpu: (pf.physics + pf.logic + pf.render) / n, phys: pf.physics / n, calls: info.calls, tris: info.triangles, res: renderer.dynScale, step: renderer.governorLevel };
  pf.physics = pf.logic = pf.render = 0; pf.frames = 0; pf.steps = 0;
  return r;
};
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'game') setPaused(true); });

// ---------------- main loop ----------------
let last = performance.now();
let nextDue = 0;
let pausedRendered = false;
function loop(now: number) {
  requestAnimationFrame(loop);
  // frame pacing: schedule against timestamps (even cadence on 90/120 Hz screens), menus at 30 fps
  const cap = mode === 'menu' ? Math.min(30, settings().fpsCap) : settings().fpsCap;
  if (cap < 120) {
    const interval = 1000 / cap;
    if (now < nextDue - 1.5) return;
    nextDue = Math.max(nextDue + interval, now - interval * 0.5);
  }
  // a paused game is rendered once (behind the pause menu), not every frame; online it keeps the network
  // going so the friend still sees our (parked) car
  if (mode === 'paused' && game?.net) game.netTick(Math.min((now - last) / 1000, 0.1));
  if (mode === 'paused' && !photoMode.active) { if (pausedRendered) { last = now; return; } pausedRendered = true; } else pausedRendered = false;
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  const benchHook = (window as any).__bench;
  if (benchHook) benchHook.beforeFrame?.(dt);
  const tf0 = performance.now();
  if ((mode === 'game' || mode === 'paused') && game) {
    if (input.pause && mode === 'game') { setPaused(true); }
    // performance governor: measure the frame rate and pick the render configuration BEFORE this frame is
    // drawn. Photo mode always renders at the full chosen resolution.
    renderer.setFullRes(photoMode.active);
    if (mode === 'game') renderer.govern(dt);
    if (photoMode.active) game.rig.sinceDrag = 0; // the photo camera stays where you put it
    game.frame(dt);
    photoMode.afterRender();
    tutorial.update(dt, game);
    if (input.pause && mode === 'paused' && menus.current === 'pause') { /* handled by UI */ }
    controls.update(dt);
    hud.update(game.hud, dt);
    { const v = game.vehicle, q = v.quaternion, r = game.remote; hud.minimap.update(dt, v.position.x, v.position.z, Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)), r && r.visible ? r.position : null, game.bots); }
    // launch traction assist is applied inside Game via settings
  } else if (mode === 'menu') {
    const w = stage.clientWidth, hgt = stage.clientHeight;
    studio.resize(w, hgt);
    studio.frame(dt, renderer.renderer);
    // garage engine rev preview
    const spec = studio.view?.spec;
    if (spec) {
      const target = revving ? spec.redline * 0.92 : spec.idleRpm;
      revRpm += (target - revRpm) * Math.min(1, dt * (revving ? 3.2 : 2.2));
      studio.revving = revving ? 1 : 0;
      audio.update(dt, { rpm: Math.max(spec.idleRpm, revRpm), throttle: revving ? 1 : 0, load: revving ? 0.6 : 0, boost: revving ? Math.min(1, revRpm / spec.redline) : 0, limiter: false, speed: 0, slip: 0, surface: 'asphalt', shift: 0, bov: false, handbrake: false, impact: 0 });
    }
  }
  if (benchHook) benchHook.afterFrame?.(now, performance.now() - tf0);
}
requestAnimationFrame(loop);

// ---------------- boot ----------------
(async () => {
  bootMsg.textContent = t('Loading garage');
  // only the selected car is loaded at boot; others load on demand in car select (and are freed again)
  trackProgress((d, t) => { bootBar.style.width = Math.round((t ? d / t : 0) * 100) + '%'; });
  await studio.showCar(settings().car);
  trackProgress(null);
  bootMsg.textContent = '';
  const btn = document.createElement('button');
  btn.className = 'btn red tap-start'; btn.textContent = t('Tap to start');
  boot.querySelector('.bootinner')!.appendChild(btn);
  btn.addEventListener('click', async () => {
    try { await audio.unlock(); await audio.loadSamples(); } catch (e) { console.warn(e); }
    try { if (matchMedia('(pointer: coarse)').matches) await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' } as any); } catch { /* optional */ }
    try { await (screen.orientation as any)?.lock?.('landscape'); } catch { /* optional */ }
    audio.ui('confirm');
    boot.classList.add('hide');
    menus.show('menu');
    // daily login reward (once per day, streak bonus)
    const d = dailyCheck();
    if (d) setTimeout(() => menus.toast(t('Daily login  +¥ {0}  ·  streak {1}', num(d.loginReward), d.streak)), 600);
  }, { once: true });
  (window as any).__ready = true;
})();

// expose for automated tests
(window as any).__app = { get game() { return game; }, get mode() { return mode; }, menus, net, input, startGame, settings, updateSettings, audio, renderer, studio, endRun: () => endRun() };

if ('serviceWorker' in navigator && import.meta.env.PROD && !(window as any).Capacitor) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
