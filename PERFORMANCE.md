# KAZE — Performance Report

**Engine:** Three.js r170 (WebGL2) + TypeScript, Vite 5; Android via Capacitor 7 (system WebView).
There is no Unity/Unreal/Godot in this project, so Unity-specific items (Jobs/Burst, SRP Batcher, shader
variant stripping, Addressables) map to their WebGL equivalents below.

## How this was measured (read first)
- All numbers come from `tools/bench.cjs` driving the **real app** in headless Chromium with an emulated
  Pixel 7 landscape viewport (1x). The bot drives in real time (normal driving and heavy drifting with smoke).
- WebGL here is **SwiftShader (CPU rasteriser)**. Therefore:
  - **Real measurements:** JS CPU time per frame (physics / game logic / render submission), draw calls,
    triangles, GC events (V8 trace), JS heap, GL object counts, estimated texture VRAM, load times, freezes.
  - **Not phone numbers:** the "SwiftShader FPS" column is software-rasterised and only comparable before vs
    after. **No phone FPS is claimed anywhere in this report.** Real-device FPS still needs testing.
- Baseline = git tag `perf-baseline` (the v1.2 APK code). After = this commit. Same preset (MEDIUM), same scenarios.
- Repeatable: `node tools/bench.cjs out.json http://localhost:5173/ medium` then
  `node tools/perf-report.mjs perf/baseline-medium.json out.json`.

## Summary (MEDIUM, measured)
- **CPU per frame −16 % to −36 %** in every driving scenario; worst-case frames (p99) up to −63 %.
- **Physics −42 % to −60 %**, game logic −36 % to −73 % (behaviour unchanged: identical handling-test results).
- **Per-frame allocations 200 → ~107 KB** (allocation sampler); **shader-program re-evaluations 8 → 0 per frame**.
- **Triangles −34 % to −39 %** on the mountain courses; industrial main pass 221k → 122k after prop simplification
  (measured with `tools/frameprofile.cjs` after the benchmark run).
- **Texture VRAM −16 % to −39 %** (138→90 MB touge); **memory leak fixed**: GL textures alive after leaving all
  courses 207 → 37, JS heap 54 → 27 MB. Repeated load/exit cycles keep geometries/programs flat.
- **Boot −20 %** (only the selected car is loaded).
- **Regressions, stated plainly:** touge draw calls 145 → 225 (spatial splitting trades draws for culled
  triangles); car switching ~+9 % (cars now load on demand; next car is prefetched); GC events/s noisier on
  some runs; first-load freezes still 6–9 s **in SwiftShader** (now inside the loading screen, mostly JIT shader
  compilation which real GPU drivers do far faster — not verified on a device).

## Implemented optimizations
**CPU / scripts**
- Static world: whole track frozen after build (`matrixAutoUpdate=false`, `matrixWorldAutoUpdate=false` on the
  track root) — no per-frame matrix traversal of thousands of objects.
- Event-driven LOD (re-evaluated only after the camera moves > 3 m, only changed chunks touched).
- HUD writes DOM/SVG only when a displayed value changes (style recalculation is a real cost on WebView).
- Allocation-free light pool (k-nearest selection into typed arrays, pre-filtered lamp list).
- Gamepad polling without per-frame array allocation; camera rig temporaries hoisted.
- Paused game renders once; menus run at 30 fps; timestamp-based frame pacing (even cadence on 90/120 Hz).

**Physics** (feel preserved — `dev/feel.ts`, bots and 11 unit tests give identical results)
- One merged ground BVH with per-vertex surface ids: 1 raycast per wheel instead of one per ground surface.
- Chassis-to-ground corner rays skipped while all four wheels are planted and the car is upright
  (≈ 9× fewer raycasts per substep overall).
- Hot tyre-loop math inlined (no boxed doubles from non-inlined calls); V8 status verified: TurboFan-optimised.
- Microbenchmark: 2.1–2.3 µs per 240 Hz substep (Node, x86) → ≈ 0.1 ms/frame physics.

**Rendering**
- Fixed a per-frame shader-program re-evaluation: three.js draws transparent double-sided materials in two
  passes by flipping `material.side` (→ 2 program re-evaluations per material per frame). Car glass/lights and
  props now use `forceSinglePass`. Verified 0 re-evaluations on all courses (`tools/progcheck.cjs`).
