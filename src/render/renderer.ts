// Renderer, lighting rig, post-processing and quality management.
import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, SMAAEffect, FXAAEffect, VignetteEffect, ToneMappingEffect, ToneMappingMode, Effect, BlendFunction,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { settings, Settings, updateSettings, QUALITY_PRESETS } from '../settings';
import { preset } from './presets';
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

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);
  readonly sun = new THREE.DirectionalLight(0xffffff, 2);
  readonly hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.4);
  private composer: EffectComposer | null = null;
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
  private basePixelRatio = 1;
  dynScale = 1;
  private frameAvg = 1 / 60;
  private adaptTimer = 0;

  /** Dynamic resolution: keep the frame time near the target by scaling the render resolution. */
  private adaptSteps = 0; get adaptiveSteps() { return this.adaptSteps; }
  private sessionTime = 0;
  /** Dynamic resolution, step-down only with long cooldowns: every resize reallocates the frame buffers
   *  (a visible black frame on some phones), so it must not oscillate. If the lowest scale is still too
   *  slow, post-processing and shadows are switched off once (and remembered). */
  adapt(dtReal: number) {
    if (!settings().adaptiveRes) return;
    this.sessionTime += dtReal;
    this.frameAvg += (Math.min(dtReal, 0.2) - this.frameAvg) * 0.03;
    this.adaptTimer += dtReal;
    if (this.sessionTime < 4 || this.adaptTimer < 4) return;
    this.adaptTimer = 0;
    const target = 1 / Math.min(60, settings().fpsCap);
    if (this.frameAvg < target * 1.35) return; // good enough (>~44 fps at a 60 cap)
    // Only DECIDE here. Resizing the drawing buffers mid-race shows black frames on Android, so the lower
    // resolution is applied at the next race start, behind the loading screen (resetAdaptive).
    if (this.pendingScale > 0.6) this.pendingScale = Math.max(0.6, this.pendingScale * 0.85);
    this.frameAvg = target; // re-measure
  }
  /** render scale chosen by the adaptive system for the next race (kept for the session) */
  private pendingScale = 1;

  /** race start (loading screen is up): apply the adaptive render scale decided during the last race */
  resetAdaptive() {
    this.adaptSteps = 0; this.sessionTime = 0; this.adaptTimer = 0;
    if (Math.abs(this.pendingScale - this.dynScale) > 0.01) {
      this.dynScale = this.pendingScale;
      this.renderer.setPixelRatio(this.basePixelRatio * this.dynScale);
      this.resize();
    }
  }

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
    this.canvas = this.renderer.domElement;
    container.appendChild(this.canvas);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.add(this.sun, this.sun.target, this.hemi);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    window.addEventListener('resize', () => this.resize());
    // GPU memory pressure on phones can lose the WebGL context (black screen). Recover by reloading.
    // On loss, step the graphics down one level first (remembered), so a reload does not hit the same limit
    // again and again (the "keeps going black" loop on Ultra).
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); this.contextLost = true;
      const s = settings(); const order = ['low', 'medium', 'high', 'ultra'] as const;
      const i = order.indexOf(s.quality);
      if (i > 0) updateSettings({ quality: order[i - 1], ...QUALITY_PRESETS[order[i - 1]], gpuSafe: Math.max(s.gpuSafe, 1) });
      setTimeout(() => location.reload(), 2500);
    });
    this.canvas.addEventListener('webglcontextrestored', () => location.reload());
    this.applySettings(settings());
  }

  applySettings(s: Settings) {
    // absolute pixel-ratio caps: phones have 2.5-3.5x displays that would cost 6-10x the pixels
    const P = preset(s.quality);
    const cap = P.pixelRatioCap;
    this.camera.far = P.drawDistance; this.camera.updateProjectionMatrix();
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, cap) * s.resolutionScale;
    this.dynScale = 1; this.pendingScale = 1;
    this.renderer.setPixelRatio(this.basePixelRatio);
    this.renderer.shadowMap.enabled = s.shadows;
    this.sun.castShadow = s.shadows;
    const sz = P.shadowMapSize;
    if (this.sun.shadow.mapSize.x !== sz) { this.sun.shadow.mapSize.set(sz, sz); this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
    const pool = P.lightPool;
    while (this.lightPool.length > pool) { const l = this.lightPool.pop()!; this.scene.remove(l); }
    while (this.lightPool.length < pool) { const l = new THREE.PointLight(0xffc080, 0, 30, 2); this.lightPool.push(l); this.scene.add(l); }
    this.buildComposer(s);
    this.resize();
    // materials need recompilation when shadow settings change
    this.scene.traverse((o: any) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: THREE.Material) => (m.needsUpdate = true)); });
  }

  private buildComposer(s: Settings) {
    this.composer?.dispose();
    this.composer = null; this.bloom = null; this.speedBlur = null; this.ao = null;
    if (!s.postFx || s.gpuSafe >= 3) {
      this.renderer.toneMapping = THREE.AgXToneMapping;
      return;
    }
    this.renderer.toneMapping = THREE.NoToneMapping;
    const P = preset(s.quality);
    const composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: P.aa === 'smaa+msaa' && s.gpuSafe < 1 ? Math.min(4, this.renderer.capabilities.maxSamples) : 0 });
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (s.ao && s.gpuSafe < 2) {
      try {
        const ao = new N8AOPostPass(this.scene, this.camera, 1, 1);
        ao.configuration.aoRadius = 1.6; ao.configuration.distanceFalloff = 0.6; ao.configuration.intensity = 2.2;
        ao.configuration.halfRes = true; ao.setQualityMode('Performance');
        composer.addPass(ao); this.ao = ao;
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
    composer.addPass(new EffectPass(this.camera, ...effects));
    // upscaling: sharpen when rendering below native resolution — its own pass AFTER anti-aliasing,
    // otherwise FXAA blurs the sharpened result again
    if (s.resolutionScale < 0.99 || P.pixelRatioCap < (window.devicePixelRatio || 1)) composer.addPass(new EffectPass(this.camera, new SharpenEffect()));
    this.composer = composer;
  }

  resize() {
    const w = this.canvas.parentElement!.clientWidth, h = this.canvas.parentElement!.clientHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.composer?.setSize(w, h);
  }

  async setTrack(track: Track | null) {
    if (this.track) { this.scene.remove(this.track.group); }
    this.track = track;
    this.activeLamps = track ? track.lamps.filter((l) => l.intensity > 0) : [];
    if (!track) return;
    this.scene.add(track.group);
    await this.setEnv(track.env);
  }

  async setEnv(env: TrackEnv) {
    this.env = env;
    const hdr = await loadHDR(env.hdri);
    const pm = this.pmrem.fromEquirectangular(hdr);
    this.envMap?.dispose();
    this.envMap = pm.texture;
    this.scene.environment = pm.texture;
    this.scene.environmentIntensity = env.hdriIntensity;
    if (env.background === 'hdri') { this.scene.background = hdr; this.scene.backgroundIntensity = env.time === 'night' ? env.hdriIntensity * 0.5 : env.hdriIntensity; this.scene.backgroundBlurriness = env.bgBlur; }
    else this.scene.background = new THREE.Color(env.bgColor);
    this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity);
    this.sun.color.set(env.sunColor); this.sun.intensity = env.sunIntensity;
    this.hemi.color.set(env.hemiSky); this.hemi.groundColor.set(env.hemiGround); this.hemi.intensity = env.hemiIntensity;
    this.renderer.toneMappingExposure = env.exposure;
    if (this.bloom) this.bloom.intensity = env.bloom;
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
  }

  /** Keep the shadow frustum tight around the focus point; move light pool to nearest lamps. */
  update(focus: THREE.Vector3, dt: number, speed: number) {
    const env = this.env;
    if (env) {
      const d = env.sunDir;
      this.sun.position.copy(focus).addScaledVector(d, 80);
      this.sun.target.position.copy(focus);
      const cam = this.sun.shadow.camera;
      const ext = preset(settings().quality).shadowExtent;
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

  private watchFrame = 0; private blackHits = 0; private readonly px = new Uint8Array(16);
  render() {
    // count the whole frame (shadow + scene + post passes) in renderer.info
    this.renderer.info.autoReset = false; this.renderer.info.reset();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.blackWatchdog();
  }

  /** Black-frame watchdog: some mobile GPU drivers output pure black with particular post-processing
   *  setups (multisampled float buffers, AO). Every ~2 s read three 2x2 pixel blocks of the final frame;
   *  if all are exactly black twice in a row, switch off the next suspect feature and remember it. */
  private blackWatchdog() {
    if (++this.watchFrame < 120 || this.contextLost) return;
    this.watchFrame = 0;
    const gl = this.renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    // the WHOLE frame must be black (12 points over the screen, incl. the road and the car's area): a dark
    // night sky alone must never trigger it (that caused buffer rebuilds = more black flashes)
    let sum = 0;
    for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 4; gx++) {
      gl.readPixels(Math.floor(w * (0.15 + gx * 0.233)), Math.floor(h * (0.15 + gy * 0.35)), 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
      for (let i = 0; i < 16; i += 4) sum += this.px[i] + this.px[i + 1] + this.px[i + 2];
    }
    if (sum > 0) { this.blackHits = 0; return; }
    if (++this.blackHits < 3) return;
    this.blackHits = 0;
    const s = settings();
    if (s.gpuSafe >= 3) return;
    console.warn('black frames detected: GPU safe level', s.gpuSafe + 1);
    updateSettings({ gpuSafe: s.gpuSafe + 1 });
    this.buildComposer(settings()); this.resize();
  }
}
