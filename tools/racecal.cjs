// Race bot calibration: the opponents run a race / drift battle on their own (physics only, no rendering)
// while the player's car stays on the grid. Reports lap times, drift scores and recoveries per difficulty.
// node tools/racecal.cjs [race|battle] [map...]   (dev server on :5173 or env PORT; env CAR, DIFFS, BAND=1 keeps the rubber band)
const { chromium } = require('playwright');
(async () => {
  const kind = process.argv[2] || 'race';
  const maps = process.argv.slice(3).length ? process.argv.slice(3) : ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit'];
  const diffs = (process.env.DIFFS || 'easy,medium,hard,oni').split(',');
  const car = process.env.CAR || 's13';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const m of maps) await Promise.all(diffs.map(async (d) => {
    const p = await b.newPage({ viewport: { width: 480, height: 270 } });
    p.on('pageerror', (e) => console.log('pageerror', e.message));
    await p.goto(`http://localhost:${process.env.PORT || 5173}/dev/play.html?map=${m}&car=${car}&quality=perf&mode=${kind}&diff=${d}&len=${kind === 'race' ? 1 : 2}`);
    await p.waitForFunction(() => window.ready, null, { timeout: 300000 });
    const r = await p.evaluate(async ({ band, d }) => {
      window.manual = true;
      const g = window.game; g.simOnly = true;
      if (!band) { window.raceMod.BOT_SKILL[d].catchUp = 0; window.raceMod.BOT_SKILL[d].ease = 0; }
      const R = g.race; let frames = 0;
      const t0 = performance.now();
      let maxOff = 0;
      while (frames < 60 * 420) {
        window.stepFrames(60, 1 / 60); frames += 60;
        if (R.kind === 'race' ? R.racers.every((x) => x.player || x.finish !== null) : R.over) break;
        if (frames % 600 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      const km = R.n * g.pathStep / 1000;
      return {
        km: +km.toFixed(2), simS: Math.round(frames / 60), wallS: +((performance.now() - t0) / 1000).toFixed(1),
        bots: g.bots.map((b, i) => ({ car: b.carId, t: R.racers[i + 1].finish && +R.racers[i + 1].finish.toFixed(1), score: Math.round(R.racers[i + 1].score), best: g.botJudges[i].best, rec: b.recoveries, wall: b.wallFrames, kmh: R.racers[i + 1].finish ? Math.round(km / R.racers[i + 1].finish * 3600) : 0 })),
      };
    }, { band: !!process.env.BAND, d });
    console.log(kind, m, d, r.km + ' km', r.bots.map((x) => `${x.car} ${kind === 'race' ? (x.t ?? 'DNF') + 's' : x.score + ' (best ' + x.best + ')'} rec${x.rec} wall${x.wall}`).join(' | '));
    await p.close();
  }));
  await b.close();
})();
