import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
for (const m of doc.getRoot().listMaterials()) {
  const c = m.getBaseColorFactor().map(v=>v.toFixed(2)).join(',');
  const e = m.getEmissiveFactor().map(v=>v.toFixed(2)).join(',');
  const ext = m.listExtensions().map(x=>x.extensionName.replace('KHR_materials_','')).join('+');
  console.log(m.getName().padEnd(28), 'col', c, 'tex', !!m.getBaseColorTexture(), 'met', m.getMetallicFactor().toFixed(2), 'rough', m.getRoughnessFactor().toFixed(2), 'emis', e, !!m.getEmissiveTexture(), m.getAlphaMode(), ext);
}
