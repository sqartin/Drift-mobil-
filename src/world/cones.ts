// Knock-over traffic cones: light rigid bodies (3 kg) hit by the car's body box. A hit throws the cone
// with the car's contact-point velocity plus a little lift and tumble; it bounces, slides with ground
// friction and comes to rest lying on its side (or upright if it was only nudged). Cones that are still
// cost nothing (sleeping); rendering stays one instanced draw per cone sub-mesh.
import * as THREE from 'three';
import type { Track } from './track';
import { loadGLTF } from '../render/assets';

const R = 0.21, H = 0.7;          // base radius / height of traffic_cone.glb
const G = 9.81;
const LYING = 1.2;                // tip angle (rad) of a cone resting on its side (cone shape: not 90 deg)

interface Cone {
  home: THREE.Vector3; homeYaw: number;
  p: THREE.Vector3; v: THREE.Vector3;
  yaw: number; yawRate: number;
  tip: number; tipRate: number; tipDir: number;   // tilt angle, rate, tilt direction (world yaw)
  ground: number;                                 // ground height at home (flat pads)
  awake: boolean;
}

export interface ConeHitter {
  position: THREE.Vector3; quaternion: THREE.Quaternion;
  half: THREE.Vector3;                            // body half extents (x, y, z), origin at ground centre
  velocityAt(p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3;
}

const _inv = new THREE.Quaternion(), _l = new THREE.Vector3(), _n = new THREE.Vector3(), _vp = new THREE.Vector3();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1);
const _ax = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _c = new THREE.Vector3();

export class ConeField {
  private cones: Cone[] = [];
  private meshes: { im: THREE.InstancedMesh; local: THREE.Matrix4 }[] = [];
  /** set when a cone was hit this frame (impact speed), for sound / camera */
  lastHit = 0;
  /** index (in the hitters list) of the car that hit a cone this frame, -1 none */
  lastHitter = -1;
  hits = 0;

  static async build(track: Track, url: string, items: { pos: THREE.Vector3; yaw: number }[]) {
    const f = new ConeField();
    const src = await loadGLTF(url);
    src.updateMatrixWorld(true);
    src.traverse((o: any) => {
      if (!o.isMesh) return;
      const im = new THREE.InstancedMesh(o.geometry, o.material, items.length);
      im.castShadow = true; im.receiveShadow = true;
      im.frustumCulled = false; // instances move: no stale bounding sphere (and keeps the culling split away)
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      track.group.add(im);
      f.meshes.push({ im, local: o.matrixWorld.clone() });
    });
    for (const it of items) {
      f.cones.push({ home: it.pos.clone(), homeYaw: it.yaw, p: it.pos.clone(), v: new THREE.Vector3(), yaw: it.yaw, yawRate: 0, tip: 0, tipRate: 0, tipDir: 0, ground: it.pos.y, awake: false });
    }
    for (let i = 0; i < f.cones.length; i++) f.write(i);
    for (const m of f.meshes) m.im.instanceMatrix.needsUpdate = true;
    track.cones = f;
    return f;
  }

