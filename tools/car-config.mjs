// Per-car asset config. Source models: see CREDITS.md (all CC-BY 4.0, Sketchfab).
// materials: role -> source material names. 'lights' are split front/back into head/tail.
export const CARS = [
  { id: 's15', src: 's15.glb', length: 4.445, rotate: [['y', -90]], texSize: 1024,
    tyreMaterials: ['TARMAC_TYRE_WALL', 'TARMAC_TYRE_TREAD'], nonSpinMaterials: ['CALIPER', 'SUSPENSION'],
    materials: { paint: ['CAR_BODY_PAINT', 'BODY_NUMBER_PAINT'], glass: ['WINDOW_GLASS'], lights: ['LIGHTS_GLASS'], tyre: ['TARMAC_TYRE_WALL', 'TARMAC_TYRE_TREAD'], rim: ['TARMAC_WHEEL'] } },
  { id: 'r34', src: 'r34.glb', length: 4.6, rotate: [],
    materials: { paint: ['Material.001'], glass: ['Material.006'], lights: ['Material', 'Material.009', 'Material.015'], tyre: ['Material.010'] } },
  { id: 'ae86', src: 'ae86.glb', length: 4.2, rotate: [], hideMaterials: ['tofu_shop.002', 'Material.034'],
    materials: { paint: ['Material.001'], paint2: ['Material.002'], glass: ['Material.011'], lights: ['Material.005', 'Material.014'], tyre: ['Material.003'] } },
  { id: 'fd', src: 'fd.glb', length: 4.285, rotate: [],
    materials: { paint: ['Material.007'], glass: ['Material.003'], lights: ['Material.005', 'Material.016', 'Material.017'], tyre: ['Material.011'] } },
  { id: 'jza80', src: 'jza80.glb', length: 4.52, rotate: [],
    textureSplit: { paint: [160, 0, 0], paintTol: 70, glassAlpha: 250 } },
];
