// Persistent player settings (localStorage, failure-tolerant).

export type QualityLevel = 'low' | 'medium' | 'high';
export type SteeringMode = 'wheel' | 'buttons' | 'tilt';
export type CameraMode = 'chase' | 'close' | 'hood' | 'cockpit';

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
  controlsOpacity: number;   // 0.2..1
  leftHanded: boolean;       // swap pedals/steering sides
  controlScale: number;      // 0.8..1.3
  forceTouchControls: boolean;
  launchAssist: boolean;
  analogPedals: boolean;
  drivingMode: 'arcade' | 'sim';
  brakeAssist: boolean;      // arcade: automatic braking before tight corners  // arcade: driving aids for touch screens     // pedal force from press height
  adaptiveRes: boolean;      // lower render scale automatically when FPS drops     // traction help off the line (not while drifting)
  units: 'kmh' | 'mph';
  camera: CameraMode;
  vibration: boolean;
  volMaster: number; volEngine: number; volSfx: number; volAmbience: number;
  car: string;
  map: string;
  paints: Record<string, string>;      // carId -> hex
  rims: Record<string, string>;        // carId -> rim finish id
  liveries: Record<string, boolean>;   // carId -> show original livery texture
  best: Record<string, number>;        // mapId -> best run score
}

export const DEFAULTS: Settings = {
  quality: 'medium', resolutionScale: 0.85, shadows: true, postFx: true, motionBlur: false, ao: false,
  fpsCap: 60, showFps: false,
  steering: 'wheel', steerSensitivity: 0.85, steerAssist: 0.7, autoShift: true, controlsOpacity: 0.85, leftHanded: false, controlScale: 1, forceTouchControls: false, launchAssist: true, analogPedals: false, adaptiveRes: true, drivingMode: 'arcade', brakeAssist: true,
  units: 'kmh', camera: 'chase', vibration: true,
  volMaster: 0.9, volEngine: 0.85, volSfx: 0.8, volAmbience: 0.5,
  car: 's15', map: 'touge', paints: {}, rims: {}, liveries: {}, best: {},
};

export const QUALITY_PRESETS: Record<QualityLevel, Partial<Settings>> = {
  low: { resolutionScale: 0.65, shadows: false, postFx: false, motionBlur: false, ao: false },
  medium: { resolutionScale: 0.85, shadows: true, postFx: true, motionBlur: false, ao: false },
  high: { resolutionScale: 1, shadows: true, postFx: true, motionBlur: true, ao: true },
};

const KEY = 'touge-drift-settings-v3';
let current: Settings = load();
const listeners = new Set<(s: Settings) => void>();

function load(): Settings {
  let s: Settings = structuredClone(DEFAULTS);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) s = { ...s, ...JSON.parse(raw) };
  } catch { /* private mode etc. */ }
  // first run: pick a sensible preset for the device
  try {
    if (!localStorage.getItem(KEY)) {
      const cores = navigator.hardwareConcurrency || 4;
      const mem = (navigator as any).deviceMemory || 4;
      const touch = matchMedia('(pointer: coarse)').matches;
      const q: QualityLevel = touch ? (cores >= 8 && mem >= 6 ? 'medium' : 'low') : cores >= 8 ? 'high' : 'medium';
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
