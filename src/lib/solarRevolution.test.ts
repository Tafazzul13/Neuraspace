import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEclipticOrbitPoints,
  computeSolarEphemeris,
  getEclipticCardinalMarkers,
  normalizeDeg360,
  normalizeLon180,
  OBLIQUITY_J2000_DEG,
} from './solarRevolution';
import { latLonToSceneNormal } from './globeMetadata';

test('normalizeDeg360 and normalizeLon180 map angles into standard ranges', () => {
  assert.equal(normalizeDeg360(0), 0);
  assert.equal(normalizeDeg360(360), 0);
  assert.equal(normalizeDeg360(725), 5);
  assert.equal(normalizeDeg360(-30), 330);

  assert.equal(normalizeLon180(0), 0);
  assert.equal(normalizeLon180(180), 180);
  assert.equal(normalizeLon180(-180), -180);
  assert.equal(normalizeLon180(190), -170);
  assert.equal(normalizeLon180(-190), 170);
  assert.equal(normalizeLon180(82.5), 82.5);
});

test('computeSolarEphemeris at Noon IST places subsolar meridian over India with full daylight', () => {
  // 2026-11-17 06:30:00 UTC = 12:00:00 IST
  const noonIstEpochMs = Date.parse('2026-11-17T06:30:00Z');
  const eph = computeSolarEphemeris(noonIstEpochMs);

  assert.equal(Math.round(eph.istHours), 12);
  // Standard Indian meridian is 82.5°E, subsolar point is within EoT (~15 min / ~3.7°) of 82.5°E
  assert.ok(
    Math.abs(eph.subsolarLonDeg - 82.5) < 5.0,
    `subsolarLonDeg ${eph.subsolarLonDeg} should be within 5° of 82.5°E`,
  );
  // Mid-November solar declination is ~ -19°
  assert.ok(
    eph.declinationDeg < -15 && eph.declinationDeg > -23.5,
    `declinationDeg ${eph.declinationDeg} should be winter south`,
  );
  // In central India (20.5°N), noon sun elevation is ~ 90 - (20.5 - (-19)) = 50.5°
  assert.ok(eph.indiaSolarElevationDeg > 40);
  assert.equal(eph.indiaDayNightPhase, 'DAY');
  assert.match(eph.indiaDayNightLabel, /Full Day|High Sun/);
});

test('computeSolarEphemeris at Midnight IST places India in deep night with city lights', () => {
  // 2026-11-17 18:30:00 UTC = 00:00:00 IST
  const midnightIstEpochMs = Date.parse('2026-11-17T18:30:00Z');
  const eph = computeSolarEphemeris(midnightIstEpochMs);

  assert.equal(Math.round(eph.istHours), 0);
  // Subsolar point is opposite (~ -97.5°W)
  assert.ok(
    Math.abs(eph.subsolarLonDeg - -97.5) < 6.0,
    `subsolarLonDeg ${eph.subsolarLonDeg} should be near -97.5°`,
  );
  assert.ok(eph.indiaSolarElevationDeg < -50);
  assert.equal(eph.indiaDayNightPhase, 'NIGHT');
  assert.match(eph.indiaDayNightLabel, /Night \(City Lights On\)/);
});

