import { describe, it, expect, beforeEach, vi } from 'vitest';

// The save is read while the module loads, so each case loads the module anew over a stored save.
const KEY = 'kaze-profile-v1';
function storage(init: Record<string, string>) {
  const m = new Map(Object.entries(init));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(),
  });
  return m;
}
const load = async () => { vi.resetModules(); return import('./profile'); };

describe('profile save', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('a stored save is the profile after a start (and is kept as the backup)', async () => {
    const save = JSON.stringify({ money: 123456, level: 7, xp: 9000, owned: ['ae86', 's13', 'r34'], tutorialDone: true });
    const m = storage({ [KEY]: save });
    const p = await load();
    expect(p.loadedFrom).toBe('save');
    expect(p.profile().money).toBe(123456);
    expect(p.profile().owned).toContain('r34');
    expect(p.profile().tutorialDone).toBe(true);
    expect(p.profile().stats.runs).toBe(0); // a block the old save lacks is filled in
    expect(m.get(KEY + '-bak')).toBe(save);
    expect(m.has(KEY + '-corrupt')).toBe(false);
  });

  it('a damaged save falls back to the backup and is set aside, not overwritten', async () => {
    const good = JSON.stringify({ money: 777, owned: ['ae86', 's13', 'fd'] });
    const m = storage({ [KEY]: '{"money": 12', [KEY + '-bak']: good });
    const p = await load();
    expect(p.loadedFrom).toBe('backup');
    expect(p.profile().money).toBe(777);
    expect(m.get(KEY + '-corrupt')).toBe('{"money": 12');
  });

  it('no save at all is a new profile', async () => {
    storage({});
    const p = await load();
    expect(p.loadedFrom).toBe('new');
    expect(p.profile().money).toBe(5000);
  });
});
