// Game audio: procedural engine (AudioWorklet, oscillator fallback), tyres, one-shots,
// ambience and UI. Everything is mono-compatible and routed through per-category buses:
//
//   engine worklet ─┐
//   idle texture ───┼─ engineGate ─ engineBus ─┐
//   squeal/gravel/wind/one-shots ─── sfxBus ───┤
//   ambience slots A/B ───────────── ambBus ───┼─ master ─ limiter(compressor) ─ destination
//   ui one-shots ─────────────────── uiBus ────┘
//
// The per-frame path (update) only writes AudioParams and numbers; nodes are created only for
// one-shot events (Web Audio source nodes are single-use by design).

import type { EngineSoundProfile } from '../sim/specs';
import { renderTheme, MUSIC_RATE } from './music';
import workletUrl from './engine-worklet.js?url';

export interface AudioFrame {
  rpm: number; throttle: number; load: number; boost: number; limiter: boolean;
  speed: number;            // m/s
  slip: number;             // 0..~1.5 tyre squeal intensity (max over wheels)
  surface: 'asphalt' | 'gravel' | 'grass';
  shift: -1 | 0 | 1;        // edge event this frame
  bov: boolean;             // edge event
  handbrake: boolean;       // edge event (pulled this frame)
  impact: number;           // m/s impact speed edge event, 0 if none
}
export interface AudioVolumes { master: number; engine: number; sfx: number; ambience: number; ui: number; music: number }
export type AmbienceName = 'forest' | 'night' | 'industrial' | 'city';

type SampleName =
  | 'squeal' | 'chirp' | 'shift' | 'shift_alt' | 'handbrake' | 'bov' | 'impact' | 'impact_light'
  | 'amb_forest' | 'amb_night' | 'amb_industrial' | 'amb_city' | 'amb_seagull'
  | 'ui_click' | 'ui_confirm' | 'ui_back' | 'idle';

// file, and for loops the exact source length in samples @44.1 kHz (credits.json) so MP3
// encoder padding can be trimmed from the loop points.
const SAMPLES: Record<SampleName, [string, number]> = {
  squeal: ['tire_squeal_loop.mp3', 121275],
  chirp: ['tire_chirp.mp3', 0],
  shift: ['shift.mp3', 0],
  shift_alt: ['shift_alt.mp3', 0],
  handbrake: ['handbrake.mp3', 0],
  bov: ['bov.mp3', 0],
  impact: ['impact.mp3', 0],
  impact_light: ['impact_light.mp3', 0],
  amb_forest: ['amb_forest.mp3', 1058400],
  amb_night: ['amb_night.mp3', 456526],
  amb_industrial: ['amb_industrial.mp3', 485100],
  amb_city: ['amb_city.mp3', 1058400],
  amb_seagull: ['amb_seagull.mp3', 0],
  ui_click: ['ui_click.mp3', 0],
  ui_confirm: ['ui_confirm.mp3', 0],
  ui_back: ['ui_back.mp3', 0],
  idle: ['engine_idle_loop.mp3', 176400],
};
const IDLE_SAMPLE_HZ = 43.6; // fundamental of engine_idle_loop.mp3

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

