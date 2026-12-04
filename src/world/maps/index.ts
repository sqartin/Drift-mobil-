import * as THREE from 'three';
import type { Track } from '../track';
import { TOUGE, NIGHT, USUI, AKAGI, CANYON, CIRCUIT } from './layouts';
import { buildMountain, MapContext } from './mountain';
import { buildIndustrial } from './industrial';
import { buildParking } from './parking';

export type { MapContext };

export type MapType = 'touge' | 'rally' | 'circuit' | 'lot';
export const MAP_TYPE_NAME: Record<MapType, string> = { touge: 'Touge', rally: 'Rally · gravel', circuit: 'Circuit', lot: 'Drift area' };

export interface MapDef {
  id: string; name: string; jp: string; subtitle: string; time: string; type: MapType;
  length: string; build: (ctx: MapContext) => Promise<Track>;
}

const sun = (az: number, el: number) => new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));

const ALL: MapDef[] = [
  {
    id: 'touge', type: 'touge', name: 'Kuroyama Pass', jp: '黒山峠', subtitle: 'Mountain touge · hairpin ladder', time: 'Late afternoon', length: '2.4 km',
    build: (ctx) => buildMountain(ctx, {
      layout: TOUGE, seed: 1337, peak: 150, sigma: 520, width: 11.5, night: false, lampEvery: 0, treeDensity: 1, grassTint: 0xd8e0c4,
      env: {
        time: 'day', hdri: 'env/hdri/gamrig_2k.hdr', hdriIntensity: 0.9, background: 'hdri', bgColor: 0x9fb4c8, bgBlur: 0,
        sunDir: sun(2.3, 0.62), sunColor: 0xfff0dc, sunIntensity: 2.6, hemiSky: 0xcfe3ff, hemiGround: 0x4a5236, hemiIntensity: 0.35,
        fogColor: 0xaebfcc, fogDensity: 0.0016, exposure: 1.0, ambience: 'forest', bloom: 0.35, headlights: false,
      },
    }),
  },
  {
    id: 'night', type: 'touge', name: 'Hakuro Night Run', jp: '白露 夜', subtitle: 'Mountain road at night · technical', time: 'Night', length: '1.3 km',
    build: (ctx) => buildMountain(ctx, {
      layout: NIGHT, seed: 4242, peak: 120, sigma: 380, width: 10.5, night: true, lampEvery: 55, treeDensity: 1.1, grassTint: 0xb8c4a8,
      env: {
        time: 'night', hdri: 'env/hdri/qwantani_night_1k.hdr', hdriIntensity: 0.09, background: 'hdri', bgColor: 0x05070c, bgBlur: 0,
        sunDir: sun(-0.8, 0.9), sunColor: 0x9fb6ff, sunIntensity: 0.18, hemiSky: 0x24324e, hemiGround: 0x06070a, hemiIntensity: 0.12,
        fogColor: 0x070a12, fogDensity: 0.007, exposure: 1.0, ambience: 'night', bloom: 0.9, headlights: true,
      },
    }),
  },
  {
    id: 'industrial', type: 'lot', name: 'Wangan Port Yard', jp: '湾岸埠頭', subtitle: 'Industrial drift area · open pad', time: 'Dusk', length: 'Open area',
    build: (ctx) => buildIndustrial(ctx, {
      time: 'dusk', hdri: 'env/hdri/qwantani_sunset_1k.hdr', hdriIntensity: 0.75, background: 'hdri', bgColor: 0x3a2a20, bgBlur: 0,
      sunDir: sun(-1.9, 0.12), sunColor: 0xffb27a, sunIntensity: 2.2, hemiSky: 0xffc9a0, hemiGround: 0x2a2420, hemiIntensity: 0.3,
      fogColor: 0xc69a7a, fogDensity: 0.0028, exposure: 1.0, ambience: 'industrial', bloom: 0.6, headlights: false,
    }),
  },
  {
    id: 'parking', type: 'lot', name: 'Daikoku Night Lot', jp: '大黒 駐車場', subtitle: 'Japanese parking lot · night', time: 'Night', length: 'Open area',
    build: (ctx) => buildParking(ctx, {
      time: 'night', hdri: 'env/hdri/hansaplatz_1k.hdr', hdriIntensity: 0.22, background: 'color', bgColor: 0x070910, bgBlur: 0,
      sunDir: sun(0.6, 1.0), sunColor: 0x9db4ff, sunIntensity: 0.12, hemiSky: 0x2a3550, hemiGround: 0x0a0a0e, hemiIntensity: 0.15,
      fogColor: 0x0a0d16, fogDensity: 0.006, exposure: 1.0, ambience: 'city', bloom: 1.0, headlights: true,
    }),
  },
  {
    id: 'usui', type: 'touge', name: 'Usui Downhill', jp: '碓氷 峠', subtitle: 'Misty morning touge · flowing esses', time: 'Morning mist', length: '2.2 km',
    build: (ctx) => buildMountain(ctx, {
      layout: USUI, seed: 777, peak: 130, sigma: 460, width: 11, night: false, lampEvery: 0, treeDensity: 1.2, grassTint: 0xc8d4b8,
      env: {
        time: 'day', hdri: 'env/hdri/gamrig_2k.hdr', hdriIntensity: 0.7, background: 'hdri', bgColor: 0xc4ccd2, bgBlur: 0,
        sunDir: sun(0.9, 0.32), sunColor: 0xfff4e6, sunIntensity: 1.6, hemiSky: 0xdfe6ee, hemiGround: 0x4a5236, hemiIntensity: 0.5,
        fogColor: 0xc9d0d6, fogDensity: 0.0055, exposure: 1.05, ambience: 'forest', bloom: 0.3, headlights: false,
      },
    }),
  },
  {
    id: 'akagi', type: 'rally', name: 'Akagi Forest Stage', jp: '赤城 林道', subtitle: 'Gravel rally stage · forest', time: 'Day', length: '1.9 km',
    build: (ctx) => buildMountain(ctx, {
      layout: AKAGI, seed: 9001, peak: 110, sigma: 420, width: 10, night: false, lampEvery: 0, treeDensity: 1.5, grassTint: 0xbcc8a4,
      surface: 'gravel', sideMode: 'rally', utilityPoles: false, restStop: false, camber: 0.02,
      env: {
        time: 'day', hdri: 'env/hdri/gamrig_2k.hdr', hdriIntensity: 0.85, background: 'hdri', bgColor: 0x9fb4c8, bgBlur: 0,
        sunDir: sun(-2.0, 0.75), sunColor: 0xfff0dc, sunIntensity: 2.4, hemiSky: 0xcfe3ff, hemiGround: 0x4a4a30, hemiIntensity: 0.4,
        fogColor: 0xa9bac2, fogDensity: 0.0024, exposure: 1.0, ambience: 'forest', bloom: 0.3, headlights: false,
      },
    }),
  },
  {
    id: 'canyon', type: 'rally', name: 'Kagami Canyon Stage', jp: '鏡 渓谷', subtitle: 'Gravel rally stage · fast canyon', time: 'Sunset', length: '2.2 km',
    build: (ctx) => buildMountain(ctx, {
      layout: CANYON, seed: 5150, peak: 90, sigma: 520, width: 11, night: false, lampEvery: 0, treeDensity: 0.18, grassTint: 0xd9b98a,
      surface: 'gravel', sideMode: 'rally', utilityPoles: false, restStop: false, camber: 0.02, rockTint: 0xc98a62, relief: 1.4,
      env: {
        time: 'dusk', hdri: 'env/hdri/qwantani_sunset_1k.hdr', hdriIntensity: 0.8, background: 'hdri', bgColor: 0x3a2a20, bgBlur: 0,
        sunDir: sun(-1.9, 0.18), sunColor: 0xffb27a, sunIntensity: 2.4, hemiSky: 0xffc9a0, hemiGround: 0x3a2a1c, hemiIntensity: 0.35,
        fogColor: 0xd0a080, fogDensity: 0.0018, exposure: 1.0, ambience: 'forest', bloom: 0.5, headlights: false,
      },
    }),
  },
  {
    id: 'circuit', type: 'circuit', name: 'Minami Circuit', jp: '南 サーキット', subtitle: 'Walled drift circuit · wide and fast', time: 'Dusk', length: '0.9 km',
    build: (ctx) => buildMountain(ctx, {
      layout: CIRCUIT, seed: 31, peak: 6, sigma: 300, width: 15, night: false, lampEvery: 70, treeDensity: 0.35, grassTint: 0xc4cca8,
      sideMode: 'circuit', relief: 0.08, utilityPoles: false, restStop: false, marking: 'highway', camber: 0.01,
      env: {
        time: 'dusk', hdri: 'env/hdri/qwantani_sunset_1k.hdr', hdriIntensity: 0.75, background: 'hdri', bgColor: 0x3a2a20, bgBlur: 0,
        sunDir: sun(1.2, 0.14), sunColor: 0xffb27a, sunIntensity: 2.0, hemiSky: 0xffc9a0, hemiGround: 0x2a2420, hemiIntensity: 0.32,
        fogColor: 0xc69a7a, fogDensity: 0.0022, exposure: 1.0, ambience: 'industrial', bloom: 0.6, headlights: false,
      },
    }),
  },
];

/** course select order: mountain roads, rally stages, circuit, open drift areas */
const ORDER = ['touge', 'usui', 'night', 'akagi', 'canyon', 'circuit', 'industrial', 'parking'];
export const MAPS: MapDef[] = ORDER.map((id) => ALL.find((m) => m.id === id)!);

export function mapById(id: string) { return MAPS.find((m) => m.id === id) ?? MAPS[0]; }
