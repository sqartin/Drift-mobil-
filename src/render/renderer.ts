// Renderer, lighting rig, post-processing and quality management.
import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, Pass, BloomEffect, SMAAEffect, FXAAEffect, VignetteEffect, ToneMappingEffect, ToneMappingMode, Effect, BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { settings, Settings, updateSettings, QUALITY_PRESETS } from '../settings';
import { preset, GraphicsPreset, QUALITY_LEVELS } from './presets';
import { Governor, Rung, buildLadder, loadGovernorLevel, saveGovernorLevel } from './governor';
import type { Track, TrackEnv } from '../world/track';
import { loadHDR } from './assets';

/** Cheap speed blur: radial blur from the screen centre, scaled by speed. */
class SpeedBlurEffect extends Effect {
  constructor() {
    super('SpeedBlur', `
      uniform float strength;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec2 dir = uv - vec2(0.5, 0.52);
        float d = length(dir);
        float s = strength * smoothstep(0.12, 0.6, d);
        if (s < 0.0005) { outputColor = inputColor; return; }
        vec4 acc = inputColor;
        for (int i = 1; i < 6; i++) { acc += texture2D(inputBuffer, uv - dir * s * float(i) / 5.0); }
        outputColor = acc / 6.0;
      }`, { uniforms: new Map([['strength', new THREE.Uniform(0)]]), blendFunction: BlendFunction.NORMAL });
  }
  set strength(v: number) { this.uniforms.get('strength')!.value = v; }
}

/** Contrast-adaptive sharpening (CAS, the sharpening half of AMD FSR 1): restores detail when the scene is
 *  rendered below native resolution and upscaled. One 5-tap pass. */
class SharpenEffect extends Effect {
  constructor() {
    super('CAS', `
      uniform float sharpness;
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 outputColor) {
        vec3 b = texture2D(inputBuffer, uv + vec2(0.0, -texelSize.y)).rgb;
        vec3 d = texture2D(inputBuffer, uv + vec2(-texelSize.x, 0.0)).rgb;
        vec3 f = texture2D(inputBuffer, uv + vec2(texelSize.x, 0.0)).rgb;
        vec3 h = texture2D(inputBuffer, uv + vec2(0.0, texelSize.y)).rgb;
        vec3 mn = min(c.rgb, min(min(b, d), min(f, h))), mx = max(c.rgb, max(max(b, d), max(f, h)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
        vec3 w = -amp * mix(0.125, 0.2, sharpness);
        outputColor = vec4(clamp((c.rgb + (b + d + f + h) * w) / (1.0 + 4.0 * w), 0.0, 1.0), c.a);
      }`, { uniforms: new Map([['sharpness', new THREE.Uniform(0.6)]]) });
  }
}

// Black-frame guard. One pixel with a non-finite HDR value (a razor-sharp sun glint on clear-coated paint
// or glass overflows the half-float buffer, or a degenerate normal gives NaN) is spread over the whole
// screen by the bloom blur and comes out black: the intermittent "black flash" on the post-processing
// tiers. Every lit material now clamps its output and replaces NaN by black.
const OUT = 'gl_FragColor = vec4( outgoingLight, diffuseColor.a );';
if (THREE.ShaderChunk.opaque_fragment.includes(OUT)) {
  THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace(OUT, `
if ( ! ( outgoingLight.r >= 0.0 && outgoingLight.g >= 0.0 && outgoingLight.b >= 0.0 ) ) outgoingLight = vec3( 0.0 );
gl_FragColor = vec4( min( outgoingLight, vec3( 48.0 ) ), diffuseColor.a );`);
} else console.warn('opaque_fragment changed: HDR clamp not installed');

/**
 * Average radiance of the upper and the lower half of an equirectangular HDR (solid-angle weighted, the sun
 * disc clamped: the sun is a directional light already). With the environment map off for the world
 * (GraphicsPreset.worldEnv = false) a hemisphere light with these colours gives the same ambient light the
 * image-based lighting gave, at the cost of one dot product per pixel.
 */
