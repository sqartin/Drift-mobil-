import { describe, it, expect } from 'vitest';
import { Governor, buildLadder } from './governor';
import { classifyGpu, PRESETS, QUALITY_LEVELS } from './presets';

/** run the governor at a frame rate that depends on the rung it is on */
function run(g: Governor, seconds: number, fpsAt: (level: number) => number, target = 60) {
  let changes = 0, t = 0;
  while (t < seconds) { const dt = 1 / fpsAt(g.level); t += dt; if (g.sample(dt, target)) changes++; }
  return changes;
}

describe('performance governor', () => {
  it('ladder only ever gets cheaper and ends without post or shadows', () => {
    const L = buildLadder(true, true);
    for (let i = 1; i < L.length; i++) {
      expect(L[i].scale).toBeLessThanOrEqual(L[i - 1].scale);
      expect(L[i].fx).toBeLessThanOrEqual(L[i - 1].fx);
      if (!L[i - 1].shadows) expect(L[i].shadows).toBe(false);
      if (L[i - 1].post !== 'full') expect(L[i].post).not.toBe('full');
    }
    expect(L[0]).toEqual({ scale: 1, post: 'full', shadows: true, fx: 1 });
    expect(L[L.length - 1].shadows).toBe(false);
    expect(L[L.length - 1].post).toBe('lite');
    expect(buildLadder(false, false).every((r) => r.post === 'off' && !r.shadows)).toBe(true);
  });

  it('stays put on a device that holds the target', () => {
    const g = new Governor(buildLadder(true, true));
    expect(run(g, 60, () => 60)).toBe(0);
    expect(g.level).toBe(0);
  });

  it('steps down until the frame rate holds, then stops', () => {
    const g = new Governor(buildLadder(true, true));
    // a device that reaches 60 fps from rung 3 on
    run(g, 40, (l) => (l >= 3 ? 60 : 44));
    expect(g.level).toBe(3);
  });

  it('drops two rungs at a time when it is far below target', () => {
    const g = new Governor(buildLadder(true, true));
    const first = (() => { let t = 0; while (t < 10) { t += 1 / 25; if (g.sample(1 / 25, 60)) return g.level; } return -1; })();
    expect(first).toBe(2);
  });

  it('a failed probe is not repeated (no oscillation)', () => {
    const g = new Governor(buildLadder(true, true));
    const fps = (l: number) => (l >= 2 ? 60 : 45);
    run(g, 30, fps);
    expect(g.level).toBe(2);
    // 5 minutes: it may probe rung 1 once, fall back, and must then stay
    const changes = run(g, 300, fps);
    expect(g.level).toBe(2);
    expect(changes).toBeLessThanOrEqual(2);
    expect(g.floor).toBe(2);
  });

  it('recovers quality when the load goes away', () => {
    const g = new Governor(buildLadder(true, true), 4, 0);
    run(g, 120, () => 60);
    expect(g.level).toBe(0);
  });

  it('ignores a single long hitch and the warm-up after a start', () => {
    const g = new Governor(buildLadder(true, true));
    for (let i = 0; i < 20; i++) g.sample(0.09, 60);       // slow warm-up frames inside the settle time
    expect(g.level).toBe(0);
    let changed = false;
    for (let i = 0; i < 600; i++) changed = g.sample(i === 300 ? 0.8 : 1 / 60, 60) || changed;
    expect(changed).toBe(false);
  });

  it('a 30 fps cap is a valid target', () => {
    const g = new Governor(buildLadder(false, true));
    expect(run(g, 60, () => 30, 30)).toBe(0);
  });
});

describe('graphics tiers', () => {
  it('each tier is at least as heavy as the one below', () => {
    for (let i = 1; i < QUALITY_LEVELS.length; i++) {
      const a = PRESETS[QUALITY_LEVELS[i - 1]], b = PRESETS[QUALITY_LEVELS[i]];
      for (const k of ['pixelRatioCap', 'shadowMapSize', 'drawDistance', 'terrainRes', 'treeDensity', 'lodNear', 'particles', 'lightPool'] as const) {
        expect(b[k], `${QUALITY_LEVELS[i]}.${k}`).toBeGreaterThanOrEqual(a[k]);
      }
    }
    expect(PRESETS.perf.shadows).toBe(false);
    expect(PRESETS.perf.postFx).toBe(false);
    expect(!PRESETS.low.worldEnv && PRESETS.low.worldDetail === 0 && PRESETS.high.worldEnv && PRESETS.high.worldDetail === 2).toBe(true);
  });

  it('classifies phone GPUs conservatively', () => {
    expect(classifyGpu('Mali-G52 MC2', true, 8, 4)).toBe('low');
    expect(classifyGpu('Mali-G31', true, 8, 4)).toBe('perf');
    expect(classifyGpu('Mali-G57 MC2', true, 8, 6)).toBe('low');
    expect(classifyGpu('Mali-G78 MP14', true, 8, 8)).toBe('medium');
    expect(classifyGpu('Mali-G715-Immortalis MC11', true, 8, 12)).toBe('high');
    expect(classifyGpu('Adreno (TM) 610', true, 8, 4)).toBe('low');
    expect(classifyGpu('Adreno (TM) 506', true, 8, 3)).toBe('perf');
    expect(classifyGpu('Adreno (TM) 660', true, 8, 8)).toBe('medium');
    expect(classifyGpu('Adreno (TM) 750', true, 8, 12)).toBe('ultra');
    expect(classifyGpu('ANGLE (Unknown Vendor, SomethingNew)', true, 8, 8)).toBe('low');
    expect(classifyGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))', false, 8, 8)).toBe('perf');
    // few cores / little memory: one tier down
    expect(classifyGpu('Adreno (TM) 660', true, 4, 8)).toBe('low');
  });
});