- Dedicated depth materials for instanced shadow casters (avoids shared depth-material state flips).
- Spatial splitting of map-spanning meshes/instanced batches into cells for frustum culling (main + shadow
  pass); sub-meshes share vertex buffers; only batches with > 8k triangles are split.
- Prop simplification with meshoptimizer: lamps, poles, trees, rocks, crates, barrels, tyre stacks, cones.
- Tree LOD: chunked full meshes near the camera + one impostor draw per species with a vertex-shader distance cull.
- Shadows: tight car-following frustum with texel snapping; casters filtered per preset (car always casts).
- Smoke: pooled points (no per-particle draw calls), idle frames skip simulation and uploads; skid marks upload
  only the changed range (`addUpdateRange`) with static UVs.
- Bloom threshold 1.0 so only emissives bloom (fixes blocky smoke and saves bloom work on bright surfaces).
- Upscaling: CAS sharpening pass (the sharpening half of FSR 1) on High / Ultra when below native res; dynamic
  resolution is done by the runtime governor (below).

**Memory & loading**
- 512 px texture tier for LOW/MEDIUM (1.2 MB vs 3.9 MB on disk, ≈4× less VRAM per texture); roughness/AO maps
  only fetched when a material uses them; painted-marking canvases scale with the tier.
- Asset lifecycle: leaving a course releases its textures, HDR, props, render lists, impostor targets, PMREM
  environment, smoke/skid resources; cars use a 3-model LRU (shown, in use, next) with background prefetch.
- Loading is staged and yields between stages; shaders via `compileAsync`; textures uploaded time-sliced under
  the loading screen; a warm-up render compiles shadow/post programs before the first driving frame.

## Graphics tiers (`src/render/presets.ts`, rewritten in v1.24)
| | FAST (`perf`) | LOW | MEDIUM | HIGH | ULTRA |
|---|---|---|---|---|---|
| Pixel-ratio cap / render scale | 1.0 / 0.8 | 1.1 / 0.9 | 1.3 / 0.9 | 1.75 / 1.0 | 2.25 / 1.0 |
| World shading | no IBL, colour maps only | no IBL, colour maps only | IBL + normal maps | full PBR | full PBR |
| Shadows (filter / map / distance / casters) | none: blob under the cars | 1 tap / 1024 / 11 m / car | PCF / 1024 / 20 m / car+props | soft / 2048 / 32 m / car+props | soft / 4096 / 45 m / all |
| Post-processing | off (AgX on canvas) | off (AgX on canvas) | bloom, vignette, AgX | + motion blur, sharpen | + N8AO |
| Anti-aliasing | none | none | FXAA | SMAA | SMAA + 4x MSAA |
| Textures / anisotropy | 512 / 1x | 512 / 2x | 512 / 4x | 1024 / 8x | 1024 / 16x |
| Draw distance / terrain res | 420 m / 120 | 560 m / 140 | 900 m / 190 | 1500 m / 240 | 2600 m / 280 |
| Trees / full-mesh LOD radius | 0.35x / 26 m | 0.5x / 34 m | 0.8x / 50 m | 1x / 70 m | 1.2x / 95 m |
| Smoke pool / density | 140 / 0.4x | 200 / 0.55x | 360 / 0.85x | 520 / 1x | 720 / 1.2x |
| Real lamp lights / headlight beams / clearcoat | 1 / 1 / off | 2 / 1 / off | 3 / 2 / on | 5 / 2 / on | 6 / 2 / on |

On touch devices High / Ultra are capped to 1.75x pixels, 2048 shadow maps and no MSAA (mobile driver safety).

**Lite world shading (Fast / Low).** The world keeps its colour textures and direct sun / lamp lighting; the
environment map is not sampled for world pixels and normal / roughness / AO maps are dropped (`render/lite.ts`,
dropped maps are freed). The ambient term comes from a hemisphere light whose sky / ground colours are the
solid-angle-weighted average radiance of the HDR's upper / lower half times PI (the irradiance of a uniform
hemisphere), added to the course's own hemisphere light. Cars get the environment map on their own materials.

**Device detection** (`classifyGpu`, unit-tested): GPU family and generation, then one tier down for <= 3 GB RAM
or <= 4 cores. Unknown phone GPUs start on LOW; software rasterisers and entry-level Mali / Adreno on FAST.

