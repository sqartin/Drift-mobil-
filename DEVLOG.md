# KAZE — 峠 Drift · Development Log

## Promo video (Reels / Shorts / TikTok)

- `tools/reel-capture.cjs`: vertical 9:16 gameplay clips. The page's clock (performance.now + requestAnimationFrame) is taken over once the run starts, so every frame advances the game by exactly 1/30 s however slow the software renderer is: smooth footage from a headless browser. A small driver follows the road on full throttle and pulls the handbrake into tight corners. Menus can be filmed in landscape with their real UI.
- `tools/reel-cards.cjs`: text cards in the game's look (hook, scene captions, logo, end card with a Play button), TR and EN.
- `tools/reel-edit.py`: an 18.5 s cut on the game's own "Phonk Slide" track (130 BPM): two bars of the drift under the hook, the second drop on the cut, one bar per scene (Kuroyama drift, night run, gravel rally, race, tandem, garage), two bars of end card. Captions sit at the top, clear of the Reels UI.
- Four reels, each in TR and EN, described in `tools/reels.json` (music, start bar, scenes, in-points, text): `main`, `cockpit` (square cockpit/hood clips framed in the vertical video, so the A-pillar does not fill a narrow portrait view), `night` (Midnight Wangan) and `cars` (Touge Rush, the five cars). `tools/render-music.ts` renders the tracks to WAV.
- The capture driver also handles open areas (car park, port yard): a straight run-up, a handbrake pull, then the slide is held in a wide circle; `probe` mode prints speed and angle at low quality to tune it in seconds.
- Seven more reels, Turkish only, each on a different idea: `yollar` (the eight maps, one bar each), `kameralar` (the same corner from five cameras: the capture is deterministic, so the same warm-up gives the same drift), `agir-cekim` (4x slow motion on the koto track: the `slow` option divides the step per frame), `ralli` (gravel), `yaris` (race and drift battle against the AI), `garaj` (paint, rims, upgrades, car change) and `tek-cekim` (one 14 s run without a cut, captions over it).
- Capture options added for these: `slow` (slow-motion factor), `actions` (`[frame, js]` pairs, used to tap through the garage), `playMode`, `settings`. A menu clip checks that the screen asked for is really up before filming (the start-up flow could put the main menu back on a slow machine).
- Edit: bars may be fractional; a reel may set `closeup: [x, y, w, h]`, which puts a cut-out of a landscape menu clip (the car on the turntable) under the full screen so the garage reel fills the vertical frame; a limiter after loudnorm keeps peaks at -1.5 dB.
- Output (not in git): `release/reel/KAZE-Drift-reel-<reel>-{tr,en}.mp4`, 1080x1920, H.264 + AAC, loudness -14 LUFS.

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

## Vehicle physics rework (v1.6)
Audit of `src/sim/vehicle.ts` against a new **physics test track** (`src/sim/scenarios.ts`: 10 scenarios per
car, headless, through the real touch-input pipeline; `npx tsx tools/physics-report.ts [assists|raw|both]`,
results in `perf/physics-baseline.txt` → `perf/physics-after.txt`). Root causes found:
- **Arcade layer fighting the physics**: grip multipliers that switched with a "drift window" (rear ×1.4 →
  ×1.02), yaw-rate injection toward a target angle, yaw damping, ESC throttle cuts. Raw physics underneath
  spun in a steady 110 km/h corner (all 5 cars), so the aids were hiding it.
- **Front/rear grip imbalance**: front μ 1.24–1.27 vs rear 1.05–1.10 → the rear always saturated first.
- **Welded rear axle** (one wheel speed for both sides) and an incoherent tyre model (×1.22 applied after the
  friction-circle normalisation, one curve shape for both directions).
- **Bumps launched the car** (25–34 % airborne, 31–46° pitch, up to 173° heading change on a 6 cm road): the
  chassis-ground contact applied 5 % of the car's momentum per step as "friction" with no Coulomb limit; the
  damper used a finite difference of the ray length (spike on first contact).
- **Gearbox downshifted on locked wheels** under the handbrake; a slow turbo car at low rpm could not
  re-spin the rear after a handbrake entry.

What changed:
- **Tyres**: magic formula on combined, peak-normalised slip with a true friction ellipse (μx = 1.06–1.10 μy),
  separate lateral/longitudinal shapes, load sensitivity on μ, load-dependent peak slip angle. Grip roughly
  balanced front/rear per car (rear ≥ front on the heavy cars → stable at the limit).
- **Differential**: independent rear wheels, clutch-pack LSD (preload + power/coast ramp, static/kinetic),
  engine inertia reflected through the gearbox; per-car diffs (AE86 mild 1.5-way … JZA80 tight 2-way).
- **Suspension**: compression speed from the mount velocity into the surface, two-stage digressive damper
  (rebound 1.4–1.6× bump), progressive bump stop; chassis-ground contact is a proper impulse with μ 0.3.
- **No body forces from aids**: the stability yaw injection, grip switching and drift-hold torque are gone.
  Driver aids now act only through the controls, like a real car's electronics: TCS (rear slip near the tyre
  peak), ABS (per wheel), stability control (brakes the outer front wheel + trims power), and in drift mode
  (E-BRAKE) a governor that modulates **wheelspin** from the slide angle and its rate. Tyre physics are
  identical with aids on or off.
- **Steering**: speed-sensitive range (full input = the lock the front tyres can use at that speed), rack speed
  slows with speed; in a slide the wheels are referenced to the front axle's travel direction plus the front
  tyres' working slip toward the corner, so neutral input holds a drift, steering away straightens it and
  over-rotation adds countersteer. Slides are detected from the rear-axle slip (no false triggers from the
  geometric slip angle of tight low-speed turns).
- Gearbox: no shifts with the handbrake pulled, kickdown on full pedal below the power band. Brake bias per car
  so the fronts lock first. Game-level corner-speed model now uses the measured ~1 g of grip.

Measured (assists on = default, `perf/physics-after.txt`): 0 spins in all scenarios; steady 110 km/h corner
1.7–2.2° slip; full swipe at 80 km/h with gas held peaks at 5–13° and settles in 0.4–1.0 s; braking from
100 km/h 36–39 m, straight; E-BRAKE drift held at 30–34° mean (σ 3–6°) with the gas held and a little steering,
grip back ~1 s after lifting; bumps: 0 % airborne, < 2° pitch, < 3° heading change. Raw physics (aids off, a
skilled analog driver): no spin in the high-speed corner (was: all 5 spun), handbrake drifts held at ~31° on
4 cars (the 160 Nm AE86 is a momentum car and only stays straight). Feel rig with the real car geometry:
cornering 0.94–0.99 g at 0° slip, full-gas corner 3–4° slip, drift held 23–29°. Track bots: S15 on Kuroyama
2.36 km / 90 s with 35 wall contacts and no reset (v1.5: 1.32 km, 102 contacts, 1 reset). The arcade grip
multipliers are gone, so the peak lateral grip is now a realistic ~1 g (v1.5 faked 1.4 g) and 0–100 km/h is
6.0–7.8 s with aids (5.6–7.4 s without). `src/sim/handling.test.ts` turns the acceptance criteria into tests (21 tests pass). Physics step
cost unchanged (2.3 µs/step).

## Playtest round 5 (player: "still slides like it's on oil - make it normal car physics, like DRIFT86")
- The v1.6 tyres were road tyres: ~1 g peak, a soft slip curve (peak at 7-8 deg) and long relaxation lengths,
  so the car felt floaty. Now crisp performance tyres (still the same tyre model): μ 1.38-1.43 front /
  1.48-1.55 rear (rear grippier = stable at the limit), peak slip 4.6-5.8 deg, 90 % of grip kept when sliding,
  relaxation 0.15 / 0.2 m. Steering range and the braking assist's corner speed follow the new grip.
