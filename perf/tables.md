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
