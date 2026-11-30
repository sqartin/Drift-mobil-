import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/core';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(process.argv[2]);
const root = doc.getRoot();
const scene = root.listScenes()[0];
const b = getBounds(scene);
console.log('bounds', b.min.map(v=>v.toFixed(2)), b.max.map(v=>v.toFixed(2)));
console.log('materials', root.listMaterials().map(m=>m.getName()).join(', '));
console.log('textures', root.listTextures().length, root.listTextures().map(t=>t.getImage()?.byteLength).reduce((a,b)=>a+b,0));
function walk(n, d) {
  const m = n.getMesh();
  let tris = 0;
  if (m) for (const p of m.listPrimitives()) { const i=p.getIndices(); tris += (i? i.getCount(): p.getAttribute('POSITION').getCount())/3; }
  const t = n.getTranslation().map(v=>v.toFixed(2));
  if (d < 7) console.log('  '.repeat(d) + n.getName() + (m? ` [mesh ${Math.round(tris)} tris, mats ${m.listPrimitives().map(p=>p.getMaterial()?.getName()).join('/')}]`:'') + ` t=${t}` + (n.getScale().some(s=>Math.abs(s-1)>1e-3)?` s=${n.getScale().map(v=>v.toFixed(3))}`:'') + (n.getRotation().slice(0,3).some(s=>Math.abs(s)>1e-3)?` r=${n.getRotation().map(v=>v.toFixed(2))}`:''));
  for (const c of n.listChildren()) walk(c, d+1);
}
for (const n of scene.listChildren()) walk(n, 0);
