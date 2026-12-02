import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { mat4, vec3 } from 'gl-matrix';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const car of process.argv.slice(2)) {
  const doc = await io.read(`public/cars/${car}.glb`);
  const nodes = doc.getRoot().listNodes();
  const out = [];
  for (const nm of ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']) {
    const w = nodes.find((n) => n.getName() === nm);
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; const pts = [];
    const visit = (n, M) => {
      const L = mat4.create(); mat4.fromRotationTranslationScale(L, n.getRotation(), n.getTranslation(), n.getScale());
      const W = mat4.multiply(mat4.create(), M, L);
      const m = n.getMesh();
      if (m) for (const p of m.listPrimitives()) { const a = p.getAttribute('POSITION'); const e = []; for (let i = 0; i < a.getCount(); i++) { a.getElement(i, e); const v = vec3.transformMat4(vec3.create(), e, W); pts.push(v); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); } } }
      for (const c of n.listChildren()) visit(c, W);
    };
    // node-local space: own mesh with identity, children with their transforms
    const I = mat4.create();
    if (w.getMesh()) { const fake = { getRotation: () => [0,0,0,1], getTranslation: () => [0,0,0], getScale: () => [1,1,1], getMesh: () => w.getMesh(), listChildren: () => [] }; visit(fake, I); }
    for (const c of w.listChildren()) visit(c, I);
    // axle = direction of least spread (tyre is a disc): covariance + power iteration on the inverse-ish
    const c = [0, 0, 0]; for (const v of pts) for (let k = 0; k < 3; k++) c[k] += v[k] / pts.length;
    const C = [[0,0,0],[0,0,0],[0,0,0]]; for (const v of pts) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += (v[a]-c[a])*(v[b]-c[b]) / pts.length;
    // smallest eigenvector: power iteration on (tr*I - C)
    const tr = C[0][0]+C[1][1]+C[2][2]; let e = [1, 0.1, 0.1];
    for (let it = 0; it < 200; it++) { const n = [0,1,2].map((a) => tr*e[a] - (C[a][0]*e[0]+C[a][1]*e[1]+C[a][2]*e[2])); const L = Math.hypot(...n); e = n.map((x) => x / L); }
    if (e[0] < 0) e = e.map((x) => -x);
    const tilt = Math.acos(Math.min(1, Math.abs(e[0]))) * 180 / Math.PI;
    out.push(`${nm} axle=${e.map((x) => x.toFixed(3))} tilt=${tilt.toFixed(1)}deg mean=${c.map((x) => x.toFixed(3))}`);
    if (0) out.push(`${nm} r=${w.getRotation().map((x) => x.toFixed(2))} centre=${min.map((m, k) => ((m + max[k]) / 2).toFixed(3))} size=${min.map((m, k) => (max[k] - m).toFixed(3))}`);
  }
  console.log(car, '\n  ' + out.join('\n  '));
}
