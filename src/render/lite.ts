// Lite world shading for the "perf" and "low" tiers.
// A phone GPU pays for every screen pixel of the world with the full PBR shader: image-based lighting
// (several cube-map fetches), a normal map, a roughness map and an AO map. On the lite tiers the world
// keeps its colour textures and its direct sun / lamp lighting but drops those per-pixel extras:
//   - no scene environment on world materials (Renderer.setEnv adds hemisphere light instead)
//   - no normal / roughness / metalness / AO maps
//   - metals become plain painted surfaces (a metal without reflections renders black)
// Cars are not touched: they get the environment on their own materials (Renderer.litEnv).
import * as THREE from 'three';

export function liteWorldMaterials(root: THREE.Object3D, o: { env: boolean; detail: 0 | 1 | 2 }) {
  if (o.env && o.detail === 2) return;
  const seen = new Set<THREE.Material>(), dropped = new Set<THREE.Texture>();
  root.traverse((ob: any) => {
    if (!ob.material) return;
    for (const m of (Array.isArray(ob.material) ? ob.material : [ob.material]) as any[]) {
      if (seen.has(m)) continue; seen.add(m);
      if (!m.isMeshStandardMaterial || m.userData.liteDone) continue;
      m.userData.liteDone = true;
      if (o.detail < 2 && !m.userData.keepMaps) {
        if (m.roughnessMap) m.roughness *= 0.86; // about what the map averaged to
        // a dropped map is no longer reachable from its material, so the course could not free it later
        for (const k of o.detail < 1 ? ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap'] : ['roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap']) {
          if (m[k]) { dropped.add(m[k]); m[k] = null; }
        }
      }
      if (!o.env) {
        // a metal without an environment to reflect renders black: make it a painted surface
        if (m.metalness > 0.25 && !m.metalnessMap) { m.roughness = Math.max(m.roughness, 0.6); m.metalness = 0.15; }
        if (m.isMeshPhysicalMaterial) { m.clearcoat = 0; m.sheen = 0; m.transmission = 0; }
      }
      m.needsUpdate = true;
    }
  });
  for (const t of dropped) t.dispose();
}
