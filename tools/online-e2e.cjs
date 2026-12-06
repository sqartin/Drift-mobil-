// Two-player online test (rooms take up to five: see online5-e2e.cjs): local PeerJS broker + two emulated phones in separate browser contexts.
// node tools/online-e2e.cjs <outdir> [base] [map]   (needs: npx peerjs --port 9000, and the app server)
const { chromium, devices } = require('playwright');
(async () => {
  const [out, base = 'http://localhost:5173/', map = 'touge'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errors = [];
  const mk = async (tag) => {
    const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => { errors.push(tag + ' ' + e.message); console.log(tag, 'pageerror', e.message); });
    p.on('console', (m) => { if (m.type() === 'error') { errors.push(tag + ' ' + m.text()); console.log(tag, 'console.error', m.text().slice(0, 200)); } });
    await p.goto(base + '?broker=127.0.0.1:9000');
    await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
    await p.evaluate(() => window.__app.updateSettings({ quality: 'low', shadows: false, postFx: false }));
    await p.tap('.tap-start'); await p.waitForTimeout(800);
    return p;
  };
  const A = await mk('A'), B = await mk('B');
  await A.evaluate(() => window.__app.updateSettings({ car: 's15', playerName: 'Ali' }));
  await B.evaluate(() => window.__app.updateSettings({ car: 'fc', playerName: 'Can' }));
  await A.tap('#menu nav button[data-go=online]'); await B.tap('#menu nav button[data-go=online]');
  await A.waitForTimeout(500);
  await A.screenshot({ path: out + '/o1-online.png' });
  await A.tap('#online [data-m=host]');
  await A.waitForSelector('#online .roomcode', { timeout: 20000 });
  const code = (await A.textContent('#online .roomcode')).trim();
  console.log('room code', code);
  await A.screenshot({ path: out + '/o2-room.png' });
  await B.fill('#online [data-m=code]', code);
  await B.tap('#online [data-m=join]');
  await A.waitForFunction(() => window.__app.net.status === 'connected' && window.__app.net.players.size, null, { timeout: 30000 });
  await B.waitForFunction(() => window.__app.net.status === 'connected' && window.__app.net.players.size, null, { timeout: 30000 });
  console.log('A sees', await A.evaluate(() => JSON.stringify(window.__app.net.remote)), '| B sees', await B.evaluate(() => JSON.stringify(window.__app.net.remote)));
  await A.waitForTimeout(600);
  await A.screenshot({ path: out + '/o3-connected-host.png' }); await B.screenshot({ path: out + '/o3-connected-guest.png' });
  // host picks the course and starts
  await A.tap('#online [data-m=course]'); await A.waitForTimeout(700);
  const names = { touge: 'kuroyama', night: 'hakuro', industrial: 'wangan', parking: 'daikoku' };
  const idx = await A.evaluate((n) => [...document.querySelectorAll('#maps .mapcard')].findIndex((c) => c.querySelector('.nm').textContent.toLowerCase().includes(n)), names[map]);
  if (idx >= 0) await A.tap(`#maps .mapcard:nth-child(${idx + 1})`);
  await A.tap('#maps [data-m=go]');
  const inGame = (p) => p.waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.remotes.size, null, { timeout: 300000 });
  await Promise.all([inGame(A), inGame(B)]);
  console.log('both in game; guest map', await B.evaluate(() => window.__app.settings().map));
  // both hold the gas for a while
  for (const p of [A, B]) await p.evaluate(() => { window.__app.game.input.touch.throttle = 1; });
  await A.waitForTimeout(9000);
  const st = async (p) => p.evaluate(() => { const g = window.__app.game, v = g.vehicle, r = [...g.remotes.values()][0]; return { me: v.position.toArray().map((x) => +x.toFixed(1)), kmh: Math.round(v.speed * 3.6), friend: r && r.visible ? r.position.toArray().map((x) => +x.toFixed(1)) : null, hud: g.hud.friends }; });
  const sa = await st(A), sb = await st(B);
  console.log('A', JSON.stringify(sa)); console.log('B', JSON.stringify(sb));
  // how far is each side's view of the friend from the friend's real position (latency ~110 ms + test jitter)
  const d = (u, v) => Math.hypot(u[0] - v[0], u[2] - v[2]);
  console.log('A view of B off by', sa.friend ? d(sa.friend, sb.me).toFixed(1) : 'n/a', 'm | B view of A off by', sb.friend ? d(sb.friend, sa.me).toFixed(1) : 'n/a', 'm');
  await A.screenshot({ path: out + '/o4-drive-host.png' }); await B.screenshot({ path: out + '/o4-drive-guest.png' });
  // tandem: put the guest right beside the host and check car-to-car contact pushes them apart
  const pa = await A.evaluate(() => { const v = window.__app.game.vehicle; return { p: v.position.toArray(), q: v.quaternion.toArray() }; });
  await B.evaluate((pa) => { const g = window.__app.game, v = g.vehicle; g.input.touch.throttle = 0; v.reset(new v.position.constructor(pa.p[0] + 0.8, pa.p[1] + 0.05, pa.p[2]), Math.atan2(2 * (pa.q[0] * pa.q[2] + pa.q[3] * pa.q[1]), 1 - 2 * (pa.q[0] ** 2 + pa.q[1] ** 2))); }, pa);
  await A.evaluate(() => { window.__app.game.input.touch.throttle = 0; });
  await A.waitForTimeout(3000);
  const gap = await A.evaluate(() => { const g = window.__app.game; const r = [...g.remotes.values()][0]; return r && r.visible ? Math.hypot(r.position.x - g.vehicle.position.x, r.position.z - g.vehicle.position.z) : -1; });
  console.log('cars overlapping by 0.8 m -> centre gap after contact', gap.toFixed(2), 'm (car width ~1.8)');
  await A.screenshot({ path: out + '/o5-contact.png' });
  // guest leaves -> host is told, room stays open
  await B.evaluate(() => window.__app.net.close());
  await A.waitForTimeout(1500);
  console.log('after guest left: host status', await A.evaluate(() => window.__app.net.status), '| friend car', await A.evaluate(() => window.__app.game.remotes.size), '| room code', await A.evaluate(() => window.__app.net.code));
  console.log('errors', errors.length);
  await b.close();
})();
