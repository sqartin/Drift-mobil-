import { ZoneSystem } from './zones';
import { GhostRecorder, GhostCar, loadGhost } from './ghost';
import { AiLeader } from './ai';
import { profile, tunedSpec, recordStars, RunResult } from './profile';
import { Challenge, CarClass, challengeFor, classOf, perfIndex, medalFor, fmtTime } from './challenge';
import { RaceSession, RaceResult, RaceKind, Difficulty, BOT_SKILL, BOT_SPREAD, BOT_NAMES, BOT_PAINTS, OPPONENTS, RACE_LAPS, BATTLE_SECONDS, LOOSE_PACE, BotDriftJudge, botSpec, isRaceMode, racingLine, lineCurvature, BOT_TUNE } from './race';
import type { ConeHitter } from '../world/cones';
import { NetSession, CarSnapshot, PlayerInfo, PLAYER_COLORS } from '../net/session';
import { RemoteCar } from '../net/remoteCar';
// Gameplay session: physics stepping, car visuals, FX, scoring, camera, audio.
import { Cockpit } from './cockpit';
import { Interior, SHELL_CARS } from './interior';
import * as THREE from 'three';
import { Renderer } from '../render/renderer';
import { trackProgress, releaseAssets } from '../render/assets';
import { Vehicle } from '../sim/vehicle';
import { CarSpec, CAR_SPECS, specById } from '../sim/specs';
import { CarView } from './carView';
import { CameraRig, CAMERA_MODES, CAMERA_LABELS } from './cameraRig';
import { InputManager } from './input';
import { DriftScorer, DriftEvent } from './drift';
import { SmokeSystem } from '../fx/smoke';
import { SkidMarks } from '../fx/skids';
import { RacingLine } from '../fx/racingLine';
import { Track, Surface, stage, markStart, loadProfile } from '../world/track';
import { mapById } from '../world/maps';
import { LodManager, impostorTargets } from '../world/scatter';

import { settings, updateSettings } from '../settings';
import { t, num } from '../i18n';
import { preset } from '../render/presets';
import { liteWorldMaterials } from '../render/lite';
import type { GameAudio, AudioFrame } from '../audio/GameAudio';

const DT = 1 / 240;
const _v = new THREE.Vector3(), _side = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();

export interface HudState {
  kmh: number; rpm: number; redline: number; limiter: number; gear: number; boost: number; turbo: boolean;
  angle: number; score: number; combo: number; multiplier: number; comboTimer: number; drifting: boolean;
  bestCombo: number; driftQuality: number; fps: number; autoShift: boolean; camera: string;
  /** drift zone the car is in: number (1-based), points so far, star thresholds; null outside */
  zone: { n: number; pts: number; t: [number, number, number] } | null;
  /** driving against the course direction in a race / medal run */
  wrongWay: boolean;
  /** tandem with the AI leader: distance (m) and tandem seconds this run; null when no AI */
  tandem: { dist: number; sec: number } | null;
  /** medal challenge: clock (s left for score, elapsed for time attack), current value, targets, medal reached */
  challenge: { kind: 'score' | 'time'; clock: number; value: number; targets: [number, number, number]; medal: number; cls: CarClass; lapPct: number } | null;
  /** online: the other players' name / score / live combo / distance (m) / colour, null offline */
  friends: { id: number; name: string; score: number; combo: number; dist: number; ping: number; online: boolean; color: string }[] | null;
  /** start countdown: seconds left (car held on the line), 0 = racing */
  countdown: number;
  /** race / drift battle against bots: position, lap, clock and the leaderboard (leader first) */
  race: { kind: RaceKind; pos: number; n: number; lap: number; laps: number; clock: number; over: boolean; rows: { name: string; me: boolean; val: string; color?: string }[] } | null;
}

/** lateral acceleration the braking assist / guide line plan corners with: the tyres give ~1.0 g on
 *  the physics test track, minus a margin for camber, bumps and a touch player's line */
const CORNER_ACC = 1.15 * 9.81;

