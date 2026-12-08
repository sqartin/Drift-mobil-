// Menu screens: main menu, map select, car select, garage, settings, pause, results.
import { type NetSession, MAX_PLAYERS, PLAYER_COLORS } from '../net/session';
import { CAR_SPECS, specById } from '../sim/specs';
import { profile, CAR_SHOP, owns, canBuyCar, buyCar, PARTS, partLevel, buyPart, tunedSpec, xpForLevel, MAP_MISSIONS, ACHIEVEMENTS, ACHIEVEMENT_REWARD, weeklyChallenge, claimDaily, RunRewards, RunResult, carLevel, isPremium, ownsProduct, Grant, adFreeLeft, grantAdYen, adDoubleAmount, grantAdDouble, AD_FREE_YEN } from '../game/profile';
import { store, BuyOutcome } from '../store/billing';
import { ads } from '../ads/ads';
import { SAMPLE_UNITS } from '../ads/config';
import { TRACKS } from '../audio/tracks';
import { PRODUCTS, Product, ADS_LIVE } from '../store/catalog';
import { MAPS, MAP_TYPE_NAME } from '../world/maps';
import { LAYOUTS } from '../world/maps/layouts';
import { CLASSES, CLASS_COLOR, CarClass, challengeFor, classOf, perfIndex, MEDAL_ICON, MEDAL_NAME, fmtTime, Challenge } from '../game/challenge';
import { RIM_FINISHES } from '../game/carView';
import { Difficulty, DIFFICULTIES, DIFF_NAME, DIFF_COLOR, RACE_LAPS, BATTLE_SECONDS, OPPONENTS, isRaceMode, winPrize, firstWinBonus } from '../game/race';
import { detectPreset } from '../render/presets';
import { t as T, LANGS, Lang, num, dateStr, lang } from '../i18n';
let _gpu: { level: string; gpu: string } | null = null;
const gpuInfo = () => (_gpu ??= detectPreset());
import { settings, updateSettings, QUALITY_PRESETS, Settings, QualityLevel } from '../settings';
import logoSvg from './brand/logo.svg?raw';
import envCredits from '../../public/env/credits.json';
import audioCredits from '../../public/audio/credits.json';

export interface MenuApi {
  showCar(id: string): Promise<void>;
  refreshLook(): void;
  studioMode(mode: 'menu' | 'cars' | 'garage'): void;
  studioDrag(dx: number): void; studioRelease(): void;
  play(mapId: string, carId: string): void;
  /** host: start an online run on this map */
  playOnline(mapId: string): void;
  /** open the on-screen control layout editor (returns to settings when done) */
  editControls(): void;
  /** pause menu: photo mode */
  photo(): void;
  resume(): void; restart(): void; quit(): void; camera(): void;
  settingsChanged(prev: Settings): void;
  ui(kind: 'click' | 'confirm' | 'back'): void;
  revEngine(on: boolean): void;
  /** settings: listen to a soundtrack track (null: back to the music of the moment) */
  previewMusic(id: string | null): void;
  /** the track playing now */
  musicNow(): string | null;
}

const h = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; };
const BACK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5 8 12l7 7"/></svg>`;
const fmt = (n: number) => num(Math.round(n));

type ScreenId = 'menu' | 'store' | 'events' | 'online' | 'modes' | 'maps' | 'cars' | 'garage' | 'settings' | 'pause' | 'results' | 'none';

export class Menus {
  private screens = new Map<ScreenId, HTMLElement>();
  current: ScreenId = 'none';
  private returnTo: ScreenId = 'menu';
  private carIndex = 0;
  private selectedMap = settings().map;
  private garageTab: 'paint' | 'wheels' | 'tune' | 'specs' = 'paint';
  private settingsTab = 'controls';

  constructor(private root: HTMLElement, private api: MenuApi) {
    this.buildMenu(); this.buildStore(); this.buildEvents(); this.buildOnline(); this.buildModes(); this.buildMaps(); this.buildCars(); this.buildGarage(); this.buildSettings(); this.buildPause(); this.buildResults();
    this.carIndex = Math.max(0, CAR_SPECS.findIndex((c) => c.id === settings().car));
    // purchases can complete outside the store screen (a pending payment, one left open at the last start)
    store.on((ev) => {
      if (ev.type === 'granted') { this.toast(this.grantText(ev.grant), this.current === 'store'); this.api.refreshLook(); }
      if (ev.type === 'pending') this.toast(T('Payment pending - it is added as soon as Google Play confirms it'));
      if (this.current === 'store') this.renderStore();
      if (this.current === 'menu') this.refreshMenu();
    });
    // an ad finished loading (or one is showing): the reward buttons follow
    ads.on(() => {
      if (this.current === 'store') this.renderStore();
      if (this.current === 'results') this.renderAdDouble();
      if (SAMPLE_UNITS && this.current === 'settings' && this.settingsTab === 'gameplay') this.renderSettings();
    });
  }

  private add(id: ScreenId, el: HTMLElement) { el.classList.add('screen'); el.id = id; this.root.appendChild(el); this.screens.set(id, el); return el; }

  show(id: ScreenId) {
    for (const [k, el] of this.screens) el.classList.toggle('active', k === id);
    this.current = id;
    if (id === 'menu') { this.api.studioMode('menu'); this.api.showCar(settings().car); this.refreshMenu(); }
    // the list opens on the car you drive (it used to open on the first car of the list on a new save)
    if (id === 'cars') { this.api.studioMode('cars'); this.carIndex = Math.max(0, CAR_SPECS.findIndex((c) => c.id === settings().car)); this.renderCar(); }
    if (id === 'garage') { this.api.studioMode('garage'); this.api.showCar(settings().car); this.renderGarage(); }
    if (id === 'modes') this.renderModes();
    if (id === 'maps') this.renderMaps();
    if (id === 'events') this.renderEvents();
    if (id === 'store') this.renderStore();
    if (id === 'online') { this.api.studioMode('menu'); this.renderOnline(); }
    if (id !== 'maps' && id !== 'modes' && id !== 'garage' && id !== 'cars' && id !== 'online') this.onlineMaps = false;
    if (id === 'settings') this.renderSettings();
  }

  /** The phone's BACK key / Esc: what the screen's own Back button does (pause: resume, results: leave).
   *  false = nowhere to go back to (the main menu). */
  back(): boolean {
    if (this.current === 'menu' || this.current === 'none') return false;
    const el = this.screens.get(this.current)!;
    const b = el.querySelector<HTMLElement>(this.current === 'results' ? '[data-a=menu]' : this.current === 'pause' ? '[data-a=resume]' : '.back');
    if (!b) return false;
    b.click(); return true;
  }