interface EngineParams { rpm: AudioParam; throttle: AudioParam; load: AudioParam; boost: AudioParam; limiter: AudioParam; active: AudioParam }
interface FallbackEngine {
  osc1: OscillatorNode; osc2: OscillatorNode; osc2Gain: GainNode; noiseGain: GainNode; noiseBp: BiquadFilterNode;
  lp: BiquadFilterNode; out: GainNode; whistle: OscillatorNode; whistleGain: GainNode;
}
interface AmbSlot { src: AudioBufferSourceNode; gain: GainNode }

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private sfxBus!: GainNode;
  private ambBus!: GainNode;
  private musicBus!: GainNode;
  private musicGate!: GainNode;
  private musicSrc: AudioBufferSourceNode | null = null;
  private musicBuf: AudioBuffer | null = null;
  private musicOn = false;
  private musicStop: ReturnType<typeof setTimeout> | null = null;
  private uiBus!: GainNode;
  private engineGate!: GainNode;

  private engineNode: AudioWorkletNode | null = null;
  private ep: EngineParams | null = null;
  private fb: FallbackEngine | null = null;
  private engineReady: Promise<void> | null = null;

  private buffers: Partial<Record<SampleName, AudioBuffer>> = {};
  private loopPts: Partial<Record<SampleName, [number, number]>> = {};
  private loading: Promise<void> | null = null;
  private noiseBuf: AudioBuffer | null = null;

  // continuous layers
  private idleSrc: AudioBufferSourceNode | null = null;
  private idleGain: GainNode | null = null;
  private squealSrc: AudioBufferSourceNode | null = null;
  private squealGain: GainNode | null = null;
  private gravelGain: GainNode | null = null;
  private gravelLp: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windBp: BiquadFilterNode | null = null;

  // state
  private profile: EngineSoundProfile = { cylinders: 4, rotary: false, baseTone: 0.5, roughness: 0.25, exhaust: 0.7, turboWhistle: 0, bov: false };
  private idleRpm = 900;
  private limiterRpm = 7500;
  private bovRate = 1;
  private engineOn = false;
  private idleTexture = 0.12;
  private vol: AudioVolumes = { master: 0.9, engine: 0.8, sfx: 0.8, ambience: 0.5, ui: 0.7, music: 0.6 };
  private muted = false;
  private userPaused = false;
  private shiftAlt = false;
  private chirpCool = 0;
  private lastSquealT = 0;
  private lastSet = new Float32Array(16); // last values written, to skip redundant automation
  private fbTime = 0;
  private bovMsg = { type: 'bov', amount: 1 };

  // ambience
  private amb: AmbSlot | null = null;
  private ambCur: AmbienceName | null = null;
  private ambWanted: AmbienceName | null = null;
  private gullTimer: ReturnType<typeof setTimeout> | 0 = 0;

  private sampleBase: string;

  /** @param opts.sampleBase URL prefix for the sample files (default 'audio/', relative to the page). */
  constructor(opts?: { sampleBase?: string }) {
    this.sampleBase = opts?.sampleBase ?? 'audio/';
    this.lastSet.fill(-1);
  }

  // ------------------------------------------------------------------ lifecycle

  /** Create/resume the AudioContext. Must be called from a user gesture (tap/click/key). */
  async unlock(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    // iOS: playing a buffer inside the gesture is what actually unlocks output
    try {
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      s.connect(ctx.destination);
      s.start(0);
    } catch { /* ignore */ }
    if (!this.userPaused && ctx.state !== 'running') {
      try { await ctx.resume(); } catch (e) { console.warn('[audio] resume failed', e); }
    }
    if (this.engineReady) await this.engineReady;
  }

  /** Fetch + decode all samples. Never rejects; failures are logged and skipped. */
  loadSamples(): Promise<void> {
    if (this.loading) return this.loading;
    const ctx = this.ensureContext();
    if (!ctx) return Promise.resolve();
    const names = Object.keys(SAMPLES) as SampleName[];
    this.loading = Promise.all(names.map((n) => this.loadOne(ctx, n))).then(() => {
      this.startContinuousLayers();
      if (this.ambWanted && !this.ambCur) this.setAmbience(this.ambWanted);
    });
    return this.loading;
  }

  setCar(profile: EngineSoundProfile, idleRpm: number, limiterRpm: number): void {
    this.profile = profile;
    this.idleRpm = idleRpm;
    this.limiterRpm = limiterRpm;
    // blow-off pitch per car: small, high-strung turbos hiss higher; big single lower
    this.bovRate = clamp(1.28 - 0.42 * profile.turboWhistle + (profile.rotary ? 0.08 : 0) - (profile.cylinders >= 6 ? 0.06 : 0), 0.7, 1.4);
    if (this.engineNode) this.engineNode.port.postMessage(this.profileMsg());
  }

  setEngineActive(on: boolean): void {
    this.engineOn = on;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.engineGate.gain.cancelScheduledValues(t);
    this.engineGate.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.05 : 0.12);
    if (this.ep) this.ep.active.value = on ? 1 : 0;
    if (!on) {
      // let tyres/wind die away when leaving the driving view
      if (this.squealGain) this.squealGain.gain.setTargetAtTime(0, t, 0.08);
      if (this.gravelGain) this.gravelGain.gain.setTargetAtTime(0, t, 0.08);
      if (this.windGain) this.windGain.gain.setTargetAtTime(0, t, 0.15);
      this.lastSet.fill(-1);
    }
  }

  // ------------------------------------------------------------------ per frame

  update(dt: number, f: AudioFrame): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const on = this.engineOn;
    const rpm = f.rpm > 0 ? f.rpm : 0;

    // --- engine
    const ep = this.ep;
    if (ep) {
      ep.rpm.value = rpm;
      ep.throttle.value = clamp(f.throttle, 0, 1);
      ep.load.value = clamp(f.load, 0, 1);
      ep.boost.value = clamp(f.boost, 0, 1);
      ep.limiter.value = f.limiter ? 1 : 0;
    } else if (this.fb) {
      this.updateFallback(dt, t, f, rpm);
    }

    // --- idle texture (real recording, only near idle)
    if (this.idleSrc && this.idleGain) {
      const ppr = this.profile.rotary ? 2 : this.profile.cylinders / 2;
      const fHz = (rpm / 60) * ppr;
      this.setParam(0, this.idleSrc.playbackRate, clamp(fHz / IDLE_SAMPLE_HZ, 0.5, 2.5), t, 0.03);
      const near = clamp(1 - (rpm - this.idleRpm) / 1400, 0, 1);
      this.setParam(1, this.idleGain.gain, on ? this.idleTexture * near * near * (1 - 0.5 * clamp(f.throttle, 0, 1)) : 0, t, 0.05);
    }

    // --- tyres
    const speedFac = clamp(f.speed / 5, 0, 1);
    const slip = clamp(f.slip, 0, 1.6);
    const slipLvl = clamp((slip - 0.12) / 0.85, 0, 1.25);
    let squealT = 0;
    let gravelT = 0;
    if (on) {
      if (f.surface === 'asphalt') {
        squealT = Math.pow(slipLvl, 1.3) * speedFac * 0.5;
      } else {
        const roll = clamp(f.speed / 35, 0, 1) * (f.surface === 'gravel' ? 0.35 : 0.2);
        gravelT = (roll + slipLvl * (f.surface === 'gravel' ? 0.8 : 0.5)) * speedFac * 0.4;
      }
    }
    if (this.squealSrc && this.squealGain) {
      this.setParam(2, this.squealGain.gain, squealT, t, 0.045);
      this.setParam(3, this.squealSrc.playbackRate, 0.86 + 0.16 * clamp(slip / 1.5, 0, 1) + 0.06 * clamp(f.speed / 40, 0, 1), t, 0.06);
    }
    if (this.gravelGain && this.gravelLp) {
      this.setParam(4, this.gravelGain.gain, gravelT, t, 0.06);
      this.setParam(5, this.gravelLp.frequency, (f.surface === 'grass' ? 260 : 420) + 500 * clamp(slip, 0, 1) + 8 * f.speed, t, 0.08);
    }
    // onset chirp
    this.chirpCool -= dt;
    if (squealT > 0.25 && this.lastSquealT < 0.08 && this.chirpCool <= 0) {
      this.chirpCool = 0.7;
      this.playOneShot('chirp', this.sfxBus, 0.35 + 0.4 * squealT, 0.95 + 0.1 * Math.random());
    }
    this.lastSquealT = squealT;

    // --- wind
    if (this.windGain && this.windBp) {
      const v = clamp(f.speed / 65, 0, 1);
      this.setParam(6, this.windGain.gain, on ? 0.22 * v * v : 0, t, 0.2);
      this.setParam(7, this.windBp.frequency, 500 + 900 * v, t, 0.2);
    }

    // --- events
    if (f.shift !== 0) {
      this.shiftAlt = !this.shiftAlt;
      this.playOneShot(this.shiftAlt ? 'shift_alt' : 'shift', this.sfxBus, f.shift > 0 ? 0.55 : 0.45, 0.96 + 0.08 * Math.random());
    }
    if (f.bov) this.blowOff(clamp(f.boost * 1.4 + 0.3, 0.3, 1.2));
    if (f.handbrake) this.playOneShot('handbrake', this.sfxBus, 0.6, 0.97 + 0.06 * Math.random());
    if (f.impact > 0.4) {
      const heavy = f.impact > 6;
      this.playOneShot(heavy ? 'impact' : 'impact_light', this.sfxBus, clamp(f.impact / (heavy ? 18 : 6), 0.15, 1), 0.92 + 0.16 * Math.random());
    }
  }

  // ------------------------------------------------------------------ ambience / ui / volume

  setAmbience(name: AmbienceName | null): void {
    this.ambWanted = name;
    const ctx = this.ctx;
    if (!ctx || name === this.ambCur) return;
    const buf = name ? this.buffers[('amb_' + name) as SampleName] : undefined;
    if (name && !buf) return; // will start when loaded
    const t = ctx.currentTime;
    // fade out the current bed; it disconnects itself once stopped
    const old = this.amb;
    if (old) {
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setValueAtTime(old.gain.gain.value, t);
      old.gain.gain.linearRampToValueAtTime(0, t + 2);
      try { old.src.stop(t + 2.05); } catch { /* ignore */ }
    }
    this.amb = null;
    this.ambCur = name;
    if (name && buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      this.applyLoop(src, ('amb_' + name) as SampleName);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 2);
      src.connect(g); g.connect(this.ambBus);
      src.onended = () => { g.disconnect(); };
      // start at a random point so revisits don't always sound identical
      src.start(t, Math.random() * buf.duration * 0.8);
      this.amb = { src, gain: g };
    }
    if (this.gullTimer) { clearTimeout(this.gullTimer); this.gullTimer = 0; }
    if (name === 'industrial') this.scheduleGull();
  }

  ui(kind: 'click' | 'confirm' | 'back'): void {
    if (!this.ctx) return;
    this.playOneShot(kind === 'click' ? 'ui_click' : kind === 'confirm' ? 'ui_confirm' : 'ui_back', this.uiBus, 0.8, 1);
  }

  setVolumes(v: Partial<AudioVolumes>): void {
    if (v.master !== undefined) this.vol.master = clamp(v.master, 0, 1);
    if (v.engine !== undefined) this.vol.engine = clamp(v.engine, 0, 1);
    if (v.sfx !== undefined) this.vol.sfx = clamp(v.sfx, 0, 1);
    if (v.ambience !== undefined) this.vol.ambience = clamp(v.ambience, 0, 1);
    if (v.ui !== undefined) this.vol.ui = clamp(v.ui, 0, 1);
    if (v.music !== undefined) this.vol.music = clamp(v.music, 0, 1);
    this.applyVolumes();
  }

  getVolumes(): AudioVolumes { return { ...this.vol }; }

  /** The menu theme (made at start-up, see music.ts): on in the menus and on the results, faded out for a
   *  run - on the road the engine and the tyres are the soundtrack. */
  setMusic(on: boolean): void {
    this.musicOn = on;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (this.musicStop) { clearTimeout(this.musicStop); this.musicStop = null; }
    this.musicGate.gain.cancelScheduledValues(t);
    if (!on) {
      this.musicGate.gain.setTargetAtTime(0, t, 0.25);
      // silent after a second and a half: stop the loop instead of mixing zeros through the whole run
      this.musicStop = setTimeout(() => { this.musicStop = null; try { this.musicSrc?.stop(); } catch { /* not started */ } this.musicSrc?.disconnect(); this.musicSrc = null; }, 1500);
      return;
    }
    const start = () => {
      if (!this.musicOn || this.musicSrc || !this.musicBuf) return;
      const src = ctx.createBufferSource(); src.buffer = this.musicBuf; src.loop = true; src.connect(this.musicGate); src.start();
      this.musicSrc = src;
      this.musicGate.gain.setTargetAtTime(1, ctx.currentTime, 0.6);
    };
    if (this.musicBuf) { if (this.musicSrc) this.musicGate.gain.setTargetAtTime(1, t, 0.6); else start(); return; }
    if (this.musicLoading) return;
    this.musicLoading = true;
    const ready = (left: Float32Array, right: Float32Array) => {
      const b = ctx.createBuffer(2, left.length, MUSIC_RATE);
      b.getChannelData(0).set(left); b.getChannelData(1).set(right);
      this.musicBuf = b; start();
    };
    // last resort when the worker cannot be made: on the main thread, after the menu has appeared
    const here = () => setTimeout(() => { try { const r = renderTheme(); ready(r.left, r.right); } catch (e) { console.warn('[audio] music', e); } }, 350);
    // rendered in a worker (about a second of work on a phone), so the menu never stands still for it
    try {
      const w = new Worker(new URL('./music-worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ left: Float32Array; right: Float32Array }>) => { w.terminate(); ready(e.data.left, e.data.right); };
      w.onerror = () => { w.terminate(); here(); };
      w.postMessage(0);
    } catch { here(); }
  }
  private musicLoading = false;

  /** the pause screen: the course ambience drops to a murmur (birds and gulls used to carry on at full level) */
  private pauseDuck = 1;
  setPaused(p: boolean): void { this.pauseDuck = p ? 0.3 : 1; this.applyVolumes(); }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyVolumes();
  }

  /** Level of the real idle recording layered under the synth near idle (0 disables). */
  setIdleTexture(level: number): void { this.idleTexture = clamp(level, 0, 1); }

  pause(): void {
    this.userPaused = true;
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => { /* ignore */ });
  }

  resume(): void {
    this.userPaused = false;
    if (this.ctx && this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => { /* ignore */ });
  }

  /** 'worklet' | 'fallback' | 'none' — which engine synth is in use (for diagnostics). */
  get engineMode(): 'worklet' | 'fallback' | 'none' { return this.engineNode ? 'worklet' : this.fb ? 'fallback' : 'none'; }
  get context(): AudioContext | null { return this.ctx; }

  // ------------------------------------------------------------------ internals

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = w.AudioContext || w.webkitAudioContext;
    if (!Ctor) { console.warn('[audio] Web Audio not supported'); return null; }
    let ctx: AudioContext;
    try { ctx = new Ctor({ latencyHint: 'interactive' }); } catch {
      try { ctx = new Ctor(); } catch (e) { console.warn('[audio] cannot create AudioContext', e); return null; }
    }
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor(); // brick-wall-ish safety limiter
    comp.threshold.value = -6; comp.knee.value = 4; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.15;
    comp.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.connect(comp);
    this.engineBus = ctx.createGain(); this.engineBus.connect(this.master);
    this.sfxBus = ctx.createGain(); this.sfxBus.connect(this.master);
    this.ambBus = ctx.createGain(); this.ambBus.connect(this.master);
    this.uiBus = ctx.createGain(); this.uiBus.connect(this.master);
    this.musicBus = ctx.createGain(); this.musicBus.connect(this.master);
    this.musicGate = ctx.createGain(); this.musicGate.gain.value = 0; this.musicGate.connect(this.musicBus);
    this.engineGate = ctx.createGain(); this.engineGate.gain.value = this.engineOn ? 1 : 0; this.engineGate.connect(this.engineBus);
    this.applyVolumes();

    // shared white-noise buffer (2 s) for gravel / wind / fallback engine
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
    this.startNoiseLayers();

    this.engineReady = this.initEngine(ctx);

    document.addEventListener('visibilitychange', this.onVisibility);
    // iOS may suspend/interrupt the context (calls, Siri, route changes): re-resume on next touch
    const regain = () => { if (this.ctx && this.ctx.state !== 'running' && !this.userPaused && !document.hidden) this.ctx.resume().catch(() => { /* ignore */ }); };
    window.addEventListener('touchend', regain, { passive: true, capture: true });
    window.addEventListener('pointerup', regain, { passive: true, capture: true });
    window.addEventListener('keydown', regain, { passive: true, capture: true });
    return ctx;
  }

  private onVisibility = () => {
    const ctx = this.ctx;
    if (!ctx) return;
    if (document.hidden) { if (ctx.state === 'running') ctx.suspend().catch(() => { /* ignore */ }); }
    else if (!this.userPaused) ctx.resume().catch(() => { /* ignore */ });
  };

  private profileMsg() {
    const p = this.profile;
    return {
      type: 'profile', cylinders: p.cylinders, rotary: p.rotary, baseTone: p.baseTone, roughness: p.roughness,
      exhaust: p.exhaust, turboWhistle: p.turboWhistle, bov: p.bov, idleRpm: this.idleRpm, limiterRpm: this.limiterRpm,
    };
  }

  private async initEngine(ctx: AudioContext): Promise<void> {
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await ctx.audioWorklet.addModule(workletUrl);
        const node = new AudioWorkletNode(ctx, 'drift-engine', {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1],
          processorOptions: { profile: this.profileMsg() },
        });
        const g = (n: string) => node.parameters.get(n) as AudioParam;
        this.ep = { rpm: g('rpm'), throttle: g('throttle'), load: g('load'), boost: g('boost'), limiter: g('limiter'), active: g('active') };
        this.ep.rpm.value = this.idleRpm;
        this.ep.active.value = this.engineOn ? 1 : 0;
        node.connect(this.engineGate);
        node.port.postMessage(this.profileMsg());
        this.engineNode = node;
        node.onprocessorerror = () => {
          console.warn('[audio] engine worklet crashed, switching to fallback');
          try { node.disconnect(); } catch { /* ignore */ }
          this.engineNode = null; this.ep = null;
          this.buildFallback(ctx);
        };
        return;
      } catch (e) {
        console.warn('[audio] AudioWorklet unavailable, using oscillator fallback', e);
      }
    }
    this.buildFallback(ctx);
  }

  /** Simpler engine for browsers without AudioWorklet: saw + sub square + noise -> shaper -> LP. */
  private buildFallback(ctx: AudioContext): void {
    if (this.fb) return;
    const out = ctx.createGain(); out.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.9;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(2.2 * x) / Math.tanh(2.2); }
    shaper.curve = curve;
    const pre = ctx.createGain(); pre.gain.value = 0.5;
    const osc1 = ctx.createOscillator(); osc1.type = 'sawtooth'; osc1.frequency.value = 30;
    const osc2 = ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 15;
    const osc2Gain = ctx.createGain(); osc2Gain.gain.value = 0.35;
    const noise = ctx.createBufferSource(); noise.buffer = this.noiseBuf; noise.loop = true;
    const noiseBp = ctx.createBiquadFilter(); noiseBp.type = 'bandpass'; noiseBp.frequency.value = 700; noiseBp.Q.value = 0.8;
    const noiseGain = ctx.createGain(); noiseGain.gain.value = 0.15;
    const whistle = ctx.createOscillator(); whistle.type = 'sine'; whistle.frequency.value = 3000;
    const whistleGain = ctx.createGain(); whistleGain.gain.value = 0;
    osc1.connect(pre); osc2.connect(osc2Gain); osc2Gain.connect(pre);
    noise.connect(noiseBp); noiseBp.connect(noiseGain); noiseGain.connect(pre);
    pre.connect(shaper); shaper.connect(lp); lp.connect(out); out.connect(this.engineGate);
    whistle.connect(whistleGain); whistleGain.connect(this.engineGate);
    osc1.start(); osc2.start(); noise.start(); whistle.start();
    this.fb = { osc1, osc2, osc2Gain, noiseGain, noiseBp, lp, out, whistle, whistleGain };
  }

  private updateFallback(dt: number, t: number, f: AudioFrame, rpm: number): void {
    const fb = this.fb!;
    const p = this.profile;
    const ppr = p.rotary ? 2 : p.cylinders / 2;
    const fHz = Math.max(8, (rpm / 60) * ppr);
    const load = clamp(f.load, 0, 1);
    this.fbTime += dt;
    const cut = f.limiter && (this.fbTime * 15) % 1 < 0.5;
    fb.osc1.frequency.setTargetAtTime(fHz, t, 0.02);
    fb.osc2.frequency.setTargetAtTime(fHz / (p.rotary ? 1 : 2), t, 0.02);
    fb.lp.frequency.setTargetAtTime(500 + 300 * (rpm / this.limiterRpm) + 3500 * load, t, 0.03);
    fb.noiseBp.frequency.setTargetAtTime(400 + fHz * 3, t, 0.05);
    fb.out.gain.setTargetAtTime(cut ? 0.03 : 0.1 + 0.16 * load, t, 0.01);
    const b = clamp(f.boost, 0, 1) * p.turboWhistle;
    fb.whistle.frequency.setTargetAtTime(2300 + 5200 * f.boost, t, 0.05);
    fb.whistleGain.gain.setTargetAtTime(0.02 * b * b, t, 0.05);
  }

  private blowOff(amount: number): void {
    if (!this.profile.bov || this.profile.turboWhistle <= 0) return;
    this.playOneShot('bov', this.sfxBus, 0.32 * amount, this.bovRate * (0.97 + 0.06 * Math.random()));
    if (this.engineNode) {
      this.bovMsg.amount = amount;
      this.engineNode.port.postMessage(this.bovMsg);
    }
  }

  private playOneShot(name: SampleName, bus: GainNode, gain: number, rate: number): void {
    const ctx = this.ctx;
    const buf = this.buffers[name];
    if (!ctx || !buf || ctx.state !== 'running') return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g); g.connect(bus);
    src.onended = () => { g.disconnect(); };
    src.start();
  }

  private scheduleGull(): void {
    this.gullTimer = setTimeout(() => {
      this.gullTimer = 0;
      if (this.ambCur !== 'industrial') return;
      this.playOneShot('amb_seagull', this.ambBus, 0.18 + 0.12 * Math.random(), 0.9 + 0.2 * Math.random());
      this.scheduleGull();
    }, 12000 + Math.random() * 23000);
  }

  private setParam(slot: number, p: AudioParam, v: number, t: number, tc: number): void {
    const last = this.lastSet[slot];
    if (Math.abs(v - last) < 0.002 && last >= 0) return;
    this.lastSet[slot] = v;
    p.setTargetAtTime(v, t, tc);
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = this.vol;
    this.master.gain.setTargetAtTime(this.muted ? 0 : v.master, t, 0.02);
    this.engineBus.gain.setTargetAtTime(v.engine, t, 0.02);
    this.sfxBus.gain.setTargetAtTime(v.sfx, t, 0.02);
    this.ambBus.gain.setTargetAtTime(v.ambience * this.pauseDuck, t, 0.08);
    this.uiBus.gain.setTargetAtTime(v.ui, t, 0.02);
    this.musicBus.gain.setTargetAtTime(v.music * 0.8, t, 0.05);
  }

  private async loadOne(ctx: AudioContext, name: SampleName): Promise<void> {
    const [file, srcLen] = SAMPLES[name];
    try {
      const res = await fetch(this.sampleBase + file);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.arrayBuffer();
      const buf = await new Promise<AudioBuffer>((resolve, reject) => {
        // callback form for old Safari; promise form where available
        const p = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
        if (p && typeof p.then === 'function') p.then(resolve, reject);
      });
      this.buffers[name] = buf;
      if (srcLen > 0) this.loopPts[name] = findLoop(buf, srcLen);
    } catch (e) {
      console.warn('[audio] failed to load ' + file, e);
    }
  }

  private applyLoop(src: AudioBufferSourceNode, name: SampleName): void {
    const lp = this.loopPts[name];
    if (lp) { src.loopStart = lp[0]; src.loopEnd = lp[1]; }
  }

  private startNoiseLayers(): void {
    const ctx = this.ctx!;
    // gravel / dirt rumble: low-passed noise with a little resonance
    const gsrc = ctx.createBufferSource(); gsrc.buffer = this.noiseBuf; gsrc.loop = true;
    const glp = ctx.createBiquadFilter(); glp.type = 'lowpass'; glp.frequency.value = 400; glp.Q.value = 2.5;
    const ghp = ctx.createBiquadFilter(); ghp.type = 'highpass'; ghp.frequency.value = 70;
    const gg = ctx.createGain(); gg.gain.value = 0;
    gsrc.connect(glp); glp.connect(ghp); ghp.connect(gg); gg.connect(this.sfxBus);
    gsrc.start(0, 0.37);
    this.gravelGain = gg; this.gravelLp = glp;
    // wind
    const wsrc = ctx.createBufferSource(); wsrc.buffer = this.noiseBuf; wsrc.loop = true;
    const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 600; wbp.Q.value = 0.6;
    const wg = ctx.createGain(); wg.gain.value = 0;
    wsrc.connect(wbp); wbp.connect(wg); wg.connect(this.sfxBus);
    wsrc.start(0, 1.13);
    this.windGain = wg; this.windBp = wbp;
  }

  private startContinuousLayers(): void {
    const ctx = this.ctx!;
    if (!this.squealSrc && this.buffers.squeal) {
      const s = ctx.createBufferSource(); s.buffer = this.buffers.squeal; s.loop = true; this.applyLoop(s, 'squeal');
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(g); g.connect(this.sfxBus); s.start();
      this.squealSrc = s; this.squealGain = g;
    }
    if (!this.idleSrc && this.buffers.idle) {
      const s = ctx.createBufferSource(); s.buffer = this.buffers.idle; s.loop = true; this.applyLoop(s, 'idle');
      // the recording is bass-heavy; thin it so it sits under the synth as texture
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(hp); hp.connect(g); g.connect(this.engineGate); s.start();
      this.idleSrc = s; this.idleGain = g;
    }
    this.lastSet.fill(-1);
  }
}

/**
 * MP3 decoders may or may not strip encoder delay/padding. Given the known source length,
 * locate the loop inside the decoded buffer so seamless loops stay seamless.
 */
function findLoop(buf: AudioBuffer, srcLen44k: number): [number, number] {
  const sr = buf.sampleRate;
  const want = Math.round((srcLen44k * sr) / 44100);
  const extra = buf.length - want;
  if (extra <= 2) return [0, buf.duration];
  const d = buf.getChannelData(0);
  let lead = 0;
  const maxLead = Math.min(extra, Math.round(0.08 * sr));
  while (lead < maxLead && Math.abs(d[lead]) < 1e-4) lead++;
  // LAME's typical decoder delay is 529 + 576 samples; if the head isn't silent assume that
  if (lead === 0 && extra >= 1105) lead = Math.round((1105 * sr) / 44100);
  if (lead + want > buf.length) lead = buf.length - want;
  return [lead / sr, (lead + want) / sr];
}
