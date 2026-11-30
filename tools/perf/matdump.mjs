import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const tri = new Map();
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) { const n = p.getMaterial()?.getName(); const i = p.getIndices(); tri.set(n, (tri.get(n) || 0) + (i ? i.getCount() / 3 : p.getAttribute('POSITION').getCount() / 3)); }
for (const m of doc.getRoot().listMaterials()) console.log(m.getName().padEnd(18), 'col', m.getBaseColorFactor().map((v) => v.toFixed(2)).join(','), 'tex', m.getBaseColorTexture() ? 'Y' : '-', 'alpha', m.getAlphaMode(), 'met', m.getMetallicFactor().toFixed(1), 'rough', m.getRoughnessFactor().toFixed(1), 'emis', m.getEmissiveFactor().map((v) => v.toFixed(1)).join(','), 'tris', Math.round(tri.get(m.getName()) || 0));