## Runtime governor (`src/render/governor.ts`, v1.24)
Replaces the old adaptive resolution (which only decided a lower scale and applied it at the next race).
- **Measures** the real frame rate in 1.2 s windows (2 s settle after a start or a change; a single long frame
  is ignored). Target = frame cap, at most 60.
- **Ladder** (built from the features the settings enable): `100 % -> 87 % -> 76 % -> light post chain -> 66 %
  -> no shadow pass -> 58 % -> 50 %` render scale, with the smoke emission following.
- **Down:** two windows under 86 % of target = one rung; one window under 62 % = two rungs.
  **Up:** ten windows at target = probe one rung; a probe that falls back within 8 s marks that rung unreachable
  for the session. Unit tests cover: stable device, step-down to the first rung that holds, no oscillation over
  5 minutes, recovery, hitch rejection, 30 fps cap.
- **Applying a rung never hitches and never shows a black frame:**
  - resolution: the drawing buffer keeps its size; the scene is rendered into its bottom-left `scale` corner
    (viewport + scissor) and the canvas element is enlarged with CSS so that corner covers the screen. The
    compositor upscales. Only the post-processing targets are resized (not the canvas).
  - post: a one-pass chain (vignette + AgX) replaces bloom / AA / sharpen by toggling passes of one composer.
  - shadows: `shadowMap.autoUpdate = false` + shadow intensity 0; cars show their blob shadow.
  - `tools/govcheck.cjs` forces all 8 rungs: 0 black frames, first frame after a change 3-9 ms of CPU.
- **Baking:** at the next course load the rung is built for real (no composer -> direct rendering with material
  tone mapping; no shadow sampling) before the shader warm-up. The rung is stored per settings signature; an
  app start begins one rung better, so a device that was only hot gets its quality back.

### Measured: tiers before / after v1.24
`tools/tierbench.cjs`, dev harness, scripted driver, 915x412 CSS px at device pixel ratio 2, SwiftShader
(CPU rasteriser: fill-rate bound like a weak phone GPU, but **not phone numbers**; run-to-run noise about 8 %).

| Course | Tier | Before (fps) | After (fps) | Note |
|---|---|---|---|---|
| touge (day) | Fast | - | 11.8 | new tier; 2.6x the old Low |
| touge | Low | 4.5 | 5.5 (+22 %) | renders 53 % more pixels than the old Low |
| touge | Medium | 1.83 | 2.26 (+23 %) | |
| touge | High | 0.81 | 0.76 | unchanged (within noise) |
| night | Fast | - | 10.3 | |
| night | Low | 4.51 | 5.49 (+22 %) | |
| night | Medium | 1.65 | 1.97 (+19 %) | |
| industrial | Fast / Low / Medium | - | 14.3 / 7.8 / 2.7 | no "before" run |

Where Medium's time went (touge, one change at a time on the new Medium = 2.1-2.2 fps): hard instead of PCF
shadows 2.21, no post 2.37, no shadows 2.13, no IBL 2.04, **no normal / roughness / AO maps + cheap terrain
2.76**, normal maps only 2.41 (chosen for Medium). GL textures alive in a race on Low: 84 -> 55.

## Evaluated and not used
- **TAA / temporal upscaling:** needs motion vectors for every material (not available in this pipeline) and
  ghosts badly on smoke; FXAA/SMAA + CAS chosen instead.
- **SSR:** too expensive for mobile WebGL; reflections come from PMREM image-based lighting + clearcoat.
- **Volumetric fog:** exponential height-less fog chosen (cheap); volumetrics not justified on mobile.
- **KTX2/ASTC/ETC2 texture compression:** would cut VRAM a further ~4–6×; needs a Basis encoder in the build
  (not available offline here). Recommended next step (below).
- **Web Workers for physics:** physics is ≈ 0.1–0.2 ms/frame on a phone; the transfer/sync cost would exceed it.

## Remaining bottlenecks
1. **Render submission** (≈ 3.5–4 ms/frame here) dominates CPU: draw calls 130–250. Next: merge static props
   per material (BatchedMesh) and reduce small instanced batches.
2. **Texture VRAM** on the parking lot (183 MB est.), mostly the canvas-drawn decals/windows and car textures.
   KTX2 compression is the biggest remaining win.
3. **First-load shader compilation** (multi-second in SwiftShader) — measure on devices; consider a shader
   warm-up in the boot screen for all four courses' material set.
