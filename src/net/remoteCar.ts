// A friend's car: a CarView driven by network snapshots. Rendering runs ~110 ms behind the newest data
// and interpolates between snapshots (smooth even with jittery mobile networks); if data stops arriving it
// extrapolates with the last velocity for a short time, then holds.
import * as THREE from 'three';
import { CarView } from '../game/carView';
import { specById } from '../sim/specs';
import type { CarSnapshot, PlayerInfo } from './session';

const DELAY = 110;        // ms interpolation delay
const MAX_EXTRAP = 300;   // ms

interface Entry { s: CarSnapshot; at: number /* local time the snapshot represents */ }
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _e = new THREE.Euler();

export class RemoteCar {
  view: CarView;
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  latest: CarSnapshot | null = null;
  info: PlayerInfo;
  private buf: Entry[] = [];
  private clockOffset: number | null = null; // local - remote clock (ms), smoothed minimum
  private spinF = 0; private spinR = 0;
  private tag: THREE.Sprite;
  private tagCanvas = document.createElement('canvas');
  private tagText = '';
  visible = false;
  /** half size of the body (collisions) */
  readonly half = new THREE.Vector3();
  /** tyre smoke emission carry-over per wheel */
  readonly emit = [0, 0, 0, 0];

  constructor(info: PlayerInfo, readonly id = 0, readonly color = '#ffb21a') {
    this.info = info;
    this.view = new CarView(specById(info.car));
    this.tagCanvas.width = 256; this.tagCanvas.height = 64;
    const tex = new THREE.CanvasTexture(this.tagCanvas); tex.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
    this.tag.scale.set(2.4, 0.6, 1); this.tag.renderOrder = 10;
  }

  async load() {
    await this.view.load(true);
    this.view.setPaint(this.info.paint, this.info.livery);
    this.view.setRims(this.info.rims);
    this.view.root.add(this.tag);
    this.tag.position.set(0, this.view.meta.size[1] + 0.9, 0);
    this.view.root.visible = false;
    this.half.set(this.view.meta.size[0] / 2, this.view.meta.size[1] / 2, this.view.meta.size[2] / 2);
    this.drawTag(this.info.name);
  }

  get spec() { return this.view.spec; }

  private drawTag(text: string) {
    if (text === this.tagText) return;
    this.tagText = text;
    const g = this.tagCanvas.getContext('2d')!;
    g.clearRect(0, 0, 256, 64);
    g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const w = Math.min(250, g.measureText(text).width + 28);
    g.fillStyle = 'rgba(10,12,16,.7)'; g.beginPath(); (g as any).roundRect?.(128 - w / 2, 10, w, 44, 10); g.fill();
    g.fillStyle = this.color; g.fillText(text, 128, 33);
    (this.tag.material.map as THREE.Texture).needsUpdate = true;
  }

  push(s: CarSnapshot, receivedAt: number) {
    // estimate the clock offset from the smallest observed (local - remote) difference: the least delayed
    // packet; slowly forget old minima so clock drift is followed
    const off = receivedAt - s.t;
    if (this.clockOffset === null || off < this.clockOffset) this.clockOffset = off;
    else this.clockOffset += (off - this.clockOffset) * 0.002;
    const at = s.t + this.clockOffset;
    const b = this.buf;
    if (b.length && at <= b[b.length - 1].at) return; // out of order / duplicate
    b.push({ s, at });
    if (b.length > 40) b.shift();
    this.latest = s;
  }

  /** update pose for the local time `now` (ms) */
  update(now: number, dt: number) {
    const b = this.buf;
    if (!b.length) { this.view.root.visible = this.visible = false; return; }
    const t = now - DELAY;
    let s0 = b[0], s1 = b[0];
    for (let i = b.length - 1; i >= 0; i--) { if (b[i].at <= t) { s0 = b[i]; s1 = b[Math.min(b.length - 1, i + 1)]; break; } }
    const a = s0.s, c = s1.s;
    if (s1 !== s0 && t <= s1.at) {
      const f = (t - s0.at) / Math.max(1, s1.at - s0.at);
      this.position.set(a.p[0] + (c.p[0] - a.p[0]) * f, a.p[1] + (c.p[1] - a.p[1]) * f, a.p[2] + (c.p[2] - a.p[2]) * f);
      _qa.set(a.q[0], a.q[1], a.q[2], a.q[3]); _qb.set(c.q[0], c.q[1], c.q[2], c.q[3]);
      this.quaternion.slerpQuaternions(_qa, _qb, f);
      this.velocity.set(a.v[0] + (c.v[0] - a.v[0]) * f, a.v[1] + (c.v[1] - a.v[1]) * f, a.v[2] + (c.v[2] - a.v[2]) * f);
    } else {
      // past the newest snapshot: extrapolate briefly
      const last = b[b.length - 1], e = Math.min(MAX_EXTRAP, Math.max(0, t - last.at)) / 1000;
      const l = last.s;
      this.position.set(l.p[0] + l.v[0] * e, l.p[1] + l.v[1] * e, l.p[2] + l.v[2] * e);
      this.quaternion.set(l.q[0], l.q[1], l.q[2], l.q[3]);
      this.velocity.set(l.v[0], l.v[1], l.v[2]);
    }
    const stale = now - b[b.length - 1].at > 5000;
    this.visible = !stale;
    const v = this.view;
    v.root.visible = this.visible;
    v.root.position.copy(this.position); v.root.quaternion.copy(this.quaternion);
    // wheels: steer + spin from the newest data
    const l = this.latest!;
    this.spinF += l.wf * dt; this.spinR += l.wr * dt;
    for (let i = 0; i < 4; i++) {
      const g = v.meta.wheels[i];
      v.wheels[i].position.set(g.center[0], g.center[1], g.center[2]);
      _e.set(0, i < 2 ? l.st : 0, 0); v.wheels[i].quaternion.setFromEuler(_e);
      v.wheelSpin[i].rotation.x = i < 2 ? this.spinF : this.spinR;
    }
    v.setLights(l.li > 0.5, l.br);
    this.drawTag(this.info.name);
  }

  /** world-space wheel contact point (approx.) for smoke */
  wheelGround(i: number, out: THREE.Vector3) {
    const g = this.view.meta.wheels[i];
    return out.set(g.center[0], 0.02, g.center[2]).applyQuaternion(this.quaternion).add(this.position);
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.view.root);
    this.view.disposeMaterials();
    (this.tag.material.map as THREE.Texture).dispose(); this.tag.material.dispose();
  }
}