  // ---------------- main menu ----------------
  private buildMenu() {
    const el = this.add('menu', h(`<div>
      <div class="vignette-l"></div><div class="vignette-b"></div>
      <div class="stamp kanji" aria-hidden="true">峠</div>
      <div class="side">
        <div class="logo"><div class="mark">${logoSvg}</div></div>
        <div class="eyebrow tag">${T('Touge drift club')} · 走り屋</div>
        <nav>
          <button class="primary" data-go="modes"><span class="n">01</span>${T('Play')}<span class="kanji">走る</span></button>
          <button data-go="online"><span class="n">02</span>${T('Online · 2-5P')}<span class="kanji">対戦</span></button>
          <button data-go="events"><span class="n">03</span>${T('Events &amp; Missions')}<span class="kanji">挑戦</span></button>
          <button data-go="store"><span class="n">04</span>${T('Store')}<span class="kanji">ショップ</span></button>
          <button data-go="garage"><span class="n">05</span>${T('Garage')}<span class="kanji">ガレージ</span></button>
          <button data-go="cars"><span class="n">06</span>${T('Car Select')}<span class="kanji">車両</span></button>
          <button data-go="settings" data-tab="controls"><span class="n">07</span>${T('Settings')}<span class="kanji">設定</span></button>
        </nav>
      </div>
      <div class="carline"><div class="name" data-m="name"></div><div class="sub" data-m="sub"></div></div>
      <div class="pchip" data-m="pchip"></div>
      <div class="langpick" data-m="lang">${LANGS.map((l) => `<button data-lang="${l.id}" class="${l.id === settings().language ? 'on' : ''}" aria-label="${l.name}">${l.id.toUpperCase()}</button>`).join('')}</div>
    </div>`));
    el.querySelectorAll<HTMLButtonElement>('nav button').forEach((b) => b.addEventListener('click', () => {
      this.api.ui(b.classList.contains('primary') ? 'confirm' : 'click');
      if (b.dataset.tab) this.settingsTab = b.dataset.tab;
      this.returnTo = 'menu';
      this.show(b.dataset.go as ScreenId);
    }));
    el.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((b) => b.addEventListener('click', () => this.setLanguage(b.dataset.lang as Lang)));
    // the wallet opens the store
    el.querySelector('[data-m=pchip]')!.addEventListener('click', () => { this.api.ui('click'); this.returnTo = 'menu'; this.show('store'); });
  }
  /** switch the UI language: saved, then the page reloads so every screen is rebuilt in it */
  private setLanguage(l: Lang) {
    if (l === settings().language) return;
    this.api.ui('confirm'); updateSettings({ language: l });
    document.documentElement.lang = l;
    setTimeout(() => location.reload(), 120);
  }
  private refreshMenu() {
    const el = this.screens.get('menu')!; const sp = specById(settings().car);
    el.querySelector('[data-m=name]')!.textContent = sp.name;
    el.querySelector('[data-m=sub]')!.textContent = `${sp.subtitle} — ${sp.engineLabel}`;
    el.querySelector('[data-m=pchip]')!.innerHTML = this.profileChip();
  }
  /** level, XP progress and money */
  private profileChip() {
    const p = profile(); const a = xpForLevel(p.level), b = xpForLevel(p.level + 1);
    const f = Math.max(0, Math.min(1, (p.xp - a) / Math.max(1, b - a)));
    return `${isPremium() ? '<span class="prem">PREMIUM</span>' : ''}<span class="lvl">LV ${p.level}</span><span class="xpbar"><i style="width:${(f * 100).toFixed(0)}%"></i></span><span class="money">¥ ${fmt(p.money)}</span>`;
  }
  /** short message over any screen; `now` = an answer to what the player just did (the back key): it
   *  replaces whatever is showing instead of waiting its turn */
  toast(text: string, now = false) {
    if (now) { this.toastQ.length = 0; this.showToast(text, 2500); return; }
    this.toastQ.push(text);
    if (!this.toastBusy) this.nextToast();
  }
  /** drop every message (a run starts: nothing from the menus should hang over the road) */
  clearToasts() { this.toastQ.length = 0; clearTimeout(this.toastTimer); this.toastBusy = false; this.toastEl?.classList.remove('on'); }
  private toastQ: string[] = [];
  private toastBusy = false;
  private toastTimer = 0;
  private toastEl: HTMLElement | null = null;
  /** one message at a time, on top of whatever screen is open */
  private nextToast() {
    const text = this.toastQ.shift();
    if (text === undefined) { this.toastBusy = false; return; }
    this.showToast(text, this.toastQ.length ? 2400 : 3600);
  }
  private showToast(text: string, ms: number) {
    this.toastBusy = true;
    const t = (this.toastEl ??= this.root.appendChild(h('<div class="toast" role="status"></div>')));
    t.textContent = text; t.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { t.classList.remove('on'); this.toastTimer = window.setTimeout(() => this.nextToast(), 320); }, ms);
  }

  // ---------------- events & missions ----------------
  // ---------------- store (Google Play in-app products) ----------------
  private storeReturn: ScreenId = 'menu';
  private buying = '';
  openStore(from: ScreenId) { this.storeReturn = from; this.show('store'); }
  private buildStore() {
    const el = this.add('store', h(`<div style="background:var(--ink)">
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Store')}${hanko('ショップ')}</div><div class="spacer"></div><button class="btn ghost sm" data-m="restore" title="${T('Restore purchases')}">${T('Restore')}</button><div class="pchip inline" data-m="pchip"></div></div>
      <div class="shop"><div class="shop-prem" data-m="prem"></div><div class="shop-grid" data-m="grid"></div></div>
      <div class="shop-note" data-m="note"></div>
    </div>`));
    el.querySelector('.back')!.addEventListener('click', () => {
      this.api.ui('back');
      const to = this.storeReturn; this.storeReturn = 'menu';
      this.show(to);
    });
    el.querySelector('[data-m=restore]')!.addEventListener('click', async () => {
      this.api.ui('click');
      if (store.state !== 'ready') { await store.start(); }
      const ok = await store.restore();
      this.toast(ok ? T('Purchases restored') : T('Could not reach Google Play'), true);
      this.renderStore();
    });
    // a click on a price: buy; the result comes back from Google Play
    el.addEventListener('click', async (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-buy]');
      if (!b || b.hasAttribute('disabled')) return;
      const id = b.dataset.buy!;
      if (store.state === 'offline') { this.api.ui('click'); await store.start(); this.renderStore(); if ((store.state as string) !== 'ready') return; }
      this.api.ui('confirm');
      this.buying = id; this.renderStore();
      const out: BuyOutcome = await store.buy(id);
      this.buying = ''; this.renderStore();
      const msg: Partial<Record<BuyOutcome, string>> = {
        pending: T('Payment pending - it is added as soon as Google Play confirms it'),
        owned: T('You already own this - restored'),
        error: T('The purchase did not go through (Google Play code {0})', store.lastCode),
        unavailable: T('Not available right now'),
      };
      if (msg[out]) this.toast(msg[out]!, true);
    });
  }
  /** what a completed purchase gave, for the toast */
  private grantText(g: Grant) {
    if (g.unlocked === 'premium') return T('KAZE Premium is on - thank you!');
    if (g.unlocked === 'noads') return T('Ads removed - thank you!');
    if (g.unlocked === 'starter') return T('Starter pack: +¥ {0} and the {1}', fmt(g.yen), g.car ? specById(g.car).name : '');
    return T('+¥ {0} added to your wallet', fmt(g.yen));
  }
  private renderStore() {
    const el = this.screens.get('store')!;
    el.querySelector('[data-m=pchip]')!.innerHTML = this.profileChip();
    const price = (pr: Product) => {
      const owned = ownsProduct(pr.id);
      if (owned) return `<button class="btn ghost sm owned" disabled>✓ ${T('Owned')}</button>`;
      if (this.buying === pr.id) return `<button class="btn red sm" disabled>…</button>`;
      const p = store.prices[pr.id];
      const can = store.mode !== 'none' && !this.buying && (store.state === 'offline' || !!p);
      return `<button class="btn red sm" data-buy="${pr.id}" ${can ? '' : 'disabled'}>${p ?? (store.state === 'loading' ? '…' : '—')}</button>`;
    };
    const prem = PRODUCTS.find((p) => p.kind === 'premium')!;
    const perks = ['No ads', '+50 % money and XP from every run', 'Every car from level 1 (still bought with ¥)', 'Double daily login bonus', 'PREMIUM badge'];
    el.querySelector('[data-m=prem]')!.innerHTML = `<div class="eyebrow">${T('One-time purchase')}</div><b class="nm">${prem.name}</b>
      <ul>${perks.map((k) => `<li>${T(k)}</li>`).join('')}</ul>${price(prem)}`;
    el.querySelector('[data-m=prem]')!.classList.toggle('on', ownsProduct(prem.id));
    const desc = (pr: Product) => pr.kind === 'noads' && !ADS_LIVE ? T('The game has no ads today - with this it never will, for you') : T(pr.desc);
    // free yen for a watched ad, a few times a day
    const left = adFreeLeft();
    const free = ads.mode === 'none' ? '' : `<div class="shop-card free"><span class="tag">${T('Free')}</span><b class="nm">¥ ${fmt(AD_FREE_YEN)}</b><span class="d">${left ? T('Watch a short ad · {0} left today', left) : T('Come back tomorrow for more')}</span>
      <button class="btn sm adbtn" data-m="freeyen" ${left && ads.canReward() ? '' : 'disabled'}><i>▶</i>${T('Watch')}</button></div>`;
    el.querySelector('[data-m=grid]')!.classList.toggle('free', !!free);
    el.querySelector('[data-m=grid]')!.innerHTML = free + PRODUCTS.filter((p) => p.kind !== 'premium').map((pr) => `<div class="shop-card ${pr.kind}">
      ${pr.tag ? `<span class="tag">${T(pr.tag)}</span>` : ''}<b class="nm">${T(pr.name)}</b><span class="d">${desc(pr)}</span>${price(pr)}</div>`).join('');
    el.querySelector('[data-m=freeyen]')?.addEventListener('click', async () => {
      this.api.ui('confirm');
      if (await ads.reward()) { const got = grantAdYen(); if (got) this.toast(T('+¥ {0} added to your wallet', fmt(got)), true); }
      this.renderStore();
    });
    const note = el.querySelector('[data-m=note]')!;
    note.textContent = store.mode === 'none' ? T('Purchases work in the Google Play version of the game.')
      : store.state === 'loading' ? T('Connecting to Google Play…')
      : store.state === 'offline' ? T('Google Play is not reachable or the products are not live yet - tap a price to try again.')
      : store.mode === 'mock' ? T('Test store: purchases are free and instant (browser / dev build).')
      : T('Prices from Google Play, in your currency. Purchases are tied to your Google account.');
  }

  private eventsTab: 'daily' | 'medals' | 'weekly' | 'missions' | 'ach' | 'records' = 'daily';
  private buildEvents() {
    const el = this.add('events', h(`<div style="background:var(--ink)">
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Events &amp; Missions')}${hanko('挑戦')}</div><div class="spacer"></div><div class="pchip inline" data-m="pchip"></div></div>
      <div class="wrap"><div class="cats" data-m="cats"></div><div class="pane" data-m="pane"></div></div>
    </div>`));
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.show('menu'); });
  }
  private renderEvents() {
    const el = this.screens.get('events')!, p = profile();
    el.querySelector('[data-m=pchip]')!.innerHTML = this.profileChip();
    const tabs: [typeof this.eventsTab, string][] = [['daily', T('Daily')], ['medals', T('Medals')], ['weekly', T('Weekly')], ['missions', T('Missions')], ['ach', T('Achievements')], ['records', T('Records')]];
    const cats = el.querySelector('[data-m=cats]')!;
    cats.innerHTML = tabs.map(([k, n]) => `<button class="${k === this.eventsTab ? 'on' : ''}" data-k="${k}">${n}</button>`).join('');
    cats.querySelectorAll<HTMLElement>('button').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); this.eventsTab = b.dataset.k as any; this.renderEvents(); }));
    const pane = el.querySelector('[data-m=pane]')!;
    const mapName = (id: string) => T(MAPS.find((m) => m.id === id)?.name ?? id);
    let html = '';
    if (this.eventsTab === 'daily') {
      html = `<div class="eyebrow">${T(p.daily.streak === 1 ? 'Today · login streak {0} day (bonus ¥ {1}/day)' : 'Today · login streak {0} days (bonus ¥ {1}/day)', p.daily.streak, fmt(1000 * Math.min(7, p.daily.streak)))}</div>` +
        p.daily.tasks.map((t, i) => `<div class="task"><div><b>${dailyText(t)}</b><div class="tbar"><i style="width:${Math.min(100, t.progress / t.target * 100).toFixed(0)}%"></i></div><span class="hint">${t.kind === 'driftKm' ? t.progress.toFixed(1) : Math.round(t.progress)} / ${t.target} · ${T('reward')} ¥ ${fmt(t.reward)}</span></div>
          <button class="btn ${t.done && !t.claimed ? 'red' : 'ghost'} sm" data-claim="${i}" ${t.done && !t.claimed ? '' : 'disabled'}>${t.claimed ? T('Claimed') : t.done ? T('Claim') : T('In progress')}</button></div>`).join('') +
        `<p class="hint">${T('New tasks every day. Progress counts when you finish a run.')}</p>`;
    } else if (this.eventsTab === 'medals') {
      const mine = carClassOf(settings().car);
      html = `<div class="eyebrow">${T('Medal challenges · your car is class {0} · pick "Medal challenge" in course select', mine)}</div><div class="medalgrid"><div class="h"></div>${CLASSES.map((c) => `<div class="h"><i class="clsbadge" style="background:${CLASS_COLOR[c]}">${c}</i></div>`).join('')}` +
        MAPS.map((m) => `<div class="nm">${T(m.name)}<small>${T(MAP_TYPE_NAME[m.type])}</small></div>` + CLASSES.map((c) => {
          const r = p.medals[m.id]?.[c], ch = challengeFor(m.id, c)!;
          const best = r && r.best ? (ch.kind === 'time' ? fmtTime(r.best) : fmt(r.best)) : '';
          return `<div>${r?.medal ? MEDAL_ICON[r.medal] : '—'}<small>${best || (ch.kind === 'time' ? '🥇 ' + fmtTime(ch.targets[2]) : '🥇 ' + fmt(ch.targets[2]))}</small></div>`;
        }).join('')).join('') + '</div>';
    } else if (this.eventsTab === 'weekly') {
      const w = weeklyChallenge();
      html = `<div class="eyebrow">${T('Weekly challenge')}</div><div class="task"><div><b>${T('{0} on {1}', specById(w.car).name, mapName(w.map))}</b><span class="hint">${T('Best this week: {0} points. Drive this car on this course - tiers pay out automatically.', fmt(p.weekly.best))}</span></div></div>` +
        w.tiers.map((t, i) => `<div class="task"><div><b>${T('Tier {0}: {1} points', i + 1, fmt(t))}</b><span class="hint">${T('Reward')} ¥ ${fmt(w.rewards[i])}</span></div><span class="chip">${p.weekly.claimed.includes(i) ? '✔ ' + T('done') : p.weekly.best >= t ? '✔' : '—'}</span></div>`).join('') +
        (owns(w.car) ? '' : `<p class="hint">${T("You don't own the {0} yet.", specById(w.car).name)}</p>`);
    } else if (this.eventsTab === 'missions') {
      html = MAPS.map((m) => `<div class="eyebrow" style="margin-top:10px">${T(m.name)} · ★ ${Object.values(p.stars[m.id] ?? {}).reduce((a, b) => a + b, 0)}</div>` +
        (MAP_MISSIONS[m.id] ?? []).map((x) => `<div class="task"><div><b>${T(x.text)}</b><span class="hint">${T('Reward')} ¥ ${fmt(x.reward)}</span></div><span class="chip">${p.missions[x.id] ? '✔' : '—'}</span></div>`).join('')).join('');
    } else if (this.eventsTab === 'ach') {
      html = `<div class="eyebrow">${Object.keys(p.achievements).length} / ${ACHIEVEMENTS.length} · ${T('each pays ¥ {0}', fmt(1500))}</div>` + ACHIEVEMENTS.map((a) => `<div class="task ${p.achievements[a.id] ? 'done' : ''}"><div><b>${p.achievements[a.id] ? '🏆 ' : ''}${T(a.name)}</b><span class="hint">${T(a.desc)}</span></div><span class="chip">${p.achievements[a.id] ? '✔' : '🔒'}</span></div>`).join('');
    } else {
      html = MAPS.map((m) => `<div class="eyebrow" style="margin-top:10px">${T(m.name)}</div>` + ((p.records[m.id] ?? []).length ? (p.records[m.id]).map((r, i) => `<div class="task"><div><b>${i + 1}. ${fmt(r.score)}</b><span class="hint">${specById(r.car).name} · ${dateStr(new Date(r.date))}</span></div></div>`).join('') : `<p class="hint">${T('No runs yet.')}</p>`)).join('');
    }
    pane.innerHTML = html;
    pane.querySelectorAll<HTMLElement>('[data-claim]').forEach((b) => b.addEventListener('click', () => { if (claimDaily(profile().daily.tasks[+b.dataset.claim!])) this.api.ui('confirm'); this.renderEvents(); }));
  }

  // ---------------- online (2-5 players) ----------------
  net: NetSession | null = null;
  private onlineMaps = false;
  private buildOnline() {
    const el = this.add('online', h(`<div style="background:linear-gradient(90deg,rgba(8,9,11,.96),rgba(8,9,11,.82))">
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Online · up to 5 players')}${hanko('対戦')}</div><div class="spacer"></div><span class="chip" data-m="car"></span></div>
      <div class="online">
        <div class="ocol">
          <label class="eyebrow">${T('Your name')}</label>
          <input class="otext" data-m="name" maxlength="14" autocomplete="off" spellcheck="false">
          <button class="btn red" data-m="host">${T('Create room')}</button>
          <div class="eyebrow or">${T("or join your friend's room")}</div>
          <div class="ojoin"><input class="otext code" data-m="code" maxlength="6" placeholder="${T('CODE')}" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn" data-m="join">${T('Join')}</button></div>
        </div>
        <div class="ocol ostatus" data-m="status"></div>
      </div>
      <div class="bottombar"><button class="btn ghost" data-m="leave">${T('Leave room')}</button><button class="btn ghost" data-m="garage">${T('Garage')}</button><div class="spacer"></div><button class="btn red" data-m="course">${T('Choose course &amp; start')}</button></div>
    </div>`));
    const name = el.querySelector('[data-m=name]') as HTMLInputElement;
    const code = el.querySelector('[data-m=code]') as HTMLInputElement;
    name.addEventListener('change', () => { updateSettings({ playerName: name.value.trim().slice(0, 14) || 'Driver' }); this.net?.setLocal(this.localInfo()); });
    code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.show('menu'); });
    el.querySelector('[data-m=garage]')!.addEventListener('click', () => { this.api.ui('click'); this.returnTo = 'online'; this.onlineMaps = true; this.show('garage'); });
    el.querySelector('[data-m=host]')!.addEventListener('click', async () => {
      if (!this.net) return; this.api.ui('confirm');
      updateSettings({ playerName: name.value.trim().slice(0, 14) || 'Driver' }); this.net.setLocal(this.localInfo());
      try { await this.net.host(); this.net.setMode(settings().onlineMode, settings().raceLength); } catch { /* shown via status */ }
      this.renderOnline();
    });
    el.querySelector('[data-m=join]')!.addEventListener('click', async () => {
      if (!this.net) return;
      if (code.value.length !== 6) { code.focus(); this.api.ui('back'); return; }
      this.api.ui('confirm');
      updateSettings({ playerName: name.value.trim().slice(0, 14) || 'Driver' }); this.net.setLocal(this.localInfo());
      try { await this.net.join(code.value); } catch { /* shown via status */ }
      this.renderOnline();
    });
    el.querySelector('[data-m=leave]')!.addEventListener('click', () => { this.api.ui('back'); this.net?.close(); this.renderOnline(); });
    el.querySelector('[data-m=course]')!.addEventListener('click', () => { this.api.ui('confirm'); this.onlineMaps = true; this.returnTo = 'online'; this.show('maps'); });
  }
  /** the room's mode (the host chooses it on the course screen; the friends see it here) */
  private roomMode() {
    const net = this.net!, host = net.role === 'host';
    const m = host ? settings().onlineMode : net.mode, L = Math.max(1, Math.min(3, host ? settings().raceLength : net.len));
    const md = MODES.find((x) => x.id === m) ?? MODES[0];
    const len = m === 'race' ? RACE_LAPS[L - 1] + ' ' + T(RACE_LAPS[L - 1] === 1 ? 'lap' : 'laps') : m === 'battle' ? BATTLE_SECONDS[L - 1] + ' s' : '';
    const busy = !host && net.busy ? `<p class="hint warn">${T(net.busy === 'race' ? 'A race is on - you join the next run.' : 'A drift battle is on - you join the next run.')}</p>` : '';
    return `<div class="roommode"><b>${T(md.name)}</b>${len ? `<span>${len}</span>` : ''}</div>${busy}`;
  }
  localInfo() {
    const s = settings(); const id = s.car;
    return { name: s.playerName, car: id, paint: s.paints[id] ?? specById(id).defaultPaint, rims: s.rims[id] ?? 'stock', livery: !!s.liveries[id] };
  }
  /** re-render the online screen (called on network status changes) */
  renderOnline() {
    const el = this.screens.get('online')!;
    const net = this.net, st = net?.status ?? 'idle';
    (el.querySelector('[data-m=name]') as HTMLInputElement).value = settings().playerName;
    el.querySelector('[data-m=car]')!.textContent = specById(settings().car).name;
    const inRoom = st === 'waiting' || st === 'connected' || st === 'connecting';
    el.querySelectorAll<HTMLElement>('[data-m=host],[data-m=join],[data-m=code],[data-m=name]').forEach((b) => ((b as HTMLButtonElement).disabled = inRoom));
    (el.querySelector('[data-m=leave]') as HTMLElement).style.display = inRoom ? '' : 'none';
    const canStart = st === 'connected' && net?.role === 'host' && net.connectedNow;
    (el.querySelector('[data-m=course]') as HTMLElement).style.display = canStart ? '' : 'none';
    const box = el.querySelector('[data-m=status]')!;
    const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    let html = '';
    // everyone in the room: you first, then the others by player slot, each in their colour
    const roster = () => {
      const rows = [`<div class="pl"><span class="dot" style="background:#ffb21a"></span><b>${esc(settings().playerName)}</b> · ${esc(specById(settings().car).name)} <span class="hint">(${net!.role === 'host' ? T('you, host') : T('you')})</span></div>`];
      for (const [id, p] of [...net!.players].sort((a, b) => a[0] - b[0])) {
        const ping = net!.role === 'host' ? net!.ping.get(id) : id === 0 ? net!.rttMs : 0;
        rows.push(`<div class="pl"><span class="dot" style="background:${PLAYER_COLORS[id % PLAYER_COLORS.length]}"></span><b>${esc(p.name)}</b> · ${esc(specById(p.car).name)} <span class="hint">${id === 0 ? T('host') : ''}${ping ? ' ' + Math.round(ping) + ' ms' : ''}</span></div>`);
      }
      return rows.join('');
    };
    const n = net ? net.players.size + 1 : 1;
    if (st === 'idle' || st === 'closed') {
      html = `<div class="eyebrow">${T('How it works')}</div><ol class="steps">
        <li>${T('One of you taps <b>Create room</b> and gets a 6-letter code.')}</li>
        <li>${T('Up to 4 friends type the code and tap <b>Join</b>.')}</li>
        <li>${T('The room creator chooses the course and starts - you drive together, each in your own car.')}</li></ol>
        <p class="hint">${T("Every phone needs internet. If you can't connect on mobile data, put the phones on the same Wi-Fi, or turn on one phone's hotspot and connect the others to it.")}</p>
        ${st === 'closed' && net?.error ? `<p class="err">${esc(T(net.error))}</p>` : ''}`;
    } else if (st === 'connecting') {
      html = `<div class="eyebrow">${T('Connecting…')}</div><div class="spinner"></div>`;
    } else if (st === 'waiting') {
      html = `<div class="eyebrow">${T('Room code · tell your friends')}</div><div class="roomcode tnum">${esc(net!.code)}</div>
        <button class="btn ghost" data-m="share">${T('Share code')}</button>
        <p class="hint">${T('Waiting for friends to join… (up to {0} players)', MAX_PLAYERS)}</p>`;
    } else if (st === 'connected') {
      const full = n >= MAX_PLAYERS;
      html = `<div class="eyebrow">${T('Room {0} · {1}/{2} players', esc(net!.code), n, MAX_PLAYERS)}</div>
        ${this.roomMode()}
        ${roster()}
        ${full ? `<p class="hint">${T('The room is full.')}</p>` : `<div class="roomrow"><span class="roomcode sm tnum">${esc(net!.code)}</span><button class="btn ghost sm" data-m="share">${T('Share code')}</button></div>`}
        <p class="hint">${net!.role === 'host' ? T('Choose the mode and the course, then start. More friends can still join with the code. You can change your car in the Garage first.') : T('Waiting for the host to start the run. You can change your car in the Garage.')}</p>`;
    } else if (st === 'error') {
      html = `<div class="eyebrow">${T('Problem')}</div><p class="err">${esc(T(net?.error || 'Connection error'))}</p>`;
    }
    box.innerHTML = html;
    box.querySelector('[data-m=share]')?.addEventListener('click', async () => {
      const text = T('KAZE Drift - join my room: {0}', net!.code);
      try { if ((navigator as any).share) await (navigator as any).share({ text }); else await navigator.clipboard.writeText(net!.code); } catch { /* cancelled */ }
    });
  }

  // ---------------- game mode ----------------
  /** the five modes as tall cards (number, name); the race modes also choose the opponents' level and the length */
  private buildModes() {
    const el = this.add('modes', h(`<div class="flat">
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Game mode')}${hanko('競技')}</div><div class="spacer"></div><button class="chip carchip" data-m="car"></button></div>
      <div class="nobori">${MODES.map((m, i) => `<button data-mode="${m.id}"><span class="n" aria-hidden="true">0${i + 1}</span><b>${T(m.name)}</b></button>`).join('')}</div>
      <div class="modefoot">
        <div class="modehint" data-m="hint"></div>
        <div class="moderow">
          <div class="optgrp" data-m="diffgrp"><span class="oplabel">${T('Opponents')}</span><div class="seg big" data-m="diff">${DIFFICULTIES.map((d) => `<button data-d="${d}" style="--c:${DIFF_COLOR[d]}"><i class="dot"></i>${T(DIFF_NAME[d])}</button>`).join('')}</div></div>
          <div class="optgrp" data-m="lengrp"><span class="oplabel" data-m="lenlabel"></span><div class="seg big" data-m="len">${[1, 2, 3].map((l) => `<button data-l="${l}"></button>`).join('')}</div></div>
          <div class="spacer"></div><button class="btn red" data-m="next">${T('Choose course')}</button>
        </div>
      </div>
    </div>`));
    // online (the room's host): back to the course list of the room
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.show(this.onlineMaps ? 'maps' : 'menu'); });
    el.querySelector('[data-m=car]')!.addEventListener('click', () => { this.api.ui('click'); this.returnTo = 'modes'; this.show('garage'); });
    el.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); updateSettings(this.onlineMaps ? { onlineMode: b.dataset.mode as any } : { playMode: b.dataset.mode as any }); this.renderModes(); }));
    el.querySelectorAll<HTMLElement>('[data-d]').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); updateSettings({ raceDifficulty: b.dataset.d as any }); this.renderModes(); }));
    el.querySelectorAll<HTMLElement>('[data-l]').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); updateSettings({ raceLength: +b.dataset.l! }); this.renderModes(); }));
    el.querySelector('[data-m=next]')!.addEventListener('click', () => { this.api.ui('confirm'); this.toMaps(); });
  }
  private toMaps() {
    // the race modes need a looped course
    if (needsRoute(this.playMode()) && !LAYOUTS[this.selectedMap]) this.selectedMap = MAPS.find((m) => LAYOUTS[m.id])!.id;
    this.show('maps');
  }
  /** the mode being chosen: the room's (online) or the solo one */
  private playMode(): Settings['playMode'] { const sm = settings(); return this.onlineMaps ? sm.onlineMode : sm.playMode; }
  private renderModes() {
    const el = this.screens.get('modes')!, sm = settings(), online = this.onlineMaps, pm = this.playMode();
    const mode = MODES.find((m) => m.id === pm) ?? MODES[0], racing = isRaceMode(pm);
    // online: free run, race and drift battle against the friends (no medals, no AI)
    el.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === mode.id); b.style.display = online && !ONLINE_MODES.includes(b.dataset.mode as any) ? 'none' : ''; });
    el.querySelector('.title')!.innerHTML = (online ? T('Online mode') : T('Game mode')) + hanko(online ? '対戦' : '競技');
    el.querySelector('[data-m=car]')!.innerHTML = this.carChip();
    (el.querySelector('[data-m=diffgrp]') as HTMLElement).style.display = racing && !online ? '' : 'none';
    (el.querySelector('[data-m=lengrp]') as HTMLElement).style.display = racing ? '' : 'none';
    el.querySelectorAll<HTMLElement>('[data-d]').forEach((b) => b.classList.toggle('on', b.dataset.d === sm.raceDifficulty));
    const L = Math.max(1, Math.min(3, sm.raceLength));
    el.querySelector('[data-m=lenlabel]')!.textContent = pm === 'battle' ? T('Time') : T('Laps');
    el.querySelectorAll<HTMLElement>('[data-l]').forEach((b) => { const l = +b.dataset.l!; b.textContent = pm === 'battle' ? BATTLE_SECONDS[l - 1] + ' s' : String(RACE_LAPS[l - 1]); b.classList.toggle('on', l === L); });
    if (online) { el.querySelector('[data-m=hint]')!.innerHTML = `<b>${T(ONLINE_DESC[pm] ?? mode.desc)}</b><span>${T('Everyone in the room drives it - you choose for the room.')}</span>`; return; }
    el.querySelector('[data-m=hint]')!.innerHTML = `<b>${T(mode.desc)}</b>${racing ? `<span style="color:${DIFF_COLOR[sm.raceDifficulty]}">${T(DIFF_NAME[sm.raceDifficulty])}: ${T((sm.playMode === 'battle' ? BATTLE_HINT : DIFF_HINT)[sm.raceDifficulty])}</span>` : ''}`;
  }
  /** class badge + car name; the chip opens the garage */
  private carChip() { const cls = carClassOf(settings().car); return `<i class="clsbadge" style="background:${CLASS_COLOR[cls]}">${cls}</i>${specById(settings().car).name}`; }

  // ---------------- map select ----------------
  private buildMaps() {
    const el = this.add('maps', h(`<div class="flat">
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Select Location')}${hanko('峠道')}</div><div class="spacer"></div><button class="chip carchip" data-m="car"></button></div>
      <div class="grid" data-m="grid"></div>
      <div class="bottombar">
        <button class="btn ghost modebtn" data-m="mode"><span class="mt"><b data-m="modename"></b><i data-m="modesub"></i></span></button>
        <button class="btn ghost sm" data-m="ghost">${T('Ghost')}</button>
        <div class="chinfo" data-m="chinfo"></div>
        <div class="spacer"></div><button class="btn red" data-m="go">${T('Start Run')}</button></div>
    </div>`));
    el.querySelector('[data-m=mode]')!.addEventListener('click', () => { this.api.ui('click'); this.show('modes'); });
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.show(this.onlineMaps ? 'online' : 'modes'); });
    el.querySelector('[data-m=car]')!.addEventListener('click', () => { this.api.ui('click'); this.returnTo = 'maps'; this.show('garage'); });
    el.querySelector('[data-m=ghost]')!.addEventListener('click', () => { this.api.ui('click'); updateSettings({ showGhost: !settings().showGhost }); this.renderMaps(); });
    el.querySelector('[data-m=go]')!.addEventListener('click', () => {
      if (needsRoute(this.playMode()) && !LAYOUTS[this.selectedMap]) { this.api.ui('back'); return; }
      this.api.ui('confirm'); updateSettings({ map: this.selectedMap });
      if (this.onlineMaps && this.net?.connectedNow) this.api.playOnline(this.selectedMap);
      else this.api.play(this.selectedMap, settings().car);
    });
  }
  private renderMaps() {
    const el = this.screens.get('maps')!; const grid = el.querySelector('[data-m=grid]')!;
    const sm = settings();
    const pm = this.playMode(), online = this.onlineMaps;
    const racing = !online && isRaceMode(pm);
    const kind = pm === 'battle' ? 'battle' : 'race';
    const L = Math.max(1, Math.min(3, sm.raceLength));
    const lenText = kind === 'race' ? RACE_LAPS[L - 1] + ' ' + T(RACE_LAPS[L - 1] === 1 ? 'lap' : 'laps') : BATTLE_SECONDS[L - 1] + ' s';
    (el.querySelector('[data-m=go]') as HTMLElement).textContent = online ? (isRaceMode(pm) ? (kind === 'race' ? T('Start race') : T('Start battle')) : T('Start online run')) : racing ? (kind === 'race' ? T('Start race') : T('Start battle')) : T('Start Run');
    const mode = MODES.find((m) => m.id === pm) ?? MODES[0];
    el.querySelector('[data-m=modename]')!.textContent = T(mode.name);
    // race modes: the chosen level and length under the mode name (online: the length, against the friends)
    el.querySelector('[data-m=modesub]')!.innerHTML = racing ? `<span style="color:${DIFF_COLOR[sm.raceDifficulty]}">${T(DIFF_NAME[sm.raceDifficulty])}</span> · ${lenText}` : online && isRaceMode(pm) ? `${T('vs friends')} · ${lenText}` : T('Change mode');
    const gb = el.querySelector('[data-m=ghost]') as HTMLElement; gb.textContent = T('Ghost') + (sm.showGhost ? ' ✓' : ' ✗'); gb.style.display = this.onlineMaps || racing || sm.playMode === 'tandem' ? 'none' : '';
    el.querySelector('.bottombar')!.classList.toggle('racing', racing);
    const cls = carClassOf(settings().car);
    el.querySelector('[data-m=car]')!.innerHTML = this.carChip();
    const selMap = MAPS.find((m) => m.id === this.selectedMap) ?? MAPS[0];
    const ch = challengeFor(selMap.id, cls);
    const ci = el.querySelector('[data-m=chinfo]') as HTMLElement;
    ci.style.display = 'none'; void ch;
    // race modes: the prize for winning this course at this level (+ the one-time first win bonus)
    const prizeOf = (id: string) => winPrize(kind, sm.raceDifficulty, RACE_LAPS[L - 1] * mapKm(id), BATTLE_SECONDS[L - 1]);
    if (racing && LAYOUTS[selMap.id]) {
      const w = prizeOf(selMap.id), first = !profile().race?.wins?.[`${kind}:${selMap.id}:${sm.raceDifficulty}`];
      ci.style.display = '';
      ci.innerHTML = `<span>${T('Prize')} <b>¥ ${fmt(w)}</b></span>${first ? `<span class="fw">+¥ ${fmt(firstWinBonus(w))} ${T('first win')}</span>` : ''}`;
    }
    grid.innerHTML = '';
    for (const m of MAPS) {
      const best = settings().best[m.id];
      const md = profile().medals[m.id]?.[cls]?.medal ?? 0;
      // open lots have no route: no race, no drift battle and no AI leader to follow
      const noRace = needsRoute(pm) && !LAYOUTS[m.id];
      const won = DIFFICULTIES.map((d) => (profile().race?.wins?.[`${kind}:${m.id}:${d}`] ?? 0) > 0);
      const card = h(`<button class="mapcard ${m.id === this.selectedMap ? 'sel' : ''} ${noRace ? 'norace' : ''}">
        <canvas width="300" height="400"></canvas><div class="shade"></div>
        <div class="jp kanji" aria-hidden="true">${m.jp}</div>
        <div class="eyebrow">${T(m.time)}</div>
        <div class="nm">${T(m.name)}</div>
        <div class="meta"><span class="chip">${T(m.length)}</span><span class="chip">${T(m.subtitle.split('·')[0].trim())}</span></div>
        ${(sm.playMode === 'challenge' && !this.onlineMaps) || racing || noRace || (online && isRaceMode(pm)) ? '' : `<div class="best">${best ? T('BEST') + ' ' + fmt(best) : T('NO RECORD')}</div>`}
        ${noRace && !racing ? `<div class="best">${online || pm !== 'tandem' ? T('No race on this course') : T('no AI tandem')}</div>` : ''}
        ${racing ? (noRace ? `<div class="best">${T('No race on this course')}</div>` : `<div class="rwins" title="${T('Wins')}">${DIFFICULTIES.map((d, i) => `<i class="${won[i] ? 'got' : ''}" style="--c:${DIFF_COLOR[d]}" title="${T(DIFF_NAME[d])}"></i>`).join('')}<span>${won.filter(Boolean).length}/${won.length} ${T('wins')}</span></div><div class="chinfo rprize">${T('Prize')} <b>¥ ${fmt(prizeOf(m.id))}</b> · ${OPPONENTS} ${T('opponents')}</div>`)
          : `<div class="mmedal">${md ? MEDAL_ICON[md] + ' ' + T(MEDAL_NAME[md]) : T('No medal')} · ${T('class')} ${cls}</div>`}
        ${sm.playMode === 'challenge' && !this.onlineMaps ? `<div class="chinfo">${challengeText(challengeFor(m.id, cls)!, cls, true)}</div>` : ''}
        ${racing ? '' : `<div class="mstars">★ ${Object.values(profile().stars[m.id] ?? {}).reduce((a, b) => a + b, 0)} · ${T('missions')} ${(MAP_MISSIONS[m.id] ?? []).filter((x) => profile().missions[x.id]).length}/${(MAP_MISSIONS[m.id] ?? []).length}</div>`}
      </button>`);
      drawMapArt(card.querySelector('canvas')!, m.id);
      card.addEventListener('click', () => { if (noRace) { this.api.ui('back'); return; } this.api.ui('click'); this.selectedMap = m.id; this.renderMaps(); });
      // double tap = select + the Start button (online it used to start a solo run and leave the friend waiting)
      card.addEventListener('dblclick', () => { if (noRace) return; this.selectedMap = m.id; (el.querySelector('[data-m=go]') as HTMLElement).click(); });
      grid.appendChild(card);
    }
  }

  // ---------------- car select ----------------
  private buildCars() {
    const el = this.add('cars', h(`<div>
      <div class="vignette-l"></div><div class="vignette-b"></div>
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Car Select')}${hanko('車両')}</div><div class="spacer"></div><span class="pager" data-m="pager"></span></div>
      <div class="carpanel">
        <div class="eng" data-m="eng"></div>
        <div class="nm" data-m="nm"></div>
        <div class="sub" data-m="sub"></div>
        <div class="stats" data-m="stats"></div>
        <div class="lockinfo" data-m="lock"></div>
      </div>
      <div class="arrows">
        <button class="icon-btn" data-m="prev" aria-label="${T('Previous car')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5 8 12l7 7"/></svg></button>
        <button class="icon-btn" data-m="next" aria-label="${T('Next car')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 5 7 7-7 7"/></svg></button>
      </div>
      <div class="bottombar"><span class="eyebrow">${T('Drag to rotate · hold <b style="color:var(--bone)">REV</b> to hear it')}</span><div class="spacer"></div><button class="btn ghost" data-m="rev">${T('Rev')}</button><button class="btn ghost" data-m="garage">${T('Customize')}</button><button class="btn red" data-m="select">${T('Select')}</button></div>
    </div>`));
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.show(this.returnTo === 'cars' ? 'menu' : this.returnTo); });
    el.querySelector('[data-m=prev]')!.addEventListener('click', () => this.stepCar(-1));
    el.querySelector('[data-m=next]')!.addEventListener('click', () => this.stepCar(1));
    el.querySelector('[data-m=select]')!.addEventListener('click', () => {
      const id = CAR_SPECS[this.carIndex].id;
      if (!owns(id)) {
        if (canBuyCar(id) && buyCar(id)) { this.api.ui('confirm'); this.renderCar(); }
        // unlocked but not enough money: the store
        else if (profile().level >= carLevel(id)) { this.api.ui('click'); this.openStore('cars'); }
        else this.api.ui('back');
        return;
      }
      this.api.ui('confirm'); updateSettings({ car: id }); this.show(this.returnTo === 'cars' ? 'menu' : this.returnTo);
    });
    el.querySelector('[data-m=garage]')!.addEventListener('click', () => {
      // only a car you own can be selected (this button used to hand a locked car over to the garage and the next run)
      const id = CAR_SPECS[this.carIndex].id;
      if (!owns(id)) { this.api.ui('back'); return; }
      this.api.ui('click'); updateSettings({ car: id }); this.show('garage');
    });
    const rev = el.querySelector('[data-m=rev]') as HTMLElement;
    rev.addEventListener('pointerdown', () => this.api.revEngine(true));
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) rev.addEventListener(ev, () => this.api.revEngine(false));
    this.dragArea(el);
  }
  private stepCar(d: number) { this.api.ui('click'); this.carIndex = (this.carIndex + d + CAR_SPECS.length) % CAR_SPECS.length; this.renderCar(); }
  private renderCar() {
    const sp = CAR_SPECS[this.carIndex];
    const el = this.screens.get('cars')!;
    const q = (k: string) => el.querySelector(`[data-m=${k}]`)!;
    q('eng').textContent = sp.engineLabel; q('nm').textContent = sp.name; q('sub').textContent = sp.subtitle;
    q('pager').textContent = `${String(this.carIndex + 1).padStart(2, '0')} / ${String(CAR_SPECS.length).padStart(2, '0')}`;
    const s = sp.stats;
    const rows: [string, number, string][] = [
      [T('Power'), s.power / 600, `${s.power}`], [T('Torque'), s.torque / 700, `${s.torque}`], [T('Weight'), s.weight / 1700, `${s.weight}`],
      [T('Accel'), s.accel, ''], [T('Handling'), s.handling, ''], [T('Drift'), s.drift, ''],
    ];
    const pi = perfIndex(tunedSpec(sp.id)), cls = classOf(pi);
    q('eng').innerHTML = `<i class="clsbadge" style="background:${CLASS_COLOR[cls]}">${cls} ${pi}</i>${sp.engineLabel}`;
    q('stats').innerHTML = rows.map(([k, v, t]) => `<div class="stat"><span>${k}</span><div class="bar"><i style="width:${Math.round(v * 100)}%"></i></div><span class="v">${t}</span></div>`).join('');
    const shop = CAR_SHOP[sp.id], p = profile(), sel = el.querySelector('[data-m=select]') as HTMLElement;
    if (owns(sp.id)) { q('lock').innerHTML = `<span class="ok">${T('OWNED')}</span>`; sel.textContent = T('Select'); sel.classList.remove('locked'); }
    else if (p.level < carLevel(sp.id)) { q('lock').innerHTML = `<span class="no">🔒 ${T('Unlocks at level {0}', shop.level)}</span> · ¥ ${fmt(shop.price)}`; sel.textContent = T('Level {0}', shop.level); sel.classList.add('locked'); }
    else { q('lock').innerHTML = `${T('Price')} <b>¥ ${fmt(shop.price)}</b> · ${T('you have')} ¥ ${fmt(p.money)}`; sel.textContent = p.money >= shop.price ? T('Buy ¥ {0}', fmt(shop.price)) : T('Not enough ¥'); sel.classList.toggle('locked', p.money < shop.price); }
    this.api.showCar(sp.id);
  }
  private dragArea(el: HTMLElement) {
    let id: number | null = null, lx = 0;
    el.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button, .garage-panel, input')) return; id = e.pointerId; lx = e.clientX; });
    el.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; this.api.studioDrag(e.clientX - lx); lx = e.clientX; });
    const up = (e: PointerEvent) => { if (e.pointerId === id) { id = null; this.api.studioRelease(); } };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  // ---------------- garage ----------------
  private buildGarage() {
    const el = this.add('garage', h(`<div>
      <div class="vignette-b"></div>
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Garage')}${hanko('車庫')}</div><div class="spacer"></div></div>
      <div class="carpanel" style="width:min(300px,30vw)"><div class="eng" data-m="eng"></div><div class="nm" data-m="nm"></div><div class="sub" data-m="sub"></div></div>
      <div class="garage-panel">
        <div class="tabs" style="padding:0 8px;border-bottom:1px solid var(--line)"><button data-t="paint">${T('Paint')}</button><button data-t="wheels">${T('Wheels')}</button><button data-t="tune">${T('Upgrades')}</button><button data-t="specs">${T('Specs')}</button></div>
        <div class="body" data-m="body"></div>
      </div>
      <div class="bottombar"><button class="btn ghost" data-m="cars">${T('Change Car')}</button><div class="spacer"></div><button class="btn red" data-m="done">${T('Done')}</button></div>
    </div>`));
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.show(this.returnTo === 'garage' ? 'menu' : this.returnTo); });
    el.querySelector('[data-m=done]')!.addEventListener('click', () => { this.api.ui('confirm'); this.show(this.returnTo === 'garage' ? 'menu' : this.returnTo); });
    el.querySelector('[data-m=cars]')!.addEventListener('click', () => { this.api.ui('click'); const r = this.returnTo; this.show('cars'); this.returnTo = r; });
    el.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); this.garageTab = b.dataset.t as any; this.renderGarage(); }));
    this.dragArea(el);
  }
  private renderGarage() {
    const el = this.screens.get('garage')!;
    const id = settings().car; const sp = specById(id);
    const q = (k: string) => el.querySelector(`[data-m=${k}]`)!;
    q('eng').textContent = sp.engineLabel; q('nm').textContent = sp.name; q('sub').textContent = sp.subtitle;
    el.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === this.garageTab));
    const body = q('body') as HTMLElement;
    const s = settings();
    if (this.garageTab === 'paint') {
      const cur = (s.paints[id] ?? sp.defaultPaint).toLowerCase();
      const livery = !!s.liveries[id];
      body.innerHTML = `<div class="eyebrow" style="margin-bottom:8px">${T('Body colour')} · <span data-m="hex" class="tnum" style="color:var(--bone)">${cur.toUpperCase()}</span></div>
        <div class="cpick"><canvas class="sv" data-m="sv" width="240" height="120"></canvas><canvas class="hue" data-m="hue" width="28" height="120"></canvas><i class="cprev" data-m="prev" style="background:${cur}"></i></div>
        <div class="hint" style="margin:6px 0 12px">${T('Drag on the palette to pick any colour')}</div>
        <div class="eyebrow" style="margin-bottom:8px">${T('Preset colours')}</div>
        <div class="swatches">${sp.paints.map((p) => `<button class="swatch ${!livery && p.toLowerCase() === cur ? 'on' : ''}" style="background:${p}" data-p="${p}" aria-label="${T('Paint')} ${p}"></button>`).join('')}</div>
        <div class="row" data-m="livrow"><div><label>${T('Original livery')}</label><div class="hint">${T("Model's original texture (S15, 180SX)")}</div></div><button class="toggle ${livery ? 'on' : ''}" data-m="liv"></button></div>`;
      body.querySelectorAll<HTMLElement>('[data-p]').forEach((b) => b.addEventListener('click', () => {
        this.api.ui('click'); updateSettings({ paints: { ...settings().paints, [id]: b.dataset.p! }, liveries: { ...settings().liveries, [id]: false } }); this.api.refreshLook(); this.renderGarage();
      }));
      this.colorPicker(body, id, cur);
      const livBtn = body.querySelector('[data-m=liv]') as HTMLElement;
      (body.querySelector('[data-m=livrow]') as HTMLElement).style.display = id === 's15' ? '' : 'none';
      livBtn.addEventListener('click', () => { this.api.ui('click'); updateSettings({ liveries: { ...settings().liveries, [id]: !settings().liveries[id] } }); this.api.refreshLook(); this.renderGarage(); });
    } else if (this.garageTab === 'wheels') {
      const cur = s.rims[id] ?? 'stock';
      body.innerHTML = `<div class="eyebrow" style="margin-bottom:12px">${T('Rim finish')}</div><div class="rims">${RIM_FINISHES.map((r) => `<button class="rim ${r.id === cur ? 'on' : ''}" data-r="${r.id}"><i style="background:${r.metalness < 0 ? 'conic-gradient(#999,#eee,#777,#ddd,#999)' : '#' + r.color.toString(16).padStart(6, '0')}"></i>${T(r.name)}</button>`).join('')}</div>
        <div class="eyebrow" style="margin:18px 0 6px">${T('Tyres')}</div><div class="row"><div><label>${T('Compound')}</label><div class="hint">${T('Front grip-biased drift setup')}</div></div><span class="chip">F ${sp.gripFront.toFixed(2)}μ · R ${sp.gripRear.toFixed(2)}μ</span></div>`;
      body.querySelectorAll<HTMLElement>('[data-r]').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); updateSettings({ rims: { ...settings().rims, [id]: b.dataset.r! } }); this.api.refreshLook(); this.renderGarage(); }));
    } else if (this.garageTab === 'tune') {
      const p = profile(), ts = tunedSpec(id);
      if (!owns(id)) { body.innerHTML = `<p class="hint">${T('Buy this car in Car Select to upgrade it.')}</p>`; return; }
      const peak = (c: typeof sp) => Math.round(Math.max(...c.torqueCurve.map((x) => x.nm)));
      body.innerHTML = `<div class="row"><div><label>${T('Wallet')}</label></div><span class="chip">¥ ${fmt(p.money)}</span><button class="btn ghost sm" data-m="toStore">${T('Store')}</button></div>
        ${PARTS.map((pt) => { const l = partLevel(id, pt.id); const price = l < 3 ? pt.prices[l] : 0;
          return `<div class="part"><div class="pinfo"><b>${T(pt.name)}</b><span class="dots">${[0, 1, 2].map((i) => `<i class="${i < l ? 'on' : ''}"></i>`).join('')}</span><div class="hint">${T(pt.desc)}</div></div>
          <button class="btn ${l >= 3 ? 'ghost' : 'red'} sm" data-part="${pt.id}" ${l >= 3 || p.money < price ? 'disabled' : ''}>${l >= 3 ? 'MAX' : '¥ ' + fmt(price)}</button></div>`; }).join('')}
        <div class="hint" style="margin-top:10px">${T('Now: peak torque {0} Nm', peak(ts))}${ts.turbo ? ` · ${T('boost')} ${ts.turbo.maxBoost.toFixed(2)} bar` : ''} · ${T('grip')} F ${ts.gripFront.toFixed(2)} / R ${ts.gripRear.toFixed(2)} · ${Math.round(ts.mass)} kg</div>`;
      body.querySelector('[data-m=toStore]')?.addEventListener('click', () => { this.api.ui('click'); this.openStore('garage'); });
      body.querySelectorAll<HTMLElement>('[data-part]').forEach((b) => b.addEventListener('click', () => { if (buyPart(id, b.dataset.part as any)) this.api.ui('confirm'); else this.api.ui('back'); this.renderGarage(); }));
    } else {
      const top = Math.round(sp.stats.topSpeed);
      const cells: [string, string][] = [
        [T('Engine'), sp.engineLabel.split('·')[0]], [T('Aspiration'), sp.turbo ? 'Turbo' : T('Natural')], [T('Power'), `${sp.stats.power} PS`], [T('Torque'), `${sp.stats.torque} Nm`],
        [T('Redline'), `${num(sp.redline)} rpm`], [T('Gearbox'), T('{0}-speed', sp.gears.length)], [T('Weight'), `${sp.mass} kg`], [T('Balance F/R'), `${Math.round(sp.frontWeight * 100)} / ${Math.round((1 - sp.frontWeight) * 100)}`],
        [T('Drive'), `${T('RWD')} · ${sp.diff.type === 'lsd' ? 'LSD' : sp.diff.type}`], [T('Steering lock'), `${sp.maxSteer}°`], [T('Top speed'), `${top} km/h`], [T('Power/weight'), `${Math.round(sp.stats.power / sp.mass * 1000)} PS/t`],
      ];
      body.innerHTML = `<div class="specs">${cells.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('')}</div>`;
    }
  }

  /** in-game colour palette (the Android WebView has no native colour picker): saturation/brightness
   *  square + hue bar, drag to paint the car live */
  private pick = { h: 0, s: 0, v: 1 };
  private colorPicker(body: HTMLElement, id: string, cur: string) {
    const sv = body.querySelector('[data-m=sv]') as HTMLCanvasElement, hue = body.querySelector('[data-m=hue]') as HTMLCanvasElement;
    const prev = body.querySelector('[data-m=prev]') as HTMLElement, hexEl = body.querySelector('[data-m=hex]') as HTMLElement;
    const c0 = hexToHsv(cur);
    // keep the hue the player chose when the colour is grey (hue is undefined at s = 0)
    if (c0.s > 0.02 && c0.v > 0.02) this.pick.h = c0.h;
    this.pick.s = c0.s; this.pick.v = c0.v;
    const draw = () => {
      const g = sv.getContext('2d')!, W = sv.width, H = sv.height, pk = this.pick;
      g.fillStyle = hsvToHex(pk.h, 1, 1); g.fillRect(0, 0, W, H);
      const wg = g.createLinearGradient(0, 0, W, 0); wg.addColorStop(0, '#fff'); wg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = wg; g.fillRect(0, 0, W, H);
      const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(1, '#000'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
      const x = pk.s * W, y = (1 - pk.v) * H;
      g.lineWidth = 3; g.strokeStyle = '#000'; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 2; g.strokeStyle = '#fff'; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.stroke();
      const hg = hue.getContext('2d')!, HW = hue.width, HH = hue.height;
      const rg = hg.createLinearGradient(0, 0, 0, HH);
      for (let i = 0; i <= 6; i++) rg.addColorStop(i / 6, hsvToHex(i / 6, 1, 1));
      hg.fillStyle = rg; hg.fillRect(0, 0, HW, HH);
      const hy = pk.h * HH;
      hg.fillStyle = '#fff'; hg.fillRect(0, hy - 2, HW, 4); hg.strokeStyle = '#000'; hg.lineWidth = 1; hg.strokeRect(0.5, hy - 2.5, HW - 1, 5);
    };
    let raf = 0;
    const apply = () => {
      const hex = hsvToHex(this.pick.h, this.pick.s, this.pick.v);
      prev.style.background = hex; hexEl.textContent = hex.toUpperCase();
      body.querySelectorAll<HTMLElement>('[data-p]').forEach((b) => b.classList.toggle('on', b.dataset.p!.toLowerCase() === hex));
      draw();
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        updateSettings({ paints: { ...settings().paints, [id]: hsvToHex(this.pick.h, this.pick.s, this.pick.v) }, liveries: { ...settings().liveries, [id]: false } });
        this.api.refreshLook();
      });
    };
    const drag = (cv: HTMLCanvasElement, fn: (fx: number, fy: number) => void) => {
      let pid: number | null = null;
      const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); fn(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))); apply(); };
      cv.addEventListener('pointerdown', (e) => { pid = e.pointerId; cv.setPointerCapture(e.pointerId); at(e); e.preventDefault(); });
      cv.addEventListener('pointermove', (e) => { if (e.pointerId === pid) at(e); });
      const up = (e: PointerEvent) => { if (e.pointerId === pid) { pid = null; this.api.ui('click'); } };
      cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    };
    drag(sv, (fx, fy) => { this.pick.s = fx; this.pick.v = 1 - fy; });
    drag(hue, (_fx, fy) => { this.pick.h = Math.min(0.999, fy); });
    draw();
  }

  // ---------------- settings ----------------
  private buildSettings() {
    const el = this.add('settings', h(`<div style="background:var(--ink)">
      <div class="topbar"><button class="back">${BACK}${T('Back')}</button><div class="title">${T('Settings')}${hanko('設定')}</div><div class="spacer"></div></div>
      <div class="wrap"><div class="cats" data-m="cats"></div><div class="pane" data-m="pane"></div></div>
    </div>`));
    el.querySelector('.back')!.addEventListener('click', () => { this.api.ui('back'); this.api.previewMusic(null); this.show(this.returnTo === 'settings' ? 'menu' : this.returnTo); });
  }
  openSettingsFrom(from: ScreenId) { this.returnTo = from; this.show('settings'); }
  private renderSettings() {
    const el = this.screens.get('settings')!;
    const cats = el.querySelector('[data-m=cats]')!, pane = el.querySelector('[data-m=pane]') as HTMLElement;
    const tabs: [string, string][] = [['controls', T('Controls')], ['camera', T('Camera')], ['graphics', T('Graphics')], ['audio', T('Audio')], ['gameplay', T('Game & language')], ['credits', T('Credits')]];
    cats.innerHTML = tabs.map(([k, n]) => `<button class="${k === this.settingsTab ? 'on' : ''}" data-k="${k}">${n}</button>`).join('');
    cats.querySelectorAll<HTMLElement>('button').forEach((b) => b.addEventListener('click', () => { this.api.ui('click'); this.settingsTab = b.dataset.k!; this.renderSettings(); }));
    const s = settings();
    const rows: string[] = [];
    const toggle = (key: keyof Settings, label: string, hint = '') => rows.push(`<div class="row"><div><label>${T(label)}</label>${hint ? `<div class="hint">${T(hint)}</div>` : ''}</div><button class="toggle ${s[key] ? 'on' : ''}" data-toggle="${key}" aria-pressed="${!!s[key]}"></button></div>`);
    const seg = (key: keyof Settings, label: string, opts: [string | number, string][], hint = '') => rows.push(`<div class="row"><div><label>${T(label)}</label>${hint ? `<div class="hint">${T(hint)}</div>` : ''}</div><div class="seg">${opts.map(([v, n]) => `<button class="${s[key] === v ? 'on' : ''}" data-seg="${key}" data-v="${v}">${T(n)}</button>`).join('')}</div></div>`);
    const slider = (key: keyof Settings, label: string, min: number, max: number, step: number, hint = '') => rows.push(`<div class="row"><div><label>${T(label)}</label>${hint ? `<div class="hint">${T(hint)}</div>` : ''}</div><input class="slider" type="range" min="${min}" max="${max}" step="${step}" value="${s[key]}" data-slider="${key}"></div>`);
    switch (this.settingsTab) {
      case 'controls':
        seg('drivingMode', 'Driver aids', [['arcade', 'Assisted'], ['sim', 'Off (Sim)']], 'Assisted: traction & stability control, ABS and drift throttle control - drift with the E-BRAKE. Off: same tyre physics, no aids');
        toggle('guideLine', 'Guide line', 'Guide line on the road: green = good speed, red = too fast for the next corner');
        toggle('brakeAssist', 'Braking assist', 'Arcade: slows the car automatically before tight corners');
        seg('steering', 'Steering', [['wheel', 'Wheel'], ['buttons', 'Buttons'], ['tilt', 'Tilt']], 'Touch steering wheel, arrow buttons or device tilt');
        slider('steerSensitivity', 'Steering sensitivity', 0.5, 1.5, 0.05);
        slider('steerAssist', 'Steering assist', 0, 1, 0.05, 'Speed-sensitive steering and countersteer in a slide (relative to the direction of travel). 0 = raw');
        toggle('autoShift', 'Automatic gearbox', 'Off: shift with the +/− paddles (E / Q on keyboard)');
        toggle('analogPedals', 'Analog pedals', 'Press higher on a pedal for more gas/brake. Off = full pedal anywhere');
        rows.push(`<div class="row"><div><label>${T('Control layout')}</label><div class="hint">${T('Move and resize the wheel, pedals and E-BRAKE')}</div></div><button class="btn red" data-m="editLayout" style="height:36px">${T('Edit layout')}</button></div>`);
        slider('controlsOpacity', 'Controls opacity', 0.2, 1, 0.05);
        slider('controlScale', 'Controls size', 0.8, 1.3, 0.05);
        toggle('leftHanded', 'Swap sides', 'Pedals on the left, steering on the right');
        toggle('vibration', 'Vibration', 'Haptic feedback on supported devices');
        toggle('forceTouchControls', 'Show touch controls on desktop');
        rows.push(`<div class="row"><div><label>${T('Keyboard / gamepad')}</label><div class="hint">${T('W/S or ↑/↓ gas · brake/reverse, A/D steer, Space handbrake, Shift clutch kick, E/Q shift, V camera, R reset, L lights, Esc pause. Gamepad: RT/LT, stick, A handbrake, LB/RB shift.')}</div></div></div>`);
        break;
      case 'graphics':
        seg('quality', 'Preset', [['perf', 'Fast'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], 'Fast = for weak phones. Fully applies on the next course');
        slider('resolutionScale', 'Render scale', 0.5, 1, 0.05, 'Lower = faster on high-DPI phones');
        toggle('detailedInterior', 'Detailed interiors', 'Seats, dash, gauges and wheel modelled on each car. Applies from the next run');
        toggle('adaptiveRes', 'Auto performance', 'Watches the frame rate while you drive and trims resolution, effects and shadows until it runs smoothly; gives them back when there is headroom');
        toggle('shadows', 'Dynamic shadows');
        toggle('postFx', 'Post-processing', 'Bloom, tone mapping, anti-aliasing, vignette');
        toggle('ao', 'Ambient occlusion', 'High-end devices only');
        toggle('motionBlur', 'Speed motion blur');
        seg('fpsCap', 'Frame cap', [[30, '30'], [60, '60'], [120, '120']], '30 saves battery');
        toggle('showFps', 'Performance overlay', 'FPS, CPU time, draw calls, triangles, resolution');
        rows.push(`<div class="row"><div><label>${T('Detected GPU')}</label><div class="hint">${gpuInfo().gpu.replace(/[<>&]/g, '') || T('unknown')} → ${T('suggested')} ${gpuInfo().level.toUpperCase()}</div></div></div>`);
        break;
      case 'audio':
        slider('volMaster', 'Master volume', 0, 1, 0.05); slider('volEngine', 'Engine', 0, 1, 0.05); slider('volSfx', 'Effects', 0, 1, 0.05); slider('volAmbience', 'Ambience', 0, 1, 0.05); slider('volMusic', 'Music', 0, 1, 0.05);
        seg('musicMenu', 'Menu music', [['kaze', 'Koto'], ['garage', 'Lo-fi'], ['off', 'Off']]);
        seg('musicDrive', 'Music while driving', [['shuffle', 'All'], ['rush', 'Rush'], ['wangan', 'Wangan'], ['phonk', 'Phonk'], ['off', 'Off']], 'All = a new track every few minutes');
        {
          const now = this.api.musicNow();
          rows.push(`<div class="row col"><div><label>${T('Soundtrack')}</label><div class="hint">${T('Original music made for KAZE. Tap to listen')}</div></div><div class="tracks">${TRACKS.map((tr) => `<button class="${tr.id === now ? 'on' : ''}" data-listen="${tr.id}"><i>${tr.id === now ? '♪' : '▶'}</i><b>${tr.title}</b><span>${T(tr.style)}</span></button>`).join('')}</div></div>`);
        }
        break;
      case 'gameplay':
        rows.push(`<div class="row"><div><label>${T('Language')} · ${lang() === 'tr' ? 'Language' : 'Dil'}</label><div class="hint">${T('The menus reload in the new language')}</div></div><div class="seg">${LANGS.map((l) => `<button class="${s.language === l.id ? 'on' : ''}" data-lang="${l.id}">${l.name}</button>`).join('')}</div></div>`);
        seg('units', 'Speed units', [['kmh', 'km/h'], ['mph', 'mph']]);
        if (ads.privacyOptions) rows.push(`<div class="row"><div><label>${T('Ad privacy choices')}</label><div class="hint">${T('Change what you agreed to for ads')}</div></div><button class="btn ghost" data-m="adPrivacy" style="height:36px">${T('Open')}</button></div>`);
        // test-ads build only: where the ads are at, to see on the phone why an ad does not come
        if (SAMPLE_UNITS && ads.mode !== 'none') {
          const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
          rows.push(`<div class="row"><div><label>Test ads · ${esc(ads.status)}</label><div class="hint">interstitial ${ads.interReady ? 'ready' : '-'} · rewarded ${ads.rewardReady ? 'ready' : '-'}${ads.lastError ? ' · ' + esc(ads.lastError) : ''}</div></div></div>`);
        }
        rows.push(`<div class="row"><div><label>${T('Reset progress')}</label><div class="hint">${T('Clears best scores and car customisation')}</div></div><button class="btn ghost" data-m="resetAll" style="height:36px">${T('Reset')}</button></div>`);
        break;
      case 'camera':
        seg('camera', 'Camera', [['chase', 'Chase'], ['close', 'Close'], ['far', 'Far'], ['hood', 'Hood'], ['cockpit', 'Cockpit'], ['cinematic', 'Cinema']], 'Also switch in game with the camera button. Drag on the screen to look around');
        slider('camDistance', 'Distance', 0.75, 1.35, 0.05, 'Chase cameras: how far behind the car');
        slider('camHeight', 'Height', 0.75, 1.4, 0.05, 'Chase cameras: how high above the car');
        slider('camFov', 'Field of view', -10, 15, 1, 'Added to each camera\'s base view angle');
        slider('camRotation', 'Rotation follow', 0, 1, 0.05, 'How tightly the camera turns with the car. Low = lazy, cinematic; high = locked behind');
        slider('camDrift', 'Drift camera', 0, 1.5, 0.05, 'How much the camera swings to show the drift angle and leads into the corner. 0 = off');
        slider('camSmoothing', 'Smoothing', 0.5, 1.8, 0.05, 'Low = tight and direct, high = soft and floaty');
        slider('camSensitivity', 'Look-around sensitivity', 0.4, 2, 0.05, 'Drag-to-look speed');
        slider('camShake', 'Camera shake', 0, 1.5, 0.05, 'Impacts and high-speed rumble. 0 = off');
        rows.push(`<div class="row"><div><label>${T('Defaults')}</label><div class="hint">${T('Restore the recommended camera tuning')}</div></div><button class="btn ghost" data-m="camReset" style="height:36px">${T('Reset')}</button></div>`);
        break;
      case 'credits':
        rows.push(`<div class="credits"><h3 class="eyebrow">${T('Cars')} — CC BY 4.0 (Sketchfab), ${T('modified')}</h3>
          <p>S15: "Nissan Silvia Drift Tuned (S15)" by VuckyZ123 · R34: "Nissan Skyline R34 GT-R" by Lexyc16 · AE86: "Toyota Corolla AE86 Trueno" by Lexyc16 · FD3S: "Mazda RX-7 FD" by Lexyc16 · JZA80: "Toyota Supra MK4 (LowPoly)" by MikeFarrant · S13: "1992 Nissan Silvia S13" by lstance · 180SX: "Nissan 180SX Game Ready" by losson · FC3S: "Mazda RX-7 FC" by Lexyc16 · Z33: "Nissan 350Z" by Blueberry12. Licensed CC BY 4.0. Vehicle names are trademarks of their owners; no affiliation or endorsement (Nissan, Toyota, Mazda).</p>
          <h3 class="eyebrow">${T('Environment')}</h3><p>${(envCredits as any[]).map((c) => `${c.title} — ${c.author} (${c.license})`).join(' · ')}</p>
          <h3 class="eyebrow">${T('Audio')}</h3><p>${(audioCredits as any[]).map((c) => `${c.title} — ${c.author} (${c.license})`).join(' · ')}</p>
          <h3 class="eyebrow">${T('Software')}</h3><p>three.js (MIT), postprocessing (Zlib), three-mesh-bvh (MIT), N8AO (CC0), Barlow Condensed / JetBrains Mono / M PLUS 1p (OFL). ${T('Engine sound is synthesised in real time.')} ${T('Music: original pieces made for KAZE, synthesised by the game.')}</p></div>`);
    }
    pane.innerHTML = rows.join('');
    pane.querySelectorAll<HTMLElement>('[data-toggle]').forEach((b) => b.addEventListener('click', () => this.apply({ [b.dataset.toggle!]: !(settings() as any)[b.dataset.toggle!] } as any)));
    pane.querySelectorAll<HTMLElement>('[data-seg]').forEach((b) => b.addEventListener('click', () => {
      const key = b.dataset.seg as keyof Settings; const raw = b.dataset.v!; const v = isNaN(+raw) ? raw : +raw;
      if (key === 'quality') this.apply({ quality: v as QualityLevel, ...QUALITY_PRESETS[v as QualityLevel] });
      else this.apply({ [key]: v } as any);
    }));
    pane.querySelectorAll<HTMLInputElement>('[data-slider]').forEach((i) => i.addEventListener('input', () => this.apply({ [i.dataset.slider!]: +i.value } as any, false)));
    pane.querySelectorAll<HTMLElement>('[data-lang]').forEach((b) => b.addEventListener('click', () => this.setLanguage(b.dataset.lang as Lang)));
    pane.querySelector('[data-m=editLayout]')?.addEventListener('click', () => { this.api.ui('confirm'); this.api.editControls(); });
    pane.querySelector('[data-m=camReset]')?.addEventListener('click', () => this.apply({ camDistance: 1, camHeight: 1, camSensitivity: 1, camSmoothing: 1, camFov: 0, camRotation: 0.6, camDrift: 1, camShake: 1 }));
    pane.querySelectorAll<HTMLElement>('[data-listen]').forEach((b) => b.addEventListener('click', () => {
      this.api.ui('click');
      const id = b.dataset.listen!;
      this.api.previewMusic(this.api.musicNow() === id ? null : id);
      // the track starts once it is ready (rendered the first time): mark the choice now
      pane.querySelectorAll<HTMLElement>('[data-listen]').forEach((x) => { const on = x === b && !x.classList.contains('on'); x.classList.toggle('on', on); x.querySelector('i')!.textContent = on ? '♪' : '▶'; });
    }));
    pane.querySelector('[data-m=adPrivacy]')?.addEventListener('click', () => { this.api.ui('click'); void ads.privacyForm(); });
    pane.querySelector('[data-m=resetAll]')?.addEventListener('click', () => { if (confirm(T('Reset best scores and customisation?'))) this.apply({ best: {}, paints: {}, rims: {}, liveries: {} }); this.api.refreshLook(); });
  }
  private apply(patch: Partial<Settings>, rerender = true) {
    const prev = settings();
    updateSettings(patch);
    this.api.ui('click');
    this.api.settingsChanged(prev);
    if (rerender) this.renderSettings();
  }

  // ---------------- pause / results ----------------
  private buildPause() {
    const el = this.add('pause', h(`<div>
      <div class="inner"><div class="h">${T('Paused')}</div>
        <button class="item" data-a="resume">${T('Resume')}</button><button class="item" data-a="restart">${T('Restart')}</button>
        <button class="item" data-a="camera">${T('Camera')}</button><button class="item" data-a="photo">${T('Photo')}</button><button class="item" data-a="settings">${T('Settings')}</button><button class="item" data-a="quit">${T('Quit run')}</button></div>
      <div class="stats-box" data-m="stats"></div>
    </div>`));
    el.querySelectorAll<HTMLElement>('[data-a]').forEach((b) => b.addEventListener('click', () => {
      this.api.ui('click');
      const a = b.dataset.a;
      if (a === 'resume') this.api.resume();
      if (a === 'restart') this.api.restart();
      if (a === 'camera') this.api.camera();
      if (a === 'photo') this.api.photo();
      if (a === 'settings') this.openSettingsFrom('pause');
      if (a === 'quit') this.api.quit();
    }));
  }
  showPause(stats: { score: number; best: number; maxAngle: number; distance: number; time: number }, canRestart = true) {
    this.screens.get('pause')!.querySelector('[data-m=stats]')!.innerHTML = this.statRows(stats);
    (this.screens.get('pause')!.querySelector('[data-a=restart]') as HTMLElement).style.display = canRestart ? '' : 'none';
    this.show('pause');
  }
  private statRows(s: { score: number; best: number; maxAngle: number; distance: number; time: number }) {
    const t = `${Math.floor(s.time / 60)}:${String(Math.floor(s.time % 60)).padStart(2, '0')}`;
    return `<div class="eyebrow" style="margin-bottom:6px">${T('This run')}</div>
      <div class="kv">${T('Score')} <b>${fmt(s.score)}</b></div><div class="kv">${T('Best combo')} <b>${fmt(s.best)}</b></div>
      <div class="kv">${T('Max angle')} <b>${Math.round(s.maxAngle)}°</b></div><div class="kv">${T('Drift distance')} <b>${(s.distance / 1000).toFixed(2)} km</b></div><div class="kv">${T('Time')} <b>${t}</b></div>`;
  }
  /** what the run did besides the score: zone stars, direction changes, tandem time, cones */
  private runRows(r: RunResult) {
    const rows: string[] = [];
    const stars = r.stars.reduce((a, b) => a + b, 0);
    if (r.stars.length) rows.push(`<div class="kv">${T('Zone stars')} <b>★ ${stars} · ${r.zonesDone}/${r.stars.length}</b></div>`);
    if (r.transitions) rows.push(`<div class="kv">${T('Transitions')} <b>${r.transitions}</b></div>`);
    if (r.tandemSec >= 1) rows.push(`<div class="kv">${T('Tandem')} <b>${Math.round(r.tandemSec)} s</b></div>`);
    if (r.conesHit) rows.push(`<div class="kv">${T('Cones')} <b>${r.conesHit}</b></div>`);
    return rows.join('');
  }
  /** where the player stands after the run: level bar, money and the next car to work for */
  private progressBlock() {
    const p = profile(); const a = xpForLevel(p.level), b = xpForLevel(p.level + 1);
    const f = Math.max(0, Math.min(1, (p.xp - a) / Math.max(1, b - a)));
    const next = CAR_SPECS.filter((c) => !owns(c.id) && CAR_SHOP[c.id]).sort((x, y) => CAR_SHOP[x.id].price - CAR_SHOP[y.id].price)[0];
    let goal = '';
    if (next) {
      const shop = CAR_SHOP[next.id];
      goal = p.level < carLevel(next.id) ? T('{0}: unlocks at level {1}', next.name, shop.level)
        : p.money < shop.price ? T('{0}: ¥ {1} to go', next.name, fmt(shop.price - p.money))
        : T('{0}: you can buy it now', next.name);
    }
    return `<div class="rlvl"><span class="lvl">LV ${p.level}</span><span class="xpbar"><i style="width:${(f * 100).toFixed(0)}%"></i></span><span class="tnum">${fmt(Math.max(0, p.xp - a))} / ${fmt(b - a)} XP</span><span class="money tnum">¥ ${fmt(p.money)}</span></div>${goal ? `<div class="rgoal">${goal}</div>` : ''}`;
  }
  private buildResults() {
    // two columns so the buttons are always on screen on a landscape phone (the old single column pushed
    // them below the bottom edge: "quit run doesn't go back to the menu")
    const el = this.add('results', h(`<div><div class="inner"><div class="card">
      <div class="rleft">
        <div class="eyebrow">${T('Run complete')}</div><div class="newbest" data-m="nb"></div>
        <div class="big tnum" data-m="score">0</div>
        <div class="rewards" data-m="rewards"></div>
        <div class="rprog" data-m="prog"></div>
        <div class="rad" data-m="addouble"></div>
        <div class="rbtns"><button class="btn ghost" data-a="menu">${T('Main menu')}</button><button class="btn red" data-a="again">${T('Drive again')}</button></div>
      </div>
      <div class="rright" data-m="rows"></div>
    </div></div></div>`));
    el.querySelector('[data-a=menu]')!.addEventListener('click', async () => {
      this.api.ui('back');
      if (!(await this.adBreak())) return;
      this.show(this.afterResults());
    });
    el.querySelector('[data-a=again]')!.addEventListener('click', async () => {
      this.api.ui('confirm');
      if (!(await this.adBreak())) return;
      if (this.net?.connectedNow && this.net.role === 'host') this.api.playOnline(settings().map);
      else if (this.net?.connectedNow) this.show('online'); // guest waits for the host
      else this.api.play(settings().map, settings().car);
    });
  }
  afterResults: () => ScreenId = () => 'menu';
  /** results on screen: what the run paid (for the "double it" ad), and whether that ad was used */
  private resultRw: RunRewards | null = null;
  private adDoubled = false;
  private leaving = false;
  /** leaving the results: an interstitial if one is due (not in an online room: the others are waiting).
   *  False when a tap is already being handled. */
  private async adBreak() {
    if (this.leaving) return false;
    this.leaving = true;
    try { if (!this.net?.connectedNow) await ads.adBreak(); } finally { this.leaving = false; }
    return this.current === 'results';
  }
  private renderAdDouble() {
    const box = this.screens.get('results')?.querySelector('[data-m=addouble]');
    if (!box) return;
    const rw = this.resultRw, n = rw ? adDoubleAmount(rw) : 0;
    if (!rw || n <= 0 || ads.mode === 'none') { box.innerHTML = ''; return; }
    if (this.adDoubled) { box.innerHTML = `<span class="rw money">✔ ${T('Ad bonus')} +¥ ${fmt(n)}</span>`; return; }
    box.innerHTML = `<button class="btn sm adbtn" data-m="double" ${ads.canReward() ? '' : 'disabled'}><i>▶</i>${T('Watch an ad: +¥ {0}', fmt(n))}</button>`;
    box.querySelector('[data-m=double]')!.addEventListener('click', async () => {
      if (!this.resultRw || this.adDoubled) return;
      this.api.ui('confirm');
      if (await ads.reward()) {
        const got = grantAdDouble(this.resultRw);
        this.adDoubled = true;
        if (got) this.toast(T('+¥ {0} added to your wallet', fmt(got)));
        this.screens.get('results')!.querySelector('[data-m=prog]')!.innerHTML = this.progressBlock();
      }
      this.renderAdDouble();
    });
  }
  showResults(stats: { score: number; best: number; maxAngle: number; distance: number; time: number }, newBest: boolean, rw?: RunRewards, ghostSaved = false, run?: RunResult) {
    const el = this.screens.get('results')!;
    const lines: string[] = [];
    const rc = rw?.race;
    if (rc) {
      const place = !rc.finished ? T('Did not finish') : rc.pos === 1 ? T('WINNER!') : T('Position {0} of {1}', rc.pos, rc.racers);
      lines.push(`<span class="rw lvl">${place} · ${T(rc.kind === 'race' ? 'Race' : 'Drift battle')} · ${rc.online ? T('vs friends') : T(DIFF_NAME[rc.difficulty])}</span>`);
      if (rc.prize) lines.push(`<span class="rw money">${T('Prize')} +¥ ${fmt(rc.prize)}</span>`);
      else lines.push(`<span class="rw">${rc.finished ? T('No prize') : T('No prize - the race was not finished')}</span>`);
      if (rc.bonus) lines.push(`<span class="rw money">${T('First win bonus')} +¥ ${fmt(rc.bonus)}</span>`);
    }
    if (rw) {
      if (rw.medal) {
        const m = rw.medal, v = m.value === null ? (m.kind === 'time' ? 'DNF' : '—') : m.kind === 'time' ? fmtTime(m.value) : fmt(m.value);
        lines.push(`<span class="rw lvl">${m.medal ? MEDAL_ICON[m.medal] + ' ' + T(MEDAL_NAME[m.medal]).toLocaleUpperCase(lang() === 'tr' ? 'tr-TR' : 'en-US') : T('NO MEDAL')} · ${T('CLASS')} ${m.cls} · ${v}</span>`);
        if (m.reward) lines.push(`<span class="rw money">${T('New medal')} +¥ ${fmt(m.reward)}</span>`);
        else if (m.medal < 3) { const t = m.targets[m.medal]; lines.push(`<span class="rw">${T('Next')}: ${MEDAL_ICON[m.medal + 1]} ${m.kind === 'time' ? fmtTime(t) : fmt(t)}</span>`); }
      }
      lines.push(`<span class="rw">+${fmt(rw.xp)} XP</span><span class="rw money">+¥ ${fmt(rw.money)}</span>${rw.premiumBonus ? `<span class="rw prem">${T('Premium')} +¥ ${fmt(rw.premiumBonus)}</span>` : ''}`);
      if (rw.levelUps > 0) lines.push(`<span class="rw lvl">${T('LEVEL UP')} → ${rw.newLevel}</span>`);
      for (const m of rw.missions) lines.push(`<span class="rw ok">✔ ${T(m.text)} (+¥ ${fmt(m.reward)})</span>`);
      for (const d of rw.daily) lines.push(`<span class="rw ok">✔ ${T('Daily: {0} - claim in Events', dailyText(d))}</span>`);
      for (const t of rw.weeklyTiers) lines.push(`<span class="rw ok">✔ ${T('Weekly challenge tier {0}', t + 1)}</span>`);
      for (const a of rw.achievements) lines.push(`<span class="rw ach">🏆 ${T(a)} (+¥ ${fmt(ACHIEVEMENT_REWARD)})</span>`);
      if (rw.record && !rc) lines.push(`<span class="rw lvl">${T('NEW COURSE RECORD')}</span>`);
      if (ghostSaved) lines.push(`<span class="rw">${T('Ghost saved - race it next time')}</span>`);
    }
    el.querySelector('[data-m=rewards]')!.innerHTML = lines.join('');
    this.resultRw = rw ?? null; this.adDoubled = false;
    this.renderAdDouble();
    el.querySelector('[data-m=prog]')!.innerHTML = this.progressBlock();
    // a race is about the position, a time attack about the lap, everything else about the points
    const raced = rc?.kind === 'race';
    const lap = rw?.medal?.kind === 'time' ? rw.medal : null;
    el.querySelector('[data-m=score]')!.innerHTML = raced ? (rc!.finished ? `${rc!.pos}<small>/${rc!.racers}</small>` : 'DNF') : lap ? (lap.value !== null ? fmtTime(lap.value) : 'DNF') : fmt(stats.score);
    el.querySelector('[data-m=nb]')!.textContent = raced ? (rc!.finished && rc!.pos === 1 ? T('WINNER!') : '') : lap ? (lap.improved ? T('New best lap') : '') : newBest ? T('New personal best') : '';
    // race: the finishing order (time / gap for a race, points for a drift battle) above the run's numbers
    const board = rc ? `<div class="standings">${rc.standings.map((s) => `<div class="${s.player ? 'me' : ''}"${s.color ? ` style="box-shadow:inset 3px 0 0 ${s.color}"` : ''}><i>${s.pos}</i><b>${s.name.replace(/[<>&]/g, '')}</b><span class="car">${specById(s.car).name}</span><span class="tnum">${rc.kind === 'battle' ? fmt(s.score) : s.finish !== null ? fmtTime(s.finish) : s.player ? 'DNF' : (s.gapM >= 0 ? '+' : '−') + Math.abs(s.gapM) + ' m'}</span></div>`).join('')}</div>` : '';
    el.querySelector('[data-m=rows]')!.innerHTML = board + this.statRows(stats) + (run ? this.runRows(run) : '');
    el.querySelector('.eyebrow')!.textContent = rc ? T(rc.kind === 'race' ? 'Race complete' : 'Battle complete') : T('Run complete');
    (el.querySelector('[data-a=again]') as HTMLElement).textContent = rc ? T('Race again') : T('Drive again');
    (el.querySelector('[data-a=menu]') as HTMLElement).textContent = this.afterResults() === 'online' ? T('Back to room') : T('Main menu');
    this.show('results');
  }
}