function hemisphereAverages(hdr: THREE.DataTexture): { sky: THREE.Color; ground: THREE.Color } {
  const img = hdr.image as unknown as { data: Float32Array | Uint16Array; width: number; height: number };
  const d = img.data, W = img.width, H = img.height, half = d instanceof Uint16Array, ch = d.length / (W * H);
  const acc = [0, 0, 0, 0, 0, 0], wsum = [0, 0];
  const sx = Math.max(1, Math.floor(W / 64)), sy = Math.max(1, Math.floor(H / 32));
  for (let y = Math.floor(sy / 2); y < H; y += sy) {
    const w = Math.sin(Math.PI * (y + 0.5) / H), h = y < H / 2 ? 0 : 1; // row 0 = straight up
    for (let x = 0; x < W; x += sx) {
      const i = (y * W + x) * ch;
      for (let c = 0; c < 3; c++) { const v = half ? THREE.DataUtils.fromHalfFloat(d[i + c]) : d[i + c]; acc[h * 3 + c] += Math.min(v, 8) * w; }
      wsum[h] += w;
    }
  }
  return { sky: new THREE.Color(acc[0] / wsum[0], acc[1] / wsum[0], acc[2] / wsum[0]), ground: new THREE.Color(acc[3] / wsum[1], acc[4] / wsum[1], acc[5] / wsum[1]) };
}
const SHADOW_TYPES = { hard: THREE.BasicShadowMap, pcf: THREE.PCFShadowMap, soft: THREE.PCFSoftShadowMap } as const;

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);
  readonly sun = new THREE.DirectionalLight(0xffffff, 2);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.4);
  private composer: EffectComposer | null = null;
  private fullPasses: Pass[] = []; private litePass: Pass | null = null;
  private bloom: BloomEffect | null = null;
  private speedBlur: SpeedBlurEffect | null = null;
  ao: any = null;
  private pmrem: THREE.PMREMGenerator;
  envMap: THREE.Texture | null = null;
  private lightPool: THREE.PointLight[] = [];
  private lampTimer = 0;
  private track: Track | null = null;
  private activeLamps: Track['lamps'] = [];
  private pickIdx = new Int32Array(8);
  private pickDist = new Float64Array(8);
  private env: TrackEnv | null = null;
  readonly canvas: HTMLCanvasElement;
  contextLost = false;
  /** called once when the WebGL context is lost, before the page reloads (the game saves the run here) */
  onContextLost: (() => void) | null = null;
  private basePixelRatio = 1;
  private tier: GraphicsPreset = preset(settings().quality);

  // ---------------- performance governor state ----------------
  private gov: Governor | null = null;
  private govSig = '';
  /** what the pipeline is built with right now (changed only behind a loading screen / in the menus) */
  private bakedPost = false; private bakedShadows = false;
  /** render scale the governor is holding (1 = the resolution chosen in the settings) */
  dynScale = 1;
  /** particle emission multiplier from the governor */
  fxScale = 1;
  /** true while a real shadow map is drawn (false = cars show their blob shadow) */
  shadowsActive = false;
  /** the world of the current course was built with lite shading (no image-based light on the world) */
  liteWorld = false;
  private fullRes = true;   // menus: always the full chosen resolution; races switch it off
  private subW = 1; private subH = 1;
  /** height in device pixels of the area the scene is drawn into (point-sprite sizing) */
  get viewHeightPx() { return this.subH; }
  get governorLevel() { return settings().adaptiveRes && this.gov ? this.gov.level : 0; }
  get measuredFps() { return this.gov?.fps ?? 0; }

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
    this.canvas = this.renderer.domElement;
    // the canvas keeps its drawing buffer size; lower render scales draw into its bottom-left corner and the
    // canvas is stretched with CSS so that corner fills the screen (see applyViewport)
    container.style.overflow = 'hidden';
    Object.assign(this.canvas.style, { position: 'absolute', left: '0', bottom: '0', display: 'block' });
    container.appendChild(this.canvas);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    window.addEventListener('resize', () => this.resize());
    // GPU memory pressure on phones can lose the WebGL context (black screen). Recover by reloading.
    // On loss, step the graphics down one tier first (remembered), so a reload does not hit the same limit
    // again and again (the "keeps going black" loop on Ultra).
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); this.contextLost = true;
      try { this.onContextLost?.(); } catch { /* the run could not be saved */ }
      try { sessionStorage.setItem('kaze-gfx-reset', '1'); } catch { /* ignore */ }
      const s = settings(); const i = QUALITY_LEVELS.indexOf(s.quality);
      if (i > 0) updateSettings({ quality: QUALITY_LEVELS[i - 1], ...QUALITY_PRESETS[QUALITY_LEVELS[i - 1]], gpuSafe: Math.max(s.gpuSafe, 1) });
      setTimeout(() => location.reload(), 2500);
    });
    this.canvas.addEventListener('webglcontextrestored', () => location.reload());
    this.applySettings(settings());
  }

  // ---------------------------------------------------------------- settings -> pipeline

  /** Settings changed (menus): rebuild everything that depends on them. */
  applySettings(s: Settings) {
    const P = this.tier = preset(s.quality);
    this.camera.far = P.drawDistance; this.camera.updateProjectionMatrix();
    // absolute pixel-ratio caps: phones have 2.5-3.5x displays that would cost 6-10x the pixels
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, P.pixelRatioCap) * s.resolutionScale;
    this.renderer.setPixelRatio(this.basePixelRatio);
    this.renderer.shadowMap.type = SHADOW_TYPES[P.shadowFilter];
    const sz = P.shadowMapSize;
    if (this.sun.shadow.mapSize.x !== sz) { this.sun.shadow.mapSize.set(sz, sz); this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
    const pool = P.lightPool;
    while (this.lightPool.length > pool) { const l = this.lightPool.pop()!; this.scene.remove(l); }
    while (this.lightPool.length < pool) { const l = new THREE.PointLight(0xffc080, 0, 30, 2); this.lightPool.push(l); this.scene.add(l); }
    // a new governor for a new configuration; it starts one rung better than this device ended on last time
    const post = s.postFx && s.gpuSafe < 3;
    const sig = [s.quality, s.resolutionScale, post, s.shadows, Math.min(60, s.fpsCap)].join('|');
    if (sig !== this.govSig || !this.gov) {
      this.govSig = sig;
      const saved = loadGovernorLevel(sig);
      this.gov = new Governor(buildLadder(post, s.shadows), saved < 0 ? 0 : saved - 1);
    }
    this.bake(true);
  }

  private rung(): Rung { const g = this.gov!; return settings().adaptiveRes ? g.rung : g.ladder[0]; }

  /** Build the pipeline for the rung the governor is on. Changing these features compiles shaders and
   *  allocates buffers, so it only happens here: from the menus and behind the loading screen. */
  private bake(force = false) {
    const s = settings(), r = this.rung(), g = this.gov!;
    const post = s.postFx && s.gpuSafe < 3 && r.post === 'full';
    const shadows = s.shadows && r.shadows;
    if (s.adaptiveRes) {
      // rungs with more features than the baked pipeline cannot be reached without a rebuild
      let f = g.level; while (f > 0 && g.ladder[f - 1].post === r.post && g.ladder[f - 1].shadows === r.shadows) f--;
      g.floor = Math.max(g.floor, f);
    }
    if (force || post !== this.bakedPost || shadows !== this.bakedShadows) {
      this.bakedPost = post; this.bakedShadows = shadows;
      this.renderer.shadowMap.enabled = shadows;
      this.sun.castShadow = shadows;
      this.buildComposer(s);
      // materials need recompilation when shadow / tone mapping settings change
      this.scene.traverse((o: any) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: THREE.Material) => (m.needsUpdate = true)); });
    }
    this.resize();
    this.applyRung();
  }

  /** The hitch-free part of a rung: render scale, the light post chain, the frozen shadow map. */
  private applyRung() {
    const r = this.rung();
    this.dynScale = r.scale; this.fxScale = r.fx;
    if (this.composer) {
      const full = r.post === 'full';
      for (const p of this.fullPasses) p.enabled = full;
      this.litePass!.enabled = !full;
      let last: Pass | null = null;
      for (const p of this.composer.passes) { p.renderToScreen = false; if (p.enabled) last = p; }
      if (last) last.renderToScreen = true;
    }
    const live = this.bakedShadows && r.shadows;
    this.sun.shadow.intensity = live ? 1 : 0;
    this.renderer.shadowMap.autoUpdate = live;
    this.shadowsActive = live;
    this.applyViewport();
  }

  private buildComposer(s: Settings) {
    this.composer?.dispose();
    this.composer = null; this.bloom = null; this.speedBlur = null; this.ao = null; this.fullPasses = []; this.litePass = null;
    this.watchLeft = 5; this.watchFrame = 0; this.blackHits = 0;
    // without a composer the scene is drawn straight into the canvas with tone mapping in the materials
    this.renderer.toneMapping = THREE.AgXToneMapping;
    if (!this.bakedPost) return;
    this.renderer.toneMapping = THREE.NoToneMapping;
    const P = this.tier;
    const composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: P.aa === 'smaa+msaa' && s.gpuSafe < 1 ? Math.min(4, this.renderer.capabilities.maxSamples) : 0 });
    composer.autoRenderToScreen = false;
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (s.ao && s.gpuSafe < 2) {
      try {
        const ao = new N8AOPostPass(this.scene, this.camera, 1, 1);
        ao.configuration.aoRadius = 1.6; ao.configuration.distanceFalloff = 0.6; ao.configuration.intensity = 2.2;
        ao.configuration.halfRes = true; ao.setQualityMode('Performance');
        composer.addPass(ao); this.ao = ao; this.fullPasses.push(ao);
      } catch (e) { console.warn('AO unavailable', e); }
    }
    this.bloom = new BloomEffect({ intensity: this.env?.bloom ?? 0.5, luminanceThreshold: 1.0, luminanceSmoothing: 0.1, mipmapBlur: true, radius: 0.65, resolutionScale: P.bloomRes });
    const effects: Effect[] = [this.bloom];
    if (s.motionBlur) { this.speedBlur = new SpeedBlurEffect(); effects.push(this.speedBlur); }
    effects.push(new VignetteEffect({ darkness: 0.42, offset: 0.32 }));
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.AGX }));
    // AA last: FXAA (cheapest) on medium, SMAA on high/ultra (+MSAA on ultra via composer multisampling)
    if (P.aa === 'fxaa') effects.push(new FXAAEffect());
    else if (P.aa !== 'none') effects.push(new SMAAEffect());
    const main = new EffectPass(this.camera, ...effects);
    composer.addPass(main); this.fullPasses.push(main);
    // upscaling: sharpen when rendering below native resolution - its own pass AFTER anti-aliasing,
    // otherwise FXAA blurs the sharpened result again
    if (P.sharpen && (s.resolutionScale < 0.99 || P.pixelRatioCap < (window.devicePixelRatio || 1))) {
      const sharp = new EffectPass(this.camera, new SharpenEffect());
      composer.addPass(sharp); this.fullPasses.push(sharp);
    }
    // the governor's light chain: one full-screen pass (same tone mapping and vignette, so the picture keeps
    // its look) instead of bloom + AA + sharpen
    this.litePass = new EffectPass(this.camera, new VignetteEffect({ darkness: 0.42, offset: 0.32 }), new ToneMappingEffect({ mode: ToneMappingMode.AGX }));
    composer.addPass(this.litePass);
    this.composer = composer;
  }

  // ---------------------------------------------------------------- governor

  /** Call once per game frame BEFORE rendering: measures the frame rate and moves along the ladder. */
  govern(dtReal: number) {
    const s = settings();
    if (!s.adaptiveRes || !this.gov || this.fullRes) return;
    if (!this.gov.sample(dtReal, Math.min(60, s.fpsCap))) return;
    this.applyRung();
    saveGovernorLevel(this.govSig, this.gov.level);
  }

  /** Before a course loads: build the pipeline for the rung this device settled on, so the loader's shader
   *  warm-up compiles the programs that will really be used. */
  prepareRace() { this.bake(); }

  /** Race start (the loading screen is up): bake the rung this device settled on, start measuring. */
  beginRace() {
    this.fullRes = false;
    this.bake();
    this.gov?.restart();
    if (this.gov && settings().adaptiveRes) saveGovernorLevel(this.govSig, this.gov.level);
  }

  /** Menus / photo mode: draw at the full chosen resolution, governor paused. */
  setFullRes(on: boolean) {
    if (this.fullRes === on) return;
    this.fullRes = on; this.applyViewport();
    if (!on) this.gov?.restart();
  }

  // ---------------------------------------------------------------- sizes

  resize() {
    const w = this.canvas.parentElement!.clientWidth, h = this.canvas.parentElement!.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.composerW = 0;
    this.applyViewport();
  }

  private composerW = 0; private composerH = 0;
  /** Dynamic resolution without touching the drawing buffer (reallocating it shows a black frame on
   *  Android): the scene is drawn into the bottom-left `scale` part of the canvas, and the canvas element is
   *  enlarged so exactly that part covers the screen. The browser compositor does the upscale. */
  private applyViewport() {
    const c = this.canvas, pr = this.renderer.getPixelRatio();
    const cssW = c.parentElement!.clientWidth, cssH = c.parentElement!.clientHeight;
    const bw = Math.max(1, c.width), bh = Math.max(1, c.height);
    const s = this.fullRes ? 1 : this.dynScale;
    const sw = s > 0.995 ? bw : Math.max(16, Math.round(bw * s)), sh = s > 0.995 ? bh : Math.max(16, Math.round(bh * s));
    this.subW = sw; this.subH = sh;
    this.renderer.setViewport(0, 0, (sw + 0.5) / pr, (sh + 0.5) / pr);
    this.renderer.setScissor(0, 0, (sw + 0.5) / pr, (sh + 0.5) / pr);
    this.renderer.setScissorTest(sw !== bw || sh !== bh);
    c.style.width = (cssW * bw / sw) + 'px'; c.style.height = (cssH * bh / sh) + 'px';
    if (this.composer && (this.composerW !== sw || this.composerH !== sh)) {
      this.composerW = sw; this.composerH = sh;
      this.composer.inputBuffer.setSize(sw, sh); this.composer.outputBuffer.setSize(sw, sh);
      for (const p of this.composer.passes) p.setSize(sw, sh);
    }
  }

  // ---------------------------------------------------------------- course environment

  async setTrack(track: Track | null) {
    if (this.track) { this.scene.remove(this.track.group); }
    this.track = track;
    this.activeLamps = track ? track.lamps.filter((l) => l.intensity > 0) : [];
    if (!track) return;
    this.liteWorld = !!track.liteWorld;
    this.scene.add(track.group);
    await this.setEnv(track.env);
  }

  async setEnv(env: TrackEnv) {
    this.env = env;
    const hdr = await loadHDR(env.hdri);
    const pm = this.pmrem.fromEquirectangular(hdr);
    this.envMap?.dispose();
    this.envMap = pm.texture;
    // lite world: no image-based lighting for every pixel of the world (the most expensive part of the PBR
    // shader on a phone). Cars get the environment on their own materials (litEnv), the world gets a
    // stronger hemisphere light instead.
    this.scene.environment = this.liteWorld ? null : pm.texture;
    this.scene.environmentIntensity = env.hdriIntensity;
    if (env.background === 'hdri') { this.scene.background = hdr; this.scene.backgroundIntensity = env.time === 'night' ? env.hdriIntensity * 0.5 : env.hdriIntensity; this.scene.backgroundBlurriness = this.liteWorld ? 0 : env.bgBlur; } // a blurred sky is sampled from the PMREM map (several fetches per sky pixel)
    else this.scene.background = new THREE.Color(env.bgColor);
    this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity);
    this.sun.color.set(env.sunColor); this.sun.intensity = env.sunIntensity;
    this.hemi.color.set(env.hemiSky).multiplyScalar(env.hemiIntensity); this.hemi.groundColor.set(env.hemiGround).multiplyScalar(env.hemiIntensity);
    this.hemi.intensity = 1;
    if (this.liteWorld) {
      // the ambient light the environment map would have given: irradiance of a uniform hemisphere = PI * L
      const a = hemisphereAverages(hdr), k = Math.PI * env.hdriIntensity;
      this.hemi.color.r += a.sky.r * k; this.hemi.color.g += a.sky.g * k; this.hemi.color.b += a.sky.b * k;
      this.hemi.groundColor.r += a.ground.r * k; this.hemi.groundColor.g += a.ground.g * k; this.hemi.groundColor.b += a.ground.b * k;
    }
    this.renderer.toneMappingExposure = env.exposure;
    if (this.bloom) this.bloom.intensity = env.bloom;
  }

  /** Lite world tiers: give an object (a car) the environment reflections the scene no longer provides. */
  litEnv(root: THREE.Object3D) {
    if (!this.liteWorld || !this.envMap || !this.env) return;
    const env = this.envMap, k = this.env.hdriIntensity;
    root.traverse((o: any) => {
      if (!o.material) return;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!m.isMeshStandardMaterial || m.envMap === env) continue;
        m.envMap = env; m.envMapIntensity = k; m.needsUpdate = true;
      }
    });
  }

  /** free the PMREM environment and HDR background when leaving a course */
  clearEnv() {
    this.envMap?.dispose(); this.envMap = null;
    this.scene.environment = null;
    if ((this.scene.background as any)?.isTexture) (this.scene.background as THREE.Texture).dispose();
    this.scene.background = null; this.env = null;
    // render lists keep the last frame's render items (i.e. the whole old world) alive until the scene is
    // rendered again; drop them so the course can be garbage-collected right away
    this.renderer.renderLists.dispose();
    // the menu studio draws with its own shadows at the full resolution
    this.renderer.shadowMap.autoUpdate = true;
    this.setFullRes(true);
  }

  /** Keep the shadow frustum tight around the focus point; move light pool to nearest lamps. */
  update(focus: THREE.Vector3, dt: number, speed: number) {
    const env = this.env;
    if (env) {
      const d = env.sunDir;
      this.sun.position.copy(focus).addScaledVector(d, 80);
      this.sun.target.position.copy(focus);
      const cam = this.sun.shadow.camera;
      const ext = this.tier.shadowExtent;
      if (cam.right !== ext) { cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext; cam.near = 1; cam.far = 220; cam.updateProjectionMatrix(); }
      // texel snapping to reduce shimmering
      const texel = (ext * 2) / this.sun.shadow.mapSize.x;
      this.sun.target.position.x = Math.round(this.sun.target.position.x / texel) * texel;
      this.sun.target.position.z = Math.round(this.sun.target.position.z / texel) * texel;
      this.sun.position.copy(this.sun.target.position).addScaledVector(d, 80);
    }
    this.lampTimer -= dt;
    if (this.track && this.lampTimer <= 0) {
      this.lampTimer = 0.2;
      // allocation-free k-nearest selection over the (pre-filtered) lit lamps
      const lamps = this.activeLamps, k = this.lightPool.length;
      const pick = this.pickIdx, pd = this.pickDist;
      for (let j = 0; j < k; j++) { pick[j] = -1; pd[j] = 120 * 120; }
      for (let i = 0; i < lamps.length; i++) {
        const d = lamps[i].pos.distanceToSquared(focus);
        if (d >= pd[k - 1]) continue;
        let j = k - 1; while (j > 0 && pd[j - 1] > d) { pd[j] = pd[j - 1]; pick[j] = pick[j - 1]; j--; }
        pd[j] = d; pick[j] = i;
      }
      for (let j = 0; j < k; j++) {
        const l = this.lightPool[j], lamp = pick[j] >= 0 ? lamps[pick[j]] : null;
        if (lamp) { l.position.copy(lamp.pos); l.color.setHex(lamp.color); l.intensity = lamp.intensity; l.distance = lamp.distance; }
        else l.intensity = 0;
      }
    }
    if (this.speedBlur) this.speedBlur.strength = Math.max(0, (speed - 25) / 60) * 0.035;
  }

  private watchFrame = 0; private blackHits = 0; private watchLeft = 0; private readonly px = new Uint8Array(16);
  render() {
    // count the whole frame (shadow + scene + post passes) in renderer.info
    this.renderer.info.autoReset = false; this.renderer.info.reset();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    if (this.watchLeft > 0 && this.composer) this.blackWatchdog();
  }

  /** Black-frame watchdog: some mobile GPU drivers output pure black with particular post-processing
   *  setups (multisampled float buffers, AO). Reading pixels back stalls the GPU, so this only runs a few
   *  times right after a post-processing chain is built (once a second for 5 s); if the whole frame is
   *  black three times in a row, the next suspect feature is switched off and remembered. */
  private blackWatchdog() {
    if (++this.watchFrame < 60 || this.contextLost) return;
    this.watchFrame = 0; this.watchLeft--;
    const gl = this.renderer.getContext();
    const w = this.subW, h = this.subH;
    // the WHOLE frame must be black (12 points over the screen, incl. the road and the car's area): a dark
    // night sky alone must never trigger it
    let sum = 0;
    for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 4; gx++) {
      gl.readPixels(Math.floor(w * (0.15 + gx * 0.233)), Math.floor(h * (0.15 + gy * 0.35)), 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
      for (let i = 0; i < 16; i += 4) sum += this.px[i] + this.px[i + 1] + this.px[i + 2];
    }
    if (sum > 0) { this.blackHits = 0; return; }
    if (++this.blackHits < 3) { this.watchLeft = Math.max(this.watchLeft, 3); return; }
    const s = settings();
    if (s.gpuSafe >= 3) return;
    console.warn('black frames detected: GPU safe level', s.gpuSafe + 1);
    updateSettings({ gpuSafe: s.gpuSafe + 1 });
    this.applySettings(settings());
  }
}
