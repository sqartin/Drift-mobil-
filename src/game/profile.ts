// Player profile & progression: XP / level / money, car ownership, performance parts, drift-zone stars, map
// missions, daily / weekly tasks, login streak, achievements, local records and lifetime stats.
// Everything is local (localStorage), failure tolerant, and versioned.
import { CAR_SPECS, CarSpec, specById } from '../sim/specs';
import type { CarClass } from './challenge';
import { RaceResult, winPrize, placePrize, firstWinBonus } from './race';
import { productById, PREMIUM_RUN_BONUS, PREMIUM_LOGIN_BONUS } from '../store/catalog';

/** every course id (kept here so the profile doesn't import the map builders) */
export const ALL_MAPS = ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit', 'industrial', 'parking'];

// ---------------- economy tables ----------------
/** cars in unlock order: level needed and price (AE86 and S13 are owned from the start) */
export const CAR_SHOP: Record<string, { level: number; price: number }> = {
  ae86: { level: 1, price: 0 }, s13: { level: 1, price: 0 }, fc: { level: 3, price: 18000 }, s180: { level: 4, price: 26000 },
  s15: { level: 6, price: 38000 }, fd: { level: 8, price: 52000 }, z33: { level: 10, price: 60000 }, r34: { level: 13, price: 85000 },
  jza80: { level: 16, price: 110000 },
};

export type PartId = 'engine' | 'turbo' | 'tires' | 'diff' | 'suspension' | 'weight';
export const PARTS: { id: PartId; name: string; desc: string; prices: number[] }[] = [
  { id: 'engine', name: 'Engine', desc: '+6 % torque per stage (intake, exhaust, ECU)', prices: [4000, 9000, 16000] },
  { id: 'turbo', name: 'Turbo / Induction', desc: 'Turbo: +12 % boost & faster spool per stage. NA: +4 % torque (ITBs, cams)', prices: [5000, 11000, 20000] },
  { id: 'tires', name: 'Tyres', desc: '+3 % grip per stage (stickier compound)', prices: [3000, 7000, 13000] },
  { id: 'diff', name: 'Differential', desc: 'Tighter LSD: more lock on power and coast (easier, longer drifts)', prices: [3500, 8000, 14000] },
  { id: 'suspension', name: 'Suspension', desc: 'Stiffer springs / anti-roll bars: +8 % per stage, less body roll', prices: [3000, 7000, 12000] },
  { id: 'weight', name: 'Weight reduction', desc: '-2.5 % mass per stage (stripped interior, carbon panels)', prices: [4000, 9000, 15000] },
];

/** car spec with the profile's performance parts applied (stock = unchanged spec object values) */
export function applyUpgrades(base: CarSpec, up: Partial<Record<PartId, number>> | undefined): CarSpec {
  if (!up) return base;
  const L = (k: PartId) => Math.max(0, Math.min(3, up[k] ?? 0));
  if (!Object.values(up).some((x) => (x ?? 0) > 0)) return base;
  const s: CarSpec = { ...base, torqueCurve: base.torqueCurve.map((p) => ({ ...p })), diff: { ...base.diff }, turbo: base.turbo ? { ...base.turbo } : null };
  const eng = 1 + 0.06 * L('engine') + (base.turbo ? 0 : 0.04 * L('turbo'));
  s.torqueCurve = s.torqueCurve.map((p) => ({ rpm: p.rpm, nm: p.nm * eng }));
  if (s.turbo && base.turbo) {
    s.turbo.maxBoost *= 1 + 0.12 * L('turbo'); s.turbo.spoolRate *= 1 + 0.1 * L('turbo');
    // The torque curve is the torque at full boost; off boost the engine gives curve / (1 + maxBoost). More
    // boost therefore lifts the curve and leaves the off-boost torque where it was. (The part used to raise
    // only the boost figure: no extra torque at all, and less torque while the turbo was still spooling.)
    const g = (1 + s.turbo.maxBoost) / (1 + base.turbo.maxBoost);
    s.torqueCurve = s.torqueCurve.map((p) => ({ rpm: p.rpm, nm: p.nm * g }));
  }
  s.gripFront *= 1 + 0.03 * L('tires'); s.gripRear *= 1 + 0.03 * L('tires');
  s.diff.preload += 40 * L('diff'); s.diff.power = Math.min(0.9, s.diff.power + 0.08 * L('diff')); s.diff.coast = Math.min(0.8, s.diff.coast + 0.06 * L('diff'));
  const k = 1 + 0.08 * L('suspension');
  s.springFront *= k; s.springRear *= k; s.arbFront *= k; s.arbRear *= k; s.damperFront *= Math.sqrt(k); s.damperRear *= Math.sqrt(k);
  s.mass *= 1 - 0.025 * L('weight');
  return s;
}

