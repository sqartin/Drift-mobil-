import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
const q = new URLSearchParams(location.search);
const car = q.get('car')!;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(300, 170);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x6a7078);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment()).texture;
const cam = new THREE.PerspectiveCamera(30, 300 / 170, 0.1, 100);
const hl = new THREE.MeshBasicMaterial({ color: 0xff00ff });
new GLTFLoader().load(`/cars/${car}.glb`, (g) => {
  scene.add(g.scene);
  const meshes: THREE.Mesh[] = []; g.scene.traverse((o: any) => o.isMesh && meshes.push(o));
  const names = [...new Set(meshes.map((m) => (m.material as any).name))];
  const grid = document.getElementById('g')!;
  for (const n of names) for (const v of [[6, 2.5, 7], [-5, 2, -7]] as const) {
    const orig = meshes.map((m) => m.material);
    meshes.forEach((m) => { if ((m.material as any).name === n) m.material = hl; });
    cam.position.set(v[0], v[1], v[2]); cam.lookAt(0, 0.5, 0); r.render(scene, cam);
    meshes.forEach((m, i) => (m.material = orig[i]));
    const d = document.createElement('div'); d.style.width = '300px';
    const img = new Image(); img.src = r.domElement.toDataURL(); d.append(img, document.createTextNode(n)); grid.append(d);
  }
  (window as any).ready = true;
});
