// Graphics tiers: ONE table that every quality-dependent system reads (renderer, world builders, effects).
//
// The tiers are built around where a phone GPU actually spends its time:
//   1. pixels  - render resolution, the lighting model per pixel (image-based lighting, normal maps),
//                full-screen post passes
//   2. passes  - the shadow pass draws the scene a second time; post-processing adds 10+ full-screen passes
//   3. vertices and draw calls - terrain resolution, trees, draw distance
// Each tier removes whole cost classes instead of only shrinking numbers:
//   perf   : no shadow pass (a blob under the car), no post, lite world shading, native-1x pixels
//   low    : car-only hard shadow, no post, lite world shading
//   medium : filtered shadows, light post (bloom + FXAA), environment lighting + normal maps
//   high   : soft shadows, SMAA, speed blur
//   ultra  : everything (MSAA + AO on desktop GPUs)
// On top of the tier the runtime governor (governor.ts) trims resolution / effects when the measured frame
// rate is below target.

export type QualityLevel = 'perf' | 'low' | 'medium' | 'high' | 'ultra';
export const QUALITY_LEVELS: QualityLevel[] = ['perf', 'low', 'medium', 'high', 'ultra'];

export type ShadowFilter = 'hard' | 'pcf' | 'soft';

export interface GraphicsPreset {
  // ---- pixels
  pixelRatioCap: number;       // absolute device-pixel-ratio cap before render scale
  resolutionScale: number;     // default render scale (user adjustable)
  /** image-based (environment map) lighting on the world. Off: the world is lit by the sun, the lamps and a
   *  stronger hemisphere light only - several texture fetches less for every pixel. Cars always keep it. */
  worldEnv: boolean;
  /** per-pixel surface detail of the world: 2 = normal + roughness + AO maps and the full terrain shader,
   *  1 = normal maps only with the cheap terrain shader, 0 = colour textures only (and one wide headlight
   *  beam instead of two) */
  worldDetail: 0 | 1 | 2;
  textureTier: 512 | 1024;     // environment texture resolution
  anisotropy: number;
  // ---- shadows
  shadows: boolean;            // real shadow map; off = blob shadow under the cars
  shadowFilter: ShadowFilter;  // hard = 1 tap, pcf = 3x3, soft = PCF soft
  shadowMapSize: number;
  shadowExtent: number;        // half-size (m) of the car-following shadow frustum = shadow distance
  envShadowCasters: 'none' | 'props' | 'all'; // which world objects cast shadows (the car always does)
  // ---- post-processing
  postFx: boolean;             // bloom + tone mapping + vignette pipeline
  aa: 'none' | 'fxaa' | 'smaa' | 'smaa+msaa';
  ao: boolean;                 // N8AO screen-space ambient occlusion
  motionBlur: boolean;
  bloomRes: number;            // bloom mip-chain resolution scale
  sharpen: boolean;            // extra full-screen CAS pass that restores detail of the upscaled image
  // ---- geometry
  drawDistance: number;        // camera far plane (m), fog is applied before it
  terrainRes: number;          // vertices per terrain edge
  treeDensity: number;         // multiplier on scattered trees
  lodNear: number;             // full-mesh tree radius (m); impostors beyond
  // ---- effects
  particles: number;           // smoke particle pool size
  particleRate: number;        // emission multiplier
  skidQuads: number;
  lightPool: number;           // real point lights following the nearest lamps
  clearcoat: boolean;          // car paint clear-coat layer (extra specular lobe)
}