// ---------------- levels ----------------
export const xpForLevel = (lvl: number) => Math.round(1500 * (lvl - 1) + 400 * (lvl - 1) * (lvl - 1)); // total XP to reach lvl
export function levelFromXp(xp: number) { let l = 1; while (l < 60 && xp >= xpForLevel(l + 1)) l++; return l; }

// ---------------- missions (per map), achievements ----------------
export interface RunResult {
  map: string; car: string; score: number; bestCombo: number; maxAngle: number; driftKm: number; time: number;
  stars: number[]; conesHit: number; tandemSec: number; transitions: number; zonesDone: number; quit: boolean;
  /** play mode of the run; the course records and the personal best count free and medal runs only */
  mode?: 'free' | 'tandem' | 'challenge' | 'race' | 'battle';
  /** medal challenge outcome (challenge mode only); value = points or lap seconds, null = not finished */
  challenge?: { map: string; cls: CarClass; kind: 'score' | 'time'; value: number | null; medal: number; targets: [number, number, number] };
  /** race / drift battle against bots */
  race?: RaceResult;
}
type MissionCheck = (r: RunResult, p: Profile) => boolean;
export interface Mission { id: string; text: string; reward: number; check: MissionCheck }
/** best medal on a course over all classes */
const medalCount = (p: Profile, map: string) => Math.max(0, ...Object.values(p.medals[map] ?? {}).map((m) => m.medal));
const totalMedals = (p: Profile, min: number) => Object.values(p.medals).reduce((a, m) => a + Object.values(m).filter((x) => x.medal >= min).length, 0);
const mapStars = (p: Profile, map: string) => Object.values(p.stars[map] ?? {}).reduce((a, b) => a + b, 0);
export const MAP_MISSIONS: Record<string, Mission[]> = {
  touge: [
    { id: 'touge-1', text: 'Score 15,000 in one run', reward: 3000, check: (r) => r.score >= 15000 },
    { id: 'touge-2', text: 'Collect 10 zone stars on Kuroyama', reward: 5000, check: (_r, p) => mapStars(p, 'touge') >= 10 },
    { id: 'touge-3', text: 'Drift 1.5 km in one run', reward: 6000, check: (r) => r.driftKm >= 1.5 },
    { id: 'touge-4', text: 'Hold a 45° drift', reward: 4000, check: (r) => r.maxAngle >= 45 },
    { id: 'touge-5', text: 'Tandem 30 s behind the AI leader', reward: 8000, check: (r) => r.tandemSec >= 30 },
  ],
  night: [
    { id: 'night-1', text: 'Score 12,000 in one run', reward: 3000, check: (r) => r.score >= 12000 },
    { id: 'night-2', text: 'Collect 9 zone stars on Hakuro', reward: 5000, check: (_r, p) => mapStars(p, 'night') >= 9 },
    { id: 'night-3', text: 'Combo of 8,000 points', reward: 6000, check: (r) => r.bestCombo >= 8000 },
    { id: 'night-4', text: 'Tandem 20 s behind the AI leader', reward: 7000, check: (r) => r.tandemSec >= 20 },
  ],
  industrial: [
    { id: 'ind-1', text: 'Score 10,000 in one run', reward: 3000, check: (r) => r.score >= 10000 },
    { id: 'ind-2', text: 'Knock over 15 cones', reward: 2500, check: (r) => r.conesHit >= 15 },
    { id: 'ind-3', text: 'Collect 7 zone stars at Wangan', reward: 5000, check: (_r, p) => mapStars(p, 'industrial') >= 7 },
    { id: 'ind-4', text: '6 transitions in one run', reward: 4000, check: (r) => r.transitions >= 6 },
  ],
  usui: [
    { id: 'usui-1', text: 'Score 15,000 in one run', reward: 3000, check: (r) => r.score >= 15000 },
    { id: 'usui-2', text: 'Collect 9 zone stars on Usui', reward: 5000, check: (_r, p) => mapStars(p, 'usui') >= 9 },
    { id: 'usui-3', text: 'Win a silver medal on Usui', reward: 5000, check: (_r, p) => medalCount(p, 'usui') >= 2 },
  ],
  akagi: [
    { id: 'akagi-1', text: 'Finish the Akagi stage', reward: 3000, check: (r) => r.challenge?.map === 'akagi' && r.challenge.value !== null },
    { id: 'akagi-2', text: 'Gold on Akagi in any class', reward: 8000, check: (_r, p) => medalCount(p, 'akagi') >= 3 },
    { id: 'akagi-3', text: 'Drift 1 km on gravel at Akagi', reward: 5000, check: (r) => r.map === 'akagi' && r.driftKm >= 1 },
  ],
  canyon: [
    { id: 'canyon-1', text: 'Finish the Kagami stage', reward: 3000, check: (r) => r.challenge?.map === 'canyon' && r.challenge.value !== null },
    { id: 'canyon-2', text: 'Gold on Kagami in any class', reward: 8000, check: (_r, p) => medalCount(p, 'canyon') >= 3 },
    { id: 'canyon-3', text: 'Hold a 50° slide on gravel', reward: 5000, check: (r) => r.map === 'canyon' && r.maxAngle >= 50 },
  ],
  circuit: [
    { id: 'circ-1', text: 'Score 20,000 in one run', reward: 3500, check: (r) => r.score >= 20000 },
    { id: 'circ-2', text: 'Combo of 10,000 points', reward: 6000, check: (r) => r.bestCombo >= 10000 },
    { id: 'circ-3', text: 'Gold at Minami in any class', reward: 8000, check: (_r, p) => medalCount(p, 'circuit') >= 3 },
  ],
  parking: [
    { id: 'park-1', text: 'Score 10,000 in one run', reward: 3000, check: (r) => r.score >= 10000 },
    { id: 'park-2', text: 'Collect 7 zone stars at Daikoku', reward: 5000, check: (_r, p) => mapStars(p, 'parking') >= 7 },
    { id: 'park-3', text: 'Hold a 55° drift', reward: 5000, check: (r) => r.maxAngle >= 55 },
  ],
};

