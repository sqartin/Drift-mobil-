// The driver's arms: the right hand holds the steering wheel (follows it as it turns, sliding along the rim
// past ~100 deg like a palm on the wheel) and the left arm rests on the open window sill, forearm lying
// outside the car along the door with a lit cigarette between the fingers. The right arm belongs to the
// cockpit view; the left arm (`outside`) is on the car in every camera. Cheap tapered cylinders + spheres
// (2-bone IK for the right arm); car-local frame: +X left, +Y up, +Z forward.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

/** a limb segment: unit-height tapered cylinder, stretched between two points each frame */
class Segment {
  readonly mesh: THREE.Mesh;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material) { this.mesh = new THREE.Mesh(geo, mat); }
  set(from: THREE.Vector3, to: THREE.Vector3) {
    _a.subVectors(to, from); const len = _a.length();
    this.mesh.position.addVectors(from, to).multiplyScalar(0.5);
    this.mesh.quaternion.setFromUnitVectors(UP, _a.multiplyScalar(1 / Math.max(1e-6, len)));
    this.mesh.scale.set(1, len, 1);
  }
}

export interface ArmsSetup {
  eye: THREE.Vector3;
  halfWidth: number;          // half the car's width (outer door skin)
  belt: number;               // window sill height
  rim: { r: number; tube: number };
  wheelMount: THREE.Object3D; // steering wheel mount (rim plane at its local z = 0, faces the driver)
}

export class DriverArms {
  readonly group = new THREE.Group();
  private disposables: { dispose(): void }[] = [];
  private grip = new THREE.Object3D();      // on the rim, child of the wheel mount: x radial out, y tangent, z to driver
  private wristRef = new THREE.Object3D();  // where the forearm ends, child of grip
  private shoulderR: THREE.Vector3;
  private upperR: Segment; private foreR: Segment; private elbowR: THREE.Mesh;
  /** the left arm, visible from every camera: add it to the car root */
  readonly outside = new THREE.Group();
  private leftPivot = new THREE.Group();    // elbow on the window sill, forearm + hand turn about it
  private ember!: THREE.Mesh; private emberMat!: THREE.MeshBasicMaterial;
  private puffs: { s: THREE.Sprite; age: number; life: number; v: THREE.Vector3 }[] = [];
  private puffAcc = 0; private puffNext = 0;
  private t = 0;
  private pole = new THREE.Vector3(-1, -0.55, -0.15).normalize();
  private static readonly L1 = 0.29;        // upper arm
  private static readonly L2 = 0.28;        // forearm (elbow -> wrist)

