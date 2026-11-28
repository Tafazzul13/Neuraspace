import type { ObjectCategory, OrbitalObject } from '../types/orbital';

export const AMBIENT_DEBRIS_COUNT = 540;

export type CameraPreset =
  | 'GLOBAL'
  | 'INDIA'
  | 'SOLAR'
  | 'LEO'
  | 'POLAR'
  | 'EQUATORIAL'
  | 'CONJUNCTION';

export interface RadarGroundSite {
  code: string;
  name: string;
  lat: number;
  lon: number;
}

export const ISRO_RADAR_SITES: RadarGroundSite[] = [
  { code: 'SHAR', name: 'SHAR Sriharikota', lat: 13.72, lon: 80.23 },
  { code: 'BLR', name: 'ISTRAC Bengaluru', lat: 12.97, lon: 77.59 },
  { code: 'VSSC', name: 'VSSC Thumba', lat: 8.53, lon: 76.95 },
  { code: 'SAC', name: 'SAC Ahmedabad', lat: 23.02, lon: 72.57 },
  { code: 'PBR', name: 'ISTRAC Port Blair', lat: 11.67, lon: 92.73 },
  { code: 'HANLE', name: 'Hanle Optical-Radar', lat: 34.15, lon: 77.57 },
];

export const INDIA_FOCUS_LAT_DEG = 20.5;
export const INDIA_FOCUS_LON_DEG = 78.9;

/**
 * Matches the Three.js SphereGeometry texture mapping used in OrbitalGlobeCanvas:
 * phi = (90 - lat) * pi / 180, theta = (lon + 180) * pi / 180
 */
export function latLonToSceneNormal(latDeg: number, lonDeg: number): {
  x: number;
  y: number;
  z: number;
} {
  const phi = ((90 - latDeg) * Math.PI) / 180;
  const theta = ((lonDeg + 180) * Math.PI) / 180;
  const nx = -Math.sin(phi) * Math.cos(theta);
  const ny = Math.cos(phi);
  const nz = Math.sin(phi) * Math.sin(theta);
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/**
 * Rotates the Earth-local India normal around +Y by `earthRotationY`
 * and scales by camera distance.
 */
export function computeIndiaCameraPosition(
  earthRotationY: number,
  distance = 27.5,
): { x: number; y: number; z: number } {
  const local = latLonToSceneNormal(INDIA_FOCUS_LAT_DEG, INDIA_FOCUS_LON_DEG);
  const cosY = Math.cos(earthRotationY);
  const sinY = Math.sin(earthRotationY);
  const rx = local.x * cosY + local.z * sinY;
  const ry = local.y;
  const rz = -local.x * sinY + local.z * cosY;
  return {
    x: rx * distance,
    y: ry * distance,
    z: rz * distance,
  };
}

/**
 * Computes a camera position aligned with the Earth-Sun revolution vector,
 * looking at Earth with sunlight illuminating the visible face.
 */
export function computeSolarCameraPosition(
  sunDirectionNorm: { x: number; y: number; z: number },
  distance = 36.0,
): { x: number; y: number; z: number } {
  return {
    x: sunDirectionNorm.x * distance,
    y: sunDirectionNorm.y * distance + 3.0,
    z: sunDirectionNorm.z * distance,
  };
}

/**
 * Cloud particle visibility is unified under the Debris toggle.
 */
export function shouldShowDebrisCloud(visibleCategories: ObjectCategory[]): boolean {
  return visibleCategories.includes('DEBRIS');
}

export interface GlobePopulationSummary {
  total: number;
  satellites: number;
  debris: number;
  rocketBodies: number;
  leo: number;
  meo: number;
  geo: number;
}

export function summarizeGlobeObjects(
  objects: OrbitalObject[],
): GlobePopulationSummary {
  let satellites = 0;
  let debris = 0;
  let rocketBodies = 0;
  let leo = 0;
  let meo = 0;
  let geo = 0;

  for (const obj of objects) {
    if (obj.category === 'SATELLITE') satellites++;
    else if (obj.category === 'DEBRIS') debris++;
    else rocketBodies++;

    if (obj.regime === 'LEO') leo++;
    else if (obj.regime === 'MEO') meo++;
    else geo++;
  }

  return {
    total: objects.length,
    satellites,
    debris,
    rocketBodies,
    leo,
    meo,
    geo,
  };
}