export const ACHIEVEMENTS: { id: string; name: string; desc: string; check: (p: Profile, r?: RunResult) => boolean }[] = [
  { id: 'first', name: 'First slide', desc: 'Finish your first run', check: (p) => p.stats.runs >= 1 },
  { id: 'k1', name: 'Getting sideways', desc: '1,000 points in one run', check: (_p, r) => !!r && r.score >= 1000 },
  { id: 'k25', name: 'Touge regular', desc: '25,000 points in one run', check: (_p, r) => !!r && r.score >= 25000 },
  { id: 'k100', name: 'Legend of the pass', desc: '100,000 points in one run', check: (_p, r) => !!r && r.score >= 100000 },
  { id: 'a60', name: 'Full lock', desc: 'Hold a 60° drift', check: (_p, r) => !!r && r.maxAngle >= 60 },
  { id: 'combo10', name: 'Never let go', desc: 'A 10,000 point combo', check: (_p, r) => !!r && r.bestCombo >= 10000 },
  { id: 'km10', name: '10 km sideways', desc: 'Drift 10 km in total', check: (p) => p.stats.driftKm >= 10 },
  { id: 'star1', name: 'Zone hunter', desc: 'Earn a 3-star zone', check: (p) => Object.values(p.stars).some((m) => Object.values(m).some((s) => s >= 3)) },
  { id: 'star50', name: 'Star collector', desc: '40 zone stars in total', check: (p) => Object.values(p.stars).reduce((a, m) => a + Object.values(m).reduce((x, y) => x + y, 0), 0) >= 40 },
  { id: 'cones', name: 'Cone killer', desc: 'Knock over 100 cones', check: (p) => p.stats.cones >= 100 },
  { id: 'tandem', name: 'Door to door', desc: '60 s of tandem in total', check: (p) => p.stats.tandemSec >= 60 },
  { id: 'garage3', name: 'Collector', desc: 'Own 3 cars', check: (p) => p.owned.length >= 3 },
  { id: 'garage9', name: 'Full garage', desc: 'Own every car', check: (p) => p.owned.length >= CAR_SPECS.length },
  { id: 'tuned', name: 'Fully built', desc: 'Max every part on one car', check: (p) => Object.values(p.upgrades).some((u) => PARTS.every((x) => (u[x.id] ?? 0) >= 3)) },
  { id: 'race1', name: 'Checkered flag', desc: 'Win a race against the bots', check: (p) => raceWins(p, 'race') >= 1 },
  { id: 'battle1', name: 'Drift king', desc: 'Win a drift battle', check: (p) => raceWins(p, 'battle') >= 1 },
  { id: 'racehard', name: 'No mercy', desc: 'Win on Hard difficulty', check: (p) => raceWins(p, '', 'hard') + raceWins(p, '', 'oni') >= 1 },
  { id: 'raceoni', name: 'Oni slayer', desc: 'Win on Oni difficulty', check: (p) => raceWins(p, '', 'oni') >= 1 },
  { id: 'race10', name: 'Bot hunter', desc: '10 wins against the bots', check: (p) => raceWins(p) >= 10 },
  { id: 'lvl10', name: 'Rising star', desc: 'Reach level 10', check: (p) => p.level >= 10 },
  { id: 'streak7', name: 'Every day', desc: '7-day login streak', check: (p) => p.daily.streak >= 7 },
  { id: 'maps', name: 'Road trip', desc: 'Drive on every course', check: (p) => ALL_MAPS.every((m) => p.stats.maps.includes(m)) },
  { id: 'medal1', name: 'On the podium', desc: 'Win any medal', check: (p) => totalMedals(p, 1) >= 1 },
  { id: 'gold1', name: 'Gold standard', desc: 'Win a gold medal', check: (p) => totalMedals(p, 3) >= 1 },
  { id: 'gold10', name: 'Champion', desc: '10 gold medals', check: (p) => totalMedals(p, 3) >= 10 },
  { id: 'rally', name: 'Gravel rat', desc: 'Finish a rally stage', check: (p) => ['akagi', 'canyon'].some((m) => Object.values(p.medals[m] ?? {}).some((x) => x.best > 0)) },
  { id: 'classS', name: 'S-class', desc: 'Win a medal in class S', check: (p) => Object.values(p.medals).some((m) => (m.S?.medal ?? 0) >= 1) },
];

