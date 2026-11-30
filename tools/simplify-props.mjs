// Reduce triangle counts of heavy props for mobile. node tools/simplify-props.mjs file.glb ratio
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { simplify, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [file, ratio] = process.argv.slice(2);
const doc = await io.read(file);
const count = () => doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
const before = count();
await MeshoptSimplifier.ready;
await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: +ratio, error: 0.01, lockBorder: false }));
await io.write(file, doc);
console.log(file, before, '->', count(), 'materials', doc.getRoot().listMaterials().map((m) => m.getName() + (m.getBaseColorTexture() ? '[tex]' : '')).join(','));
