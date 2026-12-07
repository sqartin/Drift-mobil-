// In-game HUD and multi-touch controls.
import type { HudState } from '../game/game';
import type { DriftEvent } from '../game/drift';
import type { InputManager } from '../game/input';
import { CLASS_COLOR, MEDAL_ICON, fmtTime } from '../game/challenge';
import { settings, updateSettings } from '../settings';
import { Minimap } from './minimap';
import { t, num } from '../i18n';

const h = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; };
const ARC_START = 135, ARC_SWEEP = 270; // tach arc (degrees, SVG coordinates: 0 = right, clockwise)

function polar(cx: number, cy: number, r: number, deg: number) { const a = deg * Math.PI / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; }
function arcPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export class Hud {
  readonly el: HTMLElement;
  private q: Record<string, HTMLElement> = {};
  private redline = 8000;
  private lastScore = -1; private lastCombo = -1; private lastGear = '';
  private tachLen = 0;
  private fpsT = 0; private frames = 0;
  minimap!: Minimap;
  onPause: () => void = () => {};
  onCamera: () => void = () => {};
  onReset: () => void = () => {};
  /** optional profiler data for the FPS overlay */
  perfSource: (() => { cpu: number; phys: number; calls: number; tris: number; res: number; step: number } | null) | null = null;

  constructor(root: HTMLElement) {
    this.el = h(`<div id="hud">
      <div class="fps tnum" data-q="fps"></div>
      <div class="top">
        <div class="score-total">${t('Score')} <b class="tnum" data-q="score">0</b></div>
        <div class="chbar" data-q="chbar"><span class="cls" data-q="chcls"></span><span class="clock tnum" data-q="chclock"></span><span class="lap tnum" data-q="chlap"></span><span class="tg" data-q="chtg"></span></div>
        <div class="racebar" data-q="racebar"><span class="pos tnum" data-q="rpos"></span><span class="lap tnum" data-q="rlap"></span><span class="clock tnum" data-q="rclock"></span></div>
        <div class="combo" data-q="combo"><span class="val tnum" data-q="comboVal">0</span><span class="mult" data-q="mult">×1.0</span></div>
        <div class="combo-timer"><i data-q="timer" style="transform:scaleX(0)"></i></div>
        <div class="midrow">
        <div class="angle-gauge" data-q="angleWrap">
        <svg viewBox="0 0 220 64"><path d="${arcPath(110, 110, 96, 210, 330)}" stroke="rgba(255,255,255,.18)" stroke-width="2" fill="none"/>
        <path d="${arcPath(110, 110, 96, 240, 300)}" stroke="rgba(255,178,26,.5)" stroke-width="4" fill="none"/>
        <g data-q="angleNeedle"><line x1="110" y1="8" x2="110" y2="26" stroke="#fff" stroke-width="3" stroke-linecap="round"/></g></svg>
        <div class="deg tnum" data-q="deg">0°</div>
      </div>
        <div class="zonebar" data-q="zonebar"><span class="zn" data-q="zn"></span><span class="zp tnum" data-q="zp"></span><span class="zs" data-q="zs"></span></div>
        <div class="tandembar" data-q="tandem"></div>
        </div>
        <div class="wrongway" data-q="wrong">${t('WRONG WAY')}</div>
        <div class="popups" data-q="popups"></div>
      </div>
      <div class="raceboard" data-q="rboard"></div>
      <div class="raceboard netboard" data-q="nboard"></div>
      <div class="countdown" data-q="cd"></div>
      <div class="dash">
        <button class="icon-btn" data-q="resetBtn" aria-label="${t('Reset car')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/></svg></button>
        <button class="icon-btn" data-q="camBtn" aria-label="${t('Camera')}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/></svg></button>
        <button class="icon-btn" data-q="pauseBtn" aria-label="${t('Pause')}"><svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg></button>
      </div>
      <div class="boost" data-q="boostWrap">${t('BOOST')} <div class="b"><i data-q="boost" style="transform:scaleX(0)"></i></div></div>
      <div class="tach" data-q="tach">
        <svg viewBox="0 0 210 210" data-q="tachSvg"></svg>
        <div class="gear" data-q="gear">N</div>
        <div class="spd tnum" data-q="spd">0</div>
        <div class="unit" data-q="unit">KM/H</div>
      </div>
    </div>`);
    root.appendChild(this.el);
    this.minimap = new Minimap(this.el);
    this.el.querySelectorAll<HTMLElement>('[data-q]').forEach((e) => (this.q[e.dataset.q!] = e));
    this.q.pauseBtn.style.pointerEvents = this.q.camBtn.style.pointerEvents = this.q.resetBtn.style.pointerEvents = 'auto';
    this.q.resetBtn.addEventListener('click', () => this.onReset());
    this.q.pauseBtn.addEventListener('click', () => this.onPause());
    this.q.camBtn.addEventListener('click', () => this.onCamera());
  }

  setCar(redline: number, limiter: number, turbo: boolean) {
    this.redline = redline; void limiter;
    const max = Math.ceil(limiter / 1000) * 1000 + 1000;
    const svg = this.q.tachSvg;
    const cx = 105, cy = 105, r = 92;
    const a = (rpm: number) => ARC_START + ARC_SWEEP * rpm / max;
    let s = `<path d="${arcPath(cx, cy, r, ARC_START, ARC_START + ARC_SWEEP)}" stroke="rgba(255,255,255,.14)" stroke-width="7" fill="none"/>`;
    s += `<path d="${arcPath(cx, cy, r, a(redline), ARC_START + ARC_SWEEP)}" stroke="#ff2238" stroke-width="7" fill="none" opacity=".85"/>`;
    for (let k = 0; k <= max; k += 500) {
      const big = k % 1000 === 0;
      const [x0, y0] = polar(cx, cy, r - 10, a(k)), [x1, y1] = polar(cx, cy, r - (big ? 20 : 15), a(k));
      s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${k >= redline ? '#ff2238' : 'rgba(255,255,255,.55)'}" stroke-width="${big ? 2 : 1}"/>`;
      if (big) { const [tx, ty] = polar(cx, cy, r - 31, a(k)); s += `<text x="${tx}" y="${ty + 4}" fill="rgba(255,255,255,.6)" font-family="JetBrains Mono, monospace" font-weight="700" font-size="10" text-anchor="middle">${k / 1000}</text>`; }
    }
    s += `<path data-q="tachFill" d="${arcPath(cx, cy, r, ARC_START, ARC_START + ARC_SWEEP)}" stroke="#ecebe6" stroke-width="7" fill="none" stroke-dasharray="0 9999"/>`;
    svg.innerHTML = s;
    this.q.tachFill = svg.querySelector('[data-q=tachFill]') as unknown as HTMLElement;
    this.tachLen = (this.q.tachFill as unknown as SVGPathElement).getTotalLength();
    this.tachMax = max;
    this.q.boostWrap.style.display = turbo ? '' : 'none';
    this.q.unit.textContent = settings().units === 'mph' ? 'MPH' : 'KM/H';
  }
  private tachMax = 9000;

  show(on: boolean) { this.el.classList.toggle('active', on); this.q.fps.style.display = settings().showFps ? '' : 'none'; }

  // last written values: DOM/SVG writes trigger style recalculation, so only write on change
  private fT = 0;
  private w = { wrong: false, zOn: false, zPts: -1, zN: -1, tOn: false, tTxt: '', fOn: false, tach: -1, red: false, redl: false, spd: -1, boost: -1, comboOn: false, timer: -1, angOn: false, ang: 999, deg: -1, chOn: false, chClock: '', chLap: '', chKey: '', cd: '', rOn: false, rPos: '', rLap: '', rClock: '', rKey: '' };
  private cdT: any = 0;
  update(s: HudState, dt: number) {
    const q = this.q, w = this.w;
    // tach (quantised to ~0.4 % of the sweep)
    const f = Math.round(Math.min(1, s.rpm / this.tachMax) * 250);
    if (f !== w.tach) { w.tach = f; q.tachFill.setAttribute('stroke-dasharray', `${(f / 250 * this.tachLen).toFixed(1)} 9999`); }
    const red = s.rpm > this.redline;
    if (red !== w.red) { w.red = red; q.tachFill.setAttribute('stroke', red ? '#ff2238' : '#ecebe6'); }
    const redl = s.rpm > this.redline * 0.97;
    if (redl !== w.redl) { w.redl = redl; q.tach.classList.toggle('redline', redl); }
    const g = s.gear === 0 ? 'N' : s.gear < 0 ? 'R' : String(s.gear);
    if (g !== this.lastGear) { q.gear.textContent = g; this.lastGear = g; }
    const spd = Math.round(settings().units === 'mph' ? s.kmh * 0.6214 : s.kmh);
    if (spd !== w.spd) { w.spd = spd; q.spd.textContent = String(spd); }
    const boost = Math.round(s.boost * 50);
    if (boost !== w.boost) { w.boost = boost; (q.boost as HTMLElement).style.transform = `scaleX(${(boost / 50).toFixed(2)})`; }
    // start countdown 2, 1, GO
    // online race: -1 while the car waits on the grid for the other phones
    const cd = s.countdown < 0 ? 'wait' : s.countdown > 0 ? String(Math.ceil(s.countdown)) : '';
    if (cd !== w.cd) {
      const el = q.cd; clearTimeout(this.cdT);
      el.classList.toggle('wait', cd === 'wait');
      if (cd === 'wait') { el.innerHTML = `<small>${t('Waiting for the other players…')}</small>`; el.classList.remove('go'); el.classList.add('on'); }
      else if (cd || w.cd) {
        el.textContent = cd || t('GO!'); el.classList.toggle('go', !cd);
        el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
        if (!cd) this.cdT = setTimeout(() => el.classList.remove('on'), 900);
      }
      w.cd = cd;
    }
    // score / combo
    if (s.score !== this.lastScore) { q.score.textContent = num(s.score); this.lastScore = s.score; }
    const comboOn = s.combo > 0;
    if (comboOn !== w.comboOn) { w.comboOn = comboOn; q.combo.classList.toggle('on', comboOn); (q.timer.parentElement as HTMLElement).style.opacity = comboOn ? '1' : '0'; }
    if (comboOn && s.combo !== this.lastCombo) { q.comboVal.textContent = num(s.combo); q.mult.textContent = '×' + s.multiplier.toFixed(1); this.lastCombo = s.combo; }
    const timer = Math.round(s.comboTimer * 100);
    if (timer !== w.timer) { w.timer = timer; q.timer.style.transform = `scaleX(${(timer / 100).toFixed(2)})`; }
    // drift angle gauge (needle rotates around arc centre; 0 deg = up)
    const angOn = Math.abs(s.angle) > 6 && s.kmh > 15;
    if (angOn !== w.angOn) { w.angOn = angOn; q.angleWrap.classList.toggle('on', angOn); }
    if (angOn) {
      const ang = Math.round(Math.max(-90, Math.min(90, s.angle)));
      if (ang !== w.ang) { w.ang = ang; q.angleNeedle.setAttribute('transform', `rotate(${(-ang * 0.66).toFixed(1)} 110 110)`); }
      const deg = Math.abs(ang);
      if (deg !== w.deg) { w.deg = deg; q.deg.textContent = deg + '°'; }
    }
    // drift zone banner (stars fill as the points pass each threshold) + tandem chip
    const z = s.zone;
    if (!z) { if (w.zOn) { w.zOn = false; q.zonebar.classList.remove('on'); } }
    else {
      if (!w.zOn) { w.zOn = true; q.zonebar.classList.add('on'); }
      if (z.pts !== w.zPts || z.n !== w.zN) {
        w.zPts = z.pts; w.zN = z.n;
        q.zn.textContent = t('ZONE {0}', z.n); q.zp.textContent = num(z.pts);
        const st = z.pts >= z.t[2] ? 3 : z.pts >= z.t[1] ? 2 : z.pts >= z.t[0] ? 1 : 0;
        q.zs.textContent = '★'.repeat(st) + '☆'.repeat(3 - st);
      }
    }
    // medal challenge: class, clock, lap progress (time attack), medal targets (reached ones light up)
    const ch = s.challenge;
    if (!ch) { if (w.chOn) { w.chOn = false; q.chbar.classList.remove('on'); } }
    else {
      if (!w.chOn) { w.chOn = true; q.chbar.classList.add('on'); q.chcls.textContent = ch.cls; q.chcls.style.background = CLASS_COLOR[ch.cls]; }
      const clock = fmtTime(ch.clock);
      if (clock !== w.chClock) { w.chClock = clock; q.chclock.textContent = clock; q.chclock.classList.toggle('low', ch.kind === 'score' && ch.clock < 10); }
      const lap = ch.kind === 'time' ? Math.round(ch.lapPct * 100) + '%' : '';
      if (lap !== w.chLap) { w.chLap = lap; q.chlap.textContent = lap; }
      const key = ch.medal + '|' + ch.targets.join(',');
      if (key !== w.chKey) {
        w.chKey = key;
        q.chtg.innerHTML = ch.targets.map((t, i) => `<i class="m${i + 1} ${ch.medal > i ? 'got' : ''}">${MEDAL_ICON[i + 1]} ${ch.kind === 'score' ? (t >= 1000 ? (t / 1000).toFixed(t % 1000 ? 1 : 0) + 'k' : t) : fmtTime(t)}</i>`).join('');
      }
    }
    // race / drift battle: position, lap, clock and the leaderboard
    const rc = s.race;
    if (!rc) { if (w.rOn) { w.rOn = false; q.racebar.classList.remove('on'); q.rboard.classList.remove('on'); w.rKey = ''; } }
    else {
      if (!w.rOn) { w.rOn = true; q.racebar.classList.add('on'); q.rboard.classList.add('on'); }
      const pos = rc.pos + '/' + rc.n;
      if (pos !== w.rPos) { w.rPos = pos; q.rpos.innerHTML = `<b>${rc.pos}</b>/${rc.n}`; q.rpos.classList.toggle('p1', rc.pos === 1); }
      const lap = rc.kind === 'race' ? t('LAP') + ' ' + rc.lap + '/' + rc.laps : t('DRIFT BATTLE');
      if (lap !== w.rLap) { w.rLap = lap; q.rlap.textContent = lap; }
      const cs = Math.ceil(rc.clock);
      const clock = rc.kind === 'race' ? fmtTime(rc.clock) : `${Math.floor(cs / 60)}:${String(cs % 60).padStart(2, '0')}`;
      if (clock !== w.rClock) { w.rClock = clock; q.rclock.textContent = clock; q.rclock.classList.toggle('low', rc.kind === 'battle' && rc.clock < 10 && !rc.over); }
      let key = '';
      for (const r of rc.rows) key += r.name + '|' + r.val + '|' + (r.color ?? '') + '|';
      if (key !== w.rKey) {
        w.rKey = key;
        q.rboard.innerHTML = rc.rows.map((r, i) => `<div class="${r.me ? 'me' : ''}"${r.color ? ` style="box-shadow:inset 3px 0 0 ${r.color}"` : ''}><i>${i + 1}</i><b>${r.name.replace(/[<>&]/g, '')}</b><span class="tnum">${r.val}</span></div>`).join('');
      }
    }
    if (s.wrongWay !== w.wrong) { w.wrong = s.wrongWay; q.wrong.classList.toggle('on', s.wrongWay); }
    const td = s.tandem;
    if (!td) { if (w.tOn) { w.tOn = false; q.tandem.classList.remove('on'); } }
    else {
      if (!w.tOn) { w.tOn = true; q.tandem.classList.add('on'); }
      const txt = t('TANDEM  {0} m  ·  {1} s', td.dist, td.sec);
      if (txt !== w.tTxt) { w.tTxt = txt; q.tandem.textContent = txt; q.tandem.classList.toggle('close', td.dist < 9); }
    }
    // online: everyone in the room by score (you highlighted), each in their colour, one line each (five rows
    // must stay above the pedals); a friend whose connection dropped is dimmed
    const fr = s.friends;
    if (!fr) { if (w.fOn) { w.fOn = false; q.nboard.classList.remove('on'); } }
    else {
      if (!w.fOn) { w.fOn = true; q.nboard.classList.add('on'); }
      this.fT -= dt;
      if (this.fT <= 0) {
        this.fT = 0.25;
        const esc = (x: string) => x.replace(/[<>&"]/g, '');
        const rows = [{ me: true, name: settings().playerName, score: s.score, combo: s.combo, color: '#ffb21a', online: true },
          ...fr.map((f) => ({ me: false, name: f.name, score: f.score, combo: f.combo, color: f.color, online: f.online }))];
        rows.sort((a, b) => b.score - a.score);
        q.nboard.innerHTML = rows.map((r, i) => `<div class="${r.me ? 'me' : ''}${r.online ? '' : ' lost'}" style="box-shadow:inset 3px 0 0 ${r.color}"><i>${i + 1}</i><b>${esc(r.name)}</b><span class="tnum">${num(r.score)}${r.combo > 0 ? `<em>+${num(r.combo)}</em>` : ''}</span></div>`).join('');
      }
    }
    // fps
    this.frames++; this.fpsT += dt;
    if (this.fpsT > 0.5) {
      const p = this.perfSource?.();
      q.fps.textContent = Math.round(this.frames / this.fpsT) + ' FPS' + (p ? `  ·  cpu ${p.cpu.toFixed(1)} ms (phys ${p.phys.toFixed(1)})  ·  ${p.calls} draws  ·  ${Math.round(p.tris / 1000)}k tris  ·  res ${Math.round(p.res * 100)}%${p.step ? ' (auto ' + p.step + ')' : ''}` : '');
      this.frames = 0; this.fpsT = 0;
    }
  }

  /** "♪ title · style" under the top bar for a few seconds when a track starts on the road */
  private npEl: HTMLElement | null = null;
  private npTimer = 0;
  nowPlaying(text: string) {
    const el = (this.npEl ??= this.el.appendChild(h('<div class="nowplaying"></div>')));
    el.textContent = '♪ ' + text; el.classList.add('on');
    clearTimeout(this.npTimer); this.npTimer = window.setTimeout(() => el.classList.remove('on'), 4500);
  }
  event(e: DriftEvent) {
    let cls = '', text = e.text;
    if (e.kind === 'start') return;
    if (e.kind === 'banked') cls = 'green';
    else if (e.kind === 'lost') { cls = 'red'; text = e.text + (e.value ? ` −${num(e.value)}` : ''); }
    else if (e.kind === 'transition' || e.kind === 'proximity') cls = 'small';
    const p = document.createElement('div');
    p.className = 'popup ' + cls; p.textContent = text;
    this.q.popups.appendChild(p);
    while (this.q.popups.children.length > 3) this.q.popups.firstElementChild!.remove();
    setTimeout(() => p.remove(), 1300);
  }
}

/** On-screen controls. Each control tracks its own pointer for robust multi-touch. */
export class TouchControls {
  readonly el: HTMLElement;
  private wheelSvg!: SVGElement;
  private wheelAngle = 0;
  private wheelPointer: number | null = null;
  private wheelStartAngle = 0; private wheelBase = 0;
  private springing = false;

  constructor(root: HTMLElement, private input: InputManager) {
    this.el = h(`<div id="controls">
      <div class="ctl wheel" data-c="wheel">
        <svg viewBox="0 0 200 200"><defs><radialGradient id="wg" cx=".5" cy=".5" r=".5"><stop offset=".72" stop-color="rgba(8,9,11,0)"/><stop offset=".73" stop-color="rgba(8,9,11,.5)"/></radialGradient></defs>
          <circle cx="100" cy="100" r="92" fill="rgba(8,9,11,.35)" stroke="rgba(236,234,228,.55)" stroke-width="12"/>
          <circle cx="100" cy="100" r="92" fill="none" stroke="rgba(236,234,228,.9)" stroke-width="2"/>
          <rect x="94" y="4" width="12" height="16" fill="#ff2238"/>
          <path d="M14 104 L76 112 L86 140 L114 140 L124 112 L186 104" fill="none" stroke="rgba(236,234,228,.75)" stroke-width="12" stroke-linejoin="round"/>
          <circle cx="100" cy="112" r="20" fill="rgba(8,9,11,.7)" stroke="rgba(236,234,228,.75)" stroke-width="3"/>
          <text x="100" y="117" fill="#ecebe6" font-size="13" font-family="KAZE JP, sans-serif" text-anchor="middle" font-weight="700">風</text>
        </svg>
      </div>
      <div class="ctl steer-btns" data-c="steerBtns">
        <button class="pad" data-c="left" aria-label="${t('Steer left')}"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 4 7 12l8 8z"/></svg></button>
        <button class="pad" data-c="right" aria-label="${t('Steer right')}"><svg viewBox="0 0 24 24" fill="currentColor"><path d="m9 4 8 8-8 8z"/></svg></button>
      </div>
      <button class="ctl pad ebrake" data-c="ebrake"><span class="lbl">${t('E-BRAKE')}</span></button>
      <div class="ctl shifter" data-c="shifter">
        <button class="pad" data-c="down"><span class="lbl">−</span></button>
        <button class="pad" data-c="up"><span class="lbl">+</span></button>
      </div>
      <button class="ctl pad pedal brake" data-c="brake"><div class="fill"></div><span class="lbl">${t('BRAKE')}</span></button>
      <button class="ctl pad pedal gas" data-c="gas"><div class="fill"></div><div class="grip"><i></i><i></i><i></i></div><span class="lbl">${t('GAS')}</span></button>
    </div>`);
    root.appendChild(this.el);
    const c = (n: string) => this.el.querySelector(`[data-c=${n}]`) as HTMLElement;
    this.wheelSvg = c('wheel').querySelector('svg')!;
    // pedals: analog by vertical press position (top = full)
    const pedal = (el: HTMLElement, set: (v: number) => void) => {
      const fill = el.querySelector('.fill') as HTMLElement | null;
      let id: number | null = null;
      const val = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const y = 1 - (e.clientY - r.top) / r.height; // 0 bottom .. 1 top
        if (!settings().analogPedals) return 1;
        return Math.max(0.35, Math.min(1, 0.35 + y * 1.1));
      };
      el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(e.pointerId); el.classList.add('down'); const v = val(e); set(v); if (fill) fill.style.height = v * 100 + '%'; this.haptic(); e.preventDefault(); });
      el.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; const v = val(e); set(v); if (fill) fill.style.height = v * 100 + '%'; });
      const up = (e: PointerEvent) => { if (e.pointerId !== id) return; id = null; el.classList.remove('down'); set(0); if (fill) fill.style.height = '0'; };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up as any);
    };
    pedal(c('gas'), (v) => (this.input.touch.throttle = v));
    pedal(c('brake'), (v) => (this.input.touch.brake = v));
    const hold = (el: HTMLElement, on: () => void, off: () => void) => {
      let id: number | null = null;
      el.addEventListener('pointerdown', (e) => { id = e.pointerId; el.setPointerCapture(e.pointerId); el.classList.add('down'); on(); this.haptic(); e.preventDefault(); });
      const up = (e: PointerEvent) => { if (e.pointerId !== id) return; id = null; el.classList.remove('down'); off(); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up as any);
    };
    this.installEditorInput();
    hold(c('ebrake'), () => (this.input.touch.handbrake = 1), () => (this.input.touch.handbrake = 0));
    let l = 0, r = 0;
    const upd = () => (this.input.touch.steerDigital = l - r);
    hold(c('left'), () => { l = 1; upd(); }, () => { l = 0; upd(); });
    hold(c('right'), () => { r = 1; upd(); }, () => { r = 0; upd(); });
    hold(c('up'), () => (this.input.touchShiftUp = true), () => {});
    hold(c('down'), () => (this.input.touchShiftDown = true), () => {});
    // steering wheel: rotate by dragging around its centre
    const wheel = c('wheel');
    const angleOf = (e: PointerEvent) => { const rc = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - (rc.top + rc.height / 2), e.clientX - (rc.left + rc.width / 2)) * 180 / Math.PI; };
    wheel.addEventListener('pointerdown', (e) => {
      this.wheelPointer = e.pointerId; wheel.setPointerCapture(e.pointerId);
      this.wheelStartAngle = angleOf(e); this.wheelBase = this.wheelAngle; this.springing = false; e.preventDefault();
    });
    wheel.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.wheelPointer) return;
      let d = angleOf(e) - this.wheelStartAngle; while (d > 180) d -= 360; while (d < -180) d += 360;
      // also allow horizontal-drag style steering for small screens
      this.wheelAngle = Math.max(-120, Math.min(120, this.wheelBase + d));
      if (Math.abs(this.wheelBase + d) > 120) { this.wheelStartAngle = angleOf(e); this.wheelBase = this.wheelAngle; }
      this.applyWheel();
    });
    const wup = (e: PointerEvent) => { if (e.pointerId !== this.wheelPointer) return; this.wheelPointer = null; this.springing = true; };
    wheel.addEventListener('pointerup', wup); wheel.addEventListener('pointercancel', wup); wheel.addEventListener('lostpointercapture', wup as any);
    this.applySettings();
  }

  private haptic() { if (settings().vibration && navigator.vibrate) navigator.vibrate(8); }

  private applyWheel() {
    this.wheelSvg.style.transform = `rotate(${this.wheelAngle.toFixed(1)}deg)`;
    // clockwise rotation = steer right = negative
    this.input.touch.steer = -this.wheelAngle / 120;
  }

  /** spring the wheel back to centre when released */
  update(dt: number) {
    if (this.springing) {
      this.wheelAngle *= Math.exp(-dt * 14);
      if (Math.abs(this.wheelAngle) < 0.5) { this.wheelAngle = 0; this.springing = false; }
      this.applyWheel();
    }
  }

  // ---------------- layout (position + size per control, editable) ----------------
  /** default layout: centre of each control as a fraction of the screen, and a size factor. E-BRAKE sits
   *  right next to GAS (the right thumb rolls over to it) and is bigger than before. */
  static readonly DEFAULT_LAYOUT: Record<string, { x: number; y: number; s: number }> = {
    wheel: { x: 0.135, y: 0.69, s: 1 }, steerBtns: { x: 0.15, y: 0.78, s: 1 },
    gas: { x: 0.93, y: 0.69, s: 1 }, ebrake: { x: 0.818, y: 0.7, s: 1.15 }, brake: { x: 0.71, y: 0.76, s: 0.9 },
    shifter: { x: 0.93, y: 0.33, s: 1 },
  };
  private layout() {
    const L = { ...TouchControls.DEFAULT_LAYOUT, ...(settings().controlLayout ?? {}) };
    return L;
  }
  private applyLayout() {
    const L = this.layout(), left = settings().leftHanded;
    for (const [id, p] of Object.entries(L)) {
      const el = this.el.querySelector(`[data-c=${id}]`) as HTMLElement | null;
      if (!el) continue;
      const x = left && !settings().controlLayout?.[id] ? 1 - p.x : p.x;
      el.style.left = (x * 100).toFixed(2) + '%'; el.style.top = (p.y * 100).toFixed(2) + '%';
      el.style.right = 'auto'; el.style.bottom = 'auto';
      el.style.transform = `translate(-50%, -50%) scale(${p.s})`;
    }
  }

  // ---------------- layout editor ----------------
  editing = false;
  private editDone: (() => void) | null = null;
  /** leave the editor without saving (the phone's BACK key) */
  stopEdit() { if (!this.editing) return; const d = this.editDone; this.endEdit(); d?.(); }
  private editBar: HTMLElement | null = null;
  private sel: string | null = null;
  private working: Record<string, { x: number; y: number; s: number }> = {};
  /** open the editor over the current screen; `done` is called when the player taps Done */
  startEdit(done: () => void) {
    this.editing = true; this.sel = null; this.editDone = done;
    const left = settings().leftHanded;
    this.working = {};
    for (const [id, p] of Object.entries(this.layout())) this.working[id] = { x: left && !settings().controlLayout?.[id] ? 1 - p.x : p.x, y: p.y, s: p.s };
    this.el.classList.add('shown', 'editing');
    const c = (n: string) => this.el.querySelector(`[data-c=${n}]`) as HTMLElement;
    c('shifter').style.display = ''; // show everything that can be placed
    const bar = h(`<div class="editbar"><span class="t">${t('Drag controls to move them · tap one to resize')}</span>
      <label class="sz">${t('Size')} <input type="range" min="0.6" max="1.8" step="0.05" value="1" data-e="size" disabled></label>
      <button class="btn ghost sm" data-e="reset">${t('Reset')}</button><button class="btn red sm" data-e="done">${t('Done')}</button></div>`);
    this.el.parentElement!.appendChild(bar); this.editBar = bar;
    const size = bar.querySelector('[data-e=size]') as HTMLInputElement;
    size.addEventListener('input', () => { if (!this.sel) return; this.working[this.sel].s = +size.value; this.applyWorking(); });
    bar.querySelector('[data-e=reset]')!.addEventListener('click', () => { updateSettings({ controlLayout: {} }); this.endEdit(); this.startEdit(done); });
    bar.querySelector('[data-e=done]')!.addEventListener('click', () => { updateSettings({ controlLayout: { ...this.working } }); this.endEdit(); done(); });
    this.applyWorking();
  }
  private applyWorking() {
    for (const [id, p] of Object.entries(this.working)) {
      const el = this.el.querySelector(`[data-c=${id}]`) as HTMLElement | null; if (!el) continue;
      el.style.left = (p.x * 100).toFixed(2) + '%'; el.style.top = (p.y * 100).toFixed(2) + '%'; el.style.right = 'auto'; el.style.bottom = 'auto';
      el.style.transform = `translate(-50%, -50%) scale(${p.s})`;
      el.classList.toggle('selected', id === this.sel);
    }
    const size = this.editBar?.querySelector('[data-e=size]') as HTMLInputElement | null;
    if (size) { size.disabled = !this.sel; if (this.sel) size.value = String(this.working[this.sel].s); }
  }
  private endEdit() {
    this.editing = false; this.sel = null; this.editBar?.remove(); this.editBar = null;
    this.el.classList.remove('editing', 'shown');
    this.el.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
    this.applySettings();
  }
  private installEditorInput() {
    let id: number | null = null, sx = 0, sy = 0, ox = 0, oy = 0;
    // capture phase on the container: while editing, controls don't act - they are dragged
    this.el.addEventListener('pointerdown', (e) => {
      if (!this.editing) return;
      const t = (e.target as HTMLElement).closest('.ctl') as HTMLElement | null;
      e.stopPropagation(); e.preventDefault();
      if (!t) { this.sel = null; this.applyWorking(); return; }
      this.sel = t.dataset.c!; id = e.pointerId; sx = e.clientX; sy = e.clientY; ox = this.working[this.sel].x; oy = this.working[this.sel].y;
      this.el.setPointerCapture(e.pointerId); this.applyWorking();
    }, true);
    this.el.addEventListener('pointermove', (e) => {
      if (!this.editing || e.pointerId !== id || !this.sel) return;
      e.stopPropagation();
      const r = this.el.getBoundingClientRect();
      const p = this.working[this.sel];
      p.x = Math.max(0.03, Math.min(0.97, ox + (e.clientX - sx) / r.width)); p.y = Math.max(0.05, Math.min(0.95, oy + (e.clientY - sy) / r.height));
      this.applyWorking();
    }, true);
    const up = (e: PointerEvent) => { if (e.pointerId === id) { id = null; e.stopPropagation(); } };
    this.el.addEventListener('pointerup', up, true); this.el.addEventListener('pointercancel', up, true);
  }

  applySettings() {
    const s = settings();
    this.applyLayout();
    const c = (n: string) => this.el.querySelector(`[data-c=${n}]`) as HTMLElement;
    c('wheel').style.display = s.steering === 'wheel' ? '' : 'none';
    c('steerBtns').style.display = s.steering === 'buttons' ? '' : 'none';
    c('shifter').style.display = s.autoShift ? 'none' : '';
    this.el.classList.toggle('left-handed', s.leftHanded);

    document.documentElement.style.setProperty('--ctl-opacity', String(s.controlsOpacity));
    document.documentElement.style.setProperty('--ctl-scale', String(s.controlScale ?? 1));
  }

  show(on: boolean) {
    // hide on devices without touch unless forced
    const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.el.classList.toggle('shown', on && (touch || settings().forceTouchControls));
    // hidden controls get no pointerup: forget the fingers that were on them (a wheel that kept its old
    // pointer ignored the next touch)
    if (!on) { this.wheelPointer = null; this.springing = true; this.el.querySelectorAll('.down').forEach((e) => e.classList.remove('down')); }
    if (on) this.applySettings(); // layout may have changed in the menus
    if (!on) { this.wheelAngle = 0; this.applyWheel(); }
  }
}
