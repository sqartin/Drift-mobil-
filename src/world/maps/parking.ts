// Daikoku Night Lot: Japanese parking area at night — stalls, shop, vending machines, neon, skyline.
import * as THREE from 'three';
import { Track, TrackEnv, stage } from '../track';
import { loadPBR } from '../../render/assets';
import { placeProps, canvasTex, wires, lampGlowMaterial, LAMP_FIX } from '../props';
import { groundSlab, paintDecal, perimeter, building, instances, M4, skyline, windowTexture } from './flat';
import { rng } from '../scatter';
import type { MapContext } from './mountain';
import { LAMP_HEAD } from './mountain';

export async function buildParking(ctx: MapContext, env: TrackEnv): Promise<Track> {
  const track = new Track(); track.env = env;
  const R = rng(2024);
  const [asphalt, concrete, plaster] = await Promise.all([loadPBR('asphalt_clean'), loadPBR('concrete_slab'), loadPBR('plaster_wall')]);
  const HW = 75, HD = 52;
  groundSlab(track, HW * 2, HD * 2, asphalt, 5, 0x8f8f8f, 0, 1.0);
  // sidewalk ring
  groundSlab(track, HW * 2 + 40, HD * 2 + 40, concrete, 4, 0x8a867e, 1, 0.9, -0.05);
  perimeter(track, HW - 0.5, HD - 0.5);

  // stalls: rows of 2.5 m bays in four blocks, drive aisles between them
  const rows = [-38, -18, 18, 38];
  const stopMats: THREE.Matrix4[] = [];
  paintDecal(track, HW * 2, HD * 2, (g, px) => {
    g.strokeStyle = 'rgba(245,245,240,0.92)'; g.lineWidth = px(0.13);
    for (const z of rows) {
      const dir = z < 0 ? -1 : 1;
      for (let x = -60; x <= 60; x += 2.5) {
        if (Math.abs(x) < 7) continue; // central aisle gap
        g.beginPath(); g.moveTo(px(x), px(z)); g.lineTo(px(x), px(z + dir * 5.2)); g.stroke();
      }
      g.beginPath(); g.moveTo(px(-60), px(z)); g.lineTo(px(-7), px(z)); g.moveTo(px(7), px(z)); g.lineTo(px(60), px(z)); g.stroke();
    }
    // direction arrows and 止まれ
    g.fillStyle = 'rgba(245,245,240,0.9)';
    const arrow = (x: number, z: number, a: number) => { g.save(); g.translate(px(x), px(z)); g.rotate(a); g.beginPath(); g.moveTo(0, px(-2.4)); g.lineTo(px(1.1), px(-0.6)); g.lineTo(px(0.4), px(-0.6)); g.lineTo(px(0.4), px(2.4)); g.lineTo(px(-0.4), px(2.4)); g.lineTo(px(-0.4), px(-0.6)); g.lineTo(px(-1.1), px(-0.6)); g.closePath(); g.fill(); g.restore(); };
    for (const x of [-40, -10, 20, 50]) { arrow(x, 0, Math.PI / 2); arrow(x, -28, -Math.PI / 2); arrow(x, 28, -Math.PI / 2); }
    g.font = `900 ${px(3.2)}px "Noto Sans JP", sans-serif`; g.textAlign = 'center';
    g.fillText('止まれ', px(-66), px(8)); g.fillText('出口', px(66), px(-8));
    g.strokeStyle = 'rgba(255,200,40,0.9)'; g.lineWidth = px(0.18); g.beginPath(); g.moveTo(px(-70), px(0)); g.lineTo(px(70), px(0)); g.stroke();
  }, 0.05, 0.02);
  for (const z of rows) { const dir = z < 0 ? -1 : 1; for (let x = -58.75; x <= 58.75; x += 2.5) if (Math.abs(x) > 7) stopMats.push(M4(x, 0, z + dir * 4.6)); }
  const stopGeo = new THREE.BoxGeometry(1.6, 0.13, 0.2); stopGeo.translate(0, 0.065, 0);
  instances(track, stopGeo, new THREE.MeshStandardMaterial({ map: concrete.map, color: 0xcfcac0 }), stopMats, false);

  // shop on the north side with lit storefront + vending machines
  const plasterMat = new THREE.MeshStandardMaterial({ map: plaster.map, normalMap: plaster.normalMap, color: 0xd8d2c6 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3b3e43, roughness: 0.8 });
  building(track, 0, -HD - 9, 34, 14, 6, 0, plasterMat, roofMat);
  const front = canvasTex(1024, 256, (g) => {
    g.fillStyle = '#e9f6ff'; g.fillRect(0, 0, 1024, 256);
    g.fillStyle = '#16a34a'; g.fillRect(0, 0, 1024, 54); g.fillStyle = '#f97316'; g.fillRect(0, 54, 1024, 16); g.fillStyle = '#dc2626'; g.fillRect(0, 70, 1024, 10);
    g.fillStyle = '#fff'; g.font = '900 40px "Noto Sans JP", sans-serif'; g.fillText('KAZE MART  ·  24時間営業', 24, 42);
    g.fillStyle = '#cfe8f7'; for (let x = 20; x < 1024; x += 125) g.fillRect(x, 96, 110, 150);
    g.fillStyle = '#9cc3d9'; for (let x = 20; x < 1024; x += 125) for (let y = 120; y < 246; y += 28) g.fillRect(x + 6, y, 98, 3);
  });
  const storefront = new THREE.Mesh(new THREE.PlaneGeometry(30, 7.5), new THREE.MeshStandardMaterial({ map: front, emissive: 0xffffff, emissiveMap: front, emissiveIntensity: 0.85 }));
  storefront.position.set(0, 3.2, -HD - 1.95); track.group.add(storefront);
  track.lamps.push({ pos: new THREE.Vector3(0, 3, -HD + 1.5), color: 0xe8f4ff, intensity: 60, distance: 20 });
  const vms = [-17.5, -16.6, -15.7, 15.7, 16.6].map((x) => ({ pos: new THREE.Vector3(x, 0, -HD - 1.2), yaw: 0 }));
  await placeProps(track, 'env/props/vending_machine_drinks.glb', vms.slice(0, 3), { shadow: true });
  await stage('props');
  await placeProps(track, 'env/props/vending_machine_snacks.glb', vms.slice(3), { shadow: true });
  await stage('props');
  // vending machine glow
  const vmGlow = new THREE.Mesh(new THREE.PlaneGeometry(3, 1.6), new THREE.MeshBasicMaterial({ color: 0xdff2ff, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
  vmGlow.rotation.x = -Math.PI / 2; vmGlow.position.set(-16.6, 0.03, -HD + 0.2); track.group.add(vmGlow);
  track.lamps.push({ pos: new THREE.Vector3(-16.6, 1.6, -HD + 0.6), color: 0xdcefff, intensity: 22, distance: 9 });
  await placeProps(track, 'env/props/dumpster.glb', [{ pos: new THREE.Vector3(14, 0, -HD - 0.8), yaw: 0 }], { shadow: true });
  await stage('props');
  await placeProps(track, 'env/props/aircon_unit.glb', [{ pos: new THREE.Vector3(-8, 0, -HD - 16.3), yaw: Math.PI }, { pos: new THREE.Vector3(6, 0, -HD - 16.3), yaw: Math.PI }], { shadow: false });
  await stage('props');
  await placeProps(track, 'env/props/trashbag.glb', [0, 1, 2].map((i) => ({ pos: new THREE.Vector3(12 + i * 0.5, 0, -HD - 1.4), yaw: R() * 6 })), {});
  await stage('props');

  // houses / old shops on the west and east sides
  await placeProps(track, 'env/props/shop_old_store.glb', [{ pos: new THREE.Vector3(-HW - 7, 0, -20), yaw: Math.PI / 2 }, { pos: new THREE.Vector3(HW + 7, 0, 22), yaw: -Math.PI / 2 }], { shadow: true });
  await stage('props');
  await placeProps(track, 'env/props/house_jp_01.glb', [{ pos: new THREE.Vector3(-HW - 8, 0, 14), yaw: Math.PI / 2 }, { pos: new THREE.Vector3(HW + 8, 0, -16), yaw: -Math.PI / 2 }], { shadow: true });
  await stage('props');
  await placeProps(track, 'env/props/house_jp_03.glb', [{ pos: new THREE.Vector3(-30, 0, HD + 10), yaw: Math.PI }, { pos: new THREE.Vector3(30, 0, HD + 10), yaw: Math.PI }], { shadow: true });
  await stage('props');
  await placeProps(track, 'env/props/manga_cafe_sign.glb', [{ pos: new THREE.Vector3(-HW - 2.5, 0, -27), yaw: Math.PI / 2 }], {});
  await stage('props');
  await placeProps(track, 'env/props/izakaya_neon_sign.glb', [{ pos: new THREE.Vector3(HW + 2.9, 1.4, 16), yaw: -Math.PI / 2 }], {});
  await stage('props');
  // neon blink
  const neon = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.1), new THREE.MeshBasicMaterial({ map: canvasTex(512, 128, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 512, 128); g.shadowColor = '#ff3fa4'; g.shadowBlur = 18; g.fillStyle = '#ff6ec4'; g.font = '900 86px "Noto Sans JP", sans-serif'; g.textAlign = 'center'; g.fillText('居酒屋 風', 256, 98);
  }), blending: THREE.AdditiveBlending, transparent: true }));
  neon.position.set(-HW - 3.0, 5.4, 20); neon.rotation.y = Math.PI / 2; track.group.add(neon);
  track.updaters.push((t) => { (neon.material as THREE.MeshBasicMaterial).opacity = Math.sin(t * 23) > -0.85 || Math.sin(t * 3.1) > 0 ? 1 : 0.25; });
  track.lamps.push({ pos: new THREE.Vector3(-HW + 1, 4, 20), color: 0xff4fa3, intensity: 25, distance: 14 });

  // lamp posts along the aisles
  const lampItems: { pos: THREE.Vector3; yaw: number }[] = [];
  for (const x of [-48, -16, 16, 48]) for (const z of [-28, 28]) lampItems.push({ pos: new THREE.Vector3(x, 0, z), yaw: z < 0 ? Math.PI : 0 });
  await placeProps(track, 'env/props/street_lamp.glb', lampItems, { shadow: false, collide: { r: 0.2 }, local: LAMP_FIX });
  await stage('props');
  const bulbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.06, 0.25), lampGlowMaterial(0xfff2dc, 6), lampItems.length);
  lampItems.forEach((it, i) => {
    const head = new THREE.Vector3(0, LAMP_HEAD.y, LAMP_HEAD.z).applyAxisAngle(new THREE.Vector3(0, 1, 0), it.yaw).add(it.pos);
    bulbs.setMatrixAt(i, M4(head.x, head.y, head.z, it.yaw));
    track.lamps.push({ pos: head.clone().add(new THREE.Vector3(0, -0.3, 0)), color: 0xfff0dc, intensity: 70, distance: 26 });
  });
  bulbs.computeBoundingSphere(); track.group.add(bulbs);

  // utility poles + wires along the south street
  const poles = [-70, -38, -6, 26, 58].map((x) => ({ pos: new THREE.Vector3(x, 0, HD + 3), yaw: Math.PI / 2 }));
  await placeProps(track, 'env/props/utility_pole.glb', poles, { shadow: true, collide: { r: 0.25 } });
  await stage('props');
  wires(track, poles.map((p) => p.pos), [9.6, 8.4]);

  // backdrop: mid-rise blocks with lit windows + far skyline
  const winTex = windowTexture(5, 0.42); winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping; winTex.repeat.set(2, 3);
  const midMat = new THREE.MeshStandardMaterial({ map: winTex, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.8, color: 0x666a70 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x222428 });
  for (let i = 0; i < 7; i++) building(track, -90 + i * 30, -HD - 45 - R() * 20, 20 + R() * 8, 14, 18 + R() * 30, 0, midMat, roof, false);
  for (let i = 0; i < 6; i++) building(track, -75 + i * 30, HD + 42 + R() * 15, 18 + R() * 10, 14, 15 + R() * 25, 0, midMat, roof, false);
  skyline(track, 260, 70, 13, true);

  await stage('build');
  track.spawn = { pos: new THREE.Vector3(-55, 0.4, 0), heading: Math.PI / 2 };
  track.respawns = [track.spawn, { pos: new THREE.Vector3(55, 0.4, 0), heading: -Math.PI / 2 }, { pos: new THREE.Vector3(0, 0.4, 0), heading: Math.PI / 2 }];
  void ctx;
  return track;
}
