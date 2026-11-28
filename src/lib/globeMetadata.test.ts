import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIndiaCameraPosition,
  computeSolarCameraPosition,
  ISRO_RADAR_SITES,
  latLonToSceneNormal,
  shouldShowDebrisCloud,
  summarizeGlobeObjects,
} from './globeMetadata';
import type { OrbitalObject } from '../types/orbital';

test('shouldShowDebrisCloud ties ambient cloud visibility directly to DEBRIS category', () => {
  assert.equal(shouldShowDebrisCloud(['SATELLITE', 'DEBRIS', 'ROCKET_BODY']), true);
  assert.equal(shouldShowDebrisCloud(['DEBRIS']), true);
  assert.equal(shouldShowDebrisCloud(['SATELLITE', 'ROCKET_BODY']), false);
  assert.equal(shouldShowDebrisCloud([]), false);
});

test('latLonToSceneNormal produces unit vectors and equator/pole alignment', () => {
  const northPole = latLonToSceneNormal(90, 0);
  assert.ok(Math.abs(northPole.y - 1) < 1e-6);
  assert.ok(Math.abs(Math.hypot(northPole.x, northPole.y, northPole.z) - 1) < 1e-6);

  const shar = latLonToSceneNormal(ISRO_RADAR_SITES[0].lat, ISRO_RADAR_SITES[0].lon);
  assert.ok(Math.abs(Math.hypot(shar.x, shar.y, shar.z) - 1) < 1e-6);
  assert.ok(shar.y > 0); // Northern hemisphere
});

test('computeIndiaCameraPosition preserves orbital radius under Earth rotation', () => {
  const pos0 = computeIndiaCameraPosition(0, 27.5);
  const posRot = computeIndiaCameraPosition(Math.PI / 3, 27.5);
  assert.ok(Math.abs(Math.hypot(pos0.x, pos0.y, pos0.z) - 27.5) < 1e-6);
  assert.ok(Math.abs(Math.hypot(posRot.x, posRot.y, posRot.z) - 27.5) < 1e-6);
  assert.equal(pos0.y, posRot.y);
});

test('computeSolarCameraPosition aligns along Sun vector', () => {
  const sunNorm = { x: 0.8, y: -0.2, z: 0.5 };
  const pos = computeSolarCameraPosition(sunNorm, 36);
  assert.ok(Math.abs(pos.x - 0.8 * 36) < 1e-6);
  assert.ok(Math.abs(pos.z - 0.5 * 36) < 1e-6);
  assert.ok(pos.y > -0.2 * 36); // Slight elevation offset for nice viewing
});

test('summarizeGlobeObjects aggregates categories and regimes accurately', () => {
  const sample = [
    { category: 'SATELLITE', regime: 'LEO' },
    { category: 'SATELLITE', regime: 'GEO' },
    { category: 'DEBRIS', regime: 'LEO' },
    { category: 'ROCKET_BODY', regime: 'MEO' },
  ] as OrbitalObject[];

  const summary = summarizeGlobeObjects(sample);
  assert.deepEqual(summary, {
    total: 4,
    satellites: 2,
    debris: 1,
    rocketBodies: 1,
    leo: 2,
    meo: 1,
    geo: 1,
  });
});