4. **GC**: ~100 KB/frame remains, mostly uniform uploads inside three.js (scales with draw calls).

## Android build recommendations
- Build release APK/AAB with a release keystore (`./gradlew bundleRelease`), not the debug build.
- Keep `android:hardwareAccelerated="true"` (set) and the landscape/immersive activity (set).
- Add `aaptOptions { noCompress 'glb', 'hdr', 'mp3', 'jpg', 'webp' }` so the WebView streams assets without
  inflating them.
- Profile on devices via `chrome://inspect` (enable `webContentsDebuggingEnabled` for debug builds) and the
  built-in overlay (Settings → Graphics → Performance overlay).
- Target the system WebView ≥ 110 (WebGL2, `KHR_parallel_shader_compile`); test on one Adreno 6xx, one Mali-G7x
  and one current flagship to calibrate the detection table.

## Tools added
`tools/bench.cjs` (benchmark), `tools/perf-report.mjs` (tables), `tools/alloc.cjs` (allocation sampler incl.
short-lived objects), `tools/frameprofile.cjs` (per-object draws/tris per pass), `tools/progcheck.cjs` (shader
program churn), `tools/leakcheck.cjs` + `tools/retainers.cjs` (leaks), `tools/loadprofile.cjs` (load stages and
long tasks), `tools/optstatus.cjs` (V8 optimisation status), `tools/perf/stepbench.ts` (physics microbenchmark),
in-game performance overlay.

## Measured tables (generated)
Environment: headless Chromium + SwiftShader (CPU WebGL), Pixel 7 landscape viewport @1x. Preset: medium.

### Per-scenario frame cost

