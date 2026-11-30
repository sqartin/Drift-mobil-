import * as THREE from 'three';
import type { Track } from '../track';
import { TOUGE, NIGHT } from './layouts';
import { buildMountain, MapContext } from './mountain';
import { buildIndustrial } from './industrial';
import { buildParking } from './parking';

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
        time: 'night', hdri: 'env/hdri/qwantani_night_1k.hdr', hdriIntensity: 0.09, background: 'hdri', bgColor: 0x05070c, bgBlur: 0,
        sunDir: sun(-0.8, 0.9), sunColor: 0x9fb6ff, sunIntensity: 0.18, hemiSky: 0x24324e, hemiGround: 0x06070a, hemiIntensity: 0.12,
        fogColor: 0x070a12, fogDensity: 0.007, exposure: 1.0, ambience: 'night', bloom: 0.9, headlights: true,
      },
    }),
  },
  {
    id: 'industrial', name: 'Wangan Port Yard', jp: '湾岸埠頭', subtitle: 'Industrial drift area · open pad', time: 'Dusk', length: 'Open area',
    build: (ctx) => buildIndustrial(ctx, {
      time: 'dusk', hdri: 'env/hdri/qwantani_sunset_1k.hdr', hdriIntensity: 0.75, background: 'hdri', bgColor: 0x3a2a20, bgBlur: 0,
      sunDir: sun(-1.9, 0.12), sunColor: 0xffb27a, sunIntensity: 2.2, hemiSky: 0xffc9a0, hemiGround: 0x2a2420, hemiIntensity: 0.3,
      fogColor: 0xc69a7a, fogDensity: 0.0028, exposure: 1.0, ambience: 'industrial', bloom: 0.6, headlights: false,
    }),
  },
  {
    id: 'parking', name: 'Daikoku Night Lot', jp: '大黒 駐車場', subtitle: 'Japanese parking lot · night', time: 'Night', length: 'Open area',
    build: (ctx) => buildParking(ctx, {
      time: 'night', hdri: 'env/hdri/hansaplatz_1k.hdr', hdriIntensity: 0.22, background: 'color', bgColor: 0x070910, bgBlur: 0,
      sunDir: sun(0.6, 1.0), sunColor: 0x9db4ff, sunIntensity: 0.12, hemiSky: 0x2a3550, hemiGround: 0x0a0a0e, hemiIntensity: 0.15,
      fogColor: 0x0a0d16, fogDensity: 0.006, exposure: 1.0, ambience: 'city', bloom: 1.0, headlights: true,
    }),
  },
];

export function mapById(id: string) { return MAPS.find((m) => m.id === id) ?? MAPS[0]; }
