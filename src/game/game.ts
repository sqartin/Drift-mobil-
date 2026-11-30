// Gameplay session: physics stepping, car visuals, FX, scoring, camera, audio.
import * as THREE from 'three';
import { Renderer } from '../render/renderer';
import { trackProgress, releaseAssets } from '../render/assets';
import { Vehicle } from '../sim/vehicle';
import { specById, CarSpec } from '../sim/specs';
import { CarView } from './carView';
import { CameraRig, CAMERA_MODES } from './cameraRig';
import { InputManager } from './input';
import { DriftScorer, DriftEvent } from './drift';
import { SmokeSystem } from '../fx/smoke';
import { SkidMarks } from '../fx/skids';
import { RacingLine } from '../fx/racingLine';
import { Track, Surface, stage, markStart, loadProfile } from '../world/track';
import { mapById } from '../world/maps';
import { LodManager, impostorTargets } from '../world/scatter';

import { settings, updateSettings } from '../settings';
import { preset } from '../render/presets';
import type { GameAudio, AudioFrame } from '../audio/GameAudio';

const DT = 1 / 240;
const _v = new THREE.Vector3(), _side = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();

export interface HudState {
  kmh: number; rpm: number; redline: number; limiter: number; gear: number; boost: number; turbo: boolean;
  angle: number; score: number; combo: number; multiplier: number; comboTimer: number; drifting: boolean;
  bestCombo: number; driftQuality: number; fps: number; autoShift: boolean; camera: string;
}

export class Game {
  vehicle!: Vehicle;
  view!: CarView;
  track!: Track;
  spec!: CarSpec;
  readonly rig: CameraRig;
  readonly scorer = new DriftScorer();
  readonly smoke = new SmokeSystem(settingsParticleBudget());
  readonly skids = new SkidMarks(preset(settings().quality).skidQuads);
  private lod = new LodManager();
  private acc = 0;
  private flipTimer = 0;
  private tcs = 1;
  private particleRate = preset(settings().quality).particleRate;
  private offTimer = 0;
  private stuckTimer = 0;
  paused = false;
  running = false;
  private emitAcc = [0, 0, 0, 0];
  private prevHandbrake = 0;
  private bovCooldown = 0;
  readonly hud: HudState = { kmh: 0, rpm: 0, redline: 8000, limiter: 8200, gear: 1, boost: 0, turbo: false, angle: 0, score: 0, combo: 0, multiplier: 1, comboTimer: 0, drifting: false, bestCombo: 0, driftQuality: 0, fps: 60, autoShift: true, camera: 'chase' };
  onEvent: (e: DriftEvent) => void = () => {};
  private audioFrame: AudioFrame = { rpm: 0, throttle: 0, load: 0, boost: 0, limiter: false, speed: 0, slip: 0, surface: 'asphalt', shift: 0, bov: false, handbrake: false, impact: 0 };
  private lightsOn = false;
  sessionTime = 0;
  /** per-frame timing (ms) accumulated since last read: physics substeps, game logic, render submit */
  readonly perf = { physics: 0, logic: 0, render: 0, frames: 0, steps: 0 };
  /** tests: run gameplay without rendering */
  simOnly = false;

  constructor(readonly r: Renderer, readonly input: InputManager, readonly audio: GameAudio | null) {
    this.rig = new CameraRig(r.camera);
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
    await stage('mapBuild');
    track.finalize(P.envShadowCasters);
    await stage('finalize(bvh+static)');
    await this.r.setTrack(track);
    await stage('environment(hdr+pmrem)');
    this.track = track;
    await this.setCar(carId);
    await stage('car');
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
    this.spec = specById(carId);
    const view = new CarView(this.spec);
    await view.load(true);
    const s = settings();
    view.setPaint(s.paints[carId] ?? this.spec.defaultPaint, !!s.liveries[carId]);
    view.setRims(s.rims[carId] ?? 'stock');
    this.view = view;
    this.r.scene.add(view.root);
    this.vehicle = new Vehicle(this.spec, view.wheelGeom(), view.size);
    this.vehicle.autoShift = s.autoShift;
    this.audio?.setCar(this.spec.sound, this.spec.idleRpm, this.spec.limiter);
    this.hud.redline = this.spec.redline; this.hud.limiter = this.spec.limiter; this.hud.turbo = !!this.spec.turbo;
  }

