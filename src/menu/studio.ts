// 3D showroom used behind menus, car select and garage.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CarView } from '../game/carView';
import { specById, CAR_SPECS } from '../sim/specs';
import { settings } from '../settings';
import { releaseAssets, loadGLTF } from '../render/assets';

export class Studio {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  private turntable = new THREE.Group();
  private car: CarView | null = null;
  private carId = '';
  private loading: Promise<void> | null = null;
  yaw = -0.6;              // turntable angle
  autoRotate = true;
  private dragVel = 0;
  orbitTarget = { dist: 8.8, height: 1.45, look: 0.55, side: 0 };
  private orbit = { dist: 8.8, height: 1.45, look: 0.55, side: 0 };
  private strips: THREE.Mesh[] = [];
  private t = 0;
  revving = 0;

  constructor(renderer: THREE.WebGLRenderer) {
    const pm = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pm.fromScene(room, 0.03).texture;
    this.scene.environmentIntensity = 0.55;
    this.scene.background = new THREE.Color(0x07080a);
    this.scene.fog = new THREE.Fog(0x07080a, 14, 34);

    // floor: dark glossy concrete with a soft spotlight pool
    const floorTex = floorTexture();
    const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.32, metalness: 0.2, map: floorTex }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    this.scene.add(floor);
    // turntable disc with lit edge
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.45, 0.06, 64), new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.25, metalness: 0.6 }));
    disc.position.y = 0.03; disc.receiveShadow = true; this.turntable.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.44, 0.015, 6, 96), new THREE.MeshBasicMaterial({ color: 0xff2a3d }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.062; this.turntable.add(ring);
    this.scene.add(this.turntable);

    // overhead light strips (emissive) + matching rect-ish lights via spots
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xf4f6ff });
    for (const x of [-1.6, 0, 1.6]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 7), stripMat); s.position.set(x, 5.2, 0); this.scene.add(s); this.strips.push(s);
    }
    // back wall: a low red sun cut by wind streaks, as in the logo (it used to be nine thin red sticks that
    // read as stray lines behind the car)
    const sun = new THREE.Mesh(new THREE.CircleGeometry(4.6, 72), new THREE.MeshBasicMaterial({ color: 0xc02a1e }));
    sun.position.set(0.6, 2.9, -12); this.scene.add(sun);
    const cut = new THREE.MeshBasicMaterial({ color: 0x07080a });
    for (const [y, hgt] of [[1.75, 0.2], [1.2, 0.16], [0.72, 0.12]] as const) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(11, hgt), cut); b.position.set(0.6, y, -11.95); this.scene.add(b);
    }
    const key = new THREE.SpotLight(0xffffff, 260, 30, 0.6, 0.6, 1.6); key.position.set(3, 7, 4); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0002; key.target.position.set(0, 0, 0);
    this.scene.add(key, key.target);
    const rim = new THREE.SpotLight(0xff4455, 120, 25, 0.7, 0.8, 1.6); rim.position.set(-5, 3, -6); this.scene.add(rim, rim.target);
    const fill = new THREE.SpotLight(0x8fb4ff, 70, 25, 0.8, 0.9, 1.6); fill.position.set(-6, 4, 5); this.scene.add(fill, fill.target);
    this.scene.add(new THREE.HemisphereLight(0x9aa6c0, 0x050505, 0.25));
  }

  async showCar(id: string) {
    if (id === this.carId && this.car) return;
    this.carId = id;
    const p = (async () => {
      const view = new CarView(specById(id));
      await view.load(false);
      if (this.carId !== id) return;
      const prev = this.car;
      if (prev) { this.turntable.remove(prev.root); prev.disposeMaterials(); }
      this.car = view;
      // keep at most the shown car + the car used in-game cached; free the others (GPU + CPU)
      // + the next car in the list, prefetched in the background so browsing feels instant (max 3 cached)
      const i = CAR_SPECS.findIndex((c) => c.id === id);
      const next = CAR_SPECS[(i + 1) % CAR_SPECS.length].model;
      const keep = new Set([specById(id).model, specById(settings().car).model, next]);
      releaseAssets('cars/', (url) => keep.has(url));
      const idle = (window as any).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300));
      idle(() => { loadGLTF(next).catch(() => {}); });
      this.applyLook();
      view.root.position.y = 0.06;
      this.turntable.add(view.root);
      // place wheels at rest positions
      view.wheels.forEach((w, i) => { const c = view.meta.wheels[i].center; w.position.set(c[0], c[1], c[2]); });
    })();
    this.loading = p; await p;
  }

  get view() { return this.car; }

  applyLook() {
    if (!this.car) return;
    const s = settings();
    const id = this.carId;
    this.car.setPaint(s.paints[id] ?? specById(id).defaultPaint, !!s.liveries[id]);
    this.car.setRims(s.rims[id] ?? 'stock');
    this.car.setLights(true, 0.15);
  }

  drag(dx: number) { this.autoRotate = false; this.dragVel = dx * 0.008; this.yaw += dx * 0.008; }
  release() { setTimeout(() => (this.autoRotate = true), 2500); }

  resize(w: number, h: number) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  frame(dt: number, renderer: THREE.WebGLRenderer) {
    this.t += dt;
    if (this.autoRotate) this.yaw += dt * 0.25;
    else { this.yaw += this.dragVel; this.dragVel *= Math.pow(0.02, dt); }
    this.turntable.rotation.y = this.yaw;
    const k = 1 - Math.exp(-dt * 4);
    for (const key of ['dist', 'height', 'look', 'side'] as const) this.orbit[key] += (this.orbitTarget[key] - this.orbit[key]) * k;
    const o = this.orbit;
    // narrow portrait-ish aspect: back off so the car fits
    const fit = Math.max(1, 1.6 / this.camera.aspect);
    this.camera.position.set(o.side + Math.sin(0.35) * o.dist * fit, o.height, Math.cos(0.35) * o.dist * fit);
    this.camera.lookAt(o.side, o.look, 0);
    // idle "breathing" of the car on its springs when revving
    if (this.car) this.car.body.position.y = Math.sin(this.t * 40) * 0.002 * this.revving;
    const prevTM = renderer.toneMapping, prevExp = renderer.toneMappingExposure;
    renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.1;
    const sm = renderer.shadowMap, prevOn = sm.enabled, prevAuto = sm.autoUpdate;
    sm.enabled = true; sm.autoUpdate = true;
    renderer.render(this.scene, this.camera);
    renderer.toneMapping = prevTM; renderer.toneMappingExposure = prevExp;
    sm.enabled = prevOn; sm.autoUpdate = prevAuto;
    void this.loading;
  }
}

function floorTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(256, 256, 10, 256, 256, 256);
  grd.addColorStop(0, '#3a3d44'); grd.addColorStop(0.45, '#1c1e22'); grd.addColorStop(1, '#0a0b0d');
  g.fillStyle = grd; g.fillRect(0, 0, 512, 512);
  // subtle speckle
  const img = g.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - 0.5) * 10; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
