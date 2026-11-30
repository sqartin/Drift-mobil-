import * as THREE from 'three';
import type { Track } from '../track';
import { TOUGE, NIGHT } from './layouts';
import { buildMountain, MapContext } from './mountain';

export type { MapContext };

export interface MapDef {
  id: string; name: string; jp: string; subtitle: string; time: string;
  length: string; build: (ctx: MapContext) => Promise<Track>;
}

const sun = (az: number, el: number) => new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));

export const MAPS: MapDef[] = [
  {
    id: 'touge', name: 'Kuroyama Pass', jp: '黒山峠', subtitle: 'Mountain touge · hairpin ladder', time: 'Late afternoon', length: '2.4 km',
    build: (ctx) => buildMountain(ctx, {
      layout: TOUGE, seed: 1337, peak: 150, sigma: 520, width: 8.5, night: false, lampEvery: 0, treeDensity: 1, grassTint: 0xd8e0c4,
      env: {
        time: 'day', hdri: 'env/hdri/gamrig_2k.hdr', hdriIntensity: 0.9, background: 'hdri', bgColor: 0x9fb4c8, bgBlur: 0,
        sunDir: sun(2.3, 0.62), sunColor: 0xfff0dc, sunIntensity: 2.6, hemiSky: 0xcfe3ff, hemiGround: 0x4a5236, hemiIntensity: 0.35,
        fogColor: 0xaebfcc, fogDensity: 0.0016, exposure: 1.0, ambience: 'forest', bloom: 0.35, headlights: false,
      },
    }),
  },
  {
    id: 'night', name: 'Hakuro Night Run', jp: '白露 夜', subtitle: 'Mountain road at night · technical', time: 'Night', length: '1.3 km',
    build: (ctx) => buildMountain(ctx, {
      layout: NIGHT, seed: 4242, peak: 120, sigma: 380, width: 7.5, night: true, lampEvery: 55, treeDensity: 1.1, grassTint: 0xb8c4a8,
      env: {
        time: 'night', hdri: 'env/hdri/qwantani_night_1k.hdr', hdriIntensity: 0.35, background: 'hdri', bgColor: 0x05070c, bgBlur: 0,
        sunDir: sun(-0.8, 0.9), sunColor: 0x9fb6ff, sunIntensity: 0.18, hemiSky: 0x2a3a5a, hemiGround: 0x0a0c10, hemiIntensity: 0.25,
        fogColor: 0x0b1018, fogDensity: 0.006, exposure: 1.15, ambience: 'night', bloom: 0.9, headlights: true,
      },
    }),
  },
];

export function mapById(id: string) { return MAPS.find((m) => m.id === id) ?? MAPS[0]; }
