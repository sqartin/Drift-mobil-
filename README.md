# KAZE — 峠 Drift

A mobile-first 3D drift game in the spirit of touge drifting: real vehicle dynamics (RWD, welded diff,
combined-slip tyres, weight transfer), five Japanese drift cars, four locations, touch controls, procedural
engine audio. Runs in the browser and installs as a PWA (landscape, fullscreen).

## Run
```bash
npm install
npm run dev        # http://localhost:5173  (open on a phone on the same network: http://<your-ip>:5173)
npm test           # vehicle physics tests
npm run build      # production build in dist/
npm run preview    # serve dist/ on :4173
```
Open the game on the phone, then "Add to Home Screen" for fullscreen landscape play.

## Controls
- Touch: steering wheel (drag to rotate) / arrow buttons / tilt, GAS and BRAKE pedals (press higher for more
  pedal), E-BRAKE, +/− paddles in manual mode. Hold BRAKE when stopped to reverse.
- Keyboard: W/S or ↑/↓, A/D or ←/→, Space handbrake, Shift clutch kick, E/Q shift, V camera, R reset, L lights, Esc pause.
- Gamepad: RT/LT, left stick, A handbrake, LB/RB shift, Y camera.

## Layout
- `src/sim` vehicle dynamics + car specs (pure TS, unit-tested)
- `src/world` road/terrain/props builders and the four maps
- `src/game` session loop, car visuals, camera rig, input, drift scoring
- `src/render` renderer, post-processing, asset loading · `src/fx` smoke, skid marks · `src/audio` engine synth + SFX
- `src/ui` HUD, touch controls, menus · `tools/` asset pipelines and test drivers

See `DEVLOG.md` for the development log and known limitations, `CREDITS.md` for asset licences.
