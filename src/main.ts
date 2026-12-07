// App controller: boot, screen flow, main loop.
// Barlow Condensed (words, titles), JetBrains Mono (labels, figures), M PLUS 1p (the few kanji/kana):
// Latin incl. Turkish + the kana and kanji the UI shows, bundled by tools/make-fonts.py
import './ui/fonts/fonts.css';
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
import { NetSession, type RunPlan } from './net/session';
import { profile, finishRun, dailyCheck, owns, completeTutorial, onProfile, onAchievements, loadedFrom, dev } from './game/profile';
import { store } from './store/billing';
import { ads } from './ads/ads';
import { trackInfo, TrackId } from './audio/tracks';
import { Tutorial } from './ui/tutorial';
import { PhotoMode } from './ui/photo';
import { t, num } from './i18n';
import { MAPS } from './world/maps';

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

function applyAudioVolumes(s: Settings) {
  audio.setVolumes({ master: s.volMaster, engine: s.volEngine, sfx: s.volSfx, ambience: s.volAmbience, ui: 0.7, music: s.volMusic });
  audio.setMusicPrefs({ menu: s.musicMenu, drive: s.musicDrive });
}
applyAudioVolumes(settings());
onSettings(applyAudioVolumes);

const menus = new Menus(ui, {
  showCar: (id) => studio.showCar(id).then(() => { audio.setCar(specById(id).sound, specById(id).idleRpm, specById(id).limiter); }),
  refreshLook: () => { studio.applyLook(); if (game) { const s = settings(); const id = game.spec.id; game.view.setPaint(s.paints[id] ?? game.spec.defaultPaint, !!s.liveries[id]); game.view.setRims(s.rims[id] ?? 'stock'); } },
  studioMode: (m) => {
    const o = studio.orbitTarget;
    if (m === 'menu') Object.assign(o, { dist: 9.2, height: 1.5, look: 0.5, side: -1.6 });
    if (m === 'cars') Object.assign(o, { dist: 8.4, height: 1.25, look: 0.55, side: -1.1 });
    if (m === 'garage') Object.assign(o, { dist: 9.6, height: 1.6, look: 0.9, side: 2.05 });
  },
  studioDrag: (dx) => studio.drag(dx), studioRelease: () => studio.release(),
  play: (mapId, carId) => startGame(mapId, carId),
  playOnline: (mapId) => { net.setLocal(menus.localInfo()); net.setMode(settings().onlineMode, settings().raceLength); void startGame(mapId, settings().car, 'host', net.startRace(mapId)); },
  // an online race cannot be restarted alone (the others are already on their way)
  resume: () => setPaused(false), restart: () => { if (!canRestart()) return; game?.restart(); setPaused(false); }, quit: () => endRun(),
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
  previewMusic: (id) => audio.previewMusic(id as TrackId | null),
  musicNow: () => audio.musicTrack,
  revEngine: (on) => { revving = on; audio.setEngineActive(on); },
  editControls: () => { const back = menus.current; menus.show('none'); controls.startEdit(() => menus.show(back)); },
  photo: () => startPhoto(),
});
// the selected car must be one you own (a profile reset / old save may point at a locked car)
function ensureOwnedCar() { if (!owns(settings().car)) updateSettings({ car: profile().owned[0] ?? 'ae86' }); }
ensureOwnedCar();
onProfile(() => ensureOwnedCar());
onAchievements((names) => { for (const n of names) menus.toast('🏆 ' + t(n) + '  +¥ ' + num(1500)); });

// ---------------- photo mode / tutorial ----------------
const photoMode = new PhotoMode(ui, renderer.canvas, () => { hud.show(true); menus.showPause(runStats(), canRestart()); });
function startPhoto() {
  if (!game || mode !== 'paused') return;
  menus.show('none'); hud.show(false);
  photoMode.start();
}
const tutorial = new Tutorial(ui, (finished) => completeTutorial(finished));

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
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('lostpointercapture', up);
}

