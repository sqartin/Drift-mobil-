// Builds markdown before/after tables from two tools/bench.cjs result files.
// node tools/perf-report.mjs perf/baseline-medium.json perf/after-medium.json [more.json ...] > perf/tables.md
import fs from 'node:fs';
const [beforeF, afterF, ...extra] = process.argv.slice(2);
const A = JSON.parse(fs.readFileSync(beforeF, 'utf8')), B = JSON.parse(fs.readFileSync(afterF, 'utf8'));
const pct = (a, b, lowerIsBetter = true) => {
  if (a == null || b == null || a === 0) return '';
  const d = (b - a) / a * 100;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return ` (${d > 0 ? '+' : ''}${d.toFixed(0)}%${Math.abs(d) >= 3 ? (good ? ' ✓' : ' ✗') : ''})`;
};
const row = (label, a, b, lower = true, unit = '') => `| ${label} | ${a ?? '–'}${unit} | ${b ?? '–'}${unit}${pct(a, b, lower)} |`;
const out = [];
out.push(`Environment: ${B.env}. Preset: ${B.preset}.`, '');
out.push('### Per-scenario frame cost', '', '| Scenario | Metric | Before | After |', '|---|---|---|---|');
for (const name of Object.keys(B.scenarios)) {
  const a = A.scenarios[name], b = B.scenarios[name];
  if (!a) continue;
  const r = (label, va, vb, lower = true, unit = '') => out.push(`| ${name} | ${label} | ${va ?? '–'}${unit} | ${vb ?? '–'}${unit}${pct(va, vb, lower)} |`);
  r('CPU frame (avg)', a.cpuFrameMs?.avg, b.cpuFrameMs?.avg, true, ' ms');
  r('CPU frame (p99)', a.cpuFrameMs?.p99, b.cpuFrameMs?.p99, true, ' ms');
  if (a.breakdown && b.breakdown) {
    r('physics', a.breakdown.physicsMs, b.breakdown.physicsMs, true, ' ms');
    r('game logic', a.breakdown.logicMs, b.breakdown.logicMs, true, ' ms');
    r('render submit', a.breakdown.renderSubmitMs, b.breakdown.renderSubmitMs, true, ' ms');
  }
  r('draw calls (whole frame)', a.drawCalls && Math.round(a.drawCalls), b.drawCalls && Math.round(b.drawCalls));
  r('triangles (whole frame)', a.triangles, b.triangles);
  r('GC events / s', a.gc?.perSecond, b.gc?.perSecond);
  r('SwiftShader FPS (avg / 1% low)', `${a.fpsAvg} / ${a.fps1Low}`, `${b.fpsAvg} / ${b.fps1Low}`);
}
out.push('', '### Loading & memory', '', '| Item | Before | After |', '|---|---|---|');
out.push(row('Boot to menu', A.bootMs, B.bootMs, true, ' ms'));
out.push(row('Car switch (avg of 5)', Math.round(A.carSwitchMs.reduce((x, y) => x + y, 0) / 5), Math.round(B.carSwitchMs.reduce((x, y) => x + y, 0) / 5), true, ' ms'));
out.push(row('Menu JS heap', A.menuMem.heapMB, B.menuMem.heapMB, true, ' MB'));
out.push(row('Menu GL textures', A.menuMem.glTextures, B.menuMem.glTextures));
for (const m of Object.keys(B.maps)) {
  const a = A.maps[m], b = B.maps[m];
  out.push(row(`${m}: load time`, a.loadMs, b.loadMs, true, ' ms'));
  out.push(row(`${m}: longest main-thread freeze while loading`, a.longestFreezeMs, b.longestFreezeMs, true, ' ms'));
  out.push(row(`${m}: texture memory (est. VRAM)`, a.texturesMB, b.texturesMB, true, ' MB'));
  out.push(row(`${m}: JS heap in-game`, a.heapMB, b.heapMB, true, ' MB'));
  out.push(row(`${m}: GL geometries`, a.glGeometries, b.glGeometries));
}
out.push(row('After leaving all courses: JS heap', A.afterAllMapsHeapMB, B.afterAllMapsHeapMB, true, ' MB'));
out.push(row('After leaving all courses: GL textures (leak check)', A.afterAllMapsMem.glTextures, B.afterAllMapsMem.glTextures));
out.push(row('After leaving all courses: GL geometries (leak check)', A.afterAllMapsMem.glGeometries, B.afterAllMapsMem.glGeometries));
for (const f of extra) {
  const X = JSON.parse(fs.readFileSync(f, 'utf8'));
  out.push('', `### Preset ${X.preset.toUpperCase()} (after)`, '', '| Scenario | CPU frame avg | draw calls | triangles | texture MB | SwiftShader FPS |', '|---|---|---|---|---|---|');
  for (const [name, s] of Object.entries(X.scenarios)) {
    const map = name.split(':')[0];
    out.push(`| ${name} | ${s.cpuFrameMs?.avg} ms | ${Math.round(s.drawCalls)} | ${s.triangles} | ${X.maps[map]?.texturesMB ?? X.menuMem?.texturesMB ?? '–'} | ${s.fpsAvg} |`);
  }
}
console.log(out.join('\n'));