- To still drift with grippy rears, the drift aid uses the real technique: a **clutch kick** (dip the clutch,
  revs flare, drop it). The clutch model now slips through friction when it is let out instead of snapping the
  engine to wheel speed. The drift governor uses the actual rate of change of the slide angle (it used yaw
  rate, which in a steady drift is the car's turning, and so cut power for no reason). No kickdown mid-slide.
- Glancing wall hits yaw the car less in assisted mode.
- Measured: steady cornering 1.13-1.18 g at 1-2 deg slip, full-gas cornering 1.16-1.31 g at 1-3 deg slip
  (real car geometry, feel rig); full input at 100 km/h + trail braking 1.2-1.56 g, rear slip <= 5.5 deg,
  no wheel lift; full swipe at 80 km/h with gas held peaks at 2-7 deg; 0-100 km/h 4.8-7.4 s; E-BRAKE drifts held
  at 22-31 deg on all five cars with no spins (`perf/physics-after.txt`, 21 tests pass).

## Playtest round 6 (player: cameras bad, steering wheel in the interior view, mini map, Ultra keeps going black, more cars)
- **Cameras**: chase 5.0 m back / 1.6 m up (was 6.2 / 2.05) aiming 3 m ahead over the roof, so the car sits
  in the lower third; it shows 40 % of the drift angle instead of 55 %; speed FOV +9 deg max (was +16), less
  speed shake. Close cam 3.7 / 1.25 m. Hood cam moved forward onto the bonnet (thin strip of hood).
- **Cockpit**: the car models are merged meshes without a usable interior, so the in-car view now has its own
  kit at the driver's eye (right-hand drive): a 350 mm deep-dish steering wheel that turns with the steering
  (7.5:1), dashboard, binnacle and live tachometer/speedometer needles (`src/game/cockpit.ts`).
- **Mini map** (`src/ui/minimap.ts`): heading-up, centred on the car, 150 m range, top-right. The road ribbon
  (touge maps) or barriers/containers (open maps) are pre-rendered once; the HUD blits it at 20 Hz.
- **Ultra black frames**: (1) the adaptive-resolution resize ran right after the frame had rendered, which
  clears the canvas, so every adjustment showed a black frame - now it runs before rendering; (2) on phones
  High/Ultra drop the settings that exhaust mobile GPU memory or break on mobile drivers (MSAA on half-float
  buffers, 4K shadow maps, > 1.75x pixel ratio); (3) a lost WebGL context now steps quality down one level
  before reloading (no reload loop); (4) a watchdog samples the frame every ~2 s and, if it is pure black twice,
  turns off MSAA → AO → post-processing in that order and remembers it.
- **New cars** (Sketchfab, CC-BY 4.0, see CREDITS.md): Silvia S13, 180SX widebody drift build, RX-7 FC3S,
  350Z (V6 NA). Same pipeline (oriented, scaled, wheels split, materials tagged), own specs (engine, gearing,
  LSD, suspension, tyres); all pass the handling acceptance tests (33 tests).

## Online mode, 2 players (v1.9)
- **Architecture**: peer-to-peer WebRTC data channels (PeerJS, MIT). The public PeerJS broker is only used to
  find each other by room code (`kaze-drift-v1-XXXXXX`); game data goes phone to phone. No server or account
  needed. Two channels: reliable/ordered for control (hello with name + car + paint, start course, leave, ping)
  and unreliable/unordered for car snapshots at 20 Hz (late data is dropped, not retransmitted).
- **Authority**: each phone simulates its own car (no input lag) and sends a snapshot (pose, velocity, steer,
  wheel speeds, per-wheel smoke, lights, score/combo). The friend's car is drawn 110 ms behind the newest data
  and interpolated (slerp for rotation); it extrapolates up to 300 ms when packets are late. Clock offset is
  estimated from the least-delayed packet.
- **Cars touch**: `Vehicle.collideCar` treats the friend's car as an oriented box moving on its own;
  each phone resolves its own car (impulse, Coulomb friction, yaw-only kick).
- **Tandem**: drifting within ~6 m of the friend multiplies points (same rule as the near-wall bonus).
  HUD shows the friend's name, score, live combo, distance and ping; mini map shows a blue dot.
- **Flow**: Main menu → Online · 2P → Create room (6-letter code, share button) / Join with code → host
  chooses the course → both load it (guest 10 m behind). Friend leaving: their car disappears, the room stays
  open with the same code; rejoining works mid-run. Results → back returns to the room.
- **Tested** with a local broker (`tools/peer-server.cjs`) and two emulated phones (`tools/online-e2e.cjs`):
  create/join, names and cars exchanged, both on the same course, each sees the other (0.3 m from the true
  position on the test machine), leave/room-stays-open; car-contact unit test. Not testable here: real mobile
  networks. Without a TURN relay, some mobile-data (CGNAT) connections cannot go direct - same Wi-Fi or one
  phone's hotspot always works.

## Playtest round 7 (player: cones don't move; free camera; camera too low downhill) - v1.10
- **Cones**: they were instanced decoration with no collision at all. Now `src/world/cones.ts`: 3 kg bodies hit by
  the car's body box (local car and the online friend's car): thrown with the contact-point velocity + bounce,
  lift and tumble, bounce/slide with ground friction, settle lying on the side (or stand back up after a nudge),
  sleep when still (zero cost). Light thump for our car (camera/vibration/impact sound, 0.4 % speed loss).
  Reset on restart. Test (`tools/conetest.cjs`): hit at 50 km/h → cones fly 0.4-0.7 m, land lying, none
  below ground, restart puts them back.
- **Camera follows the slope**: the chase offset is built in the (smoothed) slope frame, so on a downhill the
  camera rises with the road behind instead of staying at car height; it looks down the hill; never below the
  ground behind (terrain raycast, 0.9 m clearance). 16 % downhill on Kuroyama: camera 1.7 → 2.5 m above the car,
  road ahead visible (`tools/slopecam.cjs`).
- **Look around**: drag a finger (or mouse) on the open screen to orbit the chase camera / turn the head in
  hood and cockpit views; it swings back behind the car 1.5 s after letting go.

## Playtest round 8 (player: road edges are sunken, cars get stuck - make it flat asphalt) - v1.11
- Cause, measured with `tools/edgeprofile.cjs` (ground sampled every 10 cm from the centre line to the guardrail
  at 60 places per course): the road crown dropped 6 cm at the edges, the gravel shoulder sat 6-14 cm lower and
  sloped away, and the terrain between shoulder and barrier was carved 40 cm below the road; on cut slopes the
  coarse terrain triangles also rose through the shoulder. Worst dip in the drivable band: 111 cm (Kuroyama),
  86 cm (Hakuro); worst step 98 / 74 cm.
- Fix: road flat across its width (banking only), paved asphalt shoulders flush with the road running on under
  the guardrail, terrain kept just below that band (and every terrain vertex whose cell can reach it clamped).
- After: worst dip 1.5 / 1.4 cm, worst step 0.4 / 0.7 cm. Bots: Kuroyama 2.53 → 2.54 km, 55 → 50 wall contacts;
  Hakuro 1.94 → 2.13 km, 95 → 63 wall contacts.

## Camera system redesign (v1.12)
Causes of the poor camera, found in `src/game/cameraRig.ts`:
- The chase camera chased a world-space target with an exponential lag, so its distance grew with speed
  (5 m at rest, 6.6 m at speed, 3.6 m reversing) and snapped closer when braking.
- The look target was smoothed at a different rate from the position (drift / jitter between them); the drift
  swing followed the velocity direction through a first-order filter with no rate limit; hard speed thresholds
  made the target jump; collision push-outs of the car shook the camera; mode switches teleported (`reset()`);
  only the ground was checked (no walls); the result depended on frame rate (1.24 m between 30 and 60 fps).

New system:
- Every smoothed value is an exact critically damped spring (frame-rate independent, no overshoot).
- Chase cameras live in a car-relative frame (pivot = car, offset = smoothed yaw / distance / height / road
  slope). Yaw follows the nose plus a fraction of the slip angle (shows the car side-on in a drift), with
  speed-dependent smoothing and a rate limit. The look target leads along the direction of travel. Distance
  breathes a little with speed and acceleration. Non-physical car jumps (wall push-out) are absorbed.