// ---------------- online (up to 5 players) ----------------
const net = new NetSession(menus.localInfo());
menus.net = net;
net.onStatus = () => { if (menus.current === 'online') menus.renderOnline(); };
net.onHello = (id, info) => { if (menus.current === 'online') menus.renderOnline(); game?.onFriendHello(id, info); };
net.onSnapshot = (id, sn, at) => game?.remotes.get(id)?.push(sn, at);
net.onLeave = (id, info) => {
  if (menus.current === 'online') menus.renderOnline();
  if (game?.remotes.has(id)) { game.friendLeft(id); hud.event({ kind: 'lost', text: t('{0} LEFT', (info?.name ?? '').toUpperCase()) } as any); }
};
// guest: the host started a run -> load the same course (from any screen, also mid-run)
net.onStart = (plan) => { if (net.role === 'guest' && mode !== 'loading') { updateSettings({ map: plan.map }); void startGame(plan.map, settings().car, 'guest', plan); } };
// race / battle: every phone is on the grid - the countdown starts
net.onGo = () => game?.go();
// keep our car info current for the friend (car / paint changes in the garage); the host's mode choice
// shows on the friends' room screen
onSettings(() => {
  if (net.connectedNow) net.setLocal(menus.localInfo());
  const s = settings();
  if (net.role === 'host' && (net.mode !== s.onlineMode || net.len !== s.raceLength)) net.setMode(s.onlineMode, s.raceLength);
});

// ---------------- loading screen of a course ----------------
const TIPS = [
  'Tap E-BRAKE on the way into a corner, then stay on the gas',
  'Counter-steer early and gently - a big correction spins the car',
  'Link the corners without straightening up: the multiplier keeps growing',
  'Drift close to a wall for a bonus - touch it and the combo is gone',
  'The arches are drift zones: slow in, sideways all the way through for three stars',
  'Brake before the corner, not in it',
  'A tighter differential holds a drift longer; stickier tyres win races',
  'Camera too lively? Settings > Camera has distance, height and drift swing',
  'The ghost is your best run on this course - switch it off on the course screen',
];
let tipNo = Math.floor(Math.random() * TIPS.length);
/** the course's name (its kanji small above it) and a driving tip while it loads (it used to be the bare logo) */
function showLoadCard(mapId: string) {
  const m = MAPS.find((x) => x.id === mapId);
  let card = boot.querySelector('.loadcard') as HTMLElement | null;
  if (!card) { card = document.createElement('div'); card.className = 'loadcard'; boot.querySelector('.bootinner')!.insertBefore(card, boot.querySelector('.loadbar')); }
  let tip = boot.querySelector('.loadtip') as HTMLElement | null;
  if (!tip) { tip = document.createElement('div'); tip.className = 'loadtip'; boot.querySelector('.bootinner')!.appendChild(tip); }
  boot.classList.toggle('course', !!m);
  if (!m) return;
  card.innerHTML = `<div class="jp" aria-hidden="true">${m.jp.replace(/\s+/g, '')}</div><div class="nm">${t(m.name)}</div><div class="meta">${t(m.time)} · ${t(m.length)}</div>`;
  tip.innerHTML = `<b>${t('TIP')}</b> ${t(TIPS[tipNo++ % TIPS.length])}`;
}

async function requestTilt() {
  const D = (window as any).DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') { try { await D.requestPermission(); } catch { /* denied */ } }
  input.recenterTilt();
}

/** the phone keeps its screen on only while driving (Android: MainActivity's KazeNative) */
function keepAwake(on: boolean) { try { (window as any).KazeNative?.keepAwake(on); } catch { /* browser */ } }