function hsvToHex(h: number, s: number, v: number) {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  const x = (c: number) => Math.round(c * 255).toString(16).padStart(2, '0');
  return '#' + x(f(5)) + x(f(3)) + x(f(1));
}
function hexToHsv(hex: string) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16) || 0;
  const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h / 6, s: mx ? d / mx : 0, v: mx };
}
/** game modes of the course select */
/** modes that follow the course's route (races, drift battles, the AI tandem leader): not on the open lots */
const needsRoute = (m: Settings['playMode']) => isRaceMode(m) || m === 'tandem';
const MODES: { id: Settings['playMode']; name: string; desc: string }[] = [
  { id: 'free', name: 'Free run', desc: 'Drift as long as you like, no clock' },
  { id: 'challenge', name: 'Medal challenge', desc: 'Bronze, silver and gold targets for your class' },
  { id: 'tandem', name: 'Tandem vs AI', desc: 'Chase the AI leader door to door' },
  { id: 'race', name: 'Race', desc: 'Three opponents, first across the line wins' },
  { id: 'battle', name: 'Drift battle', desc: 'Three opponents, the most drift points wins' },
];
/** the modes of an online room, and what each means there */
const ONLINE_MODES: Settings['playMode'][] = ['free', 'race', 'battle'];
const ONLINE_DESC: Partial<Record<Settings['playMode'], string>> = {
  free: 'Drive the course together, no clock',
  race: 'Race your friends - first across the line wins',
  battle: 'Drift against your friends - the most points when the time is up wins',
};
/** what the opponents of a level are like (shown under the level buttons) */
const DIFF_HINT: Record<Difficulty, string> = {
  easy: 'careful drivers, they wait for you',
  medium: 'good drivers in cars like yours',
  hard: 'racing line, late braking, slightly stronger cars',
  oni: 'the fastest drivers in clearly stronger cars - no mistakes allowed',
};
/** the same for the drift battle: what the opponents' drifting is like */
const BATTLE_HINT: Record<Difficulty, string> = {
  easy: 'short drifts, small combos',
  medium: 'steady drifts at medal pace',
  hard: 'long linked combos, rarely touch a wall',
  oni: 'link the whole course at x8 - scores of the best players',
};
/** the small red kanji word beside a screen title */
const hanko = (kanji: string) => `<span class="kanji" aria-hidden="true">${kanji}</span>`;
/** lap length of a looped course in km (from its layout) */
const _km: Record<string, number> = {};
function mapKm(id: string) {
  if (_km[id] !== undefined) return _km[id];
  const m = MAPS.find((x) => x.id === id), v = m ? parseFloat(m.length) : NaN;
  return (_km[id] = isFinite(v) ? v : 2);
}
function carClassOf(id: string): CarClass { return classOf(perfIndex(tunedSpec(id))); }
/** daily task label in the current language (the profile stores the English text) */
function dailyText(d: { id: string; text: string; target: number; car?: string }) {
  return d.id === 'd-car' && d.car ? T('Score {0} with the {1}', fmt(d.target), specById(d.car).name) : T(d.text);
}
function challengeText(ch: Challenge, cls: CarClass, short = false) {
  const t = (x: number) => ch.kind === 'time' ? fmtTime(x).replace(/\.0$/, '') : x >= 1000 ? (x / 1000).toFixed(x % 1000 ? 1 : 0) + 'k' : String(x);
  const head = ch.kind === 'time' ? T('Lap') : `${Math.round(ch.seconds / 60 * 10) / 10} ${T('min')}`;
  if (short) return `${ch.kind === 'time' ? '⏱ ' + T('lap') : '⏱ ' + head}<br>${ch.targets.map((x, i) => `${MEDAL_ICON[i + 1]}<b>${t(x)}</b>`).join(' ')}`;
  return `<i class="clsbadge" style="background:${CLASS_COLOR[cls]}">${cls}</i>${head} ${ch.targets.map((x, i) => `${MEDAL_ICON[i + 1]}<b>${t(x)}</b>`).join(' ')}`;
}

