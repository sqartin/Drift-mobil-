import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
const q = new URLSearchParams(location.search);
const car = q.get('car') || 's15';
const hl = q.get('hl'); // material name to highlight
const view = q.get('view') || 'side';
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(innerWidth, innerHeight); document.body.appendChild(r.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x6a7078);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment()).texture;
const cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.1, 100);
const views: Record<string, [number, number, number]> = { far: [14, 6, 14], tall: [22, 7, 0.01], side: [9, 1.5, 0], front: [0, 1.2, 10], back: [0, 1.2, -10], q: [6, 3, 7], top: [0, 12, 0.01], under: [5, -2, 4] };
cam.position.set(...views[view]); cam.lookAt(0, +(q.get('ly') || 0.6), 0);
scene.add(new THREE.GridHelper(10, 20));
// arrow for +Z
scene.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 2, 0), 2, 0xff0000));
new GLTFLoader().load(q.get("url") ? "/" + q.get("url") : q.get("raw") ? `/_raw/${car}.glb` : `/cars/${car}.glb`, (g) => {
  scene.add(g.scene);
  const mats: string[] = [];
  g.scene.traverse((o: any) => {
    if (o.isMesh) {
      const m = o.material; if (!mats.includes(m.name)) mats.push(m.name);
      if (q.get('paint') && (m.userData.role === 'paint')) { m.color.set('#' + q.get('paint')); m.map = q.get('keepmap') ? m.map : null; m.needsUpdate = true; }
      if (q.get('lights') && (m.userData.role === 'head' || m.userData.role === 'tail')) { m.emissive.set(m.userData.role === 'head' ? 0xffffff : 0xff0000); m.emissiveIntensity = 3; }
      if (hl && m.name === hl) o.material = new THREE.MeshBasicMaterial({ color: 0xff00ff });
      if (q.get('wheels') && o.parent?.name?.startsWith('wheel') || (q.get('wheels') && o.name.startsWith('wheel'))) o.material = new THREE.MeshBasicMaterial({ color: 0x00ff00, wireframe: true });
    }
  });
  (window as any).mats = mats;
  r.render(scene, cam); (window as any).ready = true;
});