| Scenario | Metric | Before | After |
|---|---|---|---|
| menu | CPU frame (avg) | 1.93 ms | 1.54 ms (-20% ✓) |
| menu | CPU frame (p99) | 5 ms | 4.7 ms (-6% ✓) |
| menu | draw calls (whole frame) | 79 | 76 (-4% ✓) |
| menu | triangles (whole frame) | 64916 | 63251 (-3%) |
| menu | GC events / s | 0 | 0 |
| menu | SwiftShader FPS (avg / 1% low) | 8.9 / 7.5 | 8.3 / 6.7 (NaN%) |
| carSelect | CPU frame (avg) | 1.87 ms | 1.22 ms (-35% ✓) |
| carSelect | CPU frame (p99) | 6.5 ms | 3.2 ms (-51% ✓) |
| carSelect | draw calls (whole frame) | 79 | 76 (-4% ✓) |
| carSelect | triangles (whole frame) | 64914 | 63248 (-3%) |
| carSelect | GC events / s | 1 | 1 (0%) |
| carSelect | SwiftShader FPS (avg / 1% low) | 9.3 / 6.7 | 9.8 / 8.6 (NaN%) |
| touge:drive | CPU frame (avg) | 7.59 ms | 5.86 ms (-23% ✓) |
| touge:drive | CPU frame (p99) | 17.2 ms | 9.9 ms (-42% ✓) |
| touge:drive | draw calls (whole frame) | 145 | 225 (+55% ✗) |
| touge:drive | triangles (whole frame) | 567885 | 348724 (-39% ✓) |
| touge:drive | GC events / s | 0.75 | 1.5 (+100% ✗) |
| touge:drive | SwiftShader FPS (avg / 1% low) | 1.8 / 1.7 | 2.2 / 2 (NaN%) |
| touge:drift | CPU frame (avg) | 6.76 ms | 5.21 ms (-23% ✓) |
| touge:drift | CPU frame (p99) | 19.2 ms | 7.2 ms (-63% ✓) |
| touge:drift | physics | 1.753 ms | 0.8 ms (-54% ✓) |
| touge:drift | game logic | 0.407 ms | 0.25 ms (-39% ✓) |
| touge:drift | render submit | 4.48 ms | 3.95 ms (-12% ✓) |
| touge:drift | draw calls (whole frame) | 145 | 225 (+55% ✗) |
| touge:drift | triangles (whole frame) | 572998 | 351398 (-39% ✓) |
| touge:drift | GC events / s | 4.5 | 8.63 (+92% ✗) |
| touge:drift | SwiftShader FPS (avg / 1% low) | 1.7 / 1.2 | 2.2 / 2 (NaN%) |
| night:drive | CPU frame (avg) | 6.06 ms | 4.5 ms (-26% ✓) |
| night:drive | CPU frame (p99) | 13.8 ms | 8.6 ms (-38% ✓) |
| night:drive | draw calls (whole frame) | 122 | 131 (+7% ✗) |
| night:drive | triangles (whole frame) | 519416 | 322168 (-38% ✓) |
| night:drive | GC events / s | 0 | 0.38 |
| night:drive | SwiftShader FPS (avg / 1% low) | 1.7 / 1.5 | 2.1 / 1.9 (NaN%) |
| night:drift | CPU frame (avg) | 5.09 ms | 4.28 ms (-16% ✓) |
| night:drift | CPU frame (p99) | 7.4 ms | 7.2 ms (-3%) |
| night:drift | draw calls (whole frame) | 126 | 138 (+10% ✗) |
| night:drift | triangles (whole frame) | 574156 | 380391 (-34% ✓) |
| night:drift | GC events / s | 0 | 1.88 |
| night:drift | SwiftShader FPS (avg / 1% low) | 1.7 / 1.5 | 1.9 / 1.8 (NaN%) |
| industrial:drive | CPU frame (avg) | 6.68 ms | 4.66 ms (-30% ✓) |
| industrial:drive | CPU frame (p99) | 13.8 ms | 6.5 ms (-53% ✓) |
| industrial:drive | physics | 1.4 ms | 0.775 ms (-45% ✓) |
| industrial:drive | game logic | 0.65 ms | 0.175 ms (-73% ✓) |
| industrial:drive | render submit | 4.475 ms | 3.55 ms (-21% ✓) |
| industrial:drive | draw calls (whole frame) | 220 | 218 (-1%) |
| industrial:drive | triangles (whole frame) | 673600 | 668094 (-1%) |
| industrial:drive | GC events / s | 4.5 | 5.63 (+25% ✗) |
| industrial:drive | SwiftShader FPS (avg / 1% low) | 1.4 / 1.3 | 1.3 / 1.2 (NaN%) |
| industrial:drift | CPU frame (avg) | 6.21 ms | 4 ms (-36% ✓) |
| industrial:drift | CPU frame (p99) | 9.3 ms | 5.6 ms (-40% ✓) |
| industrial:drift | draw calls (whole frame) | 210 | 205 (-2%) |
| industrial:drift | triangles (whole frame) | 673559 | 668048 (-1%) |
| industrial:drift | GC events / s | 0 | 2.25 |
| industrial:drift | SwiftShader FPS (avg / 1% low) | 1.4 / 1.4 | 1.4 / 1.2 (NaN%) |
| parking:drive | CPU frame (avg) | 6.18 ms | 4.95 ms (-20% ✓) |
| parking:drive | CPU frame (p99) | 10.8 ms | 10.7 ms (-1%) |
| parking:drive | physics | 1.208 ms | 0.7 ms (-42% ✓) |
| parking:drive | game logic | 0.346 ms | 0.22 ms (-36% ✓) |
| parking:drive | render submit | 4.477 ms | 3.64 ms (-19% ✓) |
| parking:drive | draw calls (whole frame) | 253 | 249 (-2%) |
| parking:drive | triangles (whole frame) | 299663 | 297804 (-1%) |
| parking:drive | GC events / s | 3 | 0 (-100% ✓) |
| parking:drive | SwiftShader FPS (avg / 1% low) | 1.6 / 1.5 | 1.6 / 1.4 (NaN%) |
| parking:drift | CPU frame (avg) | 5.59 ms | 4.66 ms (-17% ✓) |
| parking:drift | CPU frame (p99) | 7.3 ms | 9.2 ms (+26% ✗) |
| parking:drift | physics | 1.257 ms | 0.5 ms (-60% ✓) |
| parking:drift | game logic | 0.229 ms | 0.125 ms (-45% ✓) |
| parking:drift | render submit | 3.993 ms | 5.075 ms (+27% ✗) |
| parking:drift | draw calls (whole frame) | 244 | 240 (-2%) |
| parking:drift | triangles (whole frame) | 297296 | 289624 (-3%) |
| parking:drift | GC events / s | 2.63 | 1.5 (-43% ✓) |
| parking:drift | SwiftShader FPS (avg / 1% low) | 1.6 / 1.5 | 1.7 / 1.4 (NaN%) |

### Loading & memory

