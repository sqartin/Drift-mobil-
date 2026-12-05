// First-run tutorial: a few short goals shown over the game, each checked from the live car state.
// Skippable; finishing it (or skipping) marks it done in the profile and pays a starter bonus.
import type { Game } from '../game/game';
import { t } from '../i18n';

interface Step { title: string; text: string; done: (g: Game, s: StepState) => boolean }
interface StepState { t: number; yaw: number; lastHeading: number | null }

const heading = (g: Game) => { const q = g.vehicle.quaternion; return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)); };

const STEPS: Step[] = [
  { title: 'Accelerate', text: 'Hold GAS (right) to pick up speed — reach 40 km/h', done: (g) => Math.abs(g.vehicle.speed) * 3.6 > 40 },
  { title: 'Steer', text: 'Steer with the wheel / arrows (left) through a bend', done: (_g, s) => s.yaw > 1.4 },
  { title: 'Kick the rear out', text: 'Entering a corner, tap E-BRAKE (next to GAS) and keep the gas on', done: (g) => g.scorer.active && Math.abs(g.scorer.angle) > 18 },
  { title: 'Hold the drift', text: 'Counter-steer and feather the gas — hold a slide for 2 seconds', done: (g) => g.scorer.comboTime > 2 },
  { title: 'Bank the points', text: 'Straighten up and keep it clean — the combo is banked after a moment', done: (g) => g.scorer.total > 0 },
];

export class Tutorial {
  private el: HTMLElement;
  private i = -1;
  private st: StepState = { t: 0, yaw: 0, lastHeading: null };
  private doneT = 0;
  constructor(root: HTMLElement, private onComplete: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'tutorial';
    this.el.innerHTML = `<div class="tstep"><span class="tn"></span><b class="tt"></b></div><p class="tx"></p><div class="tdots"></div><button class="tskip">${t('Skip tutorial')}</button>`;
    root.appendChild(this.el);
    this.el.querySelector('.tskip')!.addEventListener('click', () => { this.onComplete(); this.stop(); });
  }
  get active() { return this.i >= 0; }
  start() { this.i = 0; this.doneT = 0; this.st = { t: 0, yaw: 0, lastHeading: null }; this.render(); this.el.classList.add('on'); }
  stop() { this.i = -1; this.el.classList.remove('on'); }
  private render() {
    if (this.i >= STEPS.length) {
      this.el.querySelector('.tn')!.textContent = '✓';
      this.el.querySelector('.tt')!.textContent = t('Tutorial complete');
      this.el.querySelector('.tx')!.textContent = t('Starter bonus +¥ 2,000. Find the DRIFT ZONE arches for stars!');
    } else {
      const s = STEPS[this.i];
      this.el.querySelector('.tn')!.textContent = String(this.i + 1);
      this.el.querySelector('.tt')!.textContent = t(s.title);
      this.el.querySelector('.tx')!.textContent = t(s.text);
    }
    this.el.querySelector('.tdots')!.innerHTML = STEPS.map((_, k) => `<i class="${k < this.i ? 'ok' : k === this.i ? 'cur' : ''}"></i>`).join('');
  }
  update(dt: number, g: Game) {
    if (this.i < 0) return;
    this.el.style.visibility = g.paused ? 'hidden' : '';
    if (g.paused) return;
    if (this.i >= STEPS.length) { this.doneT += dt; if (this.doneT > 4) this.stop(); return; }
    const h = heading(g);
    if (this.st.lastHeading !== null) { let d = h - this.st.lastHeading; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; if (Math.abs(g.vehicle.speed) > 3) this.st.yaw += Math.abs(d); }
    this.st.lastHeading = h; this.st.t += dt;
    if (STEPS[this.i].done(g, this.st)) {
      this.i++; this.st = { t: 0, yaw: 0, lastHeading: null };
      if (this.i >= STEPS.length) this.onComplete();
      this.render();
      this.el.classList.remove('pop'); void this.el.offsetWidth; this.el.classList.add('pop');
    }
  }
}