  constructor(private s: ArmsSetup) {
    const skin = new THREE.MeshStandardMaterial({ color: 0xc28a63, roughness: 0.68, metalness: 0 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x1b1c21, roughness: 0.95, metalness: 0 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.75, metalness: 0 });
    const cuff = new THREE.MeshStandardMaterial({ color: 0xb3121e, roughness: 0.8, metalness: 0 });
    // unit-height limbs: y from -0.5 to 0.5, top = end of the segment (wrist / elbow side)
    const upperGeo = new THREE.CylinderGeometry(0.042, 0.047, 1, 12, 1, true);
    const foreGeo = new THREE.CylinderGeometry(0.03, 0.041, 1, 12, 1, true);
    const jointGeo = new THREE.SphereGeometry(0.047, 12, 8), smallJoint = new THREE.SphereGeometry(0.04, 12, 8);
    this.disposables.push(skin, sleeve, glove, cuff, upperGeo, foreGeo, jointGeo, smallJoint);

    // ---------------- right arm: hand on the wheel ----------------
    const e = s.eye;
    this.shoulderR = new THREE.Vector3(e.x - 0.21, e.y - 0.24, e.z - 0.04);
    this.upperR = new Segment(upperGeo, sleeve); this.foreR = new Segment(foreGeo, skin);
    this.elbowR = new THREE.Mesh(smallJoint, skin);
    const shoulderBall = new THREE.Mesh(jointGeo, sleeve); shoulderBall.position.copy(this.shoulderR);
    this.group.add(this.upperR.mesh, this.foreR.mesh, this.elbowR, shoulderBall);
    // gloved fist around the rim: palm on the driver's side, fingers wrapping round the outside to the front
    s.wheelMount.add(this.grip);
    const { tube } = s.rim;
    const palmGeo = new RoundedBoxGeometry(0.03, 0.088, 0.075, 2, 0.012); palmGeo.translate(0.012, 0, tube + 0.022);
    const palm = new THREE.Mesh(palmGeo, glove);
    this.grip.add(palm); this.disposables.push(palmGeo);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.TorusGeometry(tube + 0.011, 0.0105 - i * 0.0006, 6, 10, Math.PI * 1.45);
      f.rotateZ(-Math.PI * 0.9); f.rotateX(Math.PI / 2); f.translate(0, 0.032 - i * 0.021, 0);
      const m = new THREE.Mesh(f, glove); this.grip.add(m); this.disposables.push(f);
    }
    const thumbGeo = new THREE.CapsuleGeometry(0.0105, 0.04, 4, 8); thumbGeo.rotateX(0.35); thumbGeo.translate(-0.022, 0.035, tube + 0.012);
    this.grip.add(new THREE.Mesh(thumbGeo, glove)); this.disposables.push(thumbGeo);
    const cuffGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.03, 12); cuffGeo.rotateX(Math.PI / 2); cuffGeo.translate(0.02, -0.005, tube + 0.072);
    this.grip.add(new THREE.Mesh(cuffGeo, cuff)); this.disposables.push(cuffGeo);
    this.wristRef.position.set(0.022, -0.012, tube + 0.085);
    this.grip.add(this.wristRef);

    // ---------------- left arm: on the window sill, outside the car ----------------
    const shoulderL = new THREE.Vector3(e.x + 0.24, e.y - 0.23, e.z + 0.02); // leaning on the door
    // elbow on top of the sill, ahead of the shoulder; the forearm then lies forward along the door so the
    // hand is well inside the forward view (about 45 deg to the left) instead of hidden below the sill
    const elbow = _b.set(s.halfWidth + 0.005, s.belt + 0.05, e.z + 0.3);
    const elbowL = new THREE.Vector3().subVectors(elbow, shoulderL).setLength(Math.min(DriverArms.L1 + 0.13, shoulderL.distanceTo(elbow))).add(shoulderL);
    const upperL = new Segment(upperGeo, sleeve); upperL.set(shoulderL, elbowL);
    const shoulderBallL = new THREE.Mesh(jointGeo, sleeve); shoulderBallL.position.copy(shoulderL);
    this.outside.add(upperL.mesh, shoulderBallL);
    this.leftPivot.position.copy(elbowL);
    const fDir = new THREE.Vector3(0.24, 0.2, 0.95).normalize();           // forward, a little out and up
    const wristL = fDir.clone().multiplyScalar(DriverArms.L2);
    const foreL = new Segment(foreGeo, skin); foreL.set(new THREE.Vector3(), wristL);
    const elbowBallL = new THREE.Mesh(smallJoint, sleeve);
    // short rolled-up sleeve end at the elbow
    const cuffL = new Segment(new THREE.CylinderGeometry(0.043, 0.045, 1, 12, 1, true), sleeve); cuffL.set(new THREE.Vector3(), fDir.clone().multiplyScalar(0.06));
    this.disposables.push(cuffL.mesh.geometry);
    // hand frame: +Y along the fingers, +Z out of the back of the hand (up), +X to the thumb (towards the car)
    const hand = new THREE.Group();
    const hy = fDir.clone(), hz = new THREE.Vector3(0, 1, 0).addScaledVector(hy, -hy.y).normalize(), hx = new THREE.Vector3().crossVectors(hy, hz);
    hand.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(hx, hy, hz));
    hand.position.copy(wristL);
    hand.rotateX(-0.12); hand.rotateY(-0.25); // wrist relaxed, palm turned a little towards the door
    const palmGeoL = new RoundedBoxGeometry(0.08, 0.09, 0.03, 2, 0.012); palmGeoL.translate(0, 0.04, 0);
    hand.add(new THREE.Mesh(palmGeoL, skin));
    const fingerGeo = new THREE.CapsuleGeometry(0.0105, 0.046, 4, 8); fingerGeo.translate(0, 0.03, 0);
    const tipGeo = new THREE.CapsuleGeometry(0.0098, 0.024, 4, 8); tipGeo.translate(0, 0.018, 0);
    this.disposables.push(palmGeoL, fingerGeo, tipGeo);
    // index, middle (hold the cigarette, nearly straight), ring, little (curled)
    const fx = [0.0295, 0.0098, -0.0098, -0.0295], curl = [0.16, 0.24, 0.6, 0.8];
    for (let i = 0; i < 4; i++) {
      const k = new THREE.Group(); k.position.set(fx[i], 0.082, 0); k.rotation.x = -curl[i];
      k.add(new THREE.Mesh(fingerGeo, skin));
      const tip = new THREE.Mesh(tipGeo, skin); tip.position.set(0, 0.056, 0); tip.rotation.x = -curl[i] * 0.7; k.add(tip);
      if (i === 3) k.scale.setScalar(0.88);
      hand.add(k);
    }
    const thumbL = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.045, 4, 8), skin);
    thumbL.position.set(0.05, 0.05, -0.008); thumbL.rotation.set(-0.3, 0, -0.55); hand.add(thumbL);
    this.disposables.push(thumbL.geometry);
    // cigarette between index and middle finger: filter under the fingers, burning end up and forward
    const cig = new THREE.Group(); cig.position.set(0.0197, 0.116, -0.01); cig.rotation.x = 0.5;
    const paperMat = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.9, metalness: 0 });
    const filterMat = new THREE.MeshStandardMaterial({ color: 0xc98a3c, roughness: 0.85, metalness: 0 });
    const ashMat = new THREE.MeshStandardMaterial({ color: 0x6f6b66, roughness: 1, metalness: 0 });
    this.emberMat = new THREE.MeshBasicMaterial({ color: 0xff5a14, toneMapped: false });
    const CR = 0.0062; // a little thicker than life so it reads on a phone screen
    const part = (len: number, z0: number, mat: THREE.Material, r = CR) => { const g = new THREE.CylinderGeometry(r, r, len, 8); g.rotateX(Math.PI / 2); g.translate(0, 0, z0 + len / 2); this.disposables.push(g); const m = new THREE.Mesh(g, mat); cig.add(m); return m; };
    part(0.028, -0.034, filterMat); part(0.06, -0.006, paperMat); part(0.008, 0.054, ashMat, CR * 0.96);
    this.ember = part(0.006, 0.062, this.emberMat, CR * 0.92);
    this.disposables.push(paperMat, filterMat, ashMat, this.emberMat);
    hand.add(cig);
    this.leftPivot.add(foreL.mesh, elbowBallL, cuffL.mesh, hand);
    this.outside.add(this.leftPivot);
    // a thin trail of smoke from the burning end (a few recycled sprites)
    const smokeTex = puffTexture(); this.disposables.push(smokeTex);
    for (let i = 0; i < 7; i++) {
      const m = new THREE.SpriteMaterial({ map: smokeTex, color: 0xd9d9d9, transparent: true, opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(m); sp.visible = false; this.outside.add(sp); this.disposables.push(m);
      this.puffs.push({ s: sp, age: 1, life: 1, v: new THREE.Vector3() });
    }

    this.outside.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
    this.group.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  }

  /** right arm (cockpit view only). wheelRot: steering wheel angle (rad, + = counter-clockwise as the driver sees it) */
  update(wheelRot: number) {
    // right hand at ~2 o'clock, carried round with the wheel up to ~100 deg, then it slides on the rim
    const a = 0.42 + Math.max(-0.95, Math.min(1.75, wheelRot)); // lowest ~4 o'clock so it stays in view
    this.grip.position.set(Math.cos(a) * this.s.rim.r, Math.sin(a) * this.s.rim.r, 0);
    this.grip.rotation.set(0, 0, a);
    // world -> our group's space
    this.s.wheelMount.updateWorldMatrix(true, false);
    this.group.updateWorldMatrix(true, false);
    this.wristRef.updateWorldMatrix(true, false);
    const W = this.group.worldToLocal(this.wristRef.getWorldPosition(_c));
    const S = this.shoulderR, L1 = DriverArms.L1, L2 = DriverArms.L2;
    // two-bone IK, elbow bent down and out to the right
    _a.subVectors(W, S); let d = _a.length(); _a.divideScalar(d || 1);
    d = Math.max(Math.abs(L1 - L2) + 0.02, Math.min(L1 + L2 - 0.002, d));
    const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d), hgt = Math.sqrt(Math.max(0, L1 * L1 - x * x));
    _d.copy(this.pole).addScaledVector(_a, -this.pole.dot(_a)).normalize();
    const E = _b.copy(S).addScaledVector(_a, x).addScaledVector(_d, hgt);
    const Wc = _c.copy(S).addScaledVector(_a, d);  // wrist at reach (equals W unless out of reach)
    this.upperR.set(S, E); this.foreR.set(E, Wc); this.elbowR.position.copy(E);
  }

  /** the left arm, its cigarette and the smoke: every frame, in every camera */
  updateOutside(dt: number, speed: number, lat: number) {
    this.t += dt;
    const wind = Math.min(1, Math.abs(speed) / 30);
    // the forearm stays on the sill: a little lift in the wind, a little roll with the car's lateral load
    this.leftPivot.rotation.set(-0.05 * wind + Math.sin(this.t * 6.1) * 0.012 * wind, Math.max(-0.1, Math.min(0.1, lat * 0.012)) + Math.sin(this.t * 1.7) * 0.012, 0);
    // ember: breathing glow, brighter at speed (the wind fans it)
    const glow = 0.75 + 0.25 * Math.sin(this.t * 2.3) + 0.35 * wind;
    this.emberMat.color.setRGB(1.6 * glow, 0.42 * glow, 0.08 * glow);
    // smoke: rises when standing, streams back along the door when moving
    this.outside.updateWorldMatrix(true, false); this.ember.updateWorldMatrix(true, false);
    const tip = this.outside.worldToLocal(this.ember.getWorldPosition(_c));
    this.puffAcc += dt * (5 + 6 * wind);
    while (this.puffAcc >= 1) {
      this.puffAcc -= 1;
      const p = this.puffs[this.puffNext]; this.puffNext = (this.puffNext + 1) % this.puffs.length;
      p.age = 0; p.life = 0.9 - 0.45 * wind;
      p.s.position.copy(tip); p.s.position.z += 0.012; p.s.visible = true;
      p.v.set((Math.random() - 0.5) * 0.05 + 0.04 * wind, 0.16 * (1 - 0.7 * wind) + Math.random() * 0.04, -Math.min(2.2, Math.abs(speed) * 0.09) - Math.random() * 0.05);
    }
    for (const p of this.puffs) {
      if (!p.s.visible) continue;
      p.age += dt; const k = p.age / p.life;
      if (k >= 1) { p.s.visible = false; continue; }
      p.s.position.addScaledVector(p.v, dt);
      p.s.scale.setScalar(0.018 + k * (0.07 + 0.05 * wind));
      (p.s.material as THREE.SpriteMaterial).opacity = 0.34 * Math.sin(Math.PI * Math.min(1, k * 1.15)) * (1 - 0.35 * wind);
    }
  }

  dispose() { this.grip.removeFromParent(); this.outside.removeFromParent(); for (const d of this.disposables) d.dispose(); }
}

/** soft round puff (alpha) for the cigarette smoke */
function puffTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

