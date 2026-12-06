// Five-player online test: local PeerJS broker + six emulated phones in separate browser contexts.
// node tools/online5-e2e.cjs <outdir> [base] [map]   (needs: node tools/peer-server.cjs 9000, and the app server)
// Host + 4 guests join one room, a sixth phone is refused (room full), everyone drives the same course and
// sees the other four cars where they really are; one guest leaves, another joins during the run.
const { chromium, devices } = require('playwright');
(async () => {
  const [out, base = 'http://localhost:5173/', map = 'touge'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errors = [];
  const mk = async (tag, name, car) => {
    const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => { errors.push(tag + ' ' + e.message); console.log(tag, 'pageerror', e.message); });
    p.on('console', (m) => { if (m.type() === 'error') { errors.push(tag + ' ' + m.text()); console.log(tag, 'console.error', m.text().slice(0, 200)); } });
    await p.addInitScript(() => { const k = 'kaze-profile-v1'; if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ tutorialDone: true, money: 5000 })); });
    await p.goto(base + '?broker=127.0.0.1:9000');
    await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
    await p.evaluate(({ name, car }) => window.__app.updateSettings({ quality: 'perf', shadows: false, postFx: false, language: 'tr', playerName: name, car }), { name, car });
    await p.tap('.tap-start'); await p.waitForTimeout(500);
    await p.tap('#menu nav button[data-go=online]'); await p.waitForTimeout(300);
    return p;
  };
  const join = async (p, code) => { await p.fill('#online [data-m=code]', code); await p.tap('#online [data-m=join]'); };
  const cars = ['s15', 'fc', 'ae86', 's13', 'r34', 'fd'];
  const names = ['Ali', 'Can', 'Ece', 'Deniz', 'Mert', 'Zeynep'];
  const P = [];
  for (let i = 0; i < 6; i++) P.push(await mk('P' + i, names[i], 'ae86'));
  const [A, ...G] = P;
  await A.tap('#online [data-m=host]');
  await A.waitForSelector('#online .roomcode', { timeout: 20000 });
  const code = (await A.textContent('#online .roomcode')).trim();
  console.log('room code', code);
  for (let i = 0; i < 4; i++) { await join(G[i], code); await G[i].waitForFunction(() => window.__app.net.status === 'connected', null, { timeout: 30000 }); }
  await A.waitForFunction(() => window.__app.net.players.size === 4, null, { timeout: 30000 });
  for (const p of [A, ...G.slice(0, 4)]) await p.waitForFunction(() => window.__app.net.players.size === 4, null, { timeout: 30000 });
  const who = async (p) => p.evaluate(() => ({ me: window.__app.net.selfId, others: [...window.__app.net.players].map(([id, i]) => id + ':' + i.name).join(' ') }));
  for (const p of [A, ...G.slice(0, 4)]) console.log('room', JSON.stringify(await who(p)));
  await A.waitForTimeout(2500); // pings
  await A.screenshot({ path: out + '/r1-room-host.png' }); await G[2].screenshot({ path: out + '/r1-room-guest.png' });
  // a sixth phone: refused
  await join(G[4], code);
  await G[4].waitForFunction(() => window.__app.net.status === 'error' || window.__app.net.status === 'closed', null, { timeout: 30000 });
  console.log('sixth phone:', await G[4].evaluate(() => window.__app.net.status + ' / ' + window.__app.net.error), '| host still has', await A.evaluate(() => window.__app.net.players.size), 'guests');
  await G[4].screenshot({ path: out + '/r2-full.png' });
  // host starts the run
  await A.tap('#online [data-m=course]'); await A.waitForTimeout(600);
  await A.evaluate((map) => { const cards = [...document.querySelectorAll('#maps .mapcard')]; const i = ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit', 'industrial', 'parking'].indexOf(map); cards[i].click(); }, map);
  await A.waitForTimeout(200); await A.tap('#maps [data-m=go]');
  const inGame = (p, n) => p.waitForFunction((n) => window.__app.mode === 'game' && window.__app.game && window.__app.game.remotes.size === n && window.__app.game.countdown === 0, n, { timeout: 400000 });
  await Promise.all([A, ...G.slice(0, 4)].map((p) => inGame(p, 4)));
  console.log('all five in game');
  const pos = async (p) => p.evaluate(() => { const g = window.__app.game, v = g.vehicle; return { id: window.__app.net.selfId, me: [v.position.x, v.position.z], seen: Object.fromEntries([...g.remotes].map(([id, r]) => [id, r.visible ? [r.position.x, r.position.z] : null])) }; });
  let S = await Promise.all([A, ...G.slice(0, 4)].map(pos));
  let minGap = Infinity; for (let i = 0; i < 5; i++) for (let j = 0; j < i; j++) minGap = Math.min(minGap, Math.hypot(S[i].me[0] - S[j].me[0], S[i].me[1] - S[j].me[1]));
  console.log('start grid: closest two cars', minGap.toFixed(1), 'm apart');
  // everyone drives for a while
  for (const p of [A, ...G.slice(0, 4)]) await p.evaluate(() => { window.__app.input.touch.throttle = 0.8; });
  await A.waitForTimeout(6000);
  S = await Promise.all([A, ...G.slice(0, 4)].map(pos));
  const real = Object.fromEntries(S.map((s) => [s.id, s.me]));
  let worst = 0, missing = 0;
  for (const s of S) for (const [id, q] of Object.entries(s.seen)) { if (!q) { missing++; continue; } worst = Math.max(worst, Math.hypot(q[0] - real[id][0], q[1] - real[id][1])); }
  console.log('each phone sees the other four: missing', missing, '| worst position error', worst.toFixed(1), 'm (cars move ~15 m/s, view is ~110 ms behind + test jitter)');
  await A.screenshot({ path: out + '/r3-drive-host.png' }); await G[1].screenshot({ path: out + '/r3-drive-guest.png' });
  console.log('host board:', await A.evaluate(() => document.querySelector('#hud .netboard').innerText.replace(/\n/g, ' | ')));
  // one guest leaves the room
  const leftId = await G[1].evaluate(() => window.__app.net.selfId);
  await G[1].evaluate(() => window.__app.net.close());
  await A.waitForTimeout(2000);
  console.log('guest', leftId, 'left: host sees', await A.evaluate(() => window.__app.game.remotes.size), 'cars,', 'guest 3 sees', await G[2].evaluate(() => window.__app.game.remotes.size));
  // the sixth phone tries again: there is room now, and it is sent straight into the run
  await G[4].evaluate(() => window.__app.menus.show('online'));
  await join(G[4], code);
  await G[4].waitForFunction(() => window.__app.mode === 'game' && window.__app.game && window.__app.game.countdown === 0, null, { timeout: 400000 });
  await A.waitForFunction(() => window.__app.game.remotes.size === 4 && [...window.__app.game.remotes.values()].every((r) => r.visible), null, { timeout: 60000 }).catch(() => {});
  console.log('late joiner: slot', await G[4].evaluate(() => window.__app.net.selfId), '| sees', await G[4].evaluate(() => window.__app.game.remotes.size), 'cars | host sees', await A.evaluate(() => [...window.__app.game.remotes.values()].filter((r) => r.visible).length), 'visible cars');
  await G[4].waitForTimeout(1500);
  await G[4].screenshot({ path: out + '/r4-late-join.png' });
  console.log('errors', errors.length);
  await b.close();
})();
