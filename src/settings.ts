// Persistent player settings (localStorage, failure-tolerant).

import { PRESETS, detectPreset, QualityLevel } from './render/presets';
export type { QualityLevel };
export type SteeringMode = 'wheel' | 'buttons' | 'tilt';
export type CameraMode = 'chase' | 'close' | 'far' | 'hood' | 'cockpit' | 'cinematic';

export interface Settings {
  quality: QualityLevel;
  resolutionScale: number;   // 0.5..1 of devicePixelRatio-capped size
  shadows: boolean;
  postFx: boolean;
  motionBlur: boolean;
  ao: boolean;
  fpsCap: 30 | 60 | 120;
  showFps: boolean;
  steering: SteeringMode;
  steerSensitivity: number;  // 0.5..1.5
  steerAssist: number;       // 0..1 countersteer assist
  autoShift: boolean;
  detailedInterior: boolean; // procedural interiors for shell-only car models
  controlsOpacity: number;   // 0.2..1
  leftHanded: boolean;       // swap pedals/steering sides
  controlScale: number;      // 0.8..1.3
  forceTouchControls: boolean;
  launchAssist: boolean;
  analogPedals: boolean;
  drivingMode: 'arcade' | 'sim';
  brakeAssist: boolean;
  guideLine: boolean;        // on-road guide line coloured by safe speed (off by default)      // arcade: automatic braking before tight corners  // arcade: driving aids for touch screens     // pedal force from press height
  adaptiveRes: boolean;      // performance governor: trims resolution / effects / shadows to hold the frame rate
  gfxVersion: number;        // graphics settings generation (migrates saved settings to a new tier table)
  /** GPU safety level set automatically after black frames / context loss: 1 = no MSAA, 2 = + no AO,
   *  3 = + no post-processing */
  gpuSafe: number;      // lower render scale automatically when FPS drops     // traction help off the line (not while drifting)
  units: 'kmh' | 'mph';
  language: 'tr' | 'en';
  camera: CameraMode;
  // camera tuning (multipliers / offsets around the per-mode defaults)
  camDistance: number;     // 0.75..1.35 x
  camHeight: number;       // 0.75..1.4 x
  camSensitivity: number;  // drag-to-look speed 0.4..2
  camSmoothing: number;    // 0.5 (tight) .. 1.8 (soft) x on all smoothing times
  camFov: number;          // -10..+15 deg on the mode's base FOV
  camRotation: number;     // 0..1 how tightly the chase camera follows the car's rotation
  camDrift: number;        // 0..1.5 drift camera effect (swing to show the angle, look-ahead, FOV)
  camShake: number;        // 0..1.5 impact / speed shake
  vibration: boolean;
  volMaster: number; volEngine: number; volSfx: number; volAmbience: number; volMusic: number;
  /** soundtrack: the menu theme, and the music on the road (one track, all shuffled, or none) */
  musicMenu: 'kaze' | 'garage' | 'off';
  musicDrive: 'shuffle' | 'rush' | 'wangan' | 'phonk' | 'off';
  car: string;
  map: string;
  playerName: string;
  showGhost: boolean;
  playMode: 'free' | 'tandem' | 'challenge' | 'race' | 'battle';
  /** races against bots: opponents' level and length (1..3 = laps / battle minutes step) */
  raceDifficulty: 'easy' | 'medium' | 'hard' | 'oni';
  raceLength: number;
  /** online room (host): free run together / race / drift battle; the length is raceLength */
  onlineMode: 'free' | 'race' | 'battle';
  controlLayout: Record<string, { x: number; y: number; s: number }>;
  paints: Record<string, string>;      // carId -> hex
  rims: Record<string, string>;        // carId -> rim finish id
  liveries: Record<string, boolean>;   // carId -> show original livery texture
  best: Record<string, number>;        // mapId -> best run score
}

/** the phone's language if we have it (Turkish), else English */
function defaultLang(): 'tr' | 'en' {
  try { return (navigator.language || '').toLowerCase().startsWith('tr') ? 'tr' : 'en'; } catch { return 'en'; }
}

export const DEFAULTS: Settings = {
  quality: 'medium', resolutionScale: 0.85, shadows: true, postFx: true, motionBlur: false, ao: false,
  fpsCap: 60, showFps: false,
  steering: 'wheel', steerSensitivity: 0.85, steerAssist: 0.7, autoShift: true, detailedInterior: true, controlsOpacity: 0.85, leftHanded: false, controlScale: 1, forceTouchControls: false, launchAssist: true, analogPedals: false, adaptiveRes: true, gfxVersion: 2, gpuSafe: 0, drivingMode: 'arcade', brakeAssist: true, guideLine: false,
  units: 'kmh', language: defaultLang(), camera: 'chase', camDistance: 1, camHeight: 1, camSensitivity: 1, camSmoothing: 1, camFov: 0, camRotation: 0.6, camDrift: 1, camShake: 1, vibration: true,
  volMaster: 0.9, volEngine: 0.85, volSfx: 0.8, volAmbience: 0.5, volMusic: 0.6, musicMenu: 'kaze', musicDrive: 'shuffle',
  car: 's15', map: 'touge', playerName: 'Driver' + Math.floor(100 + Math.random() * 900), showGhost: true, playMode: 'free', raceDifficulty: 'easy', raceLength: 1, onlineMode: 'free', controlLayout: {}, paints: {}, rims: {}, liveries: {}, best: {},
};

/** user-facing toggles each preset sets (the rest of the preset is read from render/presets.ts) */
export const QUALITY_PRESETS = Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, { resolutionScale: p.resolutionScale, shadows: p.shadows, postFx: p.postFx, motionBlur: p.motionBlur, ao: p.ao }])) as Record<QualityLevel, Partial<Settings>>;

const KEY = 'touge-drift-settings-v3';
let current: Settings = load();
const listeners = new Set<(s: Settings) => void>();

function load(): Settings {
  let s: Settings = structuredClone(DEFAULTS);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      s = { ...s, ...saved };
      // settings saved before the tier table was rewritten: keep the chosen tier, take its new toggles and
      // switch the performance governor on
      if (!(saved.gfxVersion >= 2)) {
        const q: QualityLevel = PRESETS[s.quality] ? s.quality : 'medium';
        s = { ...s, quality: q, ...QUALITY_PRESETS[q], adaptiveRes: true, gfxVersion: 2 };
      }
    }
  } catch { /* private mode etc. */ }
  // first run: pick a sensible preset for the device
  try {
    if (!localStorage.getItem(KEY)) {
      const q = detectPreset().level;
      s = { ...s, quality: q, ...QUALITY_PRESETS[q] };
    }
  } catch { /* ignore */ }
  return s;
}

export function settings(): Settings { return current; }

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* ignore */ }
  for (const l of listeners) l(current);
}

export function onSettings(fn: (s: Settings) => void) { listeners.add(fn); return () => listeners.delete(fn); }
