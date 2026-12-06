// Online modes test: local PeerJS broker + four emulated phones (host, two guests, a late joiner).
// node tools/online-modes-e2e.cjs <outdir> [base]   (needs: node tools/peer-server.cjs 9000, and the app server)
// The host picks Race on the course screen, the guests see the mode in the room, everyone waits on the grid
// until all phones have loaded and gets the lights together; the standings carry the friends' progress and
// finish; a phone joining during the race waits in the room. Then a drift battle with the friends' points.
// No name floats over the friends' cars any more.
const { chromium, devices } = require('playwright');
(async () => {
  const [out, base = 'http://localhost:5173/'] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errors = [];
  const mk = async (tag, name) => {
    const ctx = await b.newContext({ ...devices['Pixel 7 landscape'], deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => { errors.push(tag + ' ' + e.message); console.log(tag, 'pageerror', e.message); });
    p.on('console', (m) => { if (m.type() === 'error') { errors.push(tag + ' ' + m.text()); console.log(tag, 'console.error', m.text().slice(0, 200)); } });
    await p.addInitScript(() => { const k = 'kaze-profile-v1'; if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ tutorialDone: true, money: 5000 })); });
    await p.goto(base + '?broker=127.0.0.1:9000');
    await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
    await p.evaluate((name) => window.__app.updateSettings({ quality: 'perf', shadows: false, postFx: false, language: 'tr', playerName: name, car: 'ae86', onlineMode: 'free', raceLength: 1 }), name);
    await p.tap('.tap-start'); await p.waitForTimeout(500);
    await p.tap('#menu nav button[data-go=online]'); await p.waitForTimeout(300);
    return p;
  };
  const join = async (p, code) => { await p.fill('#online [data-m=code]', code); await p.tap('#online [data-m=join]'); };
  const P = [];
  for (const [i, n] of ['Ali', 'Can', 'Ece', 'Mert'].entries()) P.push(await mk('P' + i, n));
  const [A, G1, G2, L] = P, room = [A, G1, G2];
  await A.tap('#online [data-m=host]');
  await A.waitForSelector('#online .roomcode', { timeout: 20000 });
  const code = (await A.textContent('#online .roomcode')).trim();
  for (const g of [G1, G2]) { await join(g, code); await g.waitForFunction(() => window.__app.net.status === 'connected', null, { timeout: 30000 }); }
  await A.waitForFunction(() => window.__app.net.players.size === 2, null, { timeout: 30000 });

  // ---- the host chooses Race (1 lap) on the course screen: mode button -> online mode screen
  await A.tap('#online [data-m=course]'); await A.waitForTimeout(500);
  await A.tap('#maps [data-m=mode]'); await A.waitForTimeout(400);
  const shown = await A.evaluate(() => [...document.querySelectorAll('#modes [data-mode]')].filter((b) => b.style.display !== 'none').map((b) => b.dataset.mode).join(','));
  console.log('online mode screen offers:', shown, '| title:', await A.textContent('#modes .title'));
  await A.tap('#modes [data-mode=race]'); await A.waitForTimeout(200);
  await A.tap('#modes [data-l="1"]'); await A.waitForTimeout(200);
  await A.screenshot({ path: out + '/m1-modes.png' });
  await A.tap('#modes [data-m=next]'); await A.waitForTimeout(500);
  console.log('course screen: mode', (await A.textContent('#maps [data-m=modename]')).trim(), '·', (await A.textContent('#maps [data-m=modesub]')).trim(), '| start button:', (await A.textContent('#maps [data-m=go]')).trim(), '| parking lot card:', await A.evaluate(() => document.querySelectorAll('#maps .mapcard')[7].innerText.replace(/\n/g, ' ').slice(0, 60)));
  await A.screenshot({ path: out + '/m2-maps.png' });
  await G1.waitForTimeout(800);
  console.log('guest room shows:', await G1.evaluate(() => document.querySelector('#online .roommode')?.innerText.replace(/\n/g, ' ')));
  await G1.screenshot({ path: out + '/m3-guest-room.png' });

  // ---- start on the touge: every phone waits on the grid, the lights go out together
  // (in the page: when the lights went out, and whether the car stood on the grid with the waiting notice)
  for (const p of room) await p.evaluate(() => { window.__goAt = 0; window.__waitSeen = ''; window.__loadedAt = 0; window.__goMsg = 0; const n = window.__app.net, f = n.onGo; n.onGo = () => { if (!window.__goMsg) window.__goMsg = Date.now(); f(); }; const t = setInterval(() => { const g = window.__app.game; if (!g || !g.race) return; if (g.waitGo && !window.__loadedAt) window.__loadedAt = Date.now(); if (window.__app.mode !== 'game') return; const el = document.querySelector('#hud .countdown.wait.on'); if (g.waitGo && el) window.__waitSeen = el.innerText; if (!g.waitGo) { window.__goAt = Date.now(); clearInterval(t); } }, 5); });
  await A.evaluate(() => { const c = document.querySelectorAll('#maps .mapcard')[0]; c.click(); });
  await A.waitForTimeout(200); await A.tap('#maps [data-m=go]');
  await Promise.all(room.map((p) => p.waitForFunction(() => window.__goAt > 0, null, { timeout: 400000 })));
  const goAt = await Promise.all(room.map((p) => p.evaluate(() => window.__goAt)));
  console.log('waiting on the grid before the lights:', JSON.stringify(await Promise.all(room.map((p) => p.evaluate(() => window.__waitSeen)))));
  const t0 = Math.min(...goAt);
  const tl0 = await Promise.all(room.map((p) => p.evaluate(() => ({ loaded: window.__loadedAt, msg: window.__goMsg, go: window.__goAt }))));
  // (the start signal releases the car at once; "seen in the page" can lag by seconds when the emulated phones
  // starve each other's main threads)
  const tl = tl0;
  console.log('start signal spread across the phones:', Math.max(...tl.map((x) => x.msg)) - Math.min(...tl.map((x) => x.msg)), 'ms | per phone (ms from the first): loaded on the grid / start signal / release seen in the page', tl.map((x) => [x.loaded ? x.loaded - t0 : '-', x.msg ? x.msg - t0 : '-', x.go - t0].join(' / ')).join(' | '));
  await Promise.all(room.map((p) => p.waitForFunction(() => window.__app.game.countdown === 0 && !window.__app.game.waitGo, null, { timeout: 30000 })));
  const grid = await Promise.all(room.map((p) => p.evaluate(() => { const g = window.__app.game; return { me: window.__app.net.selfId, grid: g.grid.join(','), racers: g.race.racers.length, pos: [g.vehicle.position.x, g.vehicle.position.z] }; })));
  let minGap = Infinity; for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) minGap = Math.min(minGap, Math.hypot(grid[i].pos[0] - grid[j].pos[0], grid[i].pos[1] - grid[j].pos[1]));
  console.log('grid', grid.map((x) => `slot ${x.me}: grid ${x.grid}, ${x.racers} racers`).join(' | '), '| closest two cars', minGap.toFixed(1), 'm');
  // no name tag over a friend's car (it used to be a sprite drawn through everything)
  const sprites = await A.evaluate(() => { let n = 0, lamps = 0; for (const r of window.__app.game.remotes.values()) r.view.root.traverse((o) => { if (o.isSprite) { if (o.material.depthTest === false) n++; else lamps++; } }); return n + ' (lamp glows: ' + lamps + ')'; });
  console.log('name tags over the friends\' cars:', sprites);
  // drive: different throttle so the order is clear
  await A.evaluate(() => { window.__app.input.touch.throttle = 1; });
  await G1.evaluate(() => { window.__app.input.touch.throttle = 0.7; });
  await G2.evaluate(() => { window.__app.input.touch.throttle = 0.4; });
  await A.waitForTimeout(7000);
  const boards = await Promise.all(room.map((p) => p.evaluate(() => document.querySelector('#hud .raceboard[data-q=rboard]').innerText.replace(/\n/g, ' ') + ' | netboard on: ' + document.querySelector('#hud .netboard').classList.contains('on'))));
  boards.forEach((x, i) => console.log('board on phone', i, ':', x));
  const progs = await Promise.all(room.map((p) => p.evaluate(() => { const g = window.__app.game; return { me: window.__app.net.selfId, own: +g.race.racers[0].tracker.prog.toFixed(1), seen: g.race.racers.slice(1).map((r) => r.name + ' ' + r.tracker.prog.toFixed(1)).join(', ') }; })));
  progs.forEach((x) => console.log('slot', x.me, 'own progress', x.own, '| sees', x.seen));
  await A.screenshot({ path: out + '/m5-race-host.png' }); await G2.screenshot({ path: out + '/m5-race-guest.png' });

  // a fourth phone joins during the race: it waits in the room
  await join(L, code);
  await L.waitForFunction(() => window.__app.net.status === 'connected', null, { timeout: 30000 });
  await L.waitForTimeout(1500);
  console.log('late joiner: mode', await L.evaluate(() => window.__app.mode), '| room says:', await L.evaluate(() => document.querySelector('#online .ostatus').innerText.split('\n').filter((l) => /yarış|Yarış/.test(l)).join(' / ')));
  await L.screenshot({ path: out + '/m6-late.png' });

  // the finish: shorten the race for the test (the course is 2+ km) - the host first, then the guests
  const finish = (p) => p.evaluate(() => { const R = window.__app.game.race; R.racers[0].tracker.prog = R.goal - 3; });
  await finish(A);
  await A.waitForFunction(() => window.__app.menus.current === 'results', null, { timeout: 30000 });
  await G1.waitForTimeout(800);
  console.log('guest 1 board after the host finished:', await G1.evaluate(() => document.querySelector('#hud .raceboard[data-q=rboard]').innerText.replace(/\n/g, ' ')));
  await finish(G2); await G2.waitForTimeout(1500); await finish(G1);
  await Promise.all([G1, G2].map((p) => p.waitForFunction(() => window.__app.menus.current === 'results', null, { timeout: 30000 })));
  for (const [i, p] of room.entries()) console.log('results phone', i, ':', await p.evaluate(() => document.querySelector('#results .standings').innerText.replace(/\n/g, ' ') + ' || ' + document.querySelector('#results [data-m=rewards]').innerText.replace(/\n/g, ' ')));
  await G1.screenshot({ path: out + '/m7-results.png' });

  // ---- drift battle (shortened): the friends' points
  for (const p of room) await p.evaluate(() => window.__app.menus.show('online'));
  await A.waitForTimeout(1500);
  console.log('late joiner after the race:', await L.evaluate(() => (document.querySelector('#online .ostatus').innerText.match(/yarış sürüyor/i) ? 'still told to wait' : 'free to play') + ', players ' + (window.__app.net.players.size + 1)));
  await A.evaluate(() => window.__app.updateSettings({ onlineMode: 'battle' }));
  await A.waitForTimeout(800);
  console.log('guest room shows:', await G1.evaluate(() => document.querySelector('#online .roommode')?.innerText.replace(/\n/g, ' ')));
  const all = [A, G1, G2, L];
  await A.tap('#online [data-m=course]');
  await A.waitForTimeout(400);
  await A.tap('#maps [data-m=go]');
  await Promise.all(all.map((p) => p.waitForFunction(() => { const g = window.__app.game; return g && window.__app.mode === 'game' && g.race && !g.waitGo && g.countdown === 0; }, null, { timeout: 400000 })));
  console.log('battle: racers on each phone', (await Promise.all(all.map((p) => p.evaluate(() => window.__app.game.race.racers.length)))).join(','));
  for (const p of all) await p.evaluate(() => { const R = window.__app.game.race; R.length = 8; window.__app.input.touch.throttle = 0.9; window.__app.input.touch.steer = 0.6; });
  await A.waitForTimeout(2000);
  // (points for the test: drifting at a few frames a second does not get far) - each phone banks its own
  for (const [i, p] of all.entries()) await p.evaluate((k) => { window.__app.game.scorer.total = 1000 * k; }, [3, 1, 4, 2][i]);
  await Promise.all(all.map((p) => p.waitForFunction(() => window.__app.menus.current === 'results', null, { timeout: 60000 })));
  for (const [i, p] of all.entries()) console.log('battle results phone', i, ':', await p.evaluate(() => document.querySelector('#results .standings').innerText.replace(/\n/g, ' ')));
  await A.screenshot({ path: out + '/m8-battle-results.png' });
  console.log('errors', errors.length);
  await b.close();
})();