export class Game {
  vehicle!: Vehicle;
  view!: CarView;
  cockpit: Cockpit | null = null;
  interior: Interior | null = null;
  private readonly viewSize = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3(); private readonly prevQuat = new THREE.Quaternion();
  private readonly renderPos = new THREE.Vector3(); private readonly renderQuat = new THREE.Quaternion();
  track!: Track;
  spec!: CarSpec;
  readonly rig: CameraRig;
  readonly scorer = new DriftScorer();
  readonly smoke = new SmokeSystem(settingsParticleBudget());
  readonly skids = new SkidMarks(preset(settings().quality).skidQuads);
  private lod = new LodManager();
  private acc = 0;
  private flipTimer = 0;
  private particleRate = preset(settings().quality).particleRate;
  private offTimer = 0;
  private stuckTimer = 0;
  paused = false;
  /** start countdown (s): the car waits on the line, the clocks, ghost and AI leader start on GO */
  countdown = 0;
  /** online race / battle: the car waits on the grid until every phone has loaded (go() starts the countdown) */
  waitGo = false;
  static readonly COUNTDOWN = 2;
  static readonly RACE_COUNTDOWN = 3;
  /** score of a timed score challenge at the buzzer (driving on during the 1.2 s before results doesn't count) */
  private chScore = 0;
  running = false;
  private emitAcc = [0, 0, 0, 0];
  private aiEmit = new Float32Array(16);
  private prevHandbrake = 0;
  private bovCooldown = 0;
  readonly hud: HudState = { kmh: 0, rpm: 0, redline: 8000, limiter: 8200, gear: 1, boost: 0, turbo: false, angle: 0, score: 0, combo: 0, multiplier: 1, comboTimer: 0, drifting: false, bestCombo: 0, driftQuality: 0, fps: 60, autoShift: true, camera: 'chase', friends: null, zone: null, tandem: null, challenge: null, countdown: 0, race: null, wrongWay: false };
  onEvent: (e: DriftEvent) => void = () => {};
  private audioFrame: AudioFrame = { rpm: 0, throttle: 0, load: 0, boost: 0, limiter: false, speed: 0, slip: 0, surface: 'asphalt', shift: 0, bov: false, handbrake: false, impact: 0 };
  private lightsOn = false;
  sessionTime = 0;
  /** per-frame timing (ms) accumulated since last read: physics substeps, game logic, render submit */
  readonly perf = { physics: 0, logic: 0, render: 0, frames: 0, steps: 0 };
  /** tests: run gameplay without rendering */
  simOnly = false;
  // ---- online (up to 5 players) ----
  net: NetSession | null = null;
  /** online: the other players' cars by player slot */
  readonly remotes = new Map<number, RemoteCar>();
  private sendTimer = 0;
  private readonly snap: CarSnapshot = { t: 0, p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], st: 0, wf: 0, wr: 0, sm: [0, 0, 0, 0], rpm: 0, gear: 1, br: 0, li: 0, sc: 0, co: 0, ang: 0 };
  /** player slots whose car model is loading */
  private joining = new Set<number>();
  /** online race / battle: the racer index of each friend on the grid by player slot */
  private raceRemote = new Map<number, number>();
  // ---- career features ----
  mapId = '';
  /** chosen before load: 'tandem' adds the AI leader (courses with a road) */
  mode: 'free' | 'tandem' | 'challenge' | 'race' | 'battle' = 'free';
  // ---- race / drift battle against bots (looped courses) ----
  raceDifficulty: Difficulty = 'medium';
  /** 1..3: laps of a race / length of a drift battle */
  raceLength = 1;
  race: RaceSession | null = null;
  bots: AiLeader[] = [];
  private botJudges: BotDriftJudge[] = [];
  private botRec: number[] = [];
  /** every AI car on the road (tandem leader or the race bots) */
  private cars: AiLeader[] = [];
  private traffic: Vehicle[] = [];
  private raceIdx: number[] = []; private raceScores: number[] = [];
  private raceHudT = 0; private racePos = 0; private raceLap = 0; private raceEnded = false;
  private pathStep = 2;
  /** medal challenge for this course and the car's class (mode 'challenge') */
  challenge: Challenge | null = null;
  carClass: CarClass = 'D';
  private chT = 0; private lapProg = 0; private lapIdx = -1; private lapTime: number | null = null; private chDone = false;
  /** called once when the challenge is over (time up / lap done / DNF) */
  onChallengeEnd: () => void = () => {};
  /** set before load(): an online run (no ghost) */
  online = false;
  private timeAttack = false;
  /** the pending "show the results" timer and the score frozen at the buzzer / the flag */
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private endScore: number | null = null;
  private wrongT = 0;
  zones: ZoneSystem | null = null;
  private ghostRec = new GhostRecorder();
  ghost: GhostCar | null = null;
  ai: AiLeader | null = null;
  tandemSec = 0;
  transitions = 0;
  private conesAtStart = 0;
  /** guest spawns a few car lengths behind the host */
  spawnOffset = 0;
  /** metres to the left (+) / right (-) of the start (online: the friends' cars side by side) */
  spawnSide = 0;

  constructor(readonly r: Renderer, readonly input: InputManager, readonly audio: GameAudio | null) {
    this.rig = new CameraRig(r.camera);
    const hit = { dist: 0, normal: new THREE.Vector3(), grip: 1, surface: 0 }, o = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
    this.rig.world = {
      ground: (x, z, yHint) => (this.track && this.track.raycast(o.set(x, yHint + 30, z), down, 80, hit) ? yHint + 30 - hit.dist : null),
      wallRay: (ax, ay, az, bx, by, bz) => (this.track ? this.track.cameraRay(ax, ay, az, bx, by, bz) : 1),
      wallClear: (x, y, z) => (this.track ? this.track.cameraClearance(x, y, z) : 0),
    };
  }

  async load(mapId: string, carId: string, onProgress: (f: number) => void) {
    trackProgress((d, t) => onProgress(t ? d / t : 0));
    const map = mapById(mapId);
    this.lod = new LodManager();
    // the env map is needed for impostor baking and mirrors: load env first
    markStart();
    impostorTargets.length = 0;
    const P = preset(settings().quality);
    this.lod.nearDist = P.lodNear;
    const track = await map.build({ renderer: this.r.renderer, lod: this.lod, envMap: this.r.envMap, preset: P });
    track.ownedTargets.push(...impostorTargets.splice(0));
    track.liteWorld = !P.worldEnv;
    liteWorldMaterials(track.group, { env: P.worldEnv, detail: P.worldDetail });
    await stage('mapBuild');
    track.finalize(P.envShadowCasters);
    await stage('finalize(bvh+static)');
    await this.r.setTrack(track);
    await stage('environment(hdr+pmrem)');
    this.track = track;
    this.mapId = mapId;
    await this.setCar(carId);
    await stage('car');
    // drift zones (+ the profile's best stars), ghost of the best run, AI tandem leader
    this.zones = new ZoneSystem(track, profile().stars[mapId] ?? {});
    this.r.scene.add(this.zones.group);
    this.zones.onFinish = (e) => {
      const z = this.zones!.zones[e.zone];
      const gained = recordStars(this.mapId, e.zone, e.stars);
      if (gained > 0) z.best = e.stars;
      this.onEvent({ kind: e.stars > 0 ? 'banked' : 'lost', text: t('ZONE {0}', e.zone + 1) + (e.stars > 0 ? `  ${'★'.repeat(e.stars)}${'☆'.repeat(3 - e.stars)}` : '  ☆☆☆'), value: 0 } as DriftEvent);
    };
    const racing = isRaceMode(this.mode) && track.path.length > 0;
    // the ghost: your best free run - or, in a time attack, your fastest lap. Not next to the AI leader or a
    // friend (it used to load there too, with no way to switch it off)
    this.timeAttack = this.mode === 'challenge' && challengeFor(mapId, classOf(perfIndex(tunedSpec(carId))))?.kind === 'time';
    const gd = settings().showGhost && !racing && this.mode !== 'tandem' && !this.online ? loadGhost(mapId, this.timeAttack) : null;
    if (gd) { this.ghost = new GhostCar(gd); await this.ghost.load(); this.r.litEnv(this.ghost.view.root); this.r.scene.add(this.ghost.view.root); }
    if (this.mode === 'tandem' && track.path.length) {
      const owned = profile().owned.filter((c) => c !== carId);
      const aiCar = owned.length ? owned[Math.floor(Math.random() * owned.length)] : carId;
      this.ensureCurv();
      this.ai = new AiLeader(aiCar, '#f2f2f0', track, this.allowedSpeed);
      await this.ai.load();
      this.r.litEnv(this.ai.view.root);
      this.r.scene.add(this.ai.view.root);
      this.cars = [this.ai];
    }
    if (racing && !this.online) await this.loadBots(carId);
    else if (racing) { this.ensureCurv(); this.pathStep = this.measureStep(); }
    this.r.scene.add(this.smoke.points, this.skids.mesh, this.racingLine.mesh);
    this.lightsOn = track.env.headlights;
    this.audio?.setAmbience(track.env.ambience);
    trackProgress(null);
    onProgress(1);
    // warm up shaders
    // compile shaders without blocking (KHR_parallel_shader_compile where available)
    await this.r.renderer.compileAsync(this.r.scene, this.r.camera);
    await stage('shaders');
    // upload textures time-sliced during the loading screen (otherwise the first frame uploads all of them
    // at once: measured 3.9-5.5 s single long task on first load)
    const texs = new Set<THREE.Texture>();
    this.r.scene.traverse((o: any) => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) for (const k in m) { const t = (m as any)[k]; if (t && t.isTexture) texs.add(t); } });
    let slice = performance.now();
    for (const t of texs) {
      this.r.renderer.initTexture(t);
      if (performance.now() - slice > 30) { await new Promise<void>((r) => requestAnimationFrame(() => r())); slice = performance.now(); }
    }
    await stage('textureUpload');
    // warm-up render under the loading screen: compiles the shadow-depth and post-processing programs that
    // compileAsync cannot reach (otherwise the first driving frame hitches)
    this.restart();
    this.rig.update(1 / 60, this.vehicle, this.vehicle.position, this.vehicle.quaternion, this.view.size, -1);
    this.r.update(this.vehicle.position, 0, 0);
    this.r.render();
    await stage('warmupRender');
    (window as any).__loadProfile = loadProfile.slice();
    this.restart();
  }

  async setCar(carId: string) {
    if (this.view) this.r.scene.remove(this.view.root);
    this.spec = tunedSpec(carId); // performance parts from the garage
    this.carClass = classOf(perfIndex(this.spec));
    this.challenge = this.mode === 'challenge' ? challengeFor(this.mapId, this.carClass) : null;
    const view = new CarView(this.spec);
    await view.load(true);
    const s = settings();
    view.setPaint(s.paints[carId] ?? this.spec.defaultPaint, !!s.liveries[carId]);
    view.setRims(s.rims[carId] ?? 'stock');
    this.view = view;
    this.viewSize.copy(view.size);
    this.r.scene.add(view.root);
    this.cockpit?.dispose();
    this.interior?.dispose(); this.interior = null;
    if (s.detailedInterior && SHELL_CARS.includes(carId)) {
      this.interior = new Interior(carId, view.size);
      view.body.add(this.interior.group);
      // placeholder interior blocks in the source model make way for the real one
      view.root.traverse((o: any) => {
        if (!o.isMesh) return;
        if (carId === 'z33' && o.material?.name === 'dummy') o.visible = false;
        if (carId === 'fd' && (o.name === 'body_15' || /_lamp$/.test(o.name))) o.visible = false; // stub LHD cabin + dash
      });
    }
    this.cockpit = new Cockpit(view.size, this.spec.redline, this.spec.limiter, view.root, carId, !!this.interior);
    view.root.add(this.cockpit.group);
    this.r.litEnv(view.root); // lite tiers: the car keeps its reflections
    this.vehicle = new Vehicle(this.spec, view.wheelGeom(), view.size);
    this.vehicle.autoShift = s.autoShift;
    this.audio?.setCar(this.spec.sound, this.spec.idleRpm, this.spec.limiter);
    this.hud.redline = this.spec.redline; this.hud.limiter = this.spec.limiter; this.hud.turbo = !!this.spec.turbo;
  }

  /** metres per path step of the course */
  private measureStep() {
    let len = 0; const path = this.track.path, n = path.length;
    for (let i = 0; i < n; i++) len += Math.hypot(path[(i + 1) % n].x - path[i].x, path[(i + 1) % n].z - path[i].z);
    return len / n;
  }
  /** race modes: three opponents in cars close to the player's, tuned to the difficulty level */
  private async loadBots(carId: string) {
    const track = this.track, sk = BOT_SKILL[this.raceDifficulty];
    this.ensureCurv();
    const path = track.path;
    this.pathStep = this.measureStep();
    const pi = perfIndex(this.spec);
    // the cars nearest to the player's performance (not the same model), then a random pick of them
    const pool = CAR_SPECS.filter((c) => c.id !== carId).sort((a, b) => Math.abs(perfIndex(a) - pi) - Math.abs(perfIndex(b) - pi)).slice(0, 5);
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5), paints = BOT_PAINTS.slice().sort(() => Math.random() - 0.5);
    const battle = this.mode === 'battle';
    const loose = track.roadGrip < 0.9 ? LOOSE_PACE : 1;
    // race: the drivers cut the corners on a racing line (as much of it as their level uses) and their corner
    // speeds follow the bends of that line, not of the road centre
    const lineOff = battle || sk.line <= 0 ? null : racingLine(path, Math.max(0, track.roadHalfWidth - BOT_TUNE.margin)).off.map((o) => o * sk.line);
    const botCurv = lineOff ? lineCurvature(path, lineOff) : this.curv!;
    const botSpeed = (i: number, dist: number) => { const vSafe = Math.sqrt(CORNER_ACC * track.roadGrip / Math.max(1e-4, botCurv[i])) + 1; return Math.sqrt(vSafe * vSafe + 2 * 6.5 * dist); };
    const spread = lineOff ? 1 - 0.65 * sk.line : 1;
    const lanes = [-1.9 * spread, 1.9 * spread, 0];
    // every extra car model costs ~15 shader programs, its textures and its geometry: the lite graphics tiers
    // put the opponents in two models (different paint), the others give each its own
    const models = preset(settings().quality).worldDetail === 0 ? 2 : OPPONENTS, picked: typeof pool = [];
    for (let i = 0; i < OPPONENTS; i++) {
      const base = i < models ? pool.splice(Math.floor(Math.random() * pool.length), 1)[0] ?? CAR_SPECS[i] : picked[i % models];
      picked.push(base);
      const bot = new AiLeader(base.id, paints[i], track, battle ? this.allowedSpeed : botSpeed, {
        style: battle ? 'drift' : 'race', spec: botSpec(base, pi * sk.power * BOT_SPREAD[i], sk.grip), pace: (battle ? sk.driftPace : sk.pace) * BOT_SPREAD[i] * loose, gas: sk.gas,
        lane: lanes[i], driftTurn: sk.driftTurn, lights: false, line: lineOff, brake: sk.brake,
      });
      bot.name = names[i];
      await bot.load();
      this.r.litEnv(bot.view.root);
      this.r.scene.add(bot.view.root);
      this.bots.push(bot);
      this.botJudges.push(new BotDriftJudge(sk));
    }
    this.cars = this.bots.slice();
  }

  /** grid start: the opponents line up two by two ahead of the player, a new race session starts */
  private gridStart() {
    const n = this.track.path.length;
    this.distanceToRoad();
    const kind = this.mode as RaceKind, L = Math.max(1, Math.min(3, Math.round(this.raceLength)));
    const R = this.race = new RaceSession(kind, this.raceDifficulty, kind === 'race' ? RACE_LAPS[L - 1] : BATTLE_SECONDS[L - 1], n, this.pathStep);
    // online: the rows behind pole start that far behind the line (the distance is the same for everyone)
    R.add(settings().playerName, this.spec.id, true, -Math.round(this.spawnOffset / this.pathStep));
    const side = Math.min(2.4, this.track.roadHalfWidth * 0.4);
    this.bots.forEach((b, i) => {
      const ahead = 4 + i * 3; // path steps: ~8 m, 14 m, 20 m in front of the player
      b.placeAt(this.pathIdx, ahead, i % 2 ? -side : side);
      b.band = 1;
      R.add(b.name, b.carId, false, ahead);
      this.botJudges[i].reset(); this.botRec[i] = b.recoveries;
    });
    this.traffic = [this.vehicle, ...this.bots.map((b) => b.vehicle)];
    this.raceIdx = this.traffic.map(() => 0); this.raceScores = this.traffic.map(() => 0);
    this.raceHudT = 0; this.racePos = 0; this.raceLap = 1; this.raceEnded = false;
    // drifting door to door with an opponent multiplies the points, like a tandem
    this.scorer.proximityTargets = kind === 'battle' ? [{ label: 'TANDEM', distanceTo: (x, z) => { let d = Infinity; for (const b of this.bots) d = Math.min(d, Math.hypot(b.vehicle.position.x - x, b.vehicle.position.z - z)); return d - 2.2; } }] : [];
    // online: the friends on the grid (their phones report their race)
    this.raceRemote.clear();
    if (this.online) { if (this.net) this.addRemoteRacers(); this.scorer.proximityTargets = this.friendTandem(); }
  }
  private addRemoteRacers() {
    const R = this.race, net = this.net;
    if (!R || !net) return;
    for (const id of this.grid.length ? this.grid : [...net.players.keys()]) {
      const info = net.players.get(id);
      if (id === net.selfId || !info || this.raceRemote.has(id)) continue;
      this.raceRemote.set(id, R.addRemote(info.name, info.car, PLAYER_COLORS[id % PLAYER_COLORS.length]));
      this.raceIdx.push(0); this.raceScores.push(0);
    }
  }
  /** online: the start grid of the run (player slots, pole first) */
  grid: number[] = [];
  /** online: lights out - the countdown starts (every phone has loaded) */
  go() { if (!this.waitGo) return; this.waitGo = false; this.countdown = Game.RACE_COUNTDOWN; this.lastCount = 0; }
  /** drifting close to any friend's car multiplies the points (same rule as near-wall) */
  private friendTandem() {
    return [{ label: 'TANDEM', distanceTo: (x: number, z: number) => { let d = Infinity; for (const r of this.remotes.values()) if (r.visible) d = Math.min(d, Math.hypot(r.position.x - x, r.position.z - z)); return d - 2.2; } }];
  }

  restart() {
    const sp = this.track.spawn;
    if (this.spawnOffset || this.spawnSide) {
      // behind the start on the same heading, at ground height there
      const p = sp.pos.clone().add(new THREE.Vector3(-Math.sin(sp.heading), 0, -Math.cos(sp.heading)).multiplyScalar(this.spawnOffset))
        .add(new THREE.Vector3(Math.cos(sp.heading), 0, -Math.sin(sp.heading)).multiplyScalar(this.spawnSide));
      const hit = { dist: 0, normal: new THREE.Vector3(), grip: 1, surface: 0 };
      if (this.track.raycast(new THREE.Vector3(p.x, p.y + 20, p.z), new THREE.Vector3(0, -1, 0), 60, hit)) p.y = p.y + 20 - hit.dist + 0.05;
      this.vehicle.reset(p, sp.heading);
    } else this.vehicle.reset(sp.pos, sp.heading);
    this.prevPos.copy(this.vehicle.position); this.prevQuat.copy(this.vehicle.quaternion);
    this.scorer.reset();
    this.track.cones?.reset();
    this.conesAtStart = this.track.cones?.hits ?? 0;
    this.zones?.reset(); this.ghost?.reset(); this.ghostRec.reset();
    this.tandemSec = 0; this.transitions = 0;
    this.chT = 0; this.lapProg = 0; this.lapIdx = -1; this.lapTime = null; this.chDone = false;
    // a results timer from the run just ended must not end the new one
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    this.endScore = null; this.wrongT = 0; this.hud.wrongWay = false;
    this.courseIdx = -1; this.offDrive = 0; this.offTimer = 0;
    if (this.ai) { this.distanceToRoad(); this.ai.placeAt(this.pathIdx, 9); }
    this.scorer.proximityTargets = this.ai ? [{ label: 'TANDEM', distanceTo: (x, z) => Math.hypot(this.ai!.vehicle.position.x - x, this.ai!.vehicle.position.z - z) - 2.2 }] : this.scorer.proximityTargets;
    if (this.bots.length || (this.online && isRaceMode(this.mode) && this.track.path.length)) this.gridStart();
    this.smoke.clear(); this.skids.clear();
    this.rig.reset();
    this.sessionTime = 0;
    this.input.clear();
    this.countdown = this.race ? Game.RACE_COUNTDOWN : Game.COUNTDOWN; this.lastCount = 0;
    // online race / battle: wait on the grid for the other phones
    this.waitGo = this.online && !!this.race;
  }
  private lastCount = 0;

  /** back onto the road; auto = the game did it (off the road, on the roof, stuck), cut = a shortcut was taken.
   *  On a course map the car goes onto the centre line at the last point it had on the road, facing the course
   *  direction (the nearest spawn point could be on the next leg of a hairpin, turned the other way; in a race
   *  it could also be further along). Maps without a course use their spawn points. */
  respawn(auto = false, cut = false) {
    if (cut) this.onEvent({ kind: 'lost', text: t('NO SHORTCUTS') });
    else if (auto) this.onEvent({ kind: 'lost', text: t('BACK ON THE ROAD') });
    this.offTimer = 0;
    const path = this.track.path, n = path.length;
    if (n > 4) {
      if (this.courseIdx < 0) { this.distanceToRoad(); this.courseIdx = this.pathIdx; }
      // step back along the course if another car is standing on the spot
      let i = this.courseIdx;
      for (let k = 0; k < 6 && this.cars.some((c) => Math.hypot(c.vehicle.position.x - path[i].x, c.vehicle.position.z - path[i].z) < 5); k++) i = (i - 3 + n) % n;
      const a = path[(i - 1 + n) % n], b = path[(i + 2) % n];
      _v.set(path[i].x, path[i].y + 0.4, path[i].z);
      this.vehicle.reset(_v, Math.atan2(b.x - a.x, b.z - a.z));
      this.pathIdx = this.courseIdx = i; this.offDrive = 0;
    } else {
      const sp = this.track.nearestRespawn(this.vehicle.position);
      this.vehicle.reset(sp.pos, sp.heading);
    }
    this.prevPos.copy(this.vehicle.position); this.prevQuat.copy(this.vehicle.quaternion);
    this.vehicle.gear = 1;
    this.skids.break();
    this.rig.reset();
    this.scorer.events.length = 0;
  }
  /** races and medal runs: the course has a direction and no shortcuts */
  private get strictCourse() { return !!(this.race || this.challenge); }
  /** last course point reached on the road (-1 = not known yet) and metres driven since */
  private courseIdx = -1;
  private offDrive = 0;

  cycleCamera() {
    const i = CAMERA_MODES.indexOf(this.rig.mode);
    this.rig.setMode(CAMERA_MODES[(i + 1) % CAMERA_MODES.length]); // blended, no teleport
    updateSettings({ camera: this.rig.mode });
    this.onEvent({ kind: 'transition', text: t('{0} CAM', t(CAMERA_LABELS[this.rig.mode])) });
  }

  frame(dtReal: number) {
    const tFrame0 = performance.now();
    let tPhys = 0, tRender = 0;
    // up to 0.1 s per frame is simulated in full (no slow motion at low frame rates)
    const dt = Math.min(dtReal, 0.1);
    const v = this.vehicle;
    if (!this.paused) {
      const inp = this.input.update(dt, v.rearSlip, v.speed, v.spec.maxSteer * Math.PI / 180, v.frontTravel, v.slipRate);
      // start countdown: the car is held on the line (handbrake, no gas) until GO
      const holding = this.waitGo || this.countdown > 0;
      if (holding) {
        inp.throttle = 0; inp.brake = 0; inp.handbrake = 1; inp.shiftUp = inp.shiftDown = false;
        if (!this.waitGo) {
          const n = Math.ceil(this.countdown);
          if (n !== this.lastCount) { this.lastCount = n; this.audio?.ui('click'); }
          this.countdown = Math.max(0, this.countdown - dt);
          if (this.countdown === 0) this.audio?.ui('confirm');
        }
      }
      // -1: waiting for the other phones
      this.hud.countdown = this.waitGo ? -1 : this.countdown;
      if (this.input.camera) this.cycleCamera();
      if (this.input.reset && !this.waitGo) this.respawn();
      if (this.input.lights) this.lightsOn = !this.lightsOn;
      v.autoShift = settings().autoShift;
      v.arcade = settings().drivingMode === 'arcade' ? 1 : 0;
      // driver aids (traction/stability control, ABS, drift throttle governor) run inside the vehicle
      // step at 240 Hz when v.arcade > 0
      // arcade braking assist: ease off / brake before corners the car can't take at this speed
      if (v.arcade > 0 && v.driftLatch <= 0 && this.track.path.length && settings().brakeAssist) this.brakeAssist(inp);
      if (this.ai && !holding) { this.distanceToRoad(); const n = this.track.path.length; const gap = ((this.ai.pathIndex - this.pathIdx + n) % n) * 2; this.ai.drive(dt, gap > n ? 0 : gap); }
      if (this.race && !holding) this.driveBots(dt);
      this.acc += dt;
      let steps = 0;
      let shift: -1 | 0 | 1 = 0;
      const tp0 = performance.now();
      while (this.acc >= DT && steps < 26) {
        // previous physics pose, for drawing the car between steps (render interpolation)
        this.prevPos.copy(v.position); this.prevQuat.copy(v.quaternion);
        v.step(DT, inp, this.track);
        const cars = this.cars;
        if (cars.length && !holding) {
          for (let i = 0; i < cars.length; i++) {
            const a = cars[i], av = a.vehicle;
            a.step(DT);
            v.collideCar(av.position, av.quaternion, a.half, av.velocity);
            av.collideCar(v.position, v.quaternion, v.bodyHalf, v.velocity);
            for (let j = 0; j < i; j++) {
              const b = cars[j], bv = b.vehicle;
              av.collideCar(bv.position, bv.quaternion, b.half, bv.velocity);
              bv.collideCar(av.position, av.quaternion, a.half, av.velocity);
            }
          }
        }
        for (const rc of this.remotes.values()) if (rc.visible) v.collideCar(rc.position, rc.quaternion, rc.half, rc.velocity);
        if (v.justShifted) shift = v.justShifted as -1 | 1;
        inp.shiftUp = inp.shiftDown = false;
        this.acc -= DT; steps++;
      }
      if (steps === 26) this.acc = 0;
      tPhys = performance.now() - tp0; this.perf.steps += steps;
      if (!holding) this.sessionTime += dt;
      // auto-recover
      if (v.upsideDown && v.velocity.length() < 3) { this.flipTimer += dt; if (this.flipTimer > 1.8) { this.respawn(true); this.flipTimer = 0; } } else this.flipTimer = 0;
      if (v.position.y < this.track.bounds.min.y - 40) this.respawn(true);
      // stuck (nose in a wall, beached): gas held but not moving for 3 s -> recover
      if (inp.throttle > 0.5 && Math.abs(v.speed) < 0.8 && this.sessionTime > 2) { this.stuckTimer += dt; if (this.stuckTimer > 3) { this.respawn(true); this.stuckTimer = 0; } } else this.stuckTimer = 0;
      // left the road (e.g. jumped a barrier onto the hillside): bring the car back after a moment
      if (this.track.path.length) {
        const d = this.distanceToRoad();
        const off = d > this.track.roadHalfWidth + 4;
        // races and medal runs: back onto the line sooner, and no gain from leaving the road. The course
        // distance won since the last point on the road must fit the distance actually driven - cutting
        // across a hairpin or through the grass puts the car back where it left the course.
        // (every mode keeps the last point on the road: a reset puts the car back there)
        const strict = this.strictCourse && !holding;
        let cut = false;
        const n = this.track.path.length;
        this.offDrive += Math.hypot(v.velocity.x, v.velocity.z) * dt;
        if (this.courseIdx < 0) this.courseIdx = this.pathIdx;
        if (!off) {
          let gain = this.pathIdx - this.courseIdx; if (gain > n / 2) gain -= n; if (gain < -n / 2) gain += n;
          if (strict && gain * this.pathStep > this.offDrive * 1.3 + 12) cut = true;
          else { this.courseIdx = this.pathIdx; this.offDrive = 0; }
        }
        if (cut) this.respawn(true, true);
        else if (off) { this.offTimer += dt; if (this.offTimer > (strict ? 2 : 2.5) || d > this.track.roadHalfWidth + 25) { this.respawn(true); this.offTimer = 0; } } else this.offTimer = 0;
        // wrong way (races and medal runs only - a free run may go wherever it likes): moving against the
        // course direction for over a second
        if (this.race || this.challenge) {
          const P = this.track.path, n = P.length, a = P[this.pathIdx], b = P[(this.pathIdx + 2) % n];
          const along = v.velocity.x * (b.x - a.x) + v.velocity.z * (b.z - a.z);
          this.wrongT = along < 0 && Math.hypot(v.velocity.x, v.velocity.z) > 5 ? this.wrongT + dt : 0;
          this.hud.wrongWay = this.wrongT > 1.2;
        }
      }

      // Draw the car interpolated between the last two physics steps (fixed 240 Hz) by the time left in the
      // accumulator: the car then moves exactly with real time even when a frame covers 3, 4 or 5 physics
      // steps (uneven phone frame times) - otherwise it stutters on screen and the camera looks jittery.
      // Visual only: the physics state is not touched. Big jumps (respawn) are not interpolated.
      const alpha = Math.max(0, Math.min(1, this.acc / DT));
      if (this.prevPos.distanceToSquared(v.position) < 25) {
        this.renderPos.lerpVectors(this.prevPos, v.position, alpha);
        this.renderQuat.slerpQuaternions(this.prevQuat, v.quaternion, alpha);
      } else { this.renderPos.copy(v.position); this.renderQuat.copy(v.quaternion); }
      // no shadow map this frame: the cars stand on a blob shadow instead
      const blob = !this.r.shadowsActive;
      this.view.blob.visible = blob;
      for (const c of this.cars) c.view.blob.visible = blob;
      for (const rc of this.remotes.values()) rc.view.blob.visible = blob && rc.visible;
      this.view.sync(v, this.renderPos, this.renderQuat, dt);
      for (const c of this.cars) c.sync(alpha, dt);
      if (!holding) { this.ghost?.update(dt); this.ghostRec.update(dt, this.renderPos, this.renderQuat, this.scorer.total); }
      this.view.setLights(this.lightsOn, inp.brake > 0.1 && v.gear !== -1 ? 1 : 0);
      this.updateFx(dt);
      const showLine = settings().guideLine && this.track.path.length > 0;
      this.racingLine.mesh.visible = showLine;
      if (showLine) { this.ensureCurv(); this.distanceToRoad(); this.racingLine.update(this.track.path, this.pathIdx, Math.abs(v.speed), this.allowedSpeed, this.sessionTime); }
      // near-wall distance for scoring
      this.scorer.wallDistance = this.wallDistance();
      this.scorer.update(dt, v);
      for (const e of this.scorer.events) if (e.kind === 'transition') this.transitions++;
      if (this.zones) {
        if (this.track.path.length) this.distanceToRoad();
        this.zones.update(v, this.scorer, this.pathIdx);
        const zi = this.zones.current;
        this.hud.zone = zi >= 0 ? { n: zi + 1, pts: Math.round(this.zones.points), t: this.zones.zones[zi].thresholds } : null;
      }
      if (this.ai) {
        const d = Math.hypot(this.ai.vehicle.position.x - v.position.x, this.ai.vehicle.position.z - v.position.z);
        if (d < 9 && this.scorer.active) this.tandemSec += dt;
        this.hud.tandem = { dist: Math.round(d), sec: Math.round(this.tandemSec) };
      } else this.hud.tandem = null;
      if (!holding) this.updateChallenge(dt);
      this.updateRace(dt, holding);
      this.updateOnline(dt, inp.brake);
      this.updateCones(dt);
      for (const e of this.scorer.events) this.onEvent(e);
      if (v.lastImpact > 1.5) { this.rig.bump(Math.min(1, v.lastImpact / 12)); if (settings().vibration && navigator.vibrate) navigator.vibrate(Math.min(80, v.lastImpact * 6)); }

      // audio
      if (this.audio) {
        const f = this.audioFrame;
        f.rpm = v.rpm; f.throttle = v.throttleApplied; f.load = Math.max(0, Math.min(1, v.engineTorqueOut / 300)); f.boost = v.boost; f.limiter = v.limiterHit;
        f.speed = Math.abs(v.speed); f.shift = shift; f.impact = v.lastImpact > 1.5 ? v.lastImpact : 0;
        this.bovCooldown -= dt;
        f.bov = v.bovEvent && this.bovCooldown <= 0; if (f.bov) this.bovCooldown = 0.6;
        f.handbrake = inp.handbrake > 0.5 && this.prevHandbrake <= 0.5;
        this.prevHandbrake = inp.handbrake;
        let slip = 0; let surf: AudioFrame['surface'] = 'asphalt';
        for (const w of v.wheels) {
          if (!w.contact) continue;
          const s = Math.max(0, (w.slideAmount - 1.6) / 9);
          if (s > slip) { slip = s; surf = w.surface === Surface.Gravel ? 'gravel' : w.surface === Surface.Grass ? 'grass' : 'asphalt'; }
        }
        f.slip = slip; f.surface = surf;
        this.audio.update(dt, f);
      }
      v.bovEvent = false;
      v.lastImpact = 0;
    }
    this.cockpit?.update(v, this.rig.mode === 'cockpit', dt);
    this.rig.update(dt, v, this.view.root.position, this.view.root.quaternion, this.viewSize, -1);
    if (!this.simOnly) {
      this.lod.update(this.r.camera.position);
      this.r.update(v.position, dt, Math.abs(v.speed));
      for (const u of this.track.updaters) u(this.sessionTime);
      const tr0 = performance.now();
      this.r.render();
      tRender = performance.now() - tr0;
    }

    const h = this.hud, sc = this.scorer;
    h.kmh = Math.abs(v.speed) * 3.6; h.rpm = v.rpm; h.gear = v.shiftTimer > 0 ? v.pendingGear : v.gear; h.boost = v.boost;
    h.angle = sc.angle; h.score = sc.total; h.combo = sc.comboValue; h.multiplier = sc.multiplier; h.comboTimer = sc.comboTimer;
    h.drifting = sc.active; h.bestCombo = sc.bestCombo; h.driftQuality = sc.quality; h.autoShift = v.autoShift; h.camera = this.rig.mode;
    const pf = this.perf; pf.frames++; pf.physics += tPhys; pf.render += tRender; pf.logic += performance.now() - tFrame0 - tPhys - tRender;
  }

  private ensureCurv() {
    const path = this.track.path, n = path.length;
    if (this.curv || !n) return;
    this.curv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = path[(i - 3 + n) % n], b = path[i], c = path[(i + 3) % n];
      const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z);
      let d = h2 - h1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      this.curv[i] = Math.abs(d) / (a.distanceTo(b) + b.distanceTo(c)) * 2;
    }
  }
  /** max speed (m/s) that still allows reaching the corner speed at path point i, `dist` metres ahead */
  readonly allowedSpeed = (i: number, dist: number) => {
    const kap = Math.max(1e-4, this.curv ? this.curv[i] : 1e-4);
    const vSafe = Math.sqrt(CORNER_ACC * this.track.roadGrip / kap) + 1;
    return Math.sqrt(vSafe * vSafe + 2 * 6.5 * dist);
  };
  readonly racingLine = new RacingLine();

  private curv: Float32Array | null = null;
  /** max safe speed for the road ahead from path curvature and tyre grip; trims throttle / adds brake */
  private brakeAssist(inp: { throttle: number; brake: number }) {
    const path = this.track.path, n = path.length, v = this.vehicle;
    this.ensureCurv();
    if (!this.curv) {
      this.curv = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = path[(i - 3 + n) % n], b = path[i], c = path[(i + 3) % n];
        const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z);
        let d = h2 - h1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        this.curv[i] = Math.abs(d) / (a.distanceTo(b) + b.distanceTo(c)) * 2;
      }
    }
    const spd = Math.abs(v.speed);
    if (spd < 8 || v.speed < 0) return;
    this.distanceToRoad();
    // which way along the path are we heading?
    const i0 = this.pathIdx, nx = path[(i0 + 1) % n];
    const fwdDot = (nx.x - path[i0].x) * Math.sin(this.headingRad()) + (nx.z - path[i0].z) * Math.cos(this.headingRad());
    const dir = fwdDot >= 0 ? 1 : -1;
    // braking distance horizon: v^2 / (2 * 0.8 g) + 15 m, path points are ~2 m apart
    const horizon = Math.min(120, (spd * spd) / (2 * 7.8) + 15);
    let need = Infinity;
    let dist = 0;
    for (let k = 1; k < horizon / 2; k++) {
      const j = (i0 + dir * k + n) % n;
      dist += 2;
      // speed we may have now to reach the corner speed at that point with comfortable braking
      const vAllowed = this.allowedSpeed(j, dist);
      if (vAllowed < need) need = vAllowed;
    }
    if (spd > need) {
      const over = spd - need;
      inp.throttle *= Math.max(0, 1 - over / 3);
      inp.brake = Math.max(inp.brake, Math.min(0.7, (over - 1.5) / 8));
    }
  }
  private headingRad() { const q = this.vehicle.quaternion; return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)); }

  private pathIdx = 0;
  /** planar distance from the car to the road centre line (local search around the last index) */
  distanceToRoad() {
    const path = this.track.path, p = this.vehicle.position;
    let best = Infinity, bi = this.pathIdx;
    const n = path.length;
    for (let k = -40; k <= 40; k++) { const i = (this.pathIdx + k + n) % n; const dx = path[i].x - p.x, dz = path[i].z - p.z; const d = dx * dx + dz * dz; if (d < best) { best = d; bi = i; } }
    if (best > 400) for (let i = 0; i < n; i += 4) { const dx = path[i].x - p.x, dz = path[i].z - p.z; const d = dx * dx + dz * dz; if (d < best) { best = d; bi = i; } }
    this.pathIdx = bi;
    return Math.sqrt(best);
  }

  private wallDistance() {
    const v = this.vehicle; let best = Infinity;
    const hz = v.bodyHalf.z, hx = v.bodyHalf.x;
    for (const [x, z] of [[hx, hz], [-hx, hz], [hx, -hz], [-hx, -hz], [hx, 0], [-hx, 0]]) {
      _v.set(x, 0.4, z); v.localToWorld(_v, _v);
      const d = this.track.wallPenetration(_v.x, _v.z, _v.y, 2.0, _n);
      if (d > 0) best = Math.min(best, 2.0 - d);
    }
    return best;
  }

  /** join the online session: the friends' cars appear when their first snapshots arrive */
  async attachOnline(net: NetSession) {
    this.net = net;
    // tandem bonus: drifting close to any friend's car multiplies points (same rule as near-wall)
    this.scorer.proximityTargets = this.friendTandem();
    // race / battle: the friends on the grid join the standings
    this.addRemoteRacers();
    await Promise.all([...net.players].map(([id, info]) => this.setRemote(id, info)));
  }
  /** a friend joined, or changed car / paint / name */
  onFriendHello(id: number, info: PlayerInfo) {
    if (!this.net) return;
    const r = this.remotes.get(id);
    if (!r || info.car !== r.info.car || info.paint !== r.info.paint || info.rims !== r.info.rims || info.livery !== r.info.livery) void this.setRemote(id, info);
    else r.info = info;
  }
  private async setRemote(id: number, info: PlayerInfo) {
    this.joining.add(id);
    try {
      const rc = new RemoteCar(info, id, PLAYER_COLORS[id % PLAYER_COLORS.length]);
      await rc.load();
      // the friend left (or the run ended) while the model loaded
      if (!this.net || !this.net.players.has(id)) { rc.dispose(this.r.scene); return; }
      const old = this.remotes.get(id);
      // (a car change: the new model picks up from the next snapshot, 50 ms later)
      if (old) old.dispose(this.r.scene);
      this.remotes.set(id, rc);
      this.r.litEnv(rc.view.root);
      this.r.scene.add(rc.view.root);
    } finally { this.joining.delete(id); }
  }
  /** a friend left the room: remove their car, keep listening (they can rejoin with the same code) */
  friendLeft(id: number) {
    const r = this.remotes.get(id);
    if (r) { r.dispose(this.r.scene); this.remotes.delete(id); }
    // a friend who leaves the race is out of it (the others do not wait for their finish)
    const ri = this.raceRemote.get(id);
    if (ri !== undefined && this.race) { const rr = this.race.racers[ri]; if (rr.finish === null) rr.out = true; }
  }
  detachOnline() {
    for (const r of this.remotes.values()) r.dispose(this.r.scene);
    this.remotes.clear();
    this.net = null; this.scorer.proximityTargets = []; this.hud.friends = null;
  }

  private coneHitters: ConeHitter[] = [];
  private updateCones(dt: number) {
    const cones = this.track.cones;
    if (!cones) return;
    const v = this.vehicle, h = this.coneHitters;
    h.length = 0;
    h.push(this.localHitter ??= { position: v.position, quaternion: v.quaternion, half: v.bodyHalf, velocityAt: (p, o) => this.vehicle.velocityAt(p, o) });
    this.localHitter.position = v.position; this.localHitter.quaternion = v.quaternion; this.localHitter.half = v.bodyHalf;
    for (const rc of this.remotes.values()) if (rc.visible) h.push({ position: rc.position, quaternion: rc.quaternion, half: rc.half, velocityAt: (_p, o) => o.copy(rc.velocity) });
    const before = cones.hits;
    cones.update(dt, h);
    if (cones.hits > before && cones.lastHitter === 0) {
      // light thump (camera / vibration / impact sound) and a tiny speed loss for our car
      v.lastImpact = Math.max(v.lastImpact, 1.6 + Math.min(1.4, cones.lastHit * 0.06));
      v.velocity.multiplyScalar(0.996);
    }
  }
  private localHitter: ConeHitter | null = null;

  private updateChallenge(dt: number) {
    const c = this.challenge;
    if (!c) { this.hud.challenge = null; return; }
    if (!this.chDone) this.chT += dt;
    let value: number;
    let lapPct = 0;
    if (c.kind === 'time') {
      // lap progress: signed path index steps (driving backwards takes progress away)
      this.distanceToRoad();
      const n = this.track.path.length;
      if (this.lapIdx < 0) this.lapIdx = this.pathIdx;
      let d = this.pathIdx - this.lapIdx; if (d > n / 2) d -= n; if (d < -n / 2) d += n;
      this.lapIdx = this.pathIdx; this.lapProg += d;
      lapPct = Math.max(0, Math.min(1, this.lapProg / n));
      if (!this.chDone && this.lapProg >= n - 2) { this.lapTime = this.chT; this.finishChallenge(); }
      if (!this.chDone && this.chT >= c.seconds) this.finishChallenge();
      value = this.lapTime ?? this.chT;
    } else {
      value = this.chDone ? this.chScore : this.scorer.total + this.scorer.comboValue;
      if (!this.chDone && this.chT >= c.seconds) { this.scorer.finalize(); this.chScore = this.scorer.total; this.finishChallenge(); value = this.chScore; }
    }
    const medal = c.kind === 'score' ? medalFor(c, value) : this.lapTime !== null ? medalFor(c, this.lapTime) : 0;
    this.hud.challenge = { kind: c.kind, clock: c.kind === 'score' ? Math.max(0, c.seconds - this.chT) : (this.lapTime ?? this.chT), value, targets: c.targets, medal, cls: this.carClass, lapPct };
  }
  private finishChallenge() {
    this.chDone = true; this.zones?.leave();
    if (this.challenge?.kind === 'score') this.endScore = this.chScore;
    this.endTimer = setTimeout(() => { this.endTimer = null; this.onChallengeEnd(); }, 1200);
  }

  // ---------------- race / drift battle ----------------
  /** opponents' driver input for this frame: pace with a rubber band around the player */
  private driveBots(dt: number) {
    const R = this.race!, sk = BOT_SKILL[R.difficulty], me = R.racers[0].tracker.prog;
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (R.kind === 'race') {
        // metres ahead (+) / behind (-) of the player: ease off when far ahead, push when far behind
        const gap = (R.racers[i + 1].tracker.prog - me) * this.pathStep;
        const k = Math.max(0, Math.min(1, (Math.abs(gap) - 30) / 150));
        b.band = gap > 0 ? 1 - 0.14 * k * sk.ease : 1 + 0.07 * k * sk.catchUp;
        b.setPower(gap < 0 ? 1 + sk.chase * k : 1);
        if (R.racers[i + 1].finish !== null) b.band = 0.6; // cool-down lap
      }
      b.drive(dt, 0, this.traffic);
    }
  }

  private updateRace(dt: number, holding: boolean) {
    const R = this.race;
    if (!R) { this.hud.race = null; return; }
    const battle = R.kind === 'battle';
    // online: the friends' progress, finishing time and points as their phones report them (also after our
    // flag: the results show the latest)
    for (const [id, ri] of this.raceRemote) {
      const rc = this.remotes.get(id)?.latest?.rc;
      if (rc) R.setRemote(ri, rc[0], rc[1] >= 0 ? rc[1] : null, rc[2]);
    }
    if (!holding && !R.over) {
      this.distanceToRoad();
      this.raceIdx[0] = this.pathIdx; this.raceScores[0] = this.scorer.total + this.scorer.comboValue;
      for (let i = 0; i < this.bots.length; i++) {
        const b = this.bots[i], j = this.botJudges[i];
        this.raceIdx[i + 1] = b.pathIndex;
        if (battle) {
          const bv = b.vehicle, crashed = b.recoveries !== this.botRec[i] || (bv.wallContact && bv.lastImpact > 2.5);
          this.botRec[i] = b.recoveries; bv.lastImpact = 0;
          j.update(dt, Math.hypot(bv.velocity.x, bv.velocity.z) * 3.6, 1 / Math.max(1e-4, this.curv![b.pathIndex]), crashed);
          this.raceScores[i + 1] = j.score;
        }
      }
      R.update(dt, this.raceIdx, this.raceScores);
      const pos = R.playerPos(), lap = R.lapOf(R.racers[0]);
      // call-outs: place gained / lost, last lap, flag
      if (pos !== this.racePos) {
        if (this.racePos && !R.over && R.time > 3) this.onEvent({ kind: pos < this.racePos ? 'banked' : 'lost', text: t('POSITION {0}', pos) } as DriftEvent);
        this.racePos = pos;
      }
      if (lap !== this.raceLap) { this.raceLap = lap; if (!R.over) this.onEvent({ kind: 'tier', text: lap === R.length ? t('FINAL LAP') : t('LAP {0}', lap) + ' / ' + R.length }); }
      if (R.over && !this.raceEnded) {
        this.raceEnded = true;
        if (battle) { this.scorer.finalize(); R.racers[0].score = this.scorer.total; this.botJudges.forEach((j, i) => { j.finalize(); R.racers[i + 1].score = j.total; }); }
        const p = R.playerPos();
        this.onEvent({ kind: p === 1 ? 'banked' : 'tier', text: (battle ? t('TIME UP') : R.racers[0].finish !== null ? t('FINISH') : t('RACE OVER')) + '  ·  ' + t('POSITION {0}', p) } as DriftEvent);
        this.audio?.ui('confirm');
        this.zones?.leave();
        if (battle) this.endScore = this.scorer.total;
        this.endTimer = setTimeout(() => { this.endTimer = null; this.onChallengeEnd(); }, 1800);
      }
    }
    // HUD: position / lap / clock every frame, the board 4 times a second
    const h = this.hud.race ?? (this.hud.race = { kind: R.kind, pos: 1, n: R.racers.length, lap: 1, laps: R.length, clock: 0, over: false, rows: [] });
    while (h.rows.length < R.racers.length) h.rows.push({ name: '', me: false, val: '' });
    h.kind = R.kind; h.n = R.racers.length; h.laps = R.length; h.clock = R.clock; h.over = R.over;
    this.raceHudT -= dt;
    if (this.raceHudT <= 0 || R.over) {
      this.raceHudT = 0.25;
      const st = R.standings();
      h.pos = R.playerPos(); h.lap = R.lapOf(R.racers[0]);
      for (let i = 0; i < st.length; i++) {
        const s = st[i], row = h.rows[i];
        row.name = s.name; row.me = s.player; row.color = this.online ? (s.player ? '#ffb21a' : s.color) : undefined;
        const out = !s.player && R.racers.find((r) => r.name === s.name && r.remote)?.out;
        row.val = battle ? num(s.score) : s.finish !== null ? fmtTime(s.finish) : s.player ? '' : out ? 'DNF' : (s.gapM > 0 ? '+' : '−') + Math.abs(s.gapM) + ' m';
      }
    }
  }

  /** race outcome for the results / prize money */
  raceResult(): RaceResult | undefined {
    const R = this.race;
    if (!R) return undefined;
    return {
      kind: R.kind, difficulty: R.difficulty, map: this.mapId, pos: R.over ? R.playerPos() : R.racers.length, racers: R.racers.length,
      // a race is finished by crossing the line - not by the clock running out on the stragglers (that paid a
      // consolation prize and showed "4/4" for a DNF); a battle is finished when its time is up
      finished: R.kind === 'battle' ? R.over : R.racers[0].finish !== null,
      km: R.kind === 'race' ? R.length * this.lapKm() : 0, seconds: R.kind === 'battle' ? R.length : 0, time: R.time, standings: R.standings(),
      online: this.online || undefined,
    };
  }

  /** lap length for the prize: the course's listed length (what the course select shows), else measured */
  private lapKm() { const v = parseFloat(mapById(this.mapId).length); return isFinite(v) ? v : this.track.path.length * this.pathStep / 1000; }

  /** challenge outcome for the results / profile */
  challengeResult() {
    const c = this.challenge;
    if (!c) return undefined;
    const value = c.kind === 'score' ? (this.chDone ? this.chScore : null) : this.lapTime;
    return { map: this.mapId, cls: this.carClass, kind: c.kind, value, medal: medalFor(c, value), targets: c.targets };
  }

  /** summary of the run for the profile (XP, money, missions, tasks, records) */
  runResult(quit: boolean): RunResult {
    const sc = this.scorer;
    this.zones?.leave(); // a zone the run ends in still pays its stars
    return {
      // points made after the buzzer / the flag do not count (the medal already ignored them)
      map: this.mapId, car: this.spec.id, mode: this.mode, score: this.endScore ?? sc.total, bestCombo: sc.bestCombo, maxAngle: sc.maxAngle, driftKm: sc.driftDistance / 1000,
      time: this.sessionTime, stars: this.zones ? this.zones.runStars.slice() : [], conesHit: (this.track.cones?.hits ?? 0) - this.conesAtStart,
      tandemSec: this.tandemSec, transitions: this.transitions, zonesDone: this.zones ? this.zones.runStars.filter((x) => x > 0).length : 0, quit,
      challenge: this.challengeResult(), race: this.raceResult(),
    };
  }
  /** keep this run as the course ghost when it is the best */
  saveGhost(paint: string) {
    if (this.race || this.mode === 'tandem' || this.online) return false;
    if (this.timeAttack) return this.lapTime !== null && this.ghostRec.saveIfFastest(this.mapId, this.spec.id, paint, this.lapTime, this.scorer.total);
    return this.ghostRec.saveIfBest(this.mapId, this.spec.id, paint, this.endScore ?? this.scorer.total);
  }

  /** network only (while paused) */
  netTick(dt: number) { this.updateOnline(dt, 0); }
  private updateOnline(dt: number, brake: number) {
    const net = this.net, v = this.vehicle;
    if (!net) return;
    // send our car at 20 Hz
    this.sendTimer -= dt;
    if (this.sendTimer <= 0 && net.connectedNow) {
      this.sendTimer = 0.05;
      const s = this.snap, p = v.position, q = v.quaternion, ve = v.velocity;
      s.t = performance.now();
      s.p[0] = p.x; s.p[1] = p.y; s.p[2] = p.z; s.q[0] = q.x; s.q[1] = q.y; s.q[2] = q.z; s.q[3] = q.w;
      s.v[0] = ve.x; s.v[1] = ve.y; s.v[2] = ve.z;
      s.st = (v.wheels[0].steer + v.wheels[1].steer) / 2; s.wf = v.wheels[0].omega; s.wr = (v.wheels[2].omega + v.wheels[3].omega) / 2;
      for (let i = 0; i < 4; i++) {
        const w = v.wheels[i];
        const paved = w.surface === Surface.Asphalt || w.surface === Surface.Concrete;
        s.sm[i] = !w.contact ? 0 : +(paved ? Math.max(0, Math.min(1, (w.slideAmount - 3.5) / 9)) : Math.max(0, Math.min(1, (w.slideAmount - 1) / 5))).toFixed(2);
      }
      s.rpm = Math.round(v.rpm); s.gear = v.gear; s.br = brake > 0.1 ? 1 : 0; s.li = this.lightsOn ? 1 : 0;
      s.sc = this.scorer.total; s.co = Math.round(this.scorer.current * this.scorer.multiplier); s.ang = Math.round(this.scorer.angle);
      const R = this.race;
      if (R) { const me = R.racers[0]; s.rc = [Math.round(me.tracker.prog * 10) / 10, me.finish ?? -1, Math.round(me.score)]; } else delete s.rc;
      net.sendSnapshot(s);
    }
    // cars of friends who are in the room but not loaded yet (joined during the run)
    for (const [id, info] of net.players) if (!this.remotes.has(id) && !this.joining.has(id)) void this.setRemote(id, info);
    const now = performance.now();
    const list = this.hud.friends ?? (this.hud.friends = []);
    list.length = 0;
    for (const rc of this.remotes.values()) {
      rc.update(now, dt);
      // tyre smoke
      const l = rc.latest;
      if (l && rc.visible) {
        for (let i = 0; i < 4; i++) {
          const it = l.sm[i]; if (it <= 0) continue;
          rc.emit[i] += 70 * it * (i < 2 ? 0.35 : 1) * this.particleRate * dt;
          while (rc.emit[i] >= 1) {
            rc.emit[i] -= 1;
            rc.wheelGround(i, _v);
            this.smoke.emit(_v.x + (Math.random() - 0.5) * 0.3, _v.y + 0.25, _v.z + (Math.random() - 0.5) * 0.3, rc.velocity.x * 0.25 + (Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 0.6, rc.velocity.z * 0.25 + (Math.random() - 0.5) * 1.2, 0.8 + it * 0.7, 1.4 + it * 1.8, 0.24 * it + 0.06, 0.92, 0.92, 0.93);
          }
        }
      }
      list.push({
        id: rc.id, name: rc.info.name, score: l?.sc ?? 0, combo: l?.co ?? 0, color: rc.color,
        ping: Math.round(net.role === 'guest' ? net.rttMs : (net.ping.get(rc.id) ?? 0)), online: net.connectedNow && rc.visible,
        dist: Math.round(Math.hypot(rc.position.x - v.position.x, rc.position.z - v.position.z)),
      });
    }
    // a race / battle has its own board (positions): no second one
    if (!list.length || this.race) this.hud.friends = null;
  }

  private updateFx(dt: number) {
    const v = this.vehicle;
    this.smoke.update(dt);
    const env = this.track.env;
    _c.set(env.time === 'night' ? 0x9aa3b5 : env.time === 'dusk' ? 0xd8c8b8 : 0xf0f0f0);
    this.smoke.setLight(_c);
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i];
      _side.set(1, 0, 0).applyQuaternion(v.quaternion);
      if (!w.contact) { this.skids.add(i, w.contactPoint, _side, 0, 0, w.contactNormal); continue; }
      const slide = w.slideAmount;
      const paved = w.surface === Surface.Asphalt || w.surface === Surface.Concrete;
      // skids
      const skid = paved ? Math.max(0, Math.min(1, (slide - 2.2) / 6)) : 0;
      this.skids.add(i, w.contactPoint, _side, w.width * 0.42, skid, w.contactNormal);
      // smoke / dust
      const intensity = paved ? Math.max(0, Math.min(1, (slide - 3.5) / 9)) : Math.max(0, Math.min(1, (slide - 1) / 5 + Math.abs(v.speed) / 60));
      if (intensity <= 0) continue;
      // adaptive density: follows the dynamic-resolution scale when the device is struggling
      const rate = (paved ? 70 : 40) * intensity * (w.front ? 0.35 : 1) * this.particleRate * this.r.fxScale;
      this.emitAcc[i] += rate * dt;
      while (this.emitAcc[i] >= 1) {
        this.emitAcc[i] -= 1;
        const p = w.contactPoint;
        const jx = (Math.random() - 0.5) * 0.3, jz = (Math.random() - 0.5) * 0.3;
        // smoke is kicked backward relative to wheel spin, inherits a little car velocity
        const vx = v.velocity.x * 0.25 + (Math.random() - 0.5) * 1.2, vz = v.velocity.z * 0.25 + (Math.random() - 0.5) * 1.2;
        if (paved) this.smoke.emit(p.x + jx, p.y + 0.25, p.z + jz, vx, 0.6 + Math.random() * 0.6, vz, 0.8 + intensity * 0.7, 1.4 + intensity * 1.8, 0.24 * intensity + 0.06, 0.92, 0.92, 0.93);
        else this.smoke.emit(p.x + jx, p.y + 0.2, p.z + jz, vx, 0.4 + Math.random() * 0.5, vz, 0.8 + intensity * 0.5, 1.2 + intensity, 0.28 * intensity + 0.06, 0.55, 0.47, 0.36);
      }
    }
    // AI cars' tyre smoke (the leader / the race opponents share the particle budget)
    const share = this.cars.length > 1 ? 0.6 : 1;
    for (let c = 0; c < this.cars.length; c++) for (let i = 2; i < 4; i++) {
      const ai = this.cars[c], e = c * 4 + i;
      const w = ai.vehicle.wheels[i];
      if (!w.contact) continue;
      const it = Math.max(0, Math.min(1, (w.slideAmount - 3.5) / 9));
      if (it <= 0) continue;
      this.aiEmit[e] += 70 * it * this.particleRate * share * dt;
      while (this.aiEmit[e] >= 1) {
        this.aiEmit[e] -= 1; const p = w.contactPoint;
        this.smoke.emit(p.x + (Math.random() - 0.5) * 0.3, p.y + 0.25, p.z + (Math.random() - 0.5) * 0.3, ai.vehicle.velocity.x * 0.25 + (Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 0.6, ai.vehicle.velocity.z * 0.25 + (Math.random() - 0.5) * 1.2, 0.8 + it * 0.7, 1.4 + it * 1.8, 0.24 * it + 0.06, 0.92, 0.92, 0.93);
      }
    }
    this.skids.update();
    this.smoke.setViewport(this.r.viewHeightPx, this.r.camera.fov);
  }

  dispose() {
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    for (const r of this.remotes.values()) r.dispose(this.r.scene);
    this.remotes.clear();
    this.zones?.dispose(); this.zones = null; this.ghost?.dispose(); this.ghost = null; this.ai?.dispose(); this.ai = null;
    // the opponents' car models are only needed during the race: free them (not the player's / the menu's car)
    const botModels = new Set(this.bots.map((b) => b.spec.model));
    botModels.delete(this.spec?.model); botModels.delete(specById(settings().car).model);
    for (const b of this.bots) b.dispose();
    if (botModels.size) releaseAssets('cars/', (url) => !botModels.has(url));
    this.bots = []; this.cars = []; this.traffic = []; this.race = null;
    this.r.scene.remove(this.smoke.points, this.skids.mesh, this.racingLine.mesh);
    this.racingLine.dispose();
    this.smoke.points.geometry.dispose(); (this.smoke.material.uniforms.uTex.value as THREE.Texture).dispose(); this.smoke.material.dispose();
    const skidMat = this.skids.mesh.material as THREE.MeshBasicMaterial;
    this.skids.mesh.geometry.dispose(); skidMat.map?.dispose(); skidMat.dispose();
    if (this.view) { this.r.scene.remove(this.view.root); this.view.disposeMaterials(); }
    this.cockpit?.dispose(); this.cockpit = null;
    this.interior?.dispose(); this.interior = null;
    this.r.setTrack(null);
    this.r.clearEnv();
    this.track?.dispose();
    // free everything the course loaded (textures, HDR, props) — the next course reloads what it needs
    releaseAssets('env/');
  }
}

function settingsParticleBudget() { return preset(settings().quality).particles; }