export const PRESETS: Record<QualityLevel, GraphicsPreset> = {
  perf: {
    pixelRatioCap: 1, resolutionScale: 0.8, worldEnv: false, worldDetail: 0, textureTier: 512, anisotropy: 1,
    shadows: false, shadowFilter: 'hard', shadowMapSize: 512, shadowExtent: 12, envShadowCasters: 'none',
    postFx: false, aa: 'none', ao: false, motionBlur: false, bloomRes: 0.5, sharpen: false,
    drawDistance: 420, terrainRes: 120, treeDensity: 0.35, lodNear: 26,
    particles: 140, particleRate: 0.4, skidQuads: 700, lightPool: 1, clearcoat: false,
  },
  low: {
    pixelRatioCap: 1.1, resolutionScale: 0.9, worldEnv: false, worldDetail: 0, textureTier: 512, anisotropy: 2,
    shadows: true, shadowFilter: 'hard', shadowMapSize: 1024, shadowExtent: 11, envShadowCasters: 'none',
    postFx: false, aa: 'none', ao: false, motionBlur: false, bloomRes: 0.5, sharpen: false,
    drawDistance: 560, terrainRes: 140, treeDensity: 0.5, lodNear: 34,
    particles: 200, particleRate: 0.55, skidQuads: 1000, lightPool: 2, clearcoat: false,
  },
  medium: {
    pixelRatioCap: 1.3, resolutionScale: 0.9, worldEnv: true, worldDetail: 1, textureTier: 512, anisotropy: 4,
    shadows: true, shadowFilter: 'pcf', shadowMapSize: 1024, shadowExtent: 20, envShadowCasters: 'props',
    postFx: true, aa: 'fxaa', ao: false, motionBlur: false, bloomRes: 0.5, sharpen: false,
    drawDistance: 900, terrainRes: 190, treeDensity: 0.8, lodNear: 50,
    particles: 360, particleRate: 0.85, skidQuads: 1800, lightPool: 3, clearcoat: true,
  },
  high: {
    pixelRatioCap: 1.75, resolutionScale: 1, worldEnv: true, worldDetail: 2, textureTier: 1024, anisotropy: 8,
    shadows: true, shadowFilter: 'soft', shadowMapSize: 2048, shadowExtent: 32, envShadowCasters: 'props',
    postFx: true, aa: 'smaa', ao: false, motionBlur: true, bloomRes: 0.5, sharpen: true,
    drawDistance: 1500, terrainRes: 240, treeDensity: 1, lodNear: 70,
    particles: 520, particleRate: 1, skidQuads: 2400, lightPool: 5, clearcoat: true,
  },
  ultra: {
    pixelRatioCap: 2.25, resolutionScale: 1, worldEnv: true, worldDetail: 2, textureTier: 1024, anisotropy: 16,
    shadows: true, shadowFilter: 'soft', shadowMapSize: 4096, shadowExtent: 45, envShadowCasters: 'all',
    postFx: true, aa: 'smaa+msaa', ao: true, motionBlur: true, bloomRes: 0.75, sharpen: true,
    drawDistance: 2600, terrainRes: 280, treeDensity: 1.2, lodNear: 95,
    particles: 720, particleRate: 1.2, skidQuads: 3200, lightPool: 6, clearcoat: true,
  },
};

const isTouch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
/** Phone-safe variants: on touch devices High/Ultra keep their look but drop the settings that exhaust
 *  mobile GPU memory or break on mobile drivers (multisampled half-float buffers, 4K shadow maps,
 *  > 1.75x pixel ratio) - the cause of black frames / lost WebGL contexts on Ultra. */
const MOBILE: Record<QualityLevel, GraphicsPreset> = Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, {
  ...p,
  pixelRatioCap: Math.min(p.pixelRatioCap, 1.75),
  shadowMapSize: Math.min(p.shadowMapSize, 2048),
  aa: p.aa === 'smaa+msaa' ? 'smaa' : p.aa,
}])) as any;

export function preset(q: QualityLevel | string): GraphicsPreset {
  const t = isTouch ? MOBILE : PRESETS;
  return t[(q as QualityLevel)] ?? t.medium;
}

/** GPU name -> tier, without touching the DOM (unit-tested). `touch` = phone / tablet. */
export function classifyGpu(gpu: string, touch: boolean, cores: number, memGB: number): QualityLevel {
  const g = gpu.toLowerCase();
  const num = (re: RegExp) => { const m = g.match(re); return m ? parseInt(m[1], 10) : 0; };
  let level: QualityLevel;
  if (/swiftshader|llvmpipe|software|microsoft basic/.test(g)) level = 'perf';
  else if (/adreno/.test(g)) {
    const n = num(/adreno[^0-9]*(\d{3})/);
    level = n >= 740 ? 'high' : n >= 660 ? 'medium' : n >= 610 ? 'low' : 'perf';
    if (n >= 750 && memGB >= 8) level = 'ultra';
  } else if (/immortalis|xclipse/.test(g)) level = 'high';
  else if (/mali/.test(g)) {
    // G7xx flagship, G6xx / G76-78 upper mid-range, G52-G72 / G510 mid-range, G31 / G51 / T series entry level
    const gN = num(/mali-g(\d+)/);
    level = gN >= 710 ? 'high' : gN >= 610 || (gN >= 76 && gN <= 78) ? 'medium' : gN === 510 || (gN >= 52 && gN <= 72) ? 'low' : 'perf';
  } else if (/powervr|img/.test(g)) level = /bxm|ge8|rogue/.test(g) ? 'perf' : 'low';
  else if (/apple/.test(g)) level = 'high';
  else if (!touch) level = /nvidia|radeon|rtx|gtx|geforce/.test(g) ? 'ultra' : /intel/.test(g) ? 'medium' : 'high';
  else level = 'low'; // unknown phone GPU: start light, the governor and the player can change it
  // little memory or few cores: one tier down (never below perf)
  if (memGB <= 3 || cores <= 4) level = QUALITY_LEVELS[Math.max(0, Math.min(QUALITY_LEVELS.indexOf(level) - 1, 2))];
  return level;
}

/**
 * Device capability detection -> starting tier. Uses the GPU name (WEBGL_debug_renderer_info), CPU cores,
 * device memory and whether it is a touch device. The governor refines it at runtime.
 */
export function detectPreset(): { level: QualityLevel; gpu: string } {
  let gpu = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') as WebGL2RenderingContext | null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } else return { level: 'perf', gpu: 'no-webgl2' };
  } catch { /* ignore */ }
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as any).deviceMemory || 4;
  const touch = matchMedia('(pointer: coarse)').matches;
  return { level: classifyGpu(gpu, touch, cores, mem), gpu };
}
