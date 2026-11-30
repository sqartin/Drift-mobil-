// Camera modes with drift-aware chase behaviour.
import * as THREE from 'three';
import type { CameraMode } from '../settings';
import type { Vehicle } from '../sim/vehicle';
import { eyePosition } from './cockpit';

const _fwd = new THREE.Vector3(), _vel = new THREE.Vector3(), _target = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3();
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _local = new THREE.Vector3();
const _O = new THREE.Vector3(), _LOOK = new THREE.Vector3(0, -0.09, 1), _UP = new THREE.Vector3(0, 1, 0);

export const CAMERA_MODES: CameraMode[] = ['chase', 'close', 'hood', 'cockpit'];

export class CameraRig {
  mode: CameraMode = 'chase';
  private pos = new THREE.Vector3();
  private lookPos = new THREE.Vector3();
  private yaw = 0;           // smoothed follow yaw
  private initialized = false;
  private shake = 0;
  private fov = 60;
  private lagQuat = new THREE.Quaternion();
  orbit = 0;                 // user orbit offset (rad) for chase cams
  constructor(readonly camera: THREE.PerspectiveCamera) {}

  reset() { this.initialized = false; }
  bump(amount: number) { this.shake = Math.min(1, this.shake + amount); }

  update(dt: number, v: Vehicle, carPos: THREE.Vector3, carQuat: THREE.Quaternion, size: THREE.Vector3, driverSide = -1) {
    const cam = this.camera;
    _fwd.set(0, 0, 1).applyQuaternion(carQuat); _fwd.y = 0; _fwd.normalize();
    const heading = Math.atan2(_fwd.x, _fwd.z);
    _vel.copy(v.velocity); _vel.y = 0;
    const spd = _vel.length();
    const kmh = spd * 3.6;

    if (this.mode === 'chase' || this.mode === 'close') {
      // follow direction: blend heading with velocity direction when sliding (shows the drift angle)
      let velYaw = spd > 3 ? Math.atan2(_vel.x, _vel.z) : heading;
      if (v.speed < -1) velYaw = heading; // reversing: keep behind the car
      let d = velYaw - heading; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      // show part of the drift angle (not all of it: a camera that swings fully sideways is disorienting)
      const blend = this.mode === 'chase' ? 0.4 : 0.32;
      const desiredYaw = heading + d * blend * Math.min(1, spd / 8) + this.orbit;
      if (!this.initialized) { this.yaw = desiredYaw; }
      let dy = desiredYaw - this.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      this.yaw += dy * Math.min(1, dt * (this.mode === 'chase' ? 5 : 6.5));
      // closer and lower than before: the car fills the lower third, road ahead visible over the roof
      const dist = (this.mode === 'chase' ? 5.0 : 3.7) + Math.min(0.9, kmh / 160);
      const height = this.mode === 'chase' ? 1.6 : 1.25;
      _target.set(carPos.x - Math.sin(this.yaw) * dist, carPos.y + height, carPos.z - Math.cos(this.yaw) * dist);
      if (!this.initialized) { this.pos.copy(_target); this.lookPos.copy(carPos); this.initialized = true; }
      // springy position follow; vertical slower to soften bumps
      const k = 1 - Math.exp(-dt * 9);
      this.pos.x += (_target.x - this.pos.x) * k; this.pos.z += (_target.z - this.pos.z) * k;
      this.pos.y += (_target.y - this.pos.y) * (1 - Math.exp(-dt * 5));
      _look.copy(carPos).add(_up.set(0, this.mode === 'chase' ? 1.05 : 0.9, 0)).addScaledVector(_fwd, 3.0);
      this.lookPos.lerp(_look, 1 - Math.exp(-dt * 14));
      cam.position.copy(this.pos);
      cam.up.set(0, 1, 0);
      cam.lookAt(this.lookPos);
      this.fov += ((this.mode === 'chase' ? 60 : 64) + Math.min(9, kmh / 20) - this.fov) * Math.min(1, dt * 3);
    } else {
      // hood / cockpit: attached to the body with slight rotational lag
      if (!this.initialized) { this.lagQuat.copy(carQuat); this.initialized = true; }
      this.lagQuat.slerp(carQuat, 1 - Math.exp(-dt * 18));
      // hood: on the bonnet near the windscreen base, high enough that the hood is a thin strip;
      // cockpit: the driver's eye (right-hand drive), same point the cockpit kit is built around
      const local = this.mode === 'hood'
        ? _local.set(0, size.y * 0.82, size.z * 0.3)
        : eyePosition(size, _local);
      void driverSide;
      cam.position.copy(local.applyQuaternion(carQuat)).add(carPos);
      _m.lookAt(_O, _LOOK, _UP);
      _q.setFromRotationMatrix(_m);
      cam.quaternion.copy(this.lagQuat).multiply(_q);
      // look into the slide a little
      cam.rotateY(-v.slipAngle * (this.mode === 'cockpit' ? 0.3 : 0.2));
      this.fov += ((this.mode === 'hood' ? 66 : 68) + Math.min(6, kmh / 30) - this.fov) * Math.min(1, dt * 3);
    }
    // shake: speed rumble + impacts
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const rumble = Math.max(0, kmh - 110) / 1400 + this.shake * 0.06;
    if (rumble > 0.0005) {
      const t = performance.now() * 0.001;
      cam.position.x += Math.sin(t * 37.1) * rumble; cam.position.y += Math.sin(t * 43.7) * rumble * 0.7;
    }
    if (Math.abs(cam.fov - this.fov) > 0.05) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
