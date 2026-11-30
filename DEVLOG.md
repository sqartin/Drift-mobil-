# KAZE — 峠 Drift · Development Log

## Phase 1 — Research & project inspection
- Repository was empty (no engine, no assets). The container has no Unity/Godot editor or mobile SDKs, so
  a native build could not be produced *or tested* here. Chose **Three.js + TypeScript + Vite** as an
  installable **PWA**: runs on any modern phone browser, can be verified in a headless phone-emulated
  Chromium, and can be wrapped later with Capacitor for store builds.
- DRIFT86 reference points used: touge/port/parking-lot locations, chase camera that swings to show drift
  angle, welded-diff RWD cars that ride the limiter mid-drift, minimal HUD, near-wall bonus scoring.

## Phase 2 — Assets (all legally licensed, see CREDITS.md)
- Cars: five CC-BY 4.0 Sketchfab models (S15, R34, AE86, FD3S, JZA80), downloaded through the Sketchfab API.
  A first Supra candidate turned out to be built from hundreds of 12-tri boxes and was replaced.
- `tools/build-cars.mjs` pipeline: bakes transforms, orients (+Y up, +Z forward), scales to real length,
  finds the four wheels by connected-component analysis and splits them into hub-pivoted nodes, tags
  paint/glass/head/tail/tyre materials, splits the Supra's single atlas into paint/glass/opaque by
  texel colour, recompresses textures to WebP. Verified with per-material contact sheets.
- Environment: Poly Haven CC0 HDRIs/PBR textures/props + CC-BY Sketchfab Japanese props (vending machines,
  torii, stone lanterns, houses, utility pole, signs, trees). Heavy props simplified with meshoptimizer.
- Audio: CC0/CC-BY recordings for tyres, shifts, handbrake, impacts, ambience, UI. No licensable
  multi-RPM engine recordings exist, so engines are **synthesised** in an AudioWorklet (firing pulses,
  exhaust waveguide, per-car profiles for I4 / I6 / rotary, turbo whistle, BOV, decel pops, limiter).

## Phase 3 — Vehicle physics (`src/sim`)
- 6-DOF rigid body at 240 Hz fixed step, raycast suspension with bump stops and anti-roll bars.
- Pacejka-style magic-formula tyres with combined slip (friction ellipse), load sensitivity, separate
  front/rear grip and slide ratios, relaxation-length transient slip (stable at standstill).
- Welded rear differential, engine torque curves, turbo spool/boost, rev limiter, gearbox with shift time,
  auto/manual shifting, auto launch clutch that holds launch rpm, handbrake (clutch-in), clutch kick.
- Ackermann steering, aero drag/downforce, body-vs-wall impulses, rollover recovery.
- Unit tests (`npm test`): rest/ride height, 0-100 per car (6.7–9.3 s), braking distance, grip cornering,
  handbrake-initiated sustained drift (~21° average), reverse.
- Bugs found & fixed: double-counted static sag; first-frame damper spike; upshifting on pure wheelspin;
  boost dumping on shifts; clutch bogging below boost; creep at idle; reverse braking the front wheels.

## Phase 4 — Environments (`src/world`)
- Spline road builder: shader lane markings (Japanese orange centre line, worn paint, tyre-polished
  tracks), gravel shoulders, white W-beam guardrails with posts and amber reflectors, concrete
  retaining walls chosen automatically on cut slopes, one-sided wall collision (no tunnelling).
- Terrain heightfield shaped around the road, slope-blended grass/rock shader; BVH ground raycasts.
- Kuroyama Pass (day, 2.4 km, hairpin ladder) and Hakuro Night Run (1.3 km, lamp-lit) built from a
  turtle layout + loop-closure solver; Wangan Port Yard (dusk) and Daikoku Night Lot (night).
- Japanese details: curve mirrors, blue chevron delineators, utility poles with sagging wires,
  vending machines, torii and stone lanterns at the rest stop, 止まれ road text, konbini storefront,
  izakaya neon, lit-window skyline.

## Phase 5 — Controls & cameras
- Touch: rotatable steering wheel / buttons / tilt; analog pedals (press height = pedal travel);
  e-brake; shift paddles in manual mode; left-handed swap, opacity, size, sensitivity,
  countersteer assist, launch traction assist. Keyboard and gamepad supported.
- Cameras: chase (swings with the slide), close chase, hood, cockpit; FOV and shake react to speed/impacts.

## Phase 6 — VFX, audio, menus
- Pooled smoke particles (soft billboards, fade near camera), ring-buffer skid marks, light-pool system
  (a few real point lights follow the nearest street lamps), car head/tail lights and spot lights.
- Post: bloom, AgX tone mapping, SMAA, vignette, optional speed blur and N8AO; quality presets.
- Menus: main menu over a 3D showroom, map select, car select with stats and engine rev preview,
  garage (paint incl. custom colour, rim finishes, specs), settings (controls/graphics/audio/gameplay/credits),
  pause, results with persistent best scores.

## Phase 7 — Optimisation & testing
- Props instanced (one draw call per sub-mesh), tree LOD: chunked near meshes + single impostor
  InstancedMesh per species with vertex-shader distance cull. Draw calls ≈ 100–160 incl. shadows;
  ≈ 170k–630k triangles depending on map (Medium).
- `tools/e2e.cjs` drives the production build in an emulated Pixel 7 (landscape, touch): boot → menu →
  car select → garage → settings → map select → drive (touch gas) → pause → results, on all four maps,
  0 console errors.