| Item | Before | After |
|---|---|---|
| Boot to menu | 3396 ms | 2720 ms (-20% ✓) |
| Car switch (avg of 5) | 4310 ms | 4689 ms (+9% ✗) |
| Menu JS heap | 18.7 MB | 17.4 MB (-7% ✓) |
| Menu GL textures | 33 | 16 (-52% ✓) |
| touge: load time | 13073 ms | 10232 ms (-22% ✓) |
| touge: longest main-thread freeze while loading | 9771 ms | 8704 ms (-11% ✓) |
| touge: texture memory (est. VRAM) | 138 MB | 90 MB (-35% ✓) |
| touge: JS heap in-game | 54.2 MB | 56.8 MB (+5% ✗) |
| touge: GL geometries | 210 | 165 (-21% ✓) |
| night: load time | 9977 ms | 9079 ms (-9% ✓) |
| night: longest main-thread freeze while loading | 7217 ms | 6145 ms (-15% ✓) |
| night: texture memory (est. VRAM) | 154 MB | 94 MB (-39% ✓) |
| night: JS heap in-game | 56.7 MB | 42.1 MB (-26% ✓) |
| night: GL geometries | 194 | 137 (-29% ✓) |
| industrial: load time | 11538 ms | 11036 ms (-4% ✓) |
| industrial: longest main-thread freeze while loading | 8899 ms | 8100 ms (-9% ✓) |
| industrial: texture memory (est. VRAM) | 155 MB | 99 MB (-36% ✓) |
| industrial: JS heap in-game | 49.2 MB | 26.8 MB (-46% ✓) |
| industrial: GL geometries | 201 | 164 (-18% ✓) |
| parking: load time | 12553 ms | 11553 ms (-8% ✓) |
| parking: longest main-thread freeze while loading | 9619 ms | 8747 ms (-9% ✓) |
| parking: texture memory (est. VRAM) | 219 MB | 183 MB (-16% ✓) |
| parking: JS heap in-game | 55 MB | 28.5 MB (-48% ✓) |
| parking: GL geometries | 213 | 143 (-33% ✓) |
| After leaving all courses: JS heap | 54.1 MB | 26.7 MB (-51% ✓) |
| After leaving all courses: GL textures (leak check) | 207 | 37 (-82% ✓) |
| After leaving all courses: GL geometries (leak check) | 174 | 71 (-59% ✓) |

### Preset LOW (after)

| Scenario | CPU frame avg | draw calls | triangles | texture MB | SwiftShader FPS |
|---|---|---|---|---|---|
| menu | 1.2 ms | 76 | 63250 | 20 | 9.6 |
| carSelect | 1.08 ms | 76 | 63248 | 20 | 9.2 |
| touge:drive | 5.08 ms | 193 | 240633 | 90 | 3.2 |
| touge:drift | 5.44 ms | 187 | 247114 | 90 | 3.3 |
| night:drive | 4.2 ms | 121 | 205495 | 94 | 3 |
| night:drift | 3.52 ms | 121 | 207850 | 94 | 2.7 |
| industrial:drive | 6.03 ms | 203 | 480090 | 99 | 1.5 |
| industrial:drift | 5.01 ms | 192 | 480068 | 99 | 1.7 |
| parking:drive | 4.24 ms | 245 | 282957 | 183 | 1.8 |
| parking:drift | 4.82 ms | 233 | 265321 | 183 | 2 |

### Preset ULTRA (after)

| Scenario | CPU frame avg | draw calls | triangles | texture MB | SwiftShader FPS |
|---|---|---|---|---|---|
| menu | 1.57 ms | 76 | 63250 | 20 | 9.8 |
| carSelect | 1.28 ms | 76 | 63248 | 20 | 9.4 |
| touge:drive | 9.62 ms | 301 | 812900 | 138 | 0.5 |
| touge:drift | 8.3 ms | 302 | 821552 | 138 | 0.5 |
| night:drive | 6.18 ms | 196 | 1181247 | 142 | 0.4 |
| night:drift | 7.13 ms | 196 | 1180363 | 142 | 0.4 |
| industrial:drive | 6.89 ms | 223 | 670932 | 155 | 0.8 |
| industrial:drift | 4.87 ms | 221 | 670929 | 155 | 0.8 |
| parking:drive | 5.73 ms | 254 | 305310 | 219 | 1.1 |
| parking:drift | 6.7 ms | 245 | 302160 | 219 | 1.1 |