// ---------------- daily / weekly ----------------
export interface DailyTask { id: string; text: string; kind: 'score' | 'driftKm' | 'stars' | 'tandem' | 'car' | 'runs'; target: number; car?: string; progress: number; done: boolean; claimed: boolean; reward: number }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const weekNo = () => Math.floor((Date.now() / 86400000 + 3) / 7); // weeks since epoch (Thursday-based)
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); }
function hash(s: string) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function makeDaily(date: string, owned: string[]): DailyTask[] {
  const r = rng(hash(date));
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const car = pick(owned);
  const pool: Omit<DailyTask, 'progress' | 'done' | 'claimed'>[] = [
    { id: 'd-score', kind: 'score', text: 'Score 12,000 in one run', target: 12000, reward: 2500 },
    { id: 'd-km', kind: 'driftKm', text: 'Drift 2 km today', target: 2, reward: 3000 },
    { id: 'd-stars', kind: 'stars', text: 'Earn 6 zone stars today', target: 6, reward: 3000 },
    { id: 'd-tandem', kind: 'tandem', text: 'Tandem 20 s with the AI today', target: 20, reward: 3500 },
    { id: 'd-car', kind: 'car', car, text: `Score 8,000 with the ${specById(car).name}`, target: 8000, reward: 3000 },
    { id: 'd-runs', kind: 'runs', text: 'Finish 3 runs today', target: 3, reward: 2000 },
  ];
  const out: DailyTask[] = [];
  while (out.length < 3) { const t = pick(pool); if (!out.some((o) => o.id === t.id)) out.push({ ...t, progress: 0, done: false, claimed: false }); }
  return out;
}
export function weeklyChallenge() {
  const w = weekNo(), r = rng(w * 7919 + 13);
  const maps = ['touge', 'usui', 'night', 'circuit', 'industrial', 'parking'];
  const cars = CAR_SPECS.map((c) => c.id);
  return { week: w, map: maps[Math.floor(r() * maps.length)], car: cars[Math.floor(r() * cars.length)], tiers: [15000, 40000, 80000], rewards: [4000, 10000, 25000] };
}

// ---------------- profile ----------------
export interface RecordEntry { score: number; car: string; date: number }
export interface Profile {
  v: 1;
  xp: number; level: number; money: number;
  owned: string[];
  upgrades: Record<string, Partial<Record<PartId, number>>>;
  stars: Record<string, Record<string, number>>;
  missions: Record<string, boolean>;
  achievements: Record<string, number>;
  daily: { date: string; tasks: DailyTask[]; streak: number; lastLogin: string; loginClaimed: boolean };
  weekly: { week: number; best: number; claimed: number[] };
  records: Record<string, RecordEntry[]>;
  /** medal challenges: course -> class -> best medal and best value (points, or lap seconds) */
  medals: Record<string, Partial<Record<CarClass, { medal: number; best: number }>>>;
  stats: { runs: number; driftKm: number; cones: number; tandemSec: number; totalScore: number; maps: string[] };
  /** races against bots: starts and wins per "kind:course:difficulty" */
  race: { starts: number; wins: Record<string, number> };
  tutorialDone: boolean;
  /** store purchases: what the player owns, and every purchase token already paid out (a purchase that
   *  comes back after a crash or a reinstall is never paid twice) */
  iap: { premium: boolean; noAds: boolean; starter: boolean; granted: string[] };
  /** rewarded ads: free yen watched today */
  ads: { day: string; free: number };
}
/** wins against the bots, optionally only one mode ('race' / 'battle') and / or one difficulty */
export function raceWins(p: Profile, kind = '', difficulty = '', map = '') {
  let n = 0;
  for (const [k, v] of Object.entries(p.race?.wins ?? {})) { const [a, m, d] = k.split(':'); if ((!kind || a === kind) && (!difficulty || d === difficulty) && (!map || m === map)) n += v; }
  return n;
}
const KEY = 'kaze-profile-v1';
function fresh(): Profile {
  return {
    v: 1, xp: 0, level: 1, money: 5000, owned: ['ae86', 's13'], upgrades: {}, stars: {}, missions: {}, achievements: {},
    daily: { date: '', tasks: [], streak: 0, lastLogin: '', loginClaimed: false }, weekly: { week: 0, best: 0, claimed: [] },
    records: {}, medals: {}, stats: { runs: 0, driftKm: 0, cones: 0, tandemSec: 0, totalScore: 0, maps: [] }, race: { starts: 0, wins: {} }, tutorialDone: false,
    iap: { premium: false, noAds: false, starter: false, granted: [] },
    ads: { day: '', free: 0 },
  };
}
// (declared before the load below: load() writes it)
/** what the last start found: 'backup' = the save was unreadable and yesterday's copy was used */
export let loadedFrom: 'save' | 'backup' | 'new' = 'new';
let P: Profile = load();
/** a saved profile over the defaults: nested blocks are merged too, so a save from an older version that
 *  lacks a newer field (a stat, the race block) never leaves it undefined */