## Playtest round 1 (player report: "car keeps leaving the road, barely accelerates")
Built an automated play-tester (`dev/bot.ts`, `tools/bot.cjs`) that drives every map through the real
touch-input path like a mobile player (gas held, steering at a look-ahead point; smooth and twitchy styles),
plus a straight-line acceleration rig (`dev/accel.ts`). Baseline: 4 m covered in 60 s on Kuroyama, ~90 %
off-road on the night map, slow motion below 20 FPS. Root causes and fixes:
- **Guardrail/wall collision was inverted** along every road edge: touching the edge pushed the car *out*
  behind the rail. Fixed orientation (and documented the convention in `Track.addWall`).
- **Start line on a 12 % uphill** + launch assist cutting throttle to 35 % → clutch lock/bog cycle. Start is
  now the flattest straight; launch control in the drivetrain slips the clutch at launch rpm and passes only
  the torque the tyres can use; the game-side traction assist is gentle and only after the clutch locks.
- **Slow motion at low FPS** (frame dt clamped to 50 ms): now up to 100 ms simulated per frame.
- **Mobile render cost**: phones were auto-picking High and rendering at 2-3x pixel ratio. Absolute pixel-ratio
  caps per preset, phones never auto-pick High, and adaptive resolution lowers render scale when FPS drops.
- **Steering**: slip-relative grip limiter (front tyres kept within usable slip of the travel direction) —
  no spins from small finger movements, countersteer/drift angle still available. Wheel range 150° → 120°.
- **Pedals**: full gas anywhere on the pedal (analog pedals now optional).
- **Recovery**: RESET button in the HUD, auto-recover when stuck (gas held, not moving 3 s) or off the road.
- **Rollover** after wall hits: wall impulses only yaw the car; mild anti-tip aid; unit test added.
- **Punchier cars**: semi-slick longitudinal grip, +10 % torque, faster turbo spool.
  0-100 km/h: S15 7.1→5.5 s, FD 6.7→5.4 s, R34 7.3→5.7 s, JZA80 7.0→6.2 s, AE86 8.7→7.5 s.
After: 1.1–2.0 km per 90–120 s bot run on both mountain maps, 0 % off-road, 0 spins, all 11 physics tests pass.

## Playtest round 2 (player report: "black drops all the time; car slides like crazy, make it simpler")
- **Black flashes / drops**: the adaptive resolution stepped up and down every 1.5 s; each step reallocates
  the frame buffers (a black frame on some phones). Now step-down only, 4 s cooldown, max 3 steps, then a
  one-time fallback to no post-processing/shadows (remembered). SMAA only on High. WebGL context loss
  (GPU memory pressure) now reloads instead of staying black.
- **Arcade driving mode (default)**: grippier rear tyres, traction control and yaw damping while gripping;
  the E-BRAKE opens a drift window where the rear switches to drift behaviour and a drift-hold assist
  keeps ~20-35°; stability control catches over-rotation; forgiving barriers (glancing hits slide along);
  braking assist that slows for tight corners from the road curvature ahead. "Sim" keeps raw physics.
- Measured with `dev/feel.ts` (full-lock flick at 80 km/h through the touch path): peak slide 13-21° (sim)
  → 5-9° (arcade), car settles straight; deliberate handbrake drift holds ~20° average without spinning.

## Performance pass (see PERFORMANCE.md)
Measured audit + optimization of CPU, physics, rendering, memory and loading with new profiling tools;
4 graphics presets (LOW–ULTRA) with GPU detection; leak fixed; before/after tables in PERFORMANCE.md.

## Playtest round 3 (player: "controls still too hard, add something like aim assist")
- Steering aid (default **Auto**): follows the road centre line with a speed-dependent look-ahead, always in the
  course direction; gas is automatic; the E-BRAKE becomes a DRIFT button (arcade drift assist holds the angle,
  the aid countersteers). **Assist** helps only while the player lets go; **Off** = manual.
- Racing line "aim": animated chevron ribbon ~90 m ahead, green / yellow / red by whether the current speed
  suits the upcoming corners (same corner-speed model as the braking assist).
- Measured with the bot doing nothing at all (no steering, no gas): 1.5-2.0 km per 90 s on both mountain
  courses, 0 % off-road, no spins, no resets; E-BRAKE-only drifting scores combos.

## Playtest round 4 (player: "remove the assist, it's bad; give the car much more grip, it slides too much")
- Removed the road-following steering aid / auto-gas entirely. Guide line kept as an option, off by default.
- Root cause of "slides a lot" measured with `dev/feel.ts?fullgas`: holding full gas through a corner, the turbo
  cars spun the rear tyres and slid 16-18° with only 0.3-0.5 g of lateral grip.
- Arcade grip: front ×1.25, rear ×1.40, sliding tyres keep more grip; traction control holds rear slip near the
  grip peak; stability control cuts power when the rear steps out (> ~3.5°); stability window 0.22 → 0.12 rad.
  The E-BRAKE drift window still drops the rear to normal grip, so drifting on demand works (≈19° held).
- After: full-gas cornering 1.33-1.36 g with 3-4° slide; normal cornering 1.15 → 1.39 g; flick peak slide 4-6°.

## Known limitations / next steps
- **Real-device FPS not yet measured**: the container renders with SwiftShader (CPU), so frame rates here
  are meaningless. Test on target phones and tune the presets (render scale and tree density are the
  biggest levers).
- Engine sound has been verified objectively (pitch tracks rpm within 1 FFT bin, no clipping, CPU cheap)
  but **not by ear**; timbre constants in `src/audio/engine-worklet.js` → `setProfile()` need a listening pass.
- iOS: the hardware silent switch mutes Web Audio by default.
- Trademarks: car names are real model names used descriptively; for a commercial release rename the cars
  or license the marks (the CC-BY licences cover only the 3D models).
- Tandem: scoring exposes `proximityTargets` for a future AI leader/ghost car; no AI driver yet.
- The S15's optional "original livery" texture contains real sponsor logos; it is off by default.