async function startGame(mapId: string, carId: string, online: 'host' | 'guest' | null = null, plan: RunPlan | null = null) {
  if (mode === 'loading') return; // a second start while a course is loading would build two games
  // only cars you own (the car select screen could hand over a locked one)
  if (!owns(carId)) { carId = profile().owned[0] ?? 'ae86'; updateSettings({ car: carId }); }
  // a run still going (online guest: the host started the next one) is paid before it is thrown away
  if (game && (mode === 'game' || mode === 'paused')) bankRun();
  mode = 'loading';
  menus.show('none');
  menus.clearToasts();
  boot.classList.remove('hide');
  bootMsg.textContent = t('Loading course');
  bootBar.style.width = '0%';
  boot.querySelector('.tap-start')?.remove();
  showLoadCard(mapId);
  // the menu music plays on over the loading screen; the driving music takes over at the start
  audio.setEngineActive(false);
  if (game) { game.dispose(); game = null; }
  renderer.prepareRace();
  const g = new Game(renderer, input, audio);
  g.onEvent = (e) => hud.event(e);
  // online: the mode the host chose (free run, race or drift battle against the friends)
  const om = online ? (plan?.mode ?? 'free') : null;
  g.mode = om ?? settings().playMode;
  g.raceDifficulty = settings().raceDifficulty; g.raceLength = om ? (plan?.len ?? 1) : settings().raceLength;
  // medal challenge over (time up / lap done): show the results
  g.onChallengeEnd = () => { if (game === g && (mode === 'game' || mode === 'paused')) endRun(); };
  g.online = !!online;
  if (om && om !== 'free') {
    // race / battle: a grid two by two in the order drawn by the host (pole on the line)
    g.grid = plan?.grid ?? [];
    const k = Math.max(0, g.grid.indexOf(net.selfId));
    g.spawnOffset = 7 * Math.floor(k / 2); g.spawnSide = k % 2 ? -2.2 : 2.2;
  } else if (online === 'guest') {
    // free run: the friends start behind the host, two by two (player slots 1-4)
    const k = Math.max(1, net.selfId); g.spawnOffset = 6 + 6 * Math.floor((k - 1) / 2); g.spawnSide = k % 2 ? 2.2 : -2.2;
  }
  try {
    await g.load(mapId, carId, (f) => { bootBar.style.width = Math.round(f * 100) + '%'; });
  } catch (e) {
    // back to the course list with a message (this used to be a dead end: the loading screen stayed forever)
    console.error(e);
    try { g.dispose(); } catch { /* half built */ }
    boot.classList.add('hide'); mode = 'menu';
    menus.show('menu'); audio.setMusic(true);
    menus.toast(t('Failed to load course — {0}', (e as Error).message));
    return;
  }
  game = g;
  if (online) {
    await g.attachOnline(net);
    // race / battle: on the grid - the start comes when every phone is (or already came: a slow phone goes at once)
    if (g.waitGo) { net.ready(); if (net.goPending) g.go(); }
  }
  renderer.beginRace();
  game.rig.mode = settings().camera;
  hud.setCar(g.spec.redline, g.spec.limiter, !!g.spec.turbo);
  hud.minimap.setTrack(g.track);
  audio.setEngineActive(true);
  boot.classList.add('hide');
  hud.show(true); controls.show(true);
  mode = 'game';
  audio.playMusic('drive');
  input.flushEdges(); input.recenterTilt(); keepAwake(true);
  // the drift lesson belongs to a free run (it used to cover the race board too)
  if (!profile().tutorialDone && !online && g.mode === 'free') tutorial.start();
  // the app went to the background while the course was loading: do not drive off without the player
  if (document.hidden) setPaused(true);
  try { await (screen.orientation as any)?.lock?.('landscape'); } catch { /* not allowed outside fullscreen */ }
}

/** an online race cannot be restarted alone (the others are already on their way) */
const canRestart = () => !(game?.online && game.race);
function runStats() {
  const s = game!.scorer;
  return { score: s.total, best: s.bestCombo, maxAngle: s.maxAngle, distance: s.driftDistance, time: game!.sessionTime };
}

function setPaused(p: boolean) {
  if (!game) return;
  if (p && mode === 'game') {
    mode = 'paused'; game.paused = true; audio.setEngineActive(false); audio.setPaused(true); controls.show(false); input.clear(); input.flushEdges();
    keepAwake(false);
    menus.showPause(runStats(), canRestart());
  } else if (!p && mode === 'paused') {
    mode = 'game'; game.paused = false; audio.setEngineActive(true); audio.setPaused(false); controls.show(true); menus.show('none'); input.flushEdges();
    keepAwake(true);
  }
}

/** Pay the run that is on screen and store its records: score, XP, money, missions, ghost. Called when the
 *  run ends - and before anything throws the game away (graphics reset, the online host starting again). */
function bankRun() {
  const g = game!;
  // a drift still running when the run ends is banked into the total (it used to be dropped)
  g.scorer.finalize();
  const result = g.runResult(true);
  const st = { ...runStats(), score: result.score };
  const mapId = g.mapId;
  const prevBest = settings().best[mapId] ?? 0;
  // the personal best is a drift score of your own run: not a race, not a zero
  const newBest = st.score > prevBest && st.score > 0 && !result.race;
  if (newBest) updateSettings({ best: { ...settings().best, [mapId]: st.score } });
  // rewards (xp, money, missions, achievements, daily tasks, records) and the course ghost
  const rewards = finishRun(result);
  const s = settings();
  const ghostSaved = g.saveGhost(s.paints[g.spec.id] ?? g.spec.defaultPaint);
  return { st, newBest, rewards, ghostSaved, result };
}