export function mergeProfile(saved: any): Profile {
  const f = fresh() as any, out: any = { ...f, ...saved };
  for (const k of ['daily', 'weekly', 'stats', 'race', 'iap', 'ads']) out[k] = { ...f[k], ...(saved?.[k] && typeof saved[k] === 'object' ? saved[k] : {}) };
  for (const k of ['upgrades', 'stars', 'missions', 'achievements', 'records', 'medals']) if (!out[k] || typeof out[k] !== 'object') out[k] = f[k];
  if (!Array.isArray(out.owned) || !out.owned.length) out.owned = f.owned;
  if (!Array.isArray(out.stats.maps)) out.stats.maps = [];
  if (!Array.isArray(out.daily.tasks)) out.daily.tasks = [];
  if (!Array.isArray(out.weekly.claimed)) out.weekly.claimed = [];
  if (!out.race.wins || typeof out.race.wins !== 'object') out.race.wins = {};
  for (const k of ['xp', 'money', 'level']) if (!Number.isFinite(out[k])) out[k] = f[k];
  return out;
}
function load(): Profile {
  const read = (k: string) => { const raw = localStorage.getItem(k); if (!raw) return null; const o = JSON.parse(raw); if (!o || typeof o !== 'object') throw new Error('not a profile'); return mergeProfile(o); };
  try {
    const p = read(KEY);
    if (p) {
      // a readable save: keep a copy of it as the backup for the day a write is cut short
      try { localStorage.setItem(KEY + '-bak', localStorage.getItem(KEY)!); } catch { /* storage full */ }
      loadedFrom = 'save'; return p;
    }
  } catch {
    // the save is damaged: keep it aside (never overwrite it silently) and fall back to the backup
    try { localStorage.setItem(KEY + '-corrupt', localStorage.getItem(KEY) ?? ''); } catch { /* ignore */ }
    try { const b = read(KEY + '-bak'); if (b) { loadedFrom = 'backup'; return b; } } catch { /* backup damaged too */ }
  }
  return fresh();
}
export function profile() { return P; }
/** false after a failed write (storage full / private mode): the menus tell the player once */
export let saveFailed = false;
export function saveProfile() { try { localStorage.setItem(KEY, JSON.stringify(P)); saveFailed = false; } catch { saveFailed = true; } listeners.forEach((l) => l(P)); }
const listeners = new Set<(p: Profile) => void>();
export function onProfile(fn: (p: Profile) => void) { listeners.add(fn); return () => listeners.delete(fn); }
export const owns = (car: string) => P.owned.includes(car);
/** level a car unlocks at (Premium: every car from level 1, it still has to be bought) */
export const carLevel = (car: string) => (isPremium() ? 1 : CAR_SHOP[car]?.level ?? 99);
export const canBuyCar = (car: string) => !owns(car) && P.level >= carLevel(car) && P.money >= (CAR_SHOP[car]?.price ?? Infinity);
export function buyCar(car: string) { if (!canBuyCar(car)) return false; P.money -= CAR_SHOP[car].price; P.owned.push(car); checkAchievements(); saveProfile(); return true; }
export const partLevel = (car: string, part: PartId) => P.upgrades[car]?.[part] ?? 0;
export function buyPart(car: string, part: PartId) {
  const lvl = partLevel(car, part), def = PARTS.find((p) => p.id === part)!;
  if (!owns(car) || lvl >= 3 || P.money < def.prices[lvl]) return false;
  P.money -= def.prices[lvl]; (P.upgrades[car] ??= {})[part] = lvl + 1; checkAchievements(); saveProfile(); return true;
}
export function tunedSpec(car: string) { return applyUpgrades(specById(car), P.upgrades[car]); }

