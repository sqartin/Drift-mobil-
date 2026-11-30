const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto('http://localhost:5173/'); await p.waitForFunction(() => window.__ready, null, { timeout: 180000 }); await p.tap('.tap-start');
  await p.evaluate(() => window.__app.startGame('touge', 's15'));
  await p.waitForFunction(() => document.getElementById('hud').classList.contains('active'), null, { timeout: 300000 });
  await p.evaluate(() => { const g = window.__app.game; window.__w = { game: new WeakRef(g), track: new WeakRef(g.track), vehicle: new WeakRef(g.vehicle), view: new WeakRef(g.view), lod: new WeakRef(g.lod) }; window.__app.endRun(); window.__app.menus.show('menu'); });
  await p.waitForTimeout(2000);
  const r = await p.evaluate(async () => { for (let i = 0; i < 3; i++) { window.gc(); await new Promise((r) => setTimeout(r, 200)); } return Object.fromEntries(Object.entries(window.__w).map(([k, w]) => [k, !!w.deref()])); });
  console.log('still alive after exit + GC:', JSON.stringify(r));
  const snapRes = await p.evaluate(() => (performance.memory.usedJSHeapSize / 1048576).toFixed(1));
  console.log('heap', snapRes);
  // heap snapshot: find what retains the Track
  if (r.track) {
    const cdp = await ctx.newCDPSession(p); const chunks = []; cdp.on('HeapProfiler.addHeapSnapshotChunk', (e) => chunks.push(e.chunk));
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    const snap = JSON.parse(chunks.join('')); const m = snap.snapshot.meta; const nf = m.node_fields.length, ef = m.edge_fields.length;
    const N = snap.nodes, E = snap.edges, S = snap.strings; const nodeTypes = m.node_types[0], edgeTypes = m.edge_types[0];
    const nodeCount = N.length / nf; const firstEdge = new Uint32Array(nodeCount + 1);
    for (let i = 0, e = 0; i < nodeCount; i++) { firstEdge[i] = e; e += N[i * nf + 4] * ef; } firstEdge[nodeCount] = E.length;
    const name = (i) => S[N[i * nf + 1]], type = (i) => nodeTypes[N[i * nf]];
    // reverse edges
    const rev = new Map();
    for (let i = 0; i < nodeCount; i++) for (let e = firstEdge[i]; e < firstEdge[i + 1]; e += ef) { const to = E[e + 2] / nf; const et = edgeTypes[E[e]]; if (et === 'weak') continue; const en = et === 'element' || et === 'hidden' ? E[e + 1] : S[E[e + 1]]; (rev.get(to) || rev.set(to, []).get(to)).push([i, en]); }
    const targets = []; for (let i = 0; i < nodeCount; i++) if (type(i) === 'object' && name(i) === 'Track') targets.push(i);
    for (const t of targets.slice(0, 2)) {
      // BFS up the retainer graph to a GC root, print the shortest chain
      const prev = new Map([[t, null]]); const q = [t]; let found = null;
      while (q.length && !found) { const x = q.shift(); for (const [from, en] of rev.get(x) || []) { if (prev.has(from)) continue; prev.set(from, [x, en]); if (name(from).startsWith('(GC roots)') || name(from) === 'Window' || name(from).startsWith('system / NativeContext')) { found = from; break; } q.push(from); } }
      const chain = []; let x = found; while (x != null && x !== t) { const [nx, en] = prev.get(x); chain.push(`${type(x)}:${name(x).slice(0, 40)} --${en}-->`); x = nx; }
      console.log('Track retained via:\n  ' + chain.join('\n  '));
    }
  }
  await b.close();
})();
