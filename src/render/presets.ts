// Graphics presets: one table that every quality-dependent system reads.
// Tuned for Android WebView (WebGL2). Costs scale with pixels (render scale, post, AA), shadow-map work,
// vertex work (terrain/trees/LOD/draw distance) and texture memory (texture tier).

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export const QUALITY_LEVELS: QualityLevel[] = ['low', 'medium', 'high', 'ultra'];

export interface GraphicsPreset {
  pixelRatioCap: number;       // absolute device-pixel-ratio cap before render scale
  resolutionScale: number;     // default render scale (user adjustable)
  shadows: boolean;
  shadowMapSize: number;
  shadowExtent: number;        // half-size (m) of the car-following shadow frustum = shadow distance
  envShadowCasters: 'none' | 'props' | 'all'; // which world objects cast shadows (car always does)
  postFx: boolean;             // bloom + tone mapping + vignette pipeline
  aa: 'none' | 'fxaa' | 'smaa' | 'smaa+msaa';
  ao: boolean;                 // N8AO screen-space ambient occlusion
  motionBlur: boolean;
  bloomRes: number;            // bloom mip-chain resolution scale
  textureTier: 512 | 1024;     // environment texture resolution
  anisotropy: number;
  drawDistance: number;        // camera far plane (m), fog is applied before it
  terrainRes: number;          // vertices per terrain edge
  treeDensity: number;         // multiplier on scattered trees
  lodNear: number;             // full-mesh tree radius (m); impostors beyond
  particles: number;           // smoke particle pool size
  particleRate: number;        // emission multiplier
  skidQuads: number;
  lightPool: number;           // real point lights following the nearest lamps
  clearcoat: boolean;          // car paint clear-coat layer (extra specular lobe)
}

export const PRESETS: Record<QualityLevel, GraphicsPreset> = {
  low: {
    pixelRatioCap: 1, resolutionScale: 0.8, shadows: true, shadowMapSize: 512, shadowExtent: 14, envShadowCasters: 'none',
    postFx: false, aa: 'none', ao: false, motionBlur: false, bloomRes: 0.5, textureTier: 512, anisotropy: 2,
    drawDistance: 500, terrainRes: 140, treeDensity: 0.5, lodNear: 35, particles: 200, particleRate: 0.55, skidQuads: 1000,
    lightPool: 2, clearcoat: false,
  },
  medium: {
    pixelRatioCap: 1.35, resolutionScale: 0.9, shadows: true, shadowMapSize: 1024, shadowExtent: 22, envShadowCasters: 'props',
    postFx: true, aa: 'fxaa', ao: false, motionBlur: false, bloomRes: 0.5, textureTier: 512, anisotropy: 4,
    drawDistance: 900, terrainRes: 190, treeDensity: 0.8, lodNear: 50, particles: 360, particleRate: 0.85, skidQuads: 1800,
    lightPool: 3, clearcoat: true,
  },
  high: {
    pixelRatioCap: 1.75, resolutionScale: 1, shadows: true, shadowMapSize: 2048, shadowExtent: 32, envShadowCasters: 'props',
    postFx: true, aa: 'smaa', ao: false, motionBlur: true, bloomRes: 0.5, textureTier: 1024, anisotropy: 8,
    drawDistance: 1500, terrainRes: 240, treeDensity: 1, lodNear: 70, particles: 520, particleRate: 1, skidQuads: 2400,
    lightPool: 5, clearcoat: true,
  },
  ultra: {
    pixelRatioCap: 2.25, resolutionScale: 1, shadows: true, shadowMapSize: 4096, shadowExtent: 45, envShadowCasters: 'all',
    postFx: true, aa: 'smaa+msaa', ao: true, motionBlur: true, bloomRes: 0.75, textureTier: 1024, anisotropy: 16,
    drawDistance: 2600, terrainRes: 280, treeDensity: 1.2, lodNear: 95, particles: 720, particleRate: 1.2, skidQuads: 3200,
    lightPool: 6, clearcoat: true,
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

/**
 * Device capability detection → starting preset. Uses the GPU name (WEBGL_debug_renderer_info), CPU cores,
 * device memory and whether it is a touch device. The adaptive resolution system refines it at runtime.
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
    } else return { level: 'low', gpu: 'no-webgl2' };
  } catch { /* ignore */ }
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as any).deviceMemory || 4;
  const touch = matchMedia('(pointer: coarse)').matches;
  const g = gpu.toLowerCase();
  let level: QualityLevel = touch ? 'medium' : 'high';
  const num = (re: RegExp) => { const m = g.match(re); return m ? parseInt(m[1], 10) : 0; };
  if (/swiftshader|llvmpipe|software/.test(g)) level = 'low';
  else if (/adreno/.test(g)) {
    const n = num(/adreno[^0-9]*(\d{3})/);
    level = n >= 730 ? 'high' : n >= 640 ? 'medium' : n >= 600 ? 'low' : 'low';
    if (n >= 740 && mem >= 8) level = 'ultra';
  } else if (/mali/.test(g)) {
    const gN = num(/mali-g(\d+)/);
    level = /immortalis/.test(g) ? 'high' : gN >= 710 || (gN >= 77 && gN < 100) ? 'medium' : 'low';
  } else if (/powervr|img/.test(g)) level = 'low';
  else if (/apple/.test(g)) level = 'high';
  else if (!touch) level = /nvidia|radeon|rtx|gtx|geforce/.test(g) ? 'ultra' : 'high';
  if (mem <= 3 || cores <= 4) level = level === 'ultra' ? 'medium' : 'low';
  return { level, gpu };
}