/** once per app start: new day -> daily tasks + login streak; new week -> weekly reset */
export function dailyCheck(): { loginReward: number; streak: number } | null {
  const d = today();
  let res: { loginReward: number; streak: number } | null = null;
  if (P.daily.date !== d) {
    const y = new Date(Date.now() - 86400000); const yesterday = `${y.getFullYear()}-${y.getMonth() + 1}-${y.getDate()}`;
    P.daily.streak = P.daily.lastLogin === yesterday ? P.daily.streak + 1 : 1;
    P.daily.lastLogin = d; P.daily.date = d; P.daily.tasks = makeDaily(d, P.owned);
    const reward = 1000 * Math.min(7, P.daily.streak) * (isPremium() ? PREMIUM_LOGIN_BONUS : 1);
    P.money += reward; res = { loginReward: reward, streak: P.daily.streak };
  }
  const w = weeklyChallenge().week;
  if (P.weekly.week !== w) P.weekly = { week: w, best: 0, claimed: [] };
  checkAchievements(); saveProfile();
  return res;
}

export interface RunRewards { race?: RaceResult & { prize: number; bonus: number; win: number }; medal?: { cls: CarClass; kind: 'score' | 'time'; value: number | null; medal: number; prev: number; reward: number; targets: [number, number, number]; improved: boolean }; xp: number; money: number; /** the part of `money` that Premium added */ premiumBonus: number; levelUps: number; newLevel: number; missions: Mission[]; achievements: string[]; daily: DailyTask[]; weeklyTiers: number[]; record: boolean }
/** apply a finished run: XP, money, stars already recorded by the zone system, missions, tasks, records */
export function finishRun(r: RunResult): RunRewards {
  const lvl0 = P.level;
  const starsEarned = r.stars.reduce((a, b) => a + b, 0);
  let xp = Math.round(r.score / 8 + starsEarned * 150 + r.tandemSec * 20);
  let money = Math.round(r.score / 12 + starsEarned * 120 + r.tandemSec * 15);
  // medal challenge: a better medal than before pays the difference (more in faster classes)
  let medal: RunRewards['medal'];
  if (r.challenge) {
    const c = r.challenge, slot = ((P.medals[c.map] ??= {})[c.cls] ??= { medal: 0, best: 0 });
    const prev = slot.medal, bestBefore = slot.best;
    const improved = c.value !== null && (bestBefore === 0 || (c.kind === 'score' ? c.value > bestBefore : c.value < bestBefore));
    const PAY = [0, 1500, 4000, 8000], k = { D: 1, C: 1.2, B: 1.4, A: 1.6, S: 1.8 }[c.cls];
    const reward = c.medal > prev ? Math.round((PAY[c.medal] - PAY[prev]) * k) : 0;
    if (c.value !== null) slot.best = slot.best === 0 ? c.value : c.kind === 'score' ? Math.max(slot.best, c.value) : Math.min(slot.best, c.value);
    slot.medal = Math.max(prev, c.medal);
    money += reward; xp += reward / 4;
    medal = { cls: c.cls, kind: c.kind, value: c.value, medal: c.medal, prev, reward, targets: c.targets, improved };
  }
  // race / drift battle: prize by position and difficulty, a bonus for the first win of each course + level
  let race: RunRewards['race'];
  if (r.race) {
    // online against friends: the easy level's prize by position, only with someone to race; the win
    // records (achievements, first-win bonus) stay the bots'
    const c = r.race, win = winPrize(c.kind, c.online ? 'easy' : c.difficulty, c.km, c.seconds);
    const prize = c.online && c.racers < 2 ? 0 : placePrize(win, c.pos, c.finished);
    let bonus = 0;
    const R = (P.race ??= { starts: 0, wins: {} });
    if (!c.online) R.starts++;
    if (!c.online && c.finished && c.pos === 1) { const k = `${c.kind}:${c.map}:${c.difficulty}`; if (!R.wins[k]) bonus = firstWinBonus(win); R.wins[k] = (R.wins[k] ?? 0) + 1; }
    money += prize + bonus; xp += (prize + bonus) / 3;
    race = { ...c, prize, bonus, win };
  }
  // Premium: x1.5 money and XP for the run (missions, tasks and achievements pay their fixed rewards)
  let premiumBonus = 0;
  if (isPremium()) { premiumBonus = Math.round(money * (PREMIUM_RUN_BONUS - 1)); money += premiumBonus; xp *= PREMIUM_RUN_BONUS; }
  money = Math.round(money);
  xp = Math.round(xp);
  P.xp += xp; P.money += money; P.level = levelFromXp(P.xp);
  const st = P.stats;
  // a run counts as driven after 20 s or any points: starting and quitting at once used to finish the "3 runs
  // today" task, "First slide" and "Drive on every course"
  const real = r.time >= 20 || r.score > 0;
  if (real) st.runs++;
  st.driftKm += r.driftKm; st.cones += r.conesHit; st.tandemSec += r.tandemSec; st.totalScore += r.score;
  if (real && !st.maps.includes(r.map)) st.maps.push(r.map);
  // missions
  const missions: Mission[] = [];
  for (const m of MAP_MISSIONS[r.map] ?? []) if (!P.missions[m.id] && m.check(r, P)) { P.missions[m.id] = true; P.money += m.reward; missions.push(m); }
  // daily tasks
  const daily: DailyTask[] = [];
  for (const t of P.daily.tasks) {
    if (t.done) continue;
    if (t.kind === 'score') t.progress = Math.max(t.progress, r.score);
    else if (t.kind === 'car') { if (r.car === t.car) t.progress = Math.max(t.progress, r.score); }
    else if (t.kind === 'driftKm') t.progress += r.driftKm;
    else if (t.kind === 'stars') t.progress += starsEarned;
    else if (t.kind === 'tandem') t.progress += r.tandemSec;
    else if (t.kind === 'runs') t.progress += real ? 1 : 0;
    if (t.progress >= t.target) { t.done = true; daily.push(t); }
  }
  // weekly challenge
  const wk = weeklyChallenge(); const weeklyTiers: number[] = [];
  if (r.map === wk.map && r.car === wk.car) {
    P.weekly.best = Math.max(P.weekly.best, r.score);
    wk.tiers.forEach((t, i) => { if (P.weekly.best >= t && !P.weekly.claimed.includes(i)) { P.weekly.claimed.push(i); P.money += wk.rewards[i]; weeklyTiers.push(i); } });
  }
  // records (top 10 per map)
  const recs = (P.records[r.map] ??= []);
  let record = false;
  // the course records are drift scores of your own runs: no tandem / battle points (doubled next to a car),
  // no race
  if (r.score > 0 && (!r.mode || r.mode === 'free' || r.mode === 'challenge')) {
    recs.push({ score: r.score, car: r.car, date: Date.now() }); recs.sort((a, b) => b.score - a.score);
    record = recs[0].score === r.score && recs.filter((x) => x.score === r.score).length === 1;
    recs.length = Math.min(recs.length, 10);
  }
  const achievements = checkAchievements(r);
  saveProfile();
  return { race, medal, xp, money, premiumBonus, levelUps: P.level - lvl0, newLevel: P.level, missions, achievements, daily, weeklyTiers, record };
}
export function claimDaily(t: DailyTask) { if (!t.done || t.claimed) return false; t.claimed = true; P.money += t.reward; saveProfile(); return true; }