  reset() {
    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i];
      c.p.copy(c.home); c.v.set(0, 0, 0); c.yaw = c.homeYaw; c.yawRate = 0; c.tip = 0; c.tipRate = 0; c.awake = false;
      this.write(i);
    }
    for (const m of this.meshes) m.im.instanceMatrix.needsUpdate = true;
    this.hits = 0;
  }

  /** collide with cars (local car + optional friend car), then integrate the awake cones */
  update(dt: number, hitters: ConeHitter[]) {
    this.lastHit = 0; this.lastHitter = -1;
    let dirty = false;
    for (let hi = 0; hi < hitters.length; hi++) {
      const h = hitters[hi];
      _inv.copy(h.quaternion).invert();
      const reach = h.half.z + 1;
      for (let i = 0; i < this.cones.length; i++) {
        const c = this.cones[i];
        const dx = c.p.x - h.position.x, dz = c.p.z - h.position.z;
        if (dx * dx + dz * dz > reach * reach) continue;
        // cone centre (mid-height) in the car frame
        _l.set(c.p.x, c.p.y + H * 0.4, c.p.z).sub(h.position).applyQuaternion(_inv);
        const ex = h.half.x + R, ez = h.half.z + R;
        if (Math.abs(_l.x) >= ex || Math.abs(_l.z) >= ez || _l.y < -0.3 || _l.y > h.half.y * 2) continue;
        // push out along the nearest face of the car box
        const px = ex - Math.abs(_l.x), pz = ez - Math.abs(_l.z);
        if (px < pz) _n.set(Math.sign(_l.x), 0, 0); else _n.set(0, 0, Math.sign(_l.z));
        _n.applyQuaternion(h.quaternion); _n.y = 0; _n.normalize();
        const depth = Math.min(px, pz);
        _c.set(c.p.x, c.p.y + H * 0.4, c.p.z);
        h.velocityAt(_c, _vp);
        const rel = (_vp.x - c.v.x) * _n.x + (_vp.z - c.v.z) * _n.z;
        c.p.addScaledVector(_n, depth + 0.01);
        if (rel <= 0.05) continue;
        // 3 kg cone vs ~1300 kg car: the cone takes the car's velocity along the normal (+bounce) and a
        // share of it along the surface (friction)
        c.v.x += _n.x * rel * 1.5 + (_vp.x - _n.x * (_vp.x * _n.x + _vp.z * _n.z)) * 0.35;
        c.v.z += _n.z * rel * 1.5 + (_vp.z - _n.z * (_vp.x * _n.x + _vp.z * _n.z)) * 0.35;
        c.v.y = Math.max(c.v.y, Math.min(4, 0.6 + rel * 0.25));
        // tips over away from the car; hard hits tumble end over end
        c.tipDir = Math.atan2(_n.x, _n.z);
        c.tipRate = Math.max(c.tipRate, 2 + rel * 1.4);
        c.yawRate += (Math.random() - 0.5) * rel * 3;
        c.awake = true;
        if (rel > this.lastHit) { this.lastHit = rel; this.lastHitter = hi; }
        if (hi === 0) this.hits++; // our own car only: a friend's hits online are not ours
      }
    }
    for (let i = 0; i < this.cones.length; i++) {
      const c = this.cones[i];
      if (!c.awake) continue;
      dirty = true;
      c.v.y -= G * dt;
      c.p.addScaledVector(c.v, dt);
      c.yaw += c.yawRate * dt;
      c.tip += c.tipRate * dt;
      const onGround = c.p.y <= c.ground + 1e-3;
      if (onGround) {
        c.p.y = c.ground;
        if (c.v.y < 0) c.v.y = c.v.y < -1.5 ? -c.v.y * 0.25 : 0;
        // sliding friction (plastic on asphalt ~0.5) + rolling when lying
        const hs = Math.hypot(c.v.x, c.v.z);
        if (hs > 0) { const k = Math.max(0, hs - 0.5 * G * dt * (c.tip > 0.8 ? 1 : 0.6)) / hs; c.v.x *= k; c.v.z *= k; }
        c.yawRate *= Math.max(0, 1 - dt * 3);
        // gravity settles the tilt: a slightly tipped cone stands back up, a tipped-over one lies down
        if (c.tip < 0.45 && c.tipRate < 1.5) {
          c.tipRate -= 8 * dt;
          if (c.tip <= 0) { c.tip = 0; c.tipRate = 0; }
        } else if (c.tip >= LYING) {
          // on its side (also after tumbling through a full turn): roll about its axis instead
          c.yawRate += c.tipRate * 0.3; c.tip = LYING; c.tipRate = 0;
        } else c.tipRate += 6 * dt;
      } else if (c.tip > Math.PI * 2) c.tip -= Math.PI * 2; // tumbling in the air
      if (onGround && Math.hypot(c.v.x, c.v.z) < 0.05 && Math.abs(c.yawRate) < 0.05 && c.tipRate === 0 && (c.tip === 0 || c.tip === LYING)) { c.v.set(0, 0, 0); c.yawRate = 0; c.awake = false; }
      this.write(i);
    }
    if (dirty) for (const m of this.meshes) m.im.instanceMatrix.needsUpdate = true;
  }

  private write(i: number) {
    const c = this.cones[i];
    // tilt about the base edge: rotate around the horizontal axis perpendicular to the tip direction
    _ax.set(Math.cos(c.tipDir), 0, -Math.sin(c.tipDir));
    _q.setFromAxisAngle(_ax, c.tip);
    _q2.setFromAxisAngle(_up, c.yaw);
    _q.multiply(_q2);
    // lying cones rest on their side: lift the pivot so the cone doesn't sink into the ground
    const lift = Math.sin(Math.min(c.tip, Math.PI / 2)) * R * 0.9;
    _l.set(c.p.x, c.p.y + lift, c.p.z);
    _m.compose(_l, _q, _one);
    for (const m of this.meshes) m.im.setMatrixAt(i, _m2.multiplyMatrices(_m, m.local));
  }
}