- Collision: one wall ray per frame against walls taller than the line of sight (guardrails ~1.15 m and
  posts don't count), terrain probes at the camera and mid-line, a lift when standing in a low wall, a
  2.6 m minimum distance (rises instead); pulled in fast, eased back out.
- Six modes: Chase (default), Close, Far, Hood, Cockpit (head moves subtly with g, eyes into the slide),
  Cinematic (slow low drone swing with a long lens, favours the outside of a drift, swaps away from walls).
  Mode switches blend over 0.6 s (0.35 s in/out of the car) from a pose that travels with the car.
- Dynamic FOV: +7 deg max with speed, +2.5 deg in a drift, eases back down faster (braking).
- Camera settings tab (saved): mode, distance, height, FOV, rotation follow, drift camera, smoothing,
  look-around sensitivity, shake; reset to defaults.
- Measured with `tools/camtest.cjs` (10 scenarios × 6 modes through the real game loop; `perf/camera-before.txt`
  → `perf/camera-after.txt`): 0 wall / ground / car clipping frames; no snaps except during the 6-mode cycling
  test; car centred in drifts (mean |x| 0.01-0.02 of the half-screen, was 0.03-0.09); chase distance 5.4-5.6 m in
  every situation (was 3.6-6.6); mode-switch off-screen frames 120 → 1-5; 30 vs 60 fps difference 1.24 → 0.15 m.
  Cost 2-16 µs per frame.
- **Quit run → main menu**: the results screen was taller than a landscape phone, so its Menu / Drive again
  buttons were below the bottom edge. Now two columns, buttons always on screen ("Main menu" / "Back to room").

## Regression check: physics + camera height (v1.13)
- **Physics**: `git diff` v1.7 (b664311, the version that fixed grip) → HEAD: `vehicle.ts` only gained
  `collideCar` (online, only near a friend's car) and `velocityAt` (read-only); `specs.ts` only gained the four
  new cars; `input.ts` unchanged. The physics test track gives byte-identical results for the original five cars.
  In game (`tools/slidecheck.cjs`, same scripted driver, deterministic start, 5 cars, 90 s on Kuroyama): time
  with > 6 deg rear-axle slide averages 10 % now vs 16 % at v1.7. No physics change was made.
- **Camera made the car look like it was sliding**: the drift framing reacted to the car-centre velocity angle,
  which is large in any ordinary tight corner (geometry, not sliding). It now uses the rear-axle slip
  (fades in from ~5 deg), so the camera stays behind the car while it grips.
- **Camera height**: the chase camera sat 1.75 m above the ground = 0.4-0.5 m above the roof, pitched < 5 deg.
  Now height = car roof + 1.45 m (chase) / + 0.85 m (close) / + 2.3 m (far), distance 6.3 / 4.7 / 9.0 m, look
  target at 72 % of the car's height 2 m ahead → 12-15 deg down; never below roofline + 0.5 m. Measured
  (`tools/camview.cjs`): 1.27-1.51 m above the roof and 13.2-14.5 deg down when stationary, straight, at speed,
  in corners and mid-drift (40 deg slide). Only `src/game/cameraRig.ts` changed.

## v1.14: "use the v1.11 physics" + camera jitter
- Physics: `git checkout 3ff1fa1 -- src/sim/vehicle.ts src/sim/specs.ts src/sim/scenarios.ts src/game/input.ts`
  produced no change - the files are byte-identical to v1.11 (only the camera changed after v1.11).
- Camera jitter, measured with `tools/jitter.cjs` (driving with phone-like frame times of 13-22 ms): the physics
  runs in fixed 1/240 s steps, so a frame moves the car 3, 4 or 5 steps while the camera moves by real time, and
  the car was drawn at the raw physics pose; the v1.12 jump absorber also mistook that for collision jumps.
  Fix (visual only): the car is drawn interpolated between the last two physics steps by the accumulator
  remainder; the jump absorber only reacts to errors > 0.12 m + 0.6 % of speed. Car shake on screen (chase):
  mean 1.11 → 0.21 px, frames > 3 px 78 → 8 per 1500 (close: 1.29 → 0.28 px, 112 → 16); even 60 fps: 0.16 px.

## v1.15: camera shake at speed + black screen when raising graphics
Camera shake at speed (measured with `tools/perf/accelcam.ts` 0-220 km/h with phone-like frame times and 45 ms
hitches, and `tools/jitter.cjs` in game):
- Main cause: the look-at point was smoothed in WORLD space, so at speed it trailed its target by speed x time
  (2-3 m) and jumped on long frames. Now smoothed relative to the car. With hitches: max view jump 1.44 → 0.046
  deg, car shake 0.70 → 0.07 px (max 14 → 0.6 px); normal frames: view jerk 10x lower.
- Road slope from the tyre contact normals instead of the body pitch (which rocks with squat, gear shifts and
  bumps); camera height follows the road under the wheels (no suspension bounce); no acceleration term in the
  distance (pumped with gear shifts); the high-speed rumble removed (impacts only).
Black screen when raising graphics:
- Proven with `tools/blackcheck.cjs`: changing graphics while paused rebuilds the render buffers (clears the
  canvas) and the paused game draws only one frame, so the view stayed black (screen brightness 39 → 13). Now it
  redraws after a graphics change (stays 39).
- Adaptive resolution resized the buffers every 4 s mid-race on a phone that couldn't hold the FPS (black flash
  on Android) and then silently switched to Low. Now it only measures during the race; the lower scale is
  applied at the next race start behind the loading screen; no forced Low.
- The black-frame watchdog sampled 3 points in the upper screen - a dark night sky could trip it, rebuild the
  buffers (another black flash) and permanently disable effects. Now the whole frame (12 points) must be black
  3 checks in a row, and choosing a quality yourself clears the safety level.

## v1.16: progression and retention, movable controls, developer options
Progression (`src/game/profile.ts`, saved locally under `kaze-profile-v1`):
- XP / level / money (¥) from every run (score, zone stars, tandem time). Cars unlock by level and are bought
  (AE86 + S13 owned from the start, up to the JZA80 at level 16). Performance parts per car (engine, turbo,
  tyres, diff, suspension, weight; 3 stages) change the car's spec through `applyUpgrades` - the physics code
  itself is unchanged; a stock car drives exactly like v1.15.
- Drift zones (`src/game/zones.ts`): mountain courses get arches at the sharpest corners (touge 4, night 6),
  open maps 3 ground rings; points scored inside give 1-3 stars (best kept per zone).
- 5 missions per course, 17 achievements, 3 daily tasks + daily login streak bonus, a weekly car/course
  challenge with 3 tiers, top-10 local records per course (Events & Missions screen).
- Ghost of your best run (`src/game/ghost.ts`) and a Tandem mode with an AI leader (`src/game/ai.ts`) that
  drives the same physics/aids, handbrake-enters tight corners and waits when you fall behind.
- Photo mode (pause → Photo): drag the camera, Save/Share via the Android share sheet.
- First-run tutorial (5 steps checked from the live car state, skippable, +¥ 2,000).
Controls:
- E-BRAKE moved next to GAS (right thumb rolls over) and made larger; BRAKE sits left of it.
- Settings → Controls → Edit layout: drag any control, tap to select and resize (0.6-1.8x), Reset, Done.
- Settings → Developer: add money, levels, unlock all cars, max/stock parts, new day, complete dailies,
  replay tutorial, reset profile.
Tests: `src/game/profile.test.ts` (9 tests; 43 total pass), `tools/progress-e2e.cjs` walks every new screen,
the layout editor, tandem run, photo mode and results on an emulated phone with 0 console errors. The AI was
run 30 s on touge and night: no stuck recoveries, drifts up to 56° on touge.

## v1.17: grass through the road, wobbling wheels
- Grass showing through the asphalt (measured with `tools/roadpoke.cjs`: rays down on 7 points across the road
  at every path point): terrain triangles are 10-20 m wide, so where the road dips between two vertices, or
  where a corner is banked, the flat triangle rose above the road (up to 11 cm; touge 142 / night 48 spots).
  In-band terrain vertices now stay under the lowest road surface they can reach, including the banked side.
  Now 0 spots on touge and night, Low and Ultra. Road edges unchanged (`tools/edgeprofile.cjs`: 1.5 cm).
- Wheels wobbling instead of rolling: some models have the wheels baked turned/tilted (S13 fronts 25 deg,
  Z33 fronts 15 deg, S180 3 deg) and they were spun about X. `alignWheel` finds the real axle (PCA of the
  tyre mesh) and re-orients/re-centres it at load (`tools/wheelwobble.cjs`: all wheels <= 0.5 deg). A small
  static camber (front 2.5 deg, rear 1.2 deg, top leaning in) is applied outside the spin pivot, so the
  wheel rolls about its own axle.

## v1.18: more courses, car classes, medal challenges
Courses (8 now), in four types; the mountain builder takes a surface, roadside style and relief:
- Usui Downhill (touge, misty morning, 2.2 km: flowing esses + hairpin pair).
- Akagi Forest Stage and Kagami Canyon Stage (gravel rally): loose surface (grip 0.72, gravel sound and dust),
  no markings, open roadside with rails only above big drops; canyon is dry and sparse with red rock.
- Minami Circuit: wide (12 m), walled both sides, almost flat, dusk.
- Layouts are closed by `tools`-style auto-closure (two straights solved so the loop meets itself with
  >= 26 m between road sections). `tools/roadpoke.cjs`: 0 spots of terrain through the road on all new
  courses (Low and Ultra). The AI corner-speed model uses the road grip, so it drives the gravel too.
Car classes (`src/game/challenge.ts`): performance index = kW per tonne x rear grip; D < 150 < C < 200 < B
< 240 < A < 300 < S. Stock: AE86 D; Z33, FC, S13 C; S15, FD, S180 B; R34, JZA80 A. Upgrades raise the PI
(a fully built S180 is S). Car select shows class + PI.
Medal challenges (course select → Medal challenge), per course and class:
- score challenge on touge / circuit / drift areas: a clock (90-150 s by course) and bronze / silver / gold
  points; targets x1.2 / 1.4 / 1.6 / 1.85 for C / B / A / S. Set from the scoring formula (short drifts
  ~2-3k points/min, long linked combos ~15k/min); the scripted bots can't drift, so not bot-calibrated.
- time attack on the rally stages: one lap from a standing start. AI driver laps (physics only,
  `tools/calibrate.cjs`): Akagi 104-109 s, Kagami 114-121 s for all classes; class D targets
  150 / 128 / 112 s and 160 / 136 / 118 s, faster classes x0.97 ... x0.88.
- HUD: class, clock, lap %, medal targets light up when reached; the run ends at the bell and the results
  show the medal; a better medal pays ¥ 1,500 / 4,000 / 8,000 x class factor. Events → Medals: course x class
  table. New missions per course, 5 new achievements.
Tests: 48 unit tests (classes, targets monotonic by class, medals, rewards), progress e2e 0 errors.

## Known limitations / next steps
- **Real-device FPS not yet measured**: the container renders with SwiftShader (CPU), so frame rates here
  are meaningless. Test on target phones and tune the presets (render scale and tree density are the
  biggest levers).
- Engine sound has been verified objectively (pitch tracks rpm within 1 FFT bin, no clipping, CPU cheap)
  but **not by ear**; timbre constants in `src/audio/engine-worklet.js` → `setProfile()` need a listening pass.
- iOS: the hardware silent switch mutes Web Audio by default.
- Trademarks: car names are real model names used descriptively; for a commercial release rename the cars
  or license the marks (the CC-BY licences cover only the 3D models).
- Records/leaderboard are local only; a global leaderboard needs a server.
- The S15's optional "original livery" texture contains real sponsor logos; it is off by default.

## v1.19 — wider roads, every car checked from every angle

**Roads** widened again: Akina 11.5 m (was 8.5), Akina night 10.5 (7.5), Usui 11 (8), Akagi 10 (7), Canyon 11 (8),
Minami circuit 15 (12). Re-verified: roadpoke 0 terrain poke-throughs on all mountain maps (Low/Ultra), edge
profile dips ≤ 3 cm, AI lap times within their old spread (medal targets unchanged).

**Car inspection** (`tools/carinspect.cjs`): all 9 cars shot from front 3/4, side, rear 3/4, low front, top,
wheel close-up, full steering lock, hood cam, cockpit cam, braking, drift (chase/side/cockpit) and night lights.
The Android emulator cannot run in the build container (no KVM / CPU virtualisation), so this runs in Chromium,
the engine the Android WebView uses. `tools/cabinprobe.cjs` raycasts each cabin from the driver's seat.
Fixes:
- **FD**: dashboard trim shared the lamp material and was tagged as a headlight → it glowed white at night and
  dragged the headlight flares into the cabin. Lamp triangles are now kept only near the bumpers (all cars).
- **FD**: the model's interior is left-hand drive → its wheel showed next to ours. Cut out in the cockpit view.
- **Supra**: windscreen and door glass were baked into the opaque texture atlas → a black wall from the driver's
  seat. Moved to the glass material (also looks like glass from outside now).
- **350Z**: solid black placeholder blocks filled the cabin → hidden in the cockpit view.
- **S15 / 180SX**: their real interiors had a second (static) steering wheel under ours → model wheel cut out,
  our turning wheel placed exactly where it was, our dash kit skipped (the model's dash and gauges are used).
- Shell-only interiors (AE86, FC, S13, R34, Supra, 350Z, FD): lower dash panel and door cards so the wheel
  arches and tyres no longer show inside the cabin.
- Cockpit view: tinted glass made almost clear from inside, headlight flare sprites hidden from inside;
  head flare sprites made smaller (they looked like balloons from the front).

## v1.20 — detailed interiors, real-car steering wheels and gauge clusters

Previewed to the player first (contact sheets from `tools/interiorshots.cjs`), then enabled on approval.
- **Interiors** (`src/game/interior.ts`) for the models that were empty shells (AE86, FC, S13, R34, Supra, 350Z,
  FD): bucket seats with per-car fabric, rear bench (2+2 cars), moulded dash with vents, glovebox, gauge pod and
  visor, centre stack with radio and knobs, tunnel with shifter and handbrake, door cards with armrest, handle,
  switch and speaker, carpet. ~8 draw calls, merged per material, no shadows. Visible from outside through the
  windows too. The 350Z's placeholder blocks and the FD's stub left-hand-drive cabin are hidden.
  Settings → Graphics → "Detailed interiors" (default on).
- **Steering wheels** (`src/game/cockpitParts.ts`) shaped after each car's own: AE86 3-spoke T with rectangular
  pad and horn buttons, FC oval pad, S13 4-spoke, R34/Supra/350Z/FD 3-spoke airbag wheels (350Z with brushed
  inserts, R34 with a red top marker), S15/180SX deep-dish suede drift wheel with drilled spokes. Thumb grips,
  stitching seams, column shroud.
- **Gauge clusters** laid out like the real ones: AE86 centre tach / speedo left / temp+fuel right, FC centre tach
  / speedo right, S13 tach and speedo side by side, R34 / Supra / FD centre tach with boost gauge, 350Z amber-lit
  cluster. Live tach, speedo, boost and oil-pressure needles; gradient faces, red zones, chrome bezels.
- Leak check with an interior car: interior/cockpit geometry is freed on exit (texture count pattern unchanged
  from before).

## v1.21 — main menu fits every phone, Turkish / English language option
- **Main menu Settings off-screen.** On a 740×360 landscape phone the Settings item sat 14 px below the bottom
  edge (the vertical 峠ドリフト next to the logo made the column ~150 px tall). The column now sizes its type to the
  screen height, lays the kanji flat beside KAZE on short screens and scrolls as a last resort (`justify-content:
  safe center`). The Android WebView also followed the phone's font-size setting, which scaled every
  menu up — `setTextZoom(100)` keeps the layout as designed. Checked at 915×412, 740×360, 640×320 and 740×360 with
  130 % text (`tools/menushot.cjs`): Settings is fully visible in all of them.
- **Language option (Türkçe / English).** `src/i18n/`: English source text is the key, Turkish dictionaries
  (`tr.ts` menus, `tr-game.ts` HUD / tutorial / missions / achievements / maps / online errors), `{0}` placeholders.
  Switch from the TR | EN buttons on the main menu or Settings → Game & language; the page reloads so every screen
  is rebuilt. A new player gets the phone's language. Numbers use the language's grouping (12.000 / 12,000), and
  `<html lang>` is set so CSS uppercase gives the Turkish İ. `tools/i18ncheck.cjs` walks every menu tab and a run
  in Turkish and lists untranslated strings (only units and numbers remain).

## v1.22 — colour palette, start countdown, spin keeps the points, last drift counts
- **Custom paint colour.** The garage used `<input type="color">`, which opens nothing in the Android WebView.
  It is now an in-game palette at the top of the Paint tab: saturation/brightness square + hue bar + preview and
  hex code; dragging repaints the car live (settings write once per frame). The car's preset colours follow below.
- **Start countdown 2 · 1 · GO.** Every run (and Restart) starts with a 2 s countdown: big centred number with a
  click per second and the confirm sound on GO. The car is held on the line (handbrake, no gas), and the run clock,
  challenge timer, ghost and the AI tandem leader only start on GO. Physics unchanged.
- **Spin-outs keep the points.** A spin used to throw the whole combo away; now the combo is banked (the popup
  still says SPIN OUT) and no new combo starts until the car points forward again. Crashing into a wall still
  loses the combo.
- **Last drift of the run counted.** Quitting / finishing while a combo was running dropped it; `endRun` now banks
  it before the results. A timed score challenge keeps the score at the buzzer.
- `src/game/drift.test.ts`: spin keeps the combo, end-of-run banking, scoring resumes after a spin (51 tests).

## v1.23 — left-hand drive cockpit, driver's arms
- **Steering wheel on the left.** The driver now sits on the left (`eyePosition` x = +0.36): the cockpit camera,
  our wheel, gauge pod, procedural interior (driver seat, handbrake, glovebox on the passenger side) all follow.
  The S15 / 180SX models' own right-hand wheels are still cut out and ours sits on the left; the FD's own wheel
  is replaced in place by our turning one.
- **Driver's arms** (`src/game/driverArms.ts`, cockpit view only): the right hand grips the wheel at about
  2 o'clock in a black glove with a red cuff (palm, four wrapped fingers, thumb) and follows the wheel as it turns
  (up over the top when turning left, down to ~4 o'clock turning right, then it slides on the rim); the arm is a
  2-bone IK from the shoulder with the elbow out to the side. The left arm rests on the open window: upper arm in
  a dark sleeve over the sill, forearm out of the car and forward with the hand hanging, swaying a little in the
  wind and with the car's lateral load. Tapered cylinders + spheres, ~20 small meshes, freed with the cockpit.
- `tools/cockpitshot.cjs`: in-game cockpit view at phone aspect, straight / full left / full right.

## v1.24 — graphics tiers and performance system rewritten, cigarette, left arm in view
**Performance system, from scratch** (`src/render/presets.ts`, `governor.ts`, `lite.ts`, `renderer.ts`)
- **Five tiers built around cost classes, not just smaller numbers.** New lowest tier **Fast** (`perf`): no shadow
  pass (a soft blob shadow under the cars), no post-processing, 1x pixels, short draw distance, 35 % trees. **Low**:
  car-only 1-tap shadow, no post. **Medium**: 17-tap PCF instead of PCF-soft, bloom + FXAA, no separate sharpen
  pass. **High / Ultra** as before (soft shadows, SMAA, speed blur, AO / MSAA on desktop).
- **Lite world shading** on Fast / Low (`worldEnv: false`, `worldDetail: 0`): the world is drawn without
  image-based lighting and without normal / roughness / AO maps, the terrain shader does 3 texture fetches instead
  of 7, the sky is not blurred, the car has one wide headlight beam instead of two and the tandem leader no real
  lights. The ambient light the environment map gave is replaced by a hemisphere light whose two colours are the
  measured average radiance of the HDR's upper and lower half (x PI), so the courses keep their look (dusk stays
  warm, night stays readable). Cars keep full PBR paint: they get the environment on their own materials.
  Medium uses `worldDetail: 1` (normal maps only, cheap terrain) - measured as the single most expensive part.
- **Runtime governor** (`Governor`, unit-tested): measures the real frame rate in 1.2 s windows and walks a ladder
  `100 % -> 87 % -> 76 % -> light post chain -> 66 % -> no shadow pass -> 58 % -> 50 %` until the target (the frame
  cap, at most 60) holds. Two slow windows to step down, one if it is far below (then two rungs at once); ten good
  windows to probe one rung up; a probe that fails marks that rung unreachable, so it cannot oscillate. The rung
  is remembered per settings signature and the next app start begins one rung better.
- **Every live step is hitch-free.** Resolution: the canvas keeps its drawing buffer; the scene is drawn into
  its bottom-left corner (viewport + scissor) and the canvas element is enlarged with CSS so that corner fills
  the screen - no buffer reallocation, so no black frame, and it applies in the same frame (it used to wait for
  the next race). Post: a second one-pass chain (tone mapping + vignette) is switched in instead of bloom + AA.
  Shadows: the shadow pass stops and the shadow intensity goes to 0 (blob shadows appear). The full switch-off
  (no composer, no shadow sampling) is baked behind the next loading screen, before the shader warm-up.
- **Black frames fixed at the source.** One non-finite HDR pixel (a sun glint on clear-coated paint) was spread
  over the whole screen by the bloom blur: intermittent fully black frames on the post-processing tiers
  (reproduced on the old build: 3 of 5 probes black when orbiting the car, 0 of 5 now). All lit materials now
  clamp their output and replace NaN.
- The black-frame watchdog (12 `readPixels` every 2 s = a GPU stall every 2 s, on every tier) now runs 5 times
  after a post chain is built and only when one exists.
- GPU detection (`classifyGpu`, unit-tested) is more conservative: unknown phone GPUs start on Low, entry-level
  Mali / Adreno on Fast. Saved settings are migrated once (the chosen tier is kept, its new toggles applied,
  Auto performance switched on).
- Measured (SwiftShader, 915x412 @2x, touge / night): old Low 4.5 / 4.5 fps -> Fast 11.8 / 10.3, Low 5.5 / 5.5
  (at 53 % more pixels than the old Low); old Medium 1.83 / 1.65 -> 2.26 / 1.97. GL textures in a race on Low:
  84 -> 55. Details in PERFORMANCE.md.

**Driver**
- **Cigarette** in the left hand, between index and middle finger: filter, paper, ash and a glowing ember that
  breathes and brightens with speed, plus a thin trail of smoke (7 recycled sprites) that rises when standing and
  streams back along the door when moving.
- **Left arm in view.** The elbow now rests on top of the window sill and the forearm lies forward along the
  door (it used to hang below the sill, hidden by the door): hand and cigarette sit about 45 deg to the left in
  the cockpit view. The hand has a palm, four jointed fingers and a thumb. The left arm is now on the car in
  every camera, so it is also visible from outside.
- Tools: `tools/tierbench.cjs` (fps per tier), `tools/tiershot.cjs` (a screenshot per tier), `tools/govcheck.cjs`
  (forces every governor rung, checks for black frames / hitches), `tools/govflow.cjs` (race -> menu -> race in
  the real app). Dev harness: `?gov=1`, `?tweak={...}`, `?set={...}`.
- Known: one GL texture per race is still not freed (same as v1.23).


## v1.25 — the driver takes a drag, gauges out of the windscreen, bigger windscreen
(player: "bring the cigarette to the mouth now and then and draw on it; the speed gauges in the car are far too
high and too big, they cover the glass and I can't see ahead; make the windscreen a bit bigger")
- **Taking a drag** (`src/game/driverArms.ts`): every 9-17 s (the first one 5 s into a run) the left hand leaves
  the window sill, comes in through the window to the mouth, the driver draws on the cigarette for about a second
  - the ember flares to 2.5x and swells, the smoke off the tip nearly stops - then the hand goes back out to the
  sill and a soft plume is breathed out (it hangs in front of the driver when standing, the open window pulls it
  out and back at speed). The forearm and hand turn as one piece about the elbow, so the pose is one rotation plus
  an elbow position: the cigarette axis (filter at the lips, burning end away from the face) fixes the rotation up
  to a roll, and the roll is searched once at build time so the elbow lands below and door-side of the mouth at
  the upper arm's length from the shoulder. The elbow lifts over the sill on the way. Seen from every camera.
- **Gauges no longer stand in the windscreen.** The pod that stood on top of the dash (it reached almost up to the
  horizon, right in front of the driver) is gone. The dashboard (`dashGeometry` in `cockpitParts.ts`, shared by the
  detailed interiors and the plain kit) now has a recessed instrument bay in front of the driver under a small hood,
  and the cluster sits in it at 72 % of its old size, leaning back to face the eye. It is read through the upper half
  of the steering wheel, like in a real car. For that the steering column now rises towards the driver (the rim top
  leans away; it used to lean towards the driver, which put the column in front of where the dials are now).
- **Bigger windscreen.** The dash top is 3 cm lower, and the cockpit camera sits 7 cm ahead of the seat reference
  (`CAM_LEAN`: the driver leans in), so the roof header and the pillars move out towards the edges. Measured on the
  AE86 at 915x412: the clear glass went from 132 px tall with the pod cutting 40 px out of its middle to 160 px
  with nothing in it, and the bonnet is in view.
- The right hand rests a little higher on the rim (just before 2 o'clock) and, turning right, follows the wheel
  down to half past two only before it slides: the lower half of the wheel is below the view now.
- Checked on all nine cars (detailed interior, plain kit, and the S15 / 180SX with their own model interiors).
  Unit tests 61/61, e2e and production-flow test without errors, leak check unchanged (+1 texture per race, known).
- `tools/dragshot.cjs`: cockpit view + every phase of the drag from inside and outside, per car.

## v1.26 — races against bots (race + drift battle), difficulty levels, prize money, new logo
- **Two new game modes against three AI drivers**, on the six looped courses (Kuroyama, Usui, Hakuro night, Akagi,
  Canyon, drift circuit - the open industrial area and the parking lot have no lap, their cards say so):
  - **Race**: grid start two by two with the player on the last row, 3-2-1, 1 / 2 / 3 laps, first across the line
    wins. When the last opponent is home the player still gets 30 s to finish (otherwise DNF).
  - **Drift battle**: everyone drives for 60 / 90 / 120 s, the most drift points wins.
  The mode switch on the course screen became one button that opens a sheet with all five modes; in the race
  modes the bar gets "Bots: Easy / Medium / Hard" and "Laps" / "Time" buttons and shows the prize.
- **Bots** (`src/game/race.ts`, `AiLeader` in `ai.ts` generalised to three styles: tandem leader, racer, drifter):
  cars are picked from the five models nearest to the player's performance index and their engines are scaled
  to `player PI x level` (0.95 / 1.0 / 1.04), so a race is close in any car and with any upgrades. The racer
  plans its speed from the same corner-speed model as the braking assist, times its own pace (0.66 / 0.81 / 1.04),
  keeps a lane, pulls out to pass and lifts instead of ramming. A rubber band (strong on Easy, nearly off on
  Hard) keeps the field together. Lap times alone, S13: Kuroyama 118-130 / 103 / 90 s, Usui 116 / 102 / 90,
  Hakuro 78 / 70 / 61, Akagi 142 / 124 / 105, Canyon 152 / 130 / 109, circuit 54 / 46 / 42 (Easy / Medium / Hard).
- **Bot drift points are judged by a model, not by their physical slide** (`BotDriftJudge`): a path-following
  driver is no drifter - scoring its real slip angle gave 5-10x less than a human and wild differences between
  courses. The judge gives points for the corners the bot really drives, at the speed it really has there, with
  the player's point rate and combo rules; angle, combo length and linking come from the level; a wall touch ends
  the combo. 90 s on asphalt: about 3k / 7-8k / 13-16k (bronze / silver / gold medal pace is 3.6k / 8.4k / 15.6k).
- **Prize money**: winning pays `500 + 350 x km` (race) or `500 + 9 x s` (battle), x1 / x1.6 / x2.4 by level;
  2nd / 3rd / 4th get 50 / 25 / 10 %, giving up pays nothing. The first win per course, mode and level adds 50 %
  once. Examples: Kuroyama 1 lap ¥1,350 / 2,150 / 3,200, 3 laps ¥3,000 / 4,850 / 7,250 (a good free drift run
  pays ¥1,500-2,000). Win badges per level on the course cards; four new achievements.
- HUD: position, lap / mode and clock under the score, a live leaderboard (gap in metres or points), the bots as
  coloured dots on the minimap, call-outs for position changes, last lap, flag. Results: position, standings with
  times / gaps / points, prize lines. No ghost in the race modes.
- **AI bug found on the way**: `AiLeader.nearest()` moved its own search centre while searching, so the path index
  could jump and a car drove off looking for a far point (also the tandem leader, rarely). Fixed. A car put back
  on the road now picks a spot no other car stands on (two cars recovered into each other locked up).
- **Rendering cost of the extra cars** (start grid, low tier: 289 draw calls alone, 743 with three bots at first):
  - three car models (RX-7 FC / FD, R34) have transmissive lamp lenses: three.js then draws the whole opaque scene
    a second time into a transmission buffer, every frame. Now plain alpha blending for every car (also when the
    player drives one of them - that alone halves the frame's draw calls in those cars);
  - an AI car's meshes that share a parent and a material are baked into one mesh (180SX: 90 meshes, 6 materials),
    the baked geometry is shared by bots of the same model;
  - the lite tiers put the three bots in two models; the bots' models are freed when the race is left.
  Now 264 / 414 / 487 draw calls on the grid (perf / low / medium). Physics for four cars: 0.33 ms per frame on
  the dev machine (0.10 alone).
- **Logo**: a slanted KAZE wordmark (cut from polygons, no font needed) with speed lines, a red bar in the A, a
  red swoosh and "DRIFT" - on the boot screen and the main menu; a "K over the red sun" app icon (launcher,
  adaptive and round variants) and the Android launch screen (it was Capacitor's default). `tools/make-logo.cjs`
  writes the SVGs, `make-icons.mjs` / `android-icons.mjs` render the PNGs.
- Tests: 72 unit tests (11 new: lap tracker, sessions, prizes, bot specs, judge, rewards), `tools/racecal.cjs`
  (bot calibration, physics only), `tools/raceshot.cjs` (menu -> grid -> race with an autopilot -> results, in
  Turkish, phone size). e2e, production flow, translation check, black-screen check without errors; leak check
  in race mode ends at the same texture / geometry counts as free roam.
- Not measured on a phone: frame rate with four cars (only draw calls / triangles and CPU time here).

## v1.27 — harder bots (new Oni level), a full-screen game mode page, Japanese look
Player report: "even Hard is far too easy in the race mode, the game mode picker is tiny, and the logo / UI /
lettering have no Japanese feel at all".

- **Bots, race**. What the old Hard level did wrong: it drove the middle of its lane, braked early (6.5 m/s²) and
  waited for the player. Now every level drives a **racing line** (`racingLine()` in `race.ts`: the line of
  least bending inside the road, found by relaxing every third path point towards the spot that straightens its
  four neighbours, 2.3 m kept to the edge; the corner speeds are planned on the curvature of that line), brakes
  later (6.2 / 7.2 / 8.6 / 9.6 m/s²) and the rubber band was split in two: `ease` (lifting when ahead: 1 / 0.6 /
  0.2 / 0) and `catchUp` (pushing when behind).
  - Finding: on these roads **driving alone cannot make a bot much faster**. With the same car the lap saturates
    (Kuroyama 82-88 s whatever pace, line or braking is asked for), because the cornering model the bots plan with
    (1.15 g) is already near the tyres. A "lift when running wide" reflex made them 3 s slower and was taken out.
  - So the two top levels get **stronger cars, stated in the menu**: Hard +10 % performance index and +3 % tyre
    grip, the new **Oni (鬼) level** +26 % and +12 %, plus up to 7 / 12 % more power while they are far behind
    (`AiLeader.setPower`). Easy and Medium still drive the player's class. The player's car physics are untouched.
  - Lap alone, no rubber band, S13 (old Hard in brackets), Easy / Medium / Hard / Oni: Kuroyama 100 / 87 / 82 / 76-86 s
    (90-97), Usui 97-108 / 87 / 81-88 / 77 (90), Hakuro 67 / 57 / 56 / 51-56 (61), Akagi 120 / 100 / 88-95 / 85
    (105), Canyon 125 / 107 / 101 / 92 (109), circuit 45 / 39 / 36.5 / 35 (42). In short: the new Easy is the old
    Medium, the new Medium is the old Hard, Hard is 8-15 % faster than before and Oni 15-20 %.
- **Bots, drift battle**. The player's combo is worth `points x multiplier` (up to x8), so a good player makes
  70-100k in 90 s - the old bots (3k / 8k / 15k) were no opponents. The judge now uses the same x8 cap, longer
  combos and linking per level, and a wall touch costs a share of the combo instead of all of it (`keep` 0.5 /
  0.65 / 0.8 / 0.94: a path follower scrapes walls a human would not). 90 s on asphalt: about 4-8k / 9-27k /
  19-63k (mostly 30-48k) / 71-105k, on gravel Oni 53-69k. It is still a model of a drifter, not a physical slide.
- Prize x3.4 on Oni, a fourth win badge on the course cards, one new achievement (Oni slayer).
- **Game mode page** (was: one button in the course bar that opened a small sheet). "Play" now opens a full screen
  with the five modes as tall banners (nobori) - a big brush kanji, the katakana beside it, the name below - the
  opponents' level and the laps / time as 48 px buttons, one line that says what the mode and the level are, and
  "Choose course". The course screen shows the chosen mode as a button that leads back.
- **Japanese look**:
  - Type: **Reggae One** (display, drawn with a Japanese hand, Latin with all Turkish letters), **Yuji Boku**
    (brush) for the big kanji, **M PLUS 1p** for sentences and figures. All three are OFL; `tools/make-fonts.py`
    cuts the Japanese files down to the characters the game really shows (about 265 glyphs, 215 KB for all eight
    files) - a kanji added later without running the tool fails `fonts.test.ts`.
  - Colours: ink black, unbleached paper white, vermilion; no more slanted buttons - a flat tag with a keyline.
  - Red name seals (hanko) with the screen's kanji beside every title, a wave pattern (seigaiha) on the flat
    screens, kanji beside the main menu entries, course names in brush kanji on the cards, the levels as 初級 /
    中級 / 上級 / 鬼, 位 after the race position, a stamp on the result (勝 won, 完 finished, 敗 lost, 新 record),
    発進 at the start.
  - Tried and dropped: the countdown as brush numerals only (一 二 三 are plain strokes - over the cars they read
    as smears, not numbers). It is now the digit with its kanji in a small seal.
  - **Logo**: a vermilion sun cut by wind streaks, the brush kanji 風 (kaze = wind), KAZE / DRIFT / ドリフト; the
    app icon is the sun with 風. `tools/make-logo.py` turns the letters into outlines, so the SVGs need no font.
- Checked on 915x412, 780x360 and 667x375 in Turkish and English (banner names, course cards and garage tabs
  overflowed on the small ones at first). Tests: 76 unit tests (racing line, four levels, judge, fonts).
- Not done / not measured: frame rate on a real phone; the bots still cannot drift for real. Found on the way and
  left alone (it is the player's car): the turbo upgrade raises the boost limit, but the boost multiplier is
  capped at 1, so the part only spools faster and adds no peak torque.

## v1.28 — a harsh review of the whole game, and the fixes
Player request: "look at every part of the game like a harsh AAA reviewer, find everything that is missing or
wrong, and fix it". Three passes: every screen as screenshots (menus, first run, every course, four cameras),
a read of the game rules for things that pay or count wrongly, and a read of the platform code (Android shell,
pause, saving, sound, network). The list below is what was found; everything in it is fixed unless it says not.

- **A phone game that did not behave like one**
  - BACK closed the app from anywhere, mid-drift too. It now pauses a run, closes photo mode / the layout
    editor / a sub screen, and leaves only from the main menu on a second press ("press back again").
    `MainActivity` asks the page (`window.__kazeBack`), the page answers `ok` or `exit`.
  - Android's back swipe started from the screen edges, where the wheel and the pedals are: the lower 200 dp of
    both edges are excluded from system gestures.
  - A call, the notification shade, the home button did not pause: the car drove on blind. Pause on
    `visibilitychange`, window blur, `onPause` and loss of window focus.
  - The screen was kept awake on every screen, for ever. Now only while driving (`KazeNative.keepAwake`).
  - Esc / the gamepad could pause but not resume, and a pause key pressed at the end of a run paused the next
    run on its first frame (`input.flushEdges`, `pollPause`).
  - A course that failed to load left the loading screen up for good; a lost WebGL context threw the run away.
    Both come back to the menu with a message, and the run is paid first.
  - A corrupt save was silently replaced by a new profile. A good read is now kept as a backup, a bad one is set
    aside (`-corrupt`) and the backup is used; old saves get the fields they lack (`mergeProfile`).
    Caught in my own check of this change: the first version of it wrote a variable before its declaration, so
    **every start fell back to a new profile**. The unit tests did not see it (they start with no save); the
    tutorial showing up on a finished profile did. Fixed, and `profile-load.test.ts` now loads the module over a
    stored save, a damaged save and no save.
  - Smaller: the display-cutout setting is only touched on Android 9+ (older phones have no such field), a second
    start while a course loads is ignored, stuck touch pointers on the wheel / hand brake are released, the idle
    hum after "Rev" in the garage stops, the photo cache keeps one file, ambience drops under the pause screen.
- **Rules that paid or counted wrongly**
  - Any car could be driven and customised without owning it (a new save even started in the S15). Start and
    Customize are now for owned cars; the car list opens on your own car.
  - The **turbo part did nothing for power**: it raised the boost limit, but the torque curve is the full-boost
    torque, so the part only spooled faster. The curve is now scaled by `(1 + new boost) / (1 + stock boost)`:
    off-boost torque stays, the peak rises (about +6 % peak torque per stage, +16 to +20 % at stage 3 depending on the car's stock boost). This is the upgrade doing what the garage
    already said it does; stock cars and the handling model are unchanged.
  - Quitting in the first second counted as a run (daily task "3 runs", "First slide" on 0 points). A run now
    needs 20 s or a score.
  - A race you did not finish was shown as a finish and paid; it is DNF, no prize. Points scored after the
    buzzer of a battle / score challenge counted; the score is frozen at the buzzer.
  - "Hold 40° " missions took the peak of one frame. The angle now has to be held for half a second.
  - The stars of the zone you were in when the run ended were lost; achievements arrived without a word (now a
    message with the ¥ 1,500 they pay); skipping the tutorial paid the tutorial bonus; the tutorial opened in
    races; time attack compared ghosts and headlines by score instead of lap time; the ghost of a 6-minute run
    carried the full score; ghosts showed up in tandem and online; AI tandem could be picked on the two open
    lots, which have no route; free-run records were overwritten by race scores; the friend's cone hits counted
    as yours; the garage showed torque x 1.1; "0:60.0".
  - Online: a second tap on a course while waiting started a solo run; an error of the broker after the two
    phones were connected closed the room; a late answer after a join timeout joined anyway.
- **Screens**
  - HUD: the score was unreadable on a bright sky and the zone chip, the angle dial and the messages lay on top
    of each other. One centre column now (score, race bar, combo, a row with zone chip / angle dial / tandem
    chip, messages), with a dark edge on every figure; on phones narrower than 880 px the standings go under the
    race bar. The speed is the big figure of the dial (it was 13 px under the gear).
  - No "wrong way" and no word after an automatic reset: a red 逆走 banner after 1.2 s against the route, "BACK
    ON THE ROAD" after a recovery.
  - The loading screen was a logo and a bar: now the course in brush kanji, its name, time of day and length,
    and one of nine tips.
  - The result screen ended in a bare score: now zone stars, transitions, tandem seconds, cones, the level bar,
    your money and the next car you are saving for.
  - Garage and car select: the panel and the subtitle lay over the car, and nine red sticks stood behind it for
    no reason. The car is framed in the free half; the backdrop is the red sun of the logo.
  - The tutorial card covered the brake pedal: it is placed in the widest free gap between the controls.
  - Messages (login reward, "saved", errors) existed on the main menu only and replaced each other: one bar at
    the top of every screen, queued; cleared when a run starts.
- **No music at all**. The menus now have a theme, made by the game itself at start-up (no file, nothing to
  license): a slow koto piece in the In scale - Karplus-Strong plucked strings tuned with an all-pass, low
  strings, a soft drum on the phrase starts, wind - 16 bars at 66 BPM, a seamless 58 s loop (`audio/music.ts`).
  It is rendered in a worker (220 ms on a desktop, more on a phone - the menu must not stand still for it),
  fades out when a run starts, and has its own volume slider. Tests: every note within 6 cents, no click at
  the loop point, even level. I cannot listen in this environment: pitch and level are measured, taste is not.
- Kept on purpose: the Developer tab in the settings (the reviewer in me calls it a cheat menu; it was asked
  for in v1.16).
- Not done: reconnect with back-off online, an export / import button for the save, safe-area insets from the
  native side. Not measured: frame rate, the back key, the edge-gesture exclusion and the pause on a call on a
  real phone (the page side of each is tested; the Android side compiles and is unverified here).
- Tests: 88 unit tests (new: save loading, turbo torque, held angle, instant quit, records by mode, tutorial
  skip, time format, music), the two end-to-end flows, the race and battle runs, 0 console errors.

## v1.29 — back onto the road in races, no shortcuts

Reported: in a race a car that left the road could cut across to a later part of the course, and the reset
button sometimes put the car on the road facing the wrong way.

- **Why the reset faced the wrong way.** The reset used the nearest of the spawn points laid every 25 m along
  the road, measured in a straight line. Next to a hairpin, or after falling down the slope, the nearest point
  can be on the other leg of the course: the car came back on a different part of the road, which runs the
  other way across the screen (and in a race, further along). Even on the right leg the heading was the
  road's direction 0-12 m away from the car, up to 43° off in a tight corner.
- **Now** the car goes back onto the centre line at the last course point it had on the road, facing the
  course direction exactly at that point. Measured on touge, usui, akagi, canyon and the circuit with the car
  turned around before the reset: heading error 0° on every point (it was up to 30-43°). If another car stands
  on the spot, the car is put a few metres back. Maps without a course (industrial, parking) keep their spawn
  points.
- **Off the road in a race or a medal run:** back on the line after 2 s (was 2.5 s; free runs keep 2.5 s), at
  the point where the car left the road, with "YOLA DÖNDÜN".
- **No shortcuts:** when the car is back on the road, the course distance won since the last point on the road
  must fit the distance actually driven (course metres <= driven metres x 1.3 + 12 m). Cutting across a hairpin
  or through the grass puts the car back where it left the road with "KESTİRME YOK"; race progress goes back
  with it (the lap counter already counts backwards steps). Going wide on the outside of a corner, or running
  off on a straight, is never counted as a shortcut.
- Tests: on every map a jump across the hairpin is caught and the car is back at the start of the cut; leaving
  the road sideways brings the car back after 2.1 s at the point it left; 5 sloppy autopilot runs of 60-80 s on
  akagi and canyon: 18 returns to the road, 0 false shortcut calls (one shortcut call in an earlier run was the
  autopilot getting onto the next leg of a hairpin). Race (akagi) and drift battle (canyon) flows end with 0
  errors; 88 unit tests pass.

## v1.30 — the road sits on the ground; a slope back up from the roadside

Reported: after leaving the road, driving back onto it put the car under the road; the gravel stages should
have the road closer to the ground.

- **Why.** The terrain is a grid of 10-20 m flat triangles. To keep grass from showing through the road, every
  terrain vertex near the road was put under the *lowest* road point within 30-50 m. On a climbing road that is
  metres lower: the road edge stood above the ground beside it by 1.6 m (median) and up to 3.9 m on akagi,
  2.2 m / 4.4 m on touge. The wheels look for the ground from about 0.4 m above it, so a car coming back met a
  wall it could not climb and went in under the road (the road is a surface with no sides).
- **Terrain fitted to the road** (`fitRoad`, terrain.ts): every point of the road surface (each station and the
  half-way point, every metre across, shoulders included) is tested against the terrain triangle under it -
  exactly as drawn and collided - and only a triangle that reaches above the road has its corners lowered, until
  none does. Road edge above the ground beside it: akagi median 1.61 m -> 0.18 m (max 3.83 -> 0.94), canyon
  0.89 -> 0.21 m, touge 2.16 -> 0.17 m. Grass through the road: 0 of 33,000+ test points on all six course maps
  at low and ultra (tools/roadpoke.cjs, which now also checks the new roadside slope).
- **Roadside slope** (`buildRoadside`, road.ts): a strip of ground from the edge of the paved shoulder to the
  terrain, with the terrain's own material (seamless) and grass grip. About 1 in 3 at most, 1.2-6 m wide, a
  gentle S profile; it stops short of the middle of tight corners and never reaches onto another part of the
  course (hairpins).
- **Test** (leave the road at 50 km/h, steer back after 1.2 s; 16 spots on each gravel stage): before, the car
  ended up under the road in 16 of 27 exits and got back onto the road in 8; now 0 under the road, back on in 24
  (the other 3 ran far down a steep hillside, which a car cannot climb). Touge has guardrails along the whole
  course, nothing leaves it there. Road cross-section unchanged (largest step 0.4 cm), race flow on canyon with
  0 errors, 88 unit tests pass.
- `terr.sample()` now returns the height of the drawn triangle (it was bilinear, a few cm off on slopes).

## v1.31 — online rooms of up to five

Asked: the online mode was two players only; make it up to 5.

- **Star layout** (`src/net/session.ts`, protocol 2). Every guest connects to the room creator only; the host
  keeps the list of players and passes every car on to the others (snapshots at 20 Hz, the unreliable
  channel). A guest phone holds one connection, the host four - a full mesh would need every pair of phones to
  reach each other through their own networks, which mobile networks often refuse. Player slots: host 0,
  guests 1-4 (the lowest free slot, so a friend who rejoins keeps a colour). A sixth phone is told "That room
  is full (5 players)". A phone of the old version is told the versions differ (both ways), instead of
  waiting forever.
- **Joining late:** the room code stays on screen while friends are in the room, and a friend who joins while
  the host is driving is sent straight into the run. When the host's run ends, a new friend waits in the room.
- **In the run:** up to four friends' cars (`Game.remotes`, by slot), each with its name tag in its player
  colour, a dot of that colour on the mini map, collisions and cone hits with every car, tyre smoke, and the
  tandem bonus counts the nearest friend. Guests start behind the host two by two (6 m and 12 m back, 2.2 m
  either side), not on top of each other.
- **HUD:** the single friend line became a scoreboard of everyone in the room by score (you in amber, the
  others with their colour, live combo in green, a dropped friend dimmed), one line each, in the race
  standings' place - checked at 915x412, 863x360 and 780x360: it ends above the pedals on all three. The room
  screen lists everyone with car, colour and ping, and "n/5 players".
- Tests: `tools/online5-e2e.cjs` (new) runs six phones on a local broker: host + 4 guests in one room (each
  sees the other four with the right slots), the sixth refused, all five drive the same course and every phone
  sees all four other cars (none missing, worst position error 1.3-2.5 m at ~15 m/s with six 3D pages on one
  test machine), a guest leaves (the others drop to three cars), the sixth phone then joins mid-run and is
  seen by the host - 0 errors. The two-player test (`tools/online-e2e.cjs`, updated) passes too. Pings in
  these tests are high (250-1800 ms) because six emulated phones share one CPU; not measured on real phones.

## v1.32 — online: no names over the cars, the host chooses the mode

Asked: in an online run a name sits in the middle of the screen - remove it; and let the online room choose a
mode.

- **No floating names.** The friends' cars carried a name sprite drawn through everything (depth test off), so
  the car in front put its name in the middle of the view. Removed (`src/net/remoteCar.ts`); who is who stays
  on the mini map dots and the scoreboard, both in the player colours.
- **Online modes** (protocol 3: a v1.31 phone is told the versions differ). The host taps the mode button on the
  course screen and gets the online mode screen: **Free run** (as before), **Race** (1/2/3 laps, first across
  the line wins) or **Drift battle** (60/90/120 s, most points wins) - against the friends, no AI, no
  difficulty level. The room screen shows the chosen mode to everyone (`roster` carries it).
- **A fair start for races.** The host draws the grid order by lot (pole is not always the host), the cars line
  up two by two (7 m rows), and every phone holds its car with "Waiting for the other players…" until all of
  them have loaded the course (`ready` / `go`; a phone that takes over 40 s starts late). The host's start
  signal says "in 1 s" and each guest takes half its ping off that, so the message's trip does not leave the
  farther phones behind. Rows behind pole start that far behind in the race distance too.
- **Race standings with friends.** Each phone measures its own race (progress, finishing time, battle points)
  and sends it with its car (`rc` in the snapshot); `RaceSession.addRemote / setRemote` put the friends in the
  standings. The race board (with the player colours) replaces the free-run scoreboard. A friend who leaves is
  out (shown DNF) and is not waited for; alone on the road the race goes on to the flag (the 30 s after the
  last finisher only starts once someone has finished). Restart is off in an online race (the others are
  already driving).
- **Joining during a race:** a friend who joins while a race or battle is on waits in the room ("A race is on -
  you join the next run"); a free run still takes them straight in.
- **Prize:** the easy level's prize by position, only with at least one friend in the race; online wins do not
  count toward the bot achievements or the first-win bonus.
- Tests: `tools/online-modes-e2e.cjs` (new, four phones on a local broker): the online mode screen offers the
  three modes, the guests' room shows "Yarış · 1 tur", every phone shows "waiting" until all three have
  loaded, no name tag is left on the friends' cars (only the lamp glows), each phone's race board has the same
  order and gaps, a fourth phone joining mid-race waits in the room with the notice, the finish times reach
  every phone (results 1-2-3 the same everywhere, prizes 1350 / 680 / 340), then a four-car drift battle whose
  points come out in the same order on all four phones - 0 errors. The start signal reached two phones within
  0.1 s and the third 1.4 s later: with four 3D pages on one CPU a page's timers and messages run seconds
  late (the pings here are 250-1800 ms) - not measured on real phones. `online5-e2e` (five players, free run)
  and `online-e2e` (two players) still pass, 0 errors. 92 unit tests (4 new for races with friends).

## v1.33 — back to the old look, a minimal logo
Player report: "the old style of the game was better - I asked for a Japanese theme, but it came out badly;
bring back the old lettering and make the logo something minimal".

- **Type**: Barlow Condensed (words, titles, buttons, in its 500-800 weights and the italics) and JetBrains
  Mono (small labels, figures) are back, bundled by `tools/make-fonts.py` with the Turkish letters. The few
  kanji left are a plain gothic (M PLUS 1p Bold, cut to the 241 characters in use, 18 KB). Reggae One and
  Yuji Boku are gone, with their packages. Colours: the old near-black, bone white and signal red.
- **Logo** (`tools/make-logo.py`): KAZE in Barlow Condensed ExtraBold Italic, one thin red rule under it,
  DRIFT spaced out in JetBrains Mono at its end. App icon: the K with the red rule on near-black (launcher,
  round, adaptive and splash images regenerated). The boot screen carries the same SVG.
- **What the v1.27 "Japanese look" added and is now gone**: the brush kanji banners on the mode page (now
  five plain cards: an outlined number and the name), the red name seals beside the titles (a small red
  kanji word again, as before v1.27), the kanji icons in the main menu (the numbered list 01-06 is back),
  the wave pattern, the stamp on the result card, 発進 / the kanji seals in the countdown (the plain digit
  and GO), 位 after the race position, 逆走 in the wrong-way banner, 初級 / 中級 / 上級 / 鬼 on the levels
  (a coloured dot and the name; the win marks on the course cards are coloured squares), the 賞 prize seal
  ("Prize"), the red sun behind the car in the showroom (one thin red line at the horizon). The course cards
  show the course's kanji small in the corner, as before v1.27; the loading card the same.
- Kept from v1.27: the full-screen mode page itself, the Oni level, the course card layout.
- Checked as screenshots at 915x412 (Turkish) and 780x360 (English): boot, main menu, mode page, courses,
  garage, cars, settings, events, online, countdown, HUD in a race, pause, results - nothing overflows.
  92 unit tests (the font test now checks Barlow Condensed / JetBrains Mono / KAZE JP). Gameplay untouched.

## v1.34 — store (Google Play in-app purchases), Premium, no developer menu, ready for Play Console
Player request: "add a store to the game, remove the dev menu; in the store: remove ads, premium features,
money and so on - I will connect it to Play Console later, do what is needed for that".

- **Store** (main menu 04, the wallet chip, "Store" in the garage's parts tab, and the buy button of a car you
  cannot afford): KAZE Premium, Remove ads, a one-time starter pack (¥ 75,000 + RX-7 FD3S) and four yen packs
  (¥ 50k / 150k / 400k / 1M, the bigger ones with more yen per dollar). "Restore" asks Google Play what the
  account owns. Product ids, kinds and suggested prices: `src/store/catalog.ts`, PLAY_CONSOLE.md.
- **Premium**: no ads, x1.5 money and XP from every run (shown on the result as "Premium +¥ …"; missions, tasks
  and achievements keep their fixed rewards), every car from level 1 (still bought with yen), double daily login
  bonus, a PREMIUM badge on the wallet chip.
- **Ads**: the game has none. "Remove ads" says so on its card ("no ads today - with this, never for you");
  `ADS_LIVE` in the catalog and `adsRemoved()` are the switch for when an ad network is added.
- **Google Play Billing**: a small Capacitor plugin of our own (`BillingPlugin.java`, Billing Library 8.3.0 - Play
  requires 8+), no third-party service. The page (`src/store/billing.ts`) pays a purchase out first and then
  finishes it with Google Play (yen packs consumed, one-time products acknowledged - Google refunds what is not
  acknowledged within 3 days). Every purchase token is paid once (`profile.iap.granted`), so a purchase that comes
  back after a crash, a pending card payment or a reinstall is finished but never paid twice; open purchases are
  picked up at every start and when the app comes back to the front. Restore gives one-time products back and
  takes a refunded one away (only on a successful answer from Google Play). Pending payments are added when
  confirmed. Checked on the phone only (a server check with the Play Developer API can come later).
- **Test store**: on the dev server (or with `?iap=mock`) purchases are free and instant; the browser / PWA build
  says purchases are in the Google Play version.
- **Developer menu removed** from the settings. The tools (money, levels, cars) are only on the dev server, for
  the tests (`window.__app.dev`), and are left out of the release build.
- **Play Console**: target and compile SDK 36 (Android 16 - required for new apps and updates since Aug 2026),
  a signed **AAB** (`./gradlew bundleRelease`) with a new upload key (`android/keystore.properties` +
  `kaze-upload.jks`, both kept out of git), the side-loading APK still signed with the old key so it installs over
  earlier versions. PLAY_CONSOLE.md (Turkish): account, app, internal test, the seven products, listing, content
  rating, data safety, testing purchases, later updates. `docs/privacy-policy.md` (TR/EN). Listing images from
  the game: `tools/store-listing.cjs` (feature graphic 1024x500, five 1920x1080 screenshots).
- Tests: 12 new unit tests (`src/store/store.test.ts`: catalog ids, paid once per token, starter once, Premium /
  no-ads, restore and refund, old saves, x1.5, level lock, double login) - 104 in all. `tools/store-e2e.cjs`
  (new): store from the main menu, a yen pack pays 150,000 once, Premium owned with the badge, restore after the
  flag is lost, no developer tab, the browser build disables the prices - 0 errors at 915x412 TR and 780x360 EN.
  `progress-e2e` passes with the dev tools from the page; i18n check: nothing untranslated but numbers.
- Not tested here: real purchases. They need the app installed from a Play test track with the products active
  in Play Console; the native code compiles against Billing 8.3 and SDK 36.

## v1.35 — ads (AdMob) and a real soundtrack
Player request: "now we need ads too, handle that; make the game's music good, and more of it".

**Ads** (`src/ads/ads.ts`, rules and ids in `src/ads/config.ts`, `@capacitor-community/admob` 7.2):
- Interstitial only at a natural break: leaving the results screen. Not in the first 3 runs, then at most one every
  3 runs of 40 s or more and 3 minutes apart (a watched reward ad resets the clock). Never while driving, never in an
  online room, never with Remove ads or Premium.
- Rewarded, the player's choice: "Watch an ad: +¥ …" on the results (the run's money once more, without the Premium
  part, capped at ¥ 60,000, once per result) and "Free ¥ 5,000" in the store (5 a day). Offered to everyone.
- Consent: Google's UMP form where the law needs it (EEA / UK), "Ad privacy choices" in Settings > Game & language
  when required. Teen content rating, not child-directed. Ads are loaded in advance; a failed load retries after a
  minute; the game is silent while an ad plays.
- Google's sample ids for now (test ads only). The app id is a manifest placeholder in `android/app/build.gradle`.
  PLAY_CONSOLE.md has the AdMob steps (account, ad units, GDPR message, app-ads.txt) and the new Play declarations
  (contains ads, advertising ID, Data safety for the AdMob SDK); the privacy policy describes AdMob.
- Dev server / `?ads=mock`: a stand-in "TEST AD" screen. `ADS_LIVE = false` turns every ad off.

**Music** - original pieces written as code and rendered by the game (`src/audio/synth.ts`, `tracks.ts`):
- New synth kit: unison saw / square voices through a state-variable filter, FM electric piano, 808-style kick,
  snare, clap, hats, crash, tuned cowbell and 808 bass, risers; Freeverb-style hall, ping-pong echo, sidechain pump,
  tape wobble, record crackle. Effects run twice round the loop: no seam.
- Tracks: *Kaze no Michi* (the koto menu theme, now with a soft pad under it), *Garage Lights* (lo-fi keys, 80 BPM),
  *Touge Rush* (euro-style dance, 156 BPM, octave bass, off-beat stabs, a lead hook), *Midnight Wangan* (synthwave /
  city-pop, 104 BPM), *Phonk Slide* (drift phonk, 130 BPM, cowbell riff, sliding 808).
- Music on the road (new): Settings > Audio > "Music while driving": All (a new track every couple of loops, never
  the same twice), one track, or off; "Menu music": koto, lo-fi or off; a list to listen to every track. The track's
  name shows for a few seconds at the start of a run; the pause menu muffles the music; the menu music plays on over
  the loading screen.
- Mixed for phone speakers: the loudness is set from what is above 180 Hz, bass and kicks kept in check (the first
  mix had 70-88 % of its energy below 120 Hz, which a phone cannot play), tracks evened out against each other.
- Rendering takes 1-3.5 s per track on a desktop: done in a worker, then kept on the phone (IndexedDB, 16-bit,
  `MUSIC_VERSION`) so it happens once; the driving tracks are prepared in the background a few seconds after start.
- `release/music/`: 75-second MP3 previews of the five tracks.

Tests: 14 new unit tests (ad rules: first runs, every few runs, short runs, the gap, never with Remove ads / Premium;
free yen per day; the double capped; old saves; every track a clean loop - no clipping, no silent second, no seam,
both sides) - 118 in all. `tools/ads-music-e2e.cjs` (new): free yen pays once, the double pays once, interstitial on
leaving the results and not again right after nor with Remove ads, menu / driving music and the preview, the
now-playing line - 0 errors. store-e2e, progress-e2e and the i18n check pass. The real AdMob SDK compiles into the
APK (AD_ID permission, app id in the manifest) but was not run on a phone here.

## v1.36 — KAZE Drift's own AdMob ads (the public release)
- Real AdMob units in `src/ads/config.ts`: interstitial `ca-app-pub-9973251724023580/3509415766`, rewarded
  `ca-app-pub-9973251724023580/1119443181`; the app id `ca-app-pub-9973251724023580~4759305291` goes into the
  manifest through `android/app/build.gradle` (`manifestPlaceholders admobAppId`). Test mode is off by itself (the
  units are not Google's sample ones); the sample ids for a test build are listed in the config's header.
- `release/app-ads.txt` (pub-9973251724023580) for the developer website, PLAY_CONSOLE.md 4b updated.
- versionCode 37, versionName 1.36. No gameplay change; 118 tests pass. Checked in the APK: the manifest carries the
  real app id and the game code the two real units. Real ads were not shown on a phone here.

## v1.37 — new interstitial unit
- Interstitial unit changed to `ca-app-pub-9973251724023580/8786180218` (the rewarded unit and the app id stay).
  versionCode 38, versionName 1.37. Nothing else changed.

## v1.38 — a test-ads build and a real-ads build from the same code
- `src/ads/config.ts`: `VITE_ADS_TEST=1` at build time picks Google's sample units (test ads only), otherwise
  KAZE Drift's own. `android/app/build.gradle`: `-PadsTest=true` picks Google's sample app id, versionCode one
  below the live build and versionName `x-test`, so the real-ads build can always follow the test one on Play.
- `tools/release.sh` (new) builds both: `release/KAZE-Drift-v1.38-test-ads.apk / -test-ads-play.aab`
  (versionCode 39) and `release/KAZE-Drift-v1.38.apk / -play.aab` (versionCode 40, real ads). Checked in each
  package: the manifest app id and the two ad units belong to the right build. 118 tests pass.

## Website (for Google Play and AdMob)
- `site/`: a static site in the game's own look (ink, bone, signal red; Barlow Condensed, JetBrains Mono, served
  from the site): the game's page (Turkish / English, follows the browser, remembers the choice), the privacy policy
  (`privacy.html`, both languages, adds data deletion and changes), `app-ads.txt` for AdMob. Meant for the GitHub
  Pages user site https://sqartin.github.io, whose root is where AdMob looks for app-ads.txt.
- Hero picture from the game without the HUD (`tools/site-hero.cjs`), screenshots from the store listing as WebP.
  Checked at 1440 px and on a 390 px phone: no sideways scroll, no console errors, no failed requests.
- Published to the `sqartin/sqartin.github.io` repository (main): GitHub Pages deployment succeeded,
  https://sqartin.github.io/ (privacy.html, app-ads.txt). Contact: rapstargamings@gmail.com.

## v1.39 — the test ads did not come: consent errors no longer switch the ads off
- On the phone the test-ads build showed no ads. Cause: `ads.start()` asked Google's consent service (UMP) first and
  gave up on any error - and UMP always fails for Google's sample app id ("publisher misconfiguration"), so the ads
  were never loaded. Now a consent error is noted and the ads are loaded anyway (the Mobile Ads SDK serves only what
  the player's consent state allows); they are held back only where consent is required and was not given. The
  listeners are added before the consent step. Same fix in the real-ads build (a consent error offline).
- Test-ads build only: Settings > Game & language shows where the ads are at (starting / loading / ready, which ad is
  loaded, the last error), to see on the phone why an ad does not come.
- New `src/ads/ads-native.test.ts` (the Android path with a mocked AdMob): a consent error still loads both ads; an
  EEA player without consent gets none requested. 120 tests pass.
- versionCode 42 (`1.39`, real ads) and 41 (`1.39-test`, test ads), built with tools/release.sh.

## v1.40 — minimum Android 7.0 (API 24)
- Google Play refused the bundle: its automatic protection needs minSdkVersion 24 or higher. `android/variables.gradle`
  minSdkVersion 23 -> 24 (Android 6.0 phones can no longer install the game; WebGL 2 and the game's load need
  newer phones anyway). Checked in both APKs and both AABs: minSdkVersion 24, targetSdk 36.
- versionCode 44 (`1.40`, real ads) and 43 (`1.40-test`, test ads). 120 tests pass.

## v1.41 — package name com.rapstargaming.kazedrift
- The app in Play Console was created as `com.rapstargaming.kazedrift`: `applicationId` (android/app/build.gradle),
  Capacitor `appId`, `package_name` / `custom_url_scheme` changed. The Java package / namespace stays
  `com.kazedrift.game` (internal, Play does not see it). Website: the Play link and the privacy page follow.
- Checked in both APKs and AABs: package com.rapstargaming.kazedrift, minSdk 24, the right AdMob ids.
  versionCode 46 (`1.41`) / 45 (`1.41-test`). 120 tests pass.
- A side-loaded copy of an earlier version is a different app now (old package): it stays next to the new one.