/** zone stars (keep the best per zone); returns stars newly earned */
export function recordStars(map: string, zone: number, stars: number) {
  const m = (P.stars[map] ??= {}); const prev = m[zone] ?? 0;
  if (stars > prev) { m[zone] = stars; saveProfile(); return stars - prev; }
  return 0;
}

export function checkAchievements(r?: RunResult): string[] {
  const out: string[] = [];
  for (const a of ACHIEVEMENTS) if (!P.achievements[a.id] && a.check(P, r)) { P.achievements[a.id] = Date.now(); P.money += ACHIEVEMENT_REWARD; out.push(a.name); }
  // unlocked outside a run (buying a car or a part, the login streak): the menus show it
  if (!r && out.length) achListener?.(out);
  return out;
}
export const ACHIEVEMENT_REWARD = 1500;
let achListener: ((names: string[]) => void) | null = null;
export function onAchievements(fn: (names: string[]) => void) { achListener = fn; }
/** the first-run lesson is over; the starter bonus is for finishing it, not for skipping */
export function completeTutorial(pay = true) { if (!P.tutorialDone) { P.tutorialDone = true; if (pay) P.money += 2000; saveProfile(); } }

// ---------------- store purchases ----------------
export const isPremium = () => !!P.iap?.premium;
/** no ads: bought on its own or as part of Premium */
export const adsRemoved = () => !!(P.iap?.premium || P.iap?.noAds);
/** does the player own this one-time product */
export function ownsProduct(id: string) {
  const pr = productById(id); if (!pr || pr.consumable) return false;
  return pr.kind === 'premium' ? !!P.iap.premium : pr.kind === 'noads' ? adsRemoved() : pr.kind === 'starter' ? !!P.iap.starter : false;
}
export interface Grant { id: string; yen: number; car?: string; unlocked?: 'premium' | 'noads' | 'starter' }
/** pay out a completed purchase once per purchase token. Returns what was given, or null when this token was
 *  paid out before (the store then only finishes it with Google Play) or the product is unknown. */