function endRun() {
  if (!game) return;
  photoMode.stop(); tutorial.stop();
  const { st, newBest, rewards, ghostSaved, result } = bankRun();
  ads.noteRun(result.time);
  if (net.role === 'host') net.runEnded();
  game.dispose(); game = null;
  hud.show(false); controls.show(false);
  audio.setEngineActive(false); audio.setPaused(false); audio.setAmbience(null);
  mode = 'menu'; keepAwake(false); audio.setMusic(true);
  menus.showResults(st, newBest, rewards, ghostSaved, result);
}
// the graphics driver gave up (the page reloads in a moment): the run in progress is paid first
renderer.onContextLost = () => { try { if (game && (mode === 'game' || mode === 'paused')) { bankRun(); game = null; mode = 'menu'; } } catch (e) { console.warn(e); } };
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
// leaving the game in any way pauses it: app switch, screen lock, a call, the notification shade
const autoPause = () => { if (mode === 'game') setPaused(true); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) autoPause();
  // back in the app (perhaps from paying in Google Play or a bank app): pick up finished purchases
  else if (store.mode === 'native' && store.state === 'ready') store.restore(true);
});
window.addEventListener('blur', autoPause);
// an ad on screen: the game is silent until it is closed
// the name of a track as it starts on the road
audio.onTrack = (id) => { const tr = trackInfo(id); if (tr && mode === 'game' && tr.kind === 'drive') hud.nowPlaying(`${tr.title} · ${t(tr.style)}`); };
ads.onAdOpen = () => audio.pause();
ads.onAdClose = () => audio.resume();
(window as any).__kazePause = autoPause;

// ---------------- BACK (Android key / gesture, Esc in a browser) ----------------
// in a run: pause; paused: resume; any other screen: its own Back button; main menu: ask once, then leave
let exitAsked = 0;
function goBack(): 'ok' | 'exit' {
  if (mode === 'loading') return 'ok';
  if (photoMode.active) { photoMode.stop(); hud.show(true); menus.showPause(runStats(), canRestart()); return 'ok'; }
  if (controls.editing) { controls.stopEdit(); return 'ok'; }
  if (mode === 'game') { setPaused(true); return 'ok'; }
  if (menus.back()) return 'ok';
  if (!boot.classList.contains('hide') && boot.querySelector('.tap-start')) return 'exit';
  if (performance.now() - exitAsked < 2500) return 'exit';
  exitAsked = performance.now();
  menus.toast(t('Press back again to leave the game'), true);
  return 'ok';
}
(window as any).__kazeBack = goBack;
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.repeat && mode === 'menu' && menus.current !== 'menu') { goBack(); } });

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
  // Esc / P / gamepad Start on the pause screen: back into the run
  if (mode === 'paused' && menus.current === 'pause' && !photoMode.active && input.pollPause()) setPaused(false);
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
    controls.update(dt);
    hud.update(game.hud, dt);
    { const v = game.vehicle, q = v.quaternion; hud.minimap.update(dt, v.position.x, v.position.z, Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)), game.remotes, game.bots); }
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
    boot.classList.add('hide'); btn.remove();
    menus.show('menu'); audio.setMusic(true);
    // the last session ended badly: say what happened
    try { if (sessionStorage.getItem('kaze-gfx-reset')) { sessionStorage.removeItem('kaze-gfx-reset'); menus.toast(t('Graphics were reset - quality lowered one step')); } } catch { /* ignore */ }
    if (loadedFrom === 'backup') menus.toast(t('Your save was damaged - the last backup was restored'));
    // daily login reward (once per day, streak bonus)
    const d = dailyCheck();
    if (d) setTimeout(() => menus.toast(t('Daily login  +¥ {0}  ·  streak {1}', num(d.loginReward), d.streak)), 600);
    // the store: prices from Google Play, and purchases left open last time are paid out now
    store.start();
    // ads: the consent form (EEA / UK only) and the first ads load a moment after the menu is up
    setTimeout(() => void ads.start(), 1500);
    // the soundtrack: rendered once in the background and kept on the phone, so the first run has its music
    setTimeout(() => audio.warmMusic(), 4000);
  }, { once: true });
  (window as any).__ready = true;
})();

// expose for automated tests
(window as any).__app = { get game() { return game; }, get mode() { return mode; }, menus, net, input, startGame, settings, updateSettings, audio, renderer, studio, endRun: () => endRun(), back: () => goBack(), setPaused, store, ads, profile };
// the developer tools (money, levels, cars) exist only on the dev server, for tests - the game has no developer menu
if (import.meta.env.DEV) (window as any).__app.dev = dev;

if ('serviceWorker' in navigator && import.meta.env.PROD && !(window as any).Capacitor) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
