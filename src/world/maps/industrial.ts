// Wangan Port Yard: dusk harbour drift area — container stacks, warehouses, cone course, quay.
import { ConeField } from '../cones';
import * as THREE from 'three';
import { Track, TrackEnv, stage } from '../track';
import { loadPBR } from '../../render/assets';
import { placeProps, canvasTex, lampGlowMaterial } from '../props';
import { groundSlab, paintDecal, perimeter, building, instances, M4 } from './flat';
import { rng } from '../scatter';
import type { MapContext } from './mountain';

export async function buildIndustrial(ctx: MapContext, env: TrackEnv): Promise<Track> {
  const track = new Track(); track.env = env;
  const R = rng(77);
  const [concrete, asphalt, corr, cont] = await Promise.all([loadPBR('concrete_slab'), loadPBR('asphalt_worn'), loadPBR('corrugated_metal'), loadPBR('container_metal')]);
  const HW = 140, HD = 95; // half extents of the yard
  groundSlab(track, HW * 2, HD * 2, concrete, 6, 0xb5b0a6);
  // asphalt drift pad in the middle (darker, grippier)
  groundSlab(track, 150, 90, asphalt, 5, 0x8d8d8d, 0, 1.0, 0.02, -10, 5);
  perimeter(track, HW - 1, HD - 1);

  // painted markings: drift pad outline, lane arrows, 止まれ, numbered bays
  paintDecal(track, 150, 90, (g, px) => {
    g.strokeStyle = 'rgba(255,205,40,0.95)'; g.lineWidth = px(0.2);
    g.setLineDash([px(1.5), px(1)]); g.strokeRect(px(-74), px(-44), px(148), px(88)); g.setLineDash([]);
    // figure-eight guide circles
    g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = px(0.15);
    for (const x of [-32, 32]) { g.beginPath(); g.arc(px(x), px(4), px(18), 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = `900 ${px(4)}px "Noto Sans JP", sans-serif`; g.textAlign = 'center';
    g.save(); g.translate(px(0), px(-36)); g.fillText('止まれ', 0, 0); g.restore();
    g.save(); g.translate(px(0), px(40)); g.rotate(Math.PI); g.fillText('徐行', 0, 0); g.restore();
    // hatched no-parking zone
    g.strokeStyle = 'rgba(255,205,40,0.8)'; g.lineWidth = px(0.25);
    for (let i = 0; i < 14; i++) { g.beginPath(); g.moveTo(px(52 + i * 1.5), px(-44)); g.lineTo(px(52 + i * 1.5 - 8), px(-36)); g.stroke(); }
  }, 0.06, 0.03, -10, 5);

  // warehouses along the north edge
  const corrMat = new THREE.MeshStandardMaterial({ map: corr.map, normalMap: corr.normalMap, roughnessMap: corr.roughnessMap, color: 0xa9b4bd, metalness: 0.4 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x55595e, roughness: 0.8, metalness: 0.3 });
  const doorItems: { pos: THREE.Vector3; yaw: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const x = -105 + i * 52, z = -72, w = 44, d = 26, h = 13 + (i % 2) * 3;
    building(track, x, z, w, d, h, 0, corrMat, roofMat);
    for (const dx of [-12, 0, 12]) doorItems.push({ pos: new THREE.Vector3(x + dx, 0, z + d / 2 + 0.08), yaw: 0 });
  }
  await placeProps(track, 'env/props/rollershutter_door.glb', doorItems, { shadow: false });
  await stage('props');
  // company signage on warehouse (fictional)
  const signTex = canvasTex(1024, 192, (g) => {
    g.fillStyle = '#f2f2ee'; g.fillRect(0, 0, 1024, 192); g.fillStyle = '#1d3f8f'; g.font = '900 104px "Noto Sans JP", sans-serif'; g.textAlign = 'center'; g.fillText('湾岸 第三倉庫', 512, 132);
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 3), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.6 }));
  sign.position.set(-53, 12, -72 + 13.05); track.group.add(sign);

  // container stacks (west + east blocks), instanced with colour variety
  const contColors = [0xb8402e, 0x2c5f8a, 0x3b7a4a, 0xc98a2b, 0x6b6f75, 0x8c2f39, 0x2e6e6e, 0xd8d4c8];
  const contGeo = new THREE.BoxGeometry(6.06, 2.59, 2.44); contGeo.translate(0, 1.295, 0);
  { // map ribs along length
    const uv = contGeo.getAttribute('uv'), n = contGeo.getAttribute('normal'), p = contGeo.getAttribute('position');
    for (let i = 0; i < uv.count; i++) { const nz = Math.abs(n.getZ(i)), nx = Math.abs(n.getX(i)); const u = nz > 0.5 ? p.getX(i) : nx > 0.5 ? p.getZ(i) : p.getX(i); uv.setXY(i, u / 2.4, (p.getY(i) + 1.3) / 2.6); }
  }
  const contMat = new THREE.MeshStandardMaterial({ map: cont.map, normalMap: cont.normalMap, roughnessMap: cont.roughnessMap, metalness: 0.35, vertexColors: false });
  const contMats: THREE.Matrix4[] = []; const contCols: THREE.Color[] = [];
  const stack = (x: number, z: number, yaw: number, levels: number) => {
    for (let l = 0; l < levels; l++) { contMats.push(M4(x, l * 2.6, z, yaw + (l ? (R() - 0.5) * 0.02 : 0))); contCols.push(new THREE.Color(contColors[Math.floor(R() * contColors.length)])); }
    track.addBox(x, z, 3.1, 1.3, yaw);
  };
  for (let row = 0; row < 5; row++) for (let col = 0; col < 3; col++) stack(-120 + col * 6.4, -30 + row * 13, Math.PI / 2, 1 + Math.floor(R() * 3));
  for (let row = 0; row < 4; row++) for (let col = 0; col < 2; col++) stack(110 + col * 13, -40 + row * 22, 0, 1 + Math.floor(R() * 3));
  for (let i = 0; i < 6; i++) stack(-60 + i * 22, 70, 0, 1 + (i % 3));
  const cim = instances(track, contGeo, contMat, contMats, true)!;
  contCols.forEach((c, i) => cim.setColorAt(i, c)); cim.instanceColor!.needsUpdate = true;

  // gantry crane (decorative) on the quay at the south edge
  const craneMat = new THREE.MeshStandardMaterial({ color: 0xd9572a, roughness: 0.55, metalness: 0.4 });
  const beam = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), craneMat); b.position.set(x, y, z); b.castShadow = true; track.group.add(b); };
  for (const lx of [-8, 8]) for (const lz of [-3, 3]) beam(60 + lx, 16, 100 + lz, 1.2, 32, 1.2);
  beam(60, 32.5, 100, 18, 1.8, 8); beam(60, 33.5, 94, 2, 2, 46); beam(60, 36, 100, 1, 6, 1);
  // quay edge + water
  const water = new THREE.Mesh(new THREE.PlaneGeometry(900, 300), new THREE.MeshStandardMaterial({ color: 0x0c1c26, roughness: 0.08, metalness: 0.9 }));
  water.rotation.x = -Math.PI / 2; water.position.set(0, -2.2, HD + 150); track.group.add(water);
  const quayGeo = new THREE.BoxGeometry(HW * 2, 2.4, 1.2); quayGeo.translate(0, -1.1, HD + 0.6);
  const quay = new THREE.Mesh(quayGeo, new THREE.MeshStandardMaterial({ map: concrete.map, color: 0x9a968e })); quay.receiveShadow = true; track.group.add(quay);
  // bollards along quay
  const bollard = new THREE.CylinderGeometry(0.25, 0.32, 0.8, 10); bollard.translate(0, 0.4, 0);
  instances(track, bollard, new THREE.MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.6, roughness: 0.5 }), Array.from({ length: 14 }, (_, i) => M4(-130 + i * 20, 0, HD - 1.2)), true);

  // concrete barrier rows along east/west edges + tyre walls at the pad corners
  // Jersey barriers: low-poly extruded profile, instanced
  const prof = new THREE.Shape([new THREE.Vector2(-0.3, 0), new THREE.Vector2(0.3, 0), new THREE.Vector2(0.3, 0.08), new THREE.Vector2(0.12, 0.33), new THREE.Vector2(0.09, 0.81), new THREE.Vector2(-0.09, 0.81), new THREE.Vector2(-0.12, 0.33), new THREE.Vector2(-0.3, 0.08)]);
  const jersey = new THREE.ExtrudeGeometry(prof, { depth: 3.0, bevelEnabled: false }); jersey.translate(0, 0, -1.5);
  const jUv = jersey.getAttribute('uv'); for (let i = 0; i < jUv.count; i++) jUv.setXY(i, jUv.getX(i) * 0.5, jUv.getY(i) * 0.5);
  const jMat = new THREE.MeshStandardMaterial({ map: concrete.map, normalMap: concrete.normalMap, color: 0xd5d0c6 });
  const jm: THREE.Matrix4[] = [];
  for (let z = -58; z <= 86; z += 3.05) { jm.push(M4(-HW + 1.2, 0, z, (R() - 0.5) * 0.02)); jm.push(M4(HW - 1.2, 0, z, (R() - 0.5) * 0.02)); }
  for (let x = -HW + 3; x <= HW - 3; x += 3.05) if (Math.abs(x - 60) > 14) jm.push(M4(x, 0, HD - 2.2, Math.PI / 2));
  instances(track, jersey, jMat, jm, true);
  // a few real barrier props as a chicane on the pad
  await placeProps(track, 'env/props/concrete_barrier.glb', [0, 1, 2, 3, 4, 5].map((i) => ({ pos: new THREE.Vector3(-24 + i * 1.6, 0, 30), yaw: 0 })), { shadow: true, collide: { hx: 0.8, hz: 0.25 } });
  await stage('props');
  const tyres: { pos: THREE.Vector3; yaw: number }[] = [];
  for (const [x, z] of [[-85, -40], [65, -40], [-85, 50], [65, 50]]) for (let i = 0; i < 5; i++) tyres.push({ pos: new THREE.Vector3(x + i * 0.7, 0, z), yaw: R() * 6 });
  await placeProps(track, 'env/props/tyre_stack.glb', tyres, { shadow: true, collide: { r: 0.35 } });
  await stage('props');

  // cone course: two clipping-point circles + a gate
  const cones: { pos: THREE.Vector3; yaw: number }[] = [];
  for (const cx of [-42, 22]) for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; cones.push({ pos: new THREE.Vector3(cx + Math.cos(a) * 6, 0.02, 9 + Math.sin(a) * 6), yaw: 0 }); }
  for (let i = 0; i < 8; i++) cones.push({ pos: new THREE.Vector3(-10 + (i % 2) * 8, 0.02, -28 + Math.floor(i / 2) * 3), yaw: 0 });
  await ConeField.build(track, 'env/props/traffic_cone.glb', cones);
  await stage('props');

  // clutter around warehouses
  const clutter = async (url: string, n: number, collide?: { r: number }) => {
    const items = Array.from({ length: n }, () => ({ pos: new THREE.Vector3(-125 + R() * 200, 0, -55 + R() * 6), yaw: R() * 6.28 }));
    await placeProps(track, url, items, { shadow: true, collide });
  };
  await clutter('env/props/barrel_steel.glb', 10, { r: 0.3 });
  await clutter('env/props/barrel_steel_b.glb', 12, { r: 0.33 });
  await clutter('env/props/wooden_crate.glb', 10, { r: 0.5 });
  await clutter('env/props/plastic_crate.glb', 12);

  // light towers (flood lights) — lamp spots for the light pool
  const poleGeo = new THREE.CylinderGeometry(0.22, 0.35, 22, 8); poleGeo.translate(0, 11, 0);
  const headGeo = new THREE.BoxGeometry(3, 1.2, 0.5); headGeo.translate(0, 22.4, 0);
  const towers = [[-100, -45], [-10, -45], [80, -45], [-100, 55], [-10, 55], [80, 55], [125, 5]];
  instances(track, poleGeo, new THREE.MeshStandardMaterial({ color: 0x8e9398, metalness: 0.6, roughness: 0.4 }), towers.map(([x, z]) => M4(x, 0, z)), true);
  instances(track, headGeo, lampGlowMaterial(0xfff0d0, 3.5), towers.map(([x, z]) => M4(x, 0, z, Math.atan2(-x, -z))));
  towers.forEach(([x, z]) => { track.addPost(x, z, 0.4); track.lamps.push({ pos: new THREE.Vector3(x, 20, z), color: 0xffe3b8, intensity: 340, distance: 55 }); });

  await stage('build');
  track.spawn = { pos: new THREE.Vector3(-10, 0.4, 40), heading: Math.PI };
  track.respawns = [track.spawn, { pos: new THREE.Vector3(-10, 0.4, -20), heading: 0 }, { pos: new THREE.Vector3(-60, 0.4, 10), heading: Math.PI / 2 }, { pos: new THREE.Vector3(40, 0.4, 10), heading: -Math.PI / 2 }];
  return track;
}
