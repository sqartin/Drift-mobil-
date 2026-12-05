// The driver's arms in the cockpit view: the right hand holds the steering wheel (follows it as it turns,
// sliding along the rim past ~100 deg like a palm on the wheel) and the left arm rests on the open window,
// forearm hanging out of the car. Cheap tapered cylinders + spheres placed every frame (2-bone IK for the
// right arm); car-local frame: +X left, +Y up, +Z forward.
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
  private leftPivot = new THREE.Group();    // elbow on the window sill, forearm + hand hang from it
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

    // ---------------- left arm: out of the window ----------------
    const shoulderL = new THREE.Vector3(e.x + 0.22, e.y - 0.23, e.z + 0.02); // leaning on the door
    // elbow just outside the sill, a little ahead of the shoulder
    const elbow = _b.set(s.halfWidth + 0.02, s.belt + 0.05, e.z + 0.26);
    const elbowL = new THREE.Vector3().subVectors(elbow, shoulderL).setLength(Math.min(DriverArms.L1 + 0.12, shoulderL.distanceTo(elbow))).add(shoulderL);
    const upperL = new Segment(upperGeo, sleeve); upperL.set(shoulderL, elbowL);
    const shoulderBallL = new THREE.Mesh(jointGeo, sleeve); shoulderBallL.position.copy(shoulderL);
    this.group.add(upperL.mesh, shoulderBallL);
    // forearm + hand hang from the elbow, swinging a little in the wind (leftPivot rotates)
    this.leftPivot.position.copy(elbowL);
    const wristL = new THREE.Vector3(0.42, -0.36, 0.83).setLength(DriverArms.L2); // forearm out and forward, hand hanging
    const foreL = new Segment(foreGeo, skin); foreL.set(new THREE.Vector3(), wristL);
    const elbowBallL = new THREE.Mesh(smallJoint, skin);
    // relaxed open hand drooping from the wrist
    const handGeo = new RoundedBoxGeometry(0.075, 0.1, 0.026, 2, 0.011); handGeo.translate(0, -0.05, 0);
    const hand = new THREE.Mesh(handGeo, skin);
    hand.position.copy(wristL); hand.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0.25, -1, 0.3).normalize());
    hand.rotateY(0.9);
    const thumbL = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.035, 4, 8), skin); thumbL.position.set(0.042, -0.03, 0.006); thumbL.rotation.z = 0.4; hand.add(thumbL);
    this.disposables.push(handGeo, thumbL.geometry);
    this.leftPivot.add(foreL.mesh, elbowBallL, hand);
    this.group.add(this.leftPivot);

    this.group.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  }

  /** wheelRot: steering wheel angle (rad, + = counter-clockwise as the driver sees it); lat: lateral g-ish */
  update(dt: number, wheelRot: number, speed: number, lat: number) {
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
    // left forearm sways in the wind and with the car's lateral load
    this.t += dt;
    const wind = Math.min(1, Math.abs(speed) / 30);
    this.leftPivot.rotation.set(0.3 * wind + Math.sin(this.t * 7.3) * 0.03 * wind, 0, Math.max(-0.25, Math.min(0.25, lat * 0.03)) + Math.sin(this.t * 2.1) * 0.02);
  }

  dispose() { this.grip.removeFromParent(); for (const d of this.disposables) d.dispose(); }
}