test('computeSolarEphemeris tracks seasonal revolution: Equinoxes and Solstices', () => {
  // Spring Equinox ~March 21: Dec near 0°, lambda near 0°
  const springEpochMs = Date.parse('2026-03-21T06:30:00Z');
  const spring = computeSolarEphemeris(springEpochMs);
  assert.ok(Math.abs(spring.declinationDeg) < 2.5);
  assert.equal(spring.seasonName, 'SPRING');

  // Summer Solstice ~June 21: Dec near +23.44°, lambda near 90°
  const summerEpochMs = Date.parse('2026-06-21T06:30:00Z');
  const summer = computeSolarEphemeris(summerEpochMs);
  assert.ok(
    summer.declinationDeg > 22.0 && summer.declinationDeg <= OBLIQUITY_J2000_DEG + 0.1,
  );
  assert.ok(Math.abs(summer.eclipticLongitudeDeg - 90) < 3.0);
  assert.equal(summer.seasonName, 'SUMMER');

  // Autumn Equinox ~September 23: Dec near 0°, lambda near 180°
  const autumnEpochMs = Date.parse('2026-09-23T06:30:00Z');
  const autumn = computeSolarEphemeris(autumnEpochMs);
  assert.ok(Math.abs(autumn.declinationDeg) < 2.5);
  assert.equal(autumn.seasonName, 'AUTUMN');

  // Winter Solstice ~December 21: Dec near -23.44°, lambda near 270°
  const winterEpochMs = Date.parse('2026-12-21T06:30:00Z');
  const winter = computeSolarEphemeris(winterEpochMs);
  assert.ok(
    winter.declinationDeg < -22.0 && winter.declinationDeg >= -OBLIQUITY_J2000_DEG - 0.1,
  );
  assert.ok(Math.abs(winter.eclipticLongitudeDeg - 270) < 3.0);
  assert.equal(winter.seasonName, 'WINTER');
});

test('Earth rotation angle strictly matches Subsolar Normal to Sun Direction vector in 3D', () => {
  // Check mathematical alignment across 8 different timestamps throughout a full day
  const baseEpochMs = Date.parse('2026-11-17T00:00:00Z');
  for (let hour = 0; hour < 24; hour += 3) {
    const epochMs = baseEpochMs + hour * 3600 * 1000;
    const eph = computeSolarEphemeris(epochMs);

    // Compute local subsolar normal on Earth geometry
    const localNorm = latLonToSceneNormal(eph.subsolarLatDeg, eph.subsolarLonDeg);

    // Rotate around +Y by earthRotationYRad
    const cosY = Math.cos(eph.earthRotationYRad);
    const sinY = Math.sin(eph.earthRotationYRad);
    const worldX = localNorm.x * cosY + localNorm.z * sinY;
    const worldY = localNorm.y;
    const worldZ = -localNorm.x * sinY + localNorm.z * cosY;

    // Dot product with 3D sunDirectionNorm
    const dot =
      worldX * eph.sunDirectionNorm.x +
      worldY * eph.sunDirectionNorm.y +
      worldZ * eph.sunDirectionNorm.z;

    assert.ok(
      Math.abs(dot - 1.0) < 1e-4,
      `Hour ${hour}: dot product ${dot} must be within 1e-4 of 1.0 (subsolar point must point to Sun)`,
    );
  }
});

test('computeEclipticOrbitPoints and cardinal markers trace tilted revolution plane', () => {
  const radius = 65;
  const segments = 64;
  const pts = computeEclipticOrbitPoints(radius, segments);

  assert.equal(pts.length, (segments + 1) * 3);

  // Check that every point lies on the sphere of given radius
  for (let i = 0; i <= segments; i++) {
    const x = pts[i * 3 + 0];
    const y = pts[i * 3 + 1];
    const z = pts[i * 3 + 2];
    const dist = Math.hypot(x, y, z);
    assert.ok(Math.abs(dist - radius) < 1e-3);
  }

  const markers = getEclipticCardinalMarkers(radius);
  assert.equal(markers.length, 4);

  const vernal = markers.find((m) => m.key === 'VERNAL_EQUINOX')!;
  assert.equal(vernal.lambdaDeg, 0);
  assert.ok(Math.abs(vernal.position.y) < 1e-4); // On equator
  assert.ok(Math.abs(vernal.position.x - radius) < 1e-4);

  const summer = markers.find((m) => m.key === 'SUMMER_SOLSTICE')!;
  assert.equal(summer.lambdaDeg, 90);
  // Y reaches maximum positive elevation: r * sin(23.44°)
  const expectedY = radius * Math.sin((OBLIQUITY_J2000_DEG * Math.PI) / 180);
  assert.ok(Math.abs(summer.position.y - expectedY) < 1e-3);
});