  restart() {
    const sp = this.track.spawn;
    this.vehicle.reset(sp.pos, sp.heading);
    this.scorer.reset();
    this.smoke.clear(); this.skids.clear();
    this.rig.reset();
    this.sessionTime = 0;
    this.input.clear();
  }

  respawn() {
    this.offTimer = 0;
    const sp = this.track.nearestRespawn(this.vehicle.position);
    this.vehicle.reset(sp.pos, sp.heading);
    this.vehicle.gear = 1;
    this.skids.break();
    this.rig.reset();
    this.scorer.events.length = 0;
  }

  cycleCamera() {
    const i = CAMERA_MODES.indexOf(this.rig.mode);
    this.rig.mode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
    this.rig.reset();
    updateSettings({ camera: this.rig.mode });
  }

  frame(dtReal: number) {
    const tFrame0 = performance.now();
    let tPhys = 0, tRender = 0;
    // up to 0.1 s per frame is simulated in full (no slow motion at low frame rates)
    const dt = Math.min(dtReal, 0.1);
    const v = this.vehicle;
    if (!this.paused) {
      const inp = this.input.update(dt, v.slipAngle, v.speed, v.spec.maxSteer * Math.PI / 180);
      // driving aid ("aim assist" for the road): auto-steer along the road, optional auto-gas
      const aid = settings().drivingAid;
      if (aid !== 'off' && this.track.path.length) this.drivingAid(inp, aid, dt);
      if (this.input.camera) this.cycleCamera();
      if (this.input.reset) this.respawn();
      if (this.input.lights) this.lightsOn = !this.lightsOn;
      v.autoShift = settings().autoShift;
      v.arcade = settings().drivingMode === 'arcade' ? 1 : 0;
      // launch traction assist: smooth slip controller off the line (never while drifting).
      // It only trims throttle (min 70 %) so the turbo stays spooled and the clutch never bogs.
      const sr = Math.max(v.wheels[2].slipRatio, v.wheels[3].slipRatio);
      const launching = settings().launchAssist && Math.abs(v.speed) < 13 && Math.abs(v.slipAngle) < 0.12 && inp.handbrake < 0.1 && v.gear === 1 && !v.clutchSlip;
      const target = launching && sr > 0.18 ? Math.max(0.45, 1 - (sr - 0.18) * 1.2) : 1;
      this.tcs += (target - this.tcs) * Math.min(1, dt * 6);
      inp.throttle *= this.tcs;
      // arcade braking assist: ease off / brake before corners the car can't take at this speed
      if (v.arcade > 0 && v.driftLatch <= 0 && this.track.path.length && settings().brakeAssist) this.brakeAssist(inp);
      this.acc += dt;
      let steps = 0;
      let shift: -1 | 0 | 1 = 0;
      const tp0 = performance.now();
      while (this.acc >= DT && steps < 26) {
        v.step(DT, inp, this.track);
        if (v.justShifted) shift = v.justShifted as -1 | 1;
        inp.shiftUp = inp.shiftDown = false;
        this.acc -= DT; steps++;
      }
      if (steps === 26) this.acc = 0;
      tPhys = performance.now() - tp0; this.perf.steps += steps;
      this.sessionTime += dt;
      // auto-recover
      if (v.upsideDown && v.velocity.length() < 3) { this.flipTimer += dt; if (this.flipTimer > 1.8) { this.respawn(); this.flipTimer = 0; } } else this.flipTimer = 0;
      if (v.position.y < this.track.bounds.min.y - 40) this.respawn();
      // stuck (nose in a wall, beached): gas held but not moving for 3 s -> recover
      if (inp.throttle > 0.5 && Math.abs(v.speed) < 0.8 && this.sessionTime > 2) { this.stuckTimer += dt; if (this.stuckTimer > 3) { this.respawn(); this.stuckTimer = 0; } } else this.stuckTimer = 0;
      // left the road (e.g. jumped a barrier onto the hillside): bring the car back after a moment
      if (this.track.path.length) {
        const d = this.distanceToRoad();
        if (d > this.track.roadHalfWidth + 4) { this.offTimer += dt; if (this.offTimer > 2.5 || d > this.track.roadHalfWidth + 25) { this.respawn(); this.offTimer = 0; } } else this.offTimer = 0;
      }

      this.view.sync(v, v.position, v.quaternion, dt);
      this.view.setLights(this.lightsOn, inp.brake > 0.1 && v.gear !== -1 ? 1 : 0);
      this.updateFx(dt);
      const showLine = settings().racingLine && this.track.path.length > 0;
      this.racingLine.mesh.visible = showLine;
      if (showLine) { this.ensureCurv(); this.distanceToRoad(); this.racingLine.update(this.track.path, this.pathIdx, Math.abs(v.speed), this.allowedSpeed, this.sessionTime); }
      // near-wall distance for scoring
      this.scorer.wallDistance = this.wallDistance();
      this.scorer.update(dt, v);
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
    this.rig.update(dt, v, this.view.root.position, this.view.root.quaternion, this.view.size, -1);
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

  private aidSteer = 0;
  /**
   * Road-following steering assist. Looks ahead along the road centre line (distance grows with speed),
   * computes the heading error and blends it with the player's input:
   *  - 'assist': the aid steers while the player doesn't; any real input takes over
   *  - 'auto'  : the aid always steers (player input nudges), gas is automatic; player drifts with E-BRAKE
   * While drifting the heading error naturally produces countersteer, and the arcade drift assist holds angle.
   */
  private drivingAid(inp: { steer: number; throttle: number; brake: number; handbrake: number }, mode: 'assist' | 'auto', dt: number) {
    const path = this.track.path, n = path.length, v = this.vehicle;
    this.distanceToRoad();
    // always follow the course direction (path order = race direction, the start faces along it); if the car
    // got turned around the heading error is large and the aid steers it back round
    const i0 = this.pathIdx, h = this.headingRad(), dir = 1;
    const spd = Math.abs(v.speed);
    const ahead = path[(i0 + dir * Math.round(5 + spd * 0.45) + n * 4) % n];
    // heading error to the look-ahead point (+ = target is to the left)
    let err = Math.atan2(ahead.x - v.position.x, ahead.z - v.position.z) - h;
    while (err > Math.PI) err -= 2 * Math.PI; while (err < -Math.PI) err += 2 * Math.PI;
    const lock = v.spec.maxSteer * Math.PI / 180;
    const target = Math.max(-1, Math.min(1, (err * 1.5) / lock));
    this.aidSteer += (target - this.aidSteer) * Math.min(1, dt * 10);
    const user = inp.steer;
    if (mode === 'auto') {
      inp.steer = Math.max(-1, Math.min(1, this.aidSteer + user * 0.35));
      if (inp.brake < 0.1 && v.gear !== -1) inp.throttle = Math.max(inp.throttle, 1);
    } else {
      const take = Math.min(1, Math.abs(user) * 2.5); // real input takes over smoothly
      inp.steer = Math.max(-1, Math.min(1, user + this.aidSteer * (1 - take)));
    }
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
    const vSafe = Math.sqrt(1.05 * 9.81 / kap) * 1.1 + 2;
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
      const kap = Math.max(1e-4, this.curv[j]);
      const vSafe = Math.sqrt(1.05 * 9.81 / kap) * 1.1 + 2;
      // speed we may have now to reach vSafe at that point with comfortable braking
      const vAllowed = Math.sqrt(vSafe * vSafe + 2 * 6.5 * dist);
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
      const rate = (paved ? 70 : 40) * intensity * (w.front ? 0.35 : 1) * this.particleRate * Math.max(0.5, this.r.dynScale);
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
    this.skids.update();
    this.smoke.setViewport(this.r.renderer.domElement.height, this.r.camera.fov);
  }

  dispose() {
    this.r.scene.remove(this.smoke.points, this.skids.mesh, this.racingLine.mesh);
    this.racingLine.dispose();
    this.smoke.points.geometry.dispose(); (this.smoke.material.uniforms.uTex.value as THREE.Texture).dispose(); this.smoke.material.dispose();
    const skidMat = this.skids.mesh.material as THREE.MeshBasicMaterial;
    this.skids.mesh.geometry.dispose(); skidMat.map?.dispose(); skidMat.dispose();
    if (this.view) { this.r.scene.remove(this.view.root); this.view.disposeMaterials(); }
    this.r.setTrack(null);
    this.r.clearEnv();
    this.track?.dispose();
    // free everything the course loaded (textures, HDR, props) — the next course reloads what it needs
    releaseAssets('env/');
  }
}

function settingsParticleBudget() { return preset(settings().quality).particles; }