/** Procedural cover art for map cards: layout silhouette + mood gradient. */
function drawMapArt(cv: HTMLCanvasElement, id: string) {
  const g = cv.getContext('2d')!; const W = cv.width, H = cv.height;
  const moods: Record<string, [string, string, string]> = {
    touge: ['#2b3a4a', '#c9875a', '#f2d3a0'], night: ['#05070d', '#18233a', '#4a6aa8'],
    industrial: ['#1a1410', '#7a4a2a', '#e0a060'], parking: ['#0a0610', '#3a1a4a', '#ff5a8a'],
    usui: ['#8f9aa4', '#5d6b5a', '#c9d0d6'], akagi: ['#2a3a24', '#5a6a3a', '#b8a070'],
    canyon: ['#3a2018', '#b0603a', '#f0b070'], circuit: ['#1a1a24', '#5a3a50', '#ff9a5a'],
  };
  const [a, b, c] = moods[id] ?? moods.touge;
  const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, a); gr.addColorStop(0.6, b); gr.addColorStop(1, c);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // ridges
  g.fillStyle = 'rgba(0,0,0,.35)';
  for (let layer = 0; layer < 3; layer++) {
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 10) g.lineTo(x, H * (0.45 + layer * 0.12) - Math.sin(x * 0.02 + layer * 2 + id.length) * 30 - Math.sin(x * 0.05 + layer) * 12);
    g.lineTo(W, H); g.fill();
  }
  if (id === 'industrial' || id === 'parking') {
    g.fillStyle = 'rgba(0,0,0,.55)';
    for (let i = 0; i < 9; i++) { const w = 20 + (i * 37 % 40), hh = 60 + (i * 53 % 120); g.fillRect(i * 36, H * 0.62 - hh, w, hh); }
    g.fillStyle = id === 'parking' ? 'rgba(255,90,138,.7)' : 'rgba(255,190,110,.6)';
    for (let i = 0; i < 40; i++) g.fillRect((i * 71) % W, H * 0.3 + (i * 37) % (H * 0.3), 3, 3);
  }
  // road stroke: the real course outline when there is one
  const lay = LAYOUTS[id];
  if (lay) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of lay.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    const sc = Math.min(W * 0.5 / (x1 - x0), H * 0.3 / (z1 - z0)), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    g.strokeStyle = 'rgba(236,234,228,.42)'; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath();
    lay.pts.forEach((p, i) => { const x = W * 0.68 + (p.x - cx) * sc, y = H * 0.36 + (p.z - cz) * sc; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.closePath(); g.stroke();
    return;
  }
  g.strokeStyle = 'rgba(236,234,228,.85)'; g.lineWidth = 3; g.beginPath();
  for (let t = 0; t <= 1; t += 0.01) { const x = W * (0.1 + 0.8 * t), y = H * (0.9 - 0.25 * t) + Math.sin(t * 12 + id.length) * 18; t === 0 ? g.moveTo(x, y) : g.lineTo(x, y); }
  g.stroke();
}