export function grantPurchase(id: string, token: string): Grant | null {
  const pr = productById(id);
  if (!pr || !token) return null;
  const iap = P.iap;
  if (iap.granted.includes(token)) return null;
  const g: Grant = { id, yen: 0 };
  if (pr.kind === 'premium') { iap.premium = true; g.unlocked = 'premium'; }
  else if (pr.kind === 'noads') { iap.noAds = true; g.unlocked = 'noads'; }
  else if (pr.kind === 'starter') {
    // one-time: a second starter pack (only possible with a broken store state) gives nothing
    if (iap.starter) { iap.granted.push(token); saveProfile(); return null; }
    iap.starter = true; g.unlocked = 'starter';
  }
  if (pr.yen) { P.money += pr.yen; g.yen = pr.yen; }
  if (pr.car && !P.owned.includes(pr.car)) { P.owned.push(pr.car); g.car = pr.car; }
  iap.granted.push(token);
  // tokens are long: keep the last 200 (a consumable token never comes back once it is consumed)
  if (iap.granted.length > 200) iap.granted.splice(0, iap.granted.length - 200);
  checkAchievements(); saveProfile();
  return g;
}
/** the one-time products Google Play says the player owns (on start and "Restore purchases"): they come back
 *  after a reinstall or on a new phone with the same account. A refunded product is no longer in the list
 *  and is taken away again. */
export function syncOwned(ownedIds: string[]) {
  const has = (k: string) => ownedIds.some((id) => productById(id)?.kind === k);
  const iap = P.iap, before = JSON.stringify(iap);
  iap.premium = has('premium'); iap.noAds = has('noads');
  // the starter pack was paid out (money, car) when it was bought: owning it only blocks a second one
  if (has('starter')) iap.starter = true;
  if (JSON.stringify(iap) !== before) saveProfile();
  return { premium: iap.premium, noAds: iap.noAds };
}

// ---------------- developer options (dev server / tests only: the game has no developer menu) ----------------
export const dev = {
  addMoney(n: number) { P.money += n; saveProfile(); },
  addLevel(n: number) { P.level = Math.min(60, P.level + n); P.xp = Math.max(P.xp, xpForLevel(P.level)); checkAchievements(); saveProfile(); },
  unlockAllCars() { P.owned = CAR_SPECS.map((c) => c.id); checkAchievements(); saveProfile(); },
  maxAllParts() { for (const c of P.owned) { P.upgrades[c] = {}; for (const p of PARTS) P.upgrades[c][p.id] = 3; } checkAchievements(); saveProfile(); },
  stockAllParts() { P.upgrades = {}; saveProfile(); },
  newDay() { P.daily.date = ''; P.daily.lastLogin = ''; saveProfile(); },
  completeDaily() { for (const t of P.daily.tasks) { t.progress = t.target; t.done = true; } saveProfile(); },
  resetTutorial() { P.tutorialDone = false; saveProfile(); },
  reset() { P = fresh(); saveProfile(); },
};

// ---------------- rewarded ads (optional, the player chooses to watch) ----------------
/** free yen for one ad in the store, a few times a day */
export const AD_FREE_YEN = 5000, AD_FREE_PER_DAY = 5;
/** the most a "double the run" ad pays */
export const AD_DOUBLE_CAP = 60000;
export function adFreeLeft() { return P.ads.day === today() ? Math.max(0, AD_FREE_PER_DAY - P.ads.free) : AD_FREE_PER_DAY; }
/** pay the store's free yen after a watched ad; 0 when today's are used up */
export function grantAdYen() {
  if (adFreeLeft() <= 0) return 0;
  if (P.ads.day !== today()) P.ads = { day: today(), free: 0 };
  P.ads.free++; P.money += AD_FREE_YEN; saveProfile();
  return AD_FREE_YEN;
}
/** what watching an ad on the results adds: the run's money again (without the Premium bonus), capped */
export const adDoubleAmount = (rw: Pick<RunRewards, 'money' | 'premiumBonus'>) => Math.max(0, Math.min(AD_DOUBLE_CAP, rw.money - rw.premiumBonus));
export function grantAdDouble(rw: Pick<RunRewards, 'money' | 'premiumBonus'>) {
  const n = adDoubleAmount(rw);
  if (n > 0) { P.money += n; checkAchievements(); saveProfile(); }
  return n;
}
