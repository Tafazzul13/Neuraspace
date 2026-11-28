import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAltitudeShellStats,
  computeFosterCollisionProbability,
  computeOrbitalPeriodMin,
  computeOrbitalVelocityKmS,
  eciToGeodetic,
  evaluateMitigationBurn,
  formatIndianStandardTime,
  inferCategoryFromName,
  parseCelesTrakGpJson,
  parseTleDataset,
  propagateEciState,
  propagateKeplerianPosition,
  propagateObjectAtTimestamp,
  runTimeWindowScreening,
  screenOrbitalConjunctions,
} from './orbitalMath';
import type { OrbitalObject } from '../types/orbital';

const SAMPLE_STATION: OrbitalObject = {
  id: 1,
  noradId: '25544',
  intlDesignator: '1998-067A',
  name: 'BHARATIYA ANTARIKSH STATION',
  category: 'SATELLITE',
  regime: 'LEO',
  operatorName: 'ISRO HSFC',
  altitudeKm: 420,
  semiMajorAxisKm: 6791,
  inclinationDeg: 51.64,
  eccentricity: 0.0007,
  raanDeg: 42,
  argPerigeeDeg: 118,
  meanAnomalyDeg: 25,
  velocityKmS: 7.661,
  periodMin: 92.9,
  rcsM2: 402,
  massKg: 420000,
  hardBodyRadiusM: 38,
  propellantKg: 1840,
  maneuverable: true,
  status: 'ACTIVE',
  epochUtc: '2026-11-12T20:45:00Z',
  provider: 'NeuraSpace Synthetic Seed',
  provenance: 'DEMO',
  lastUpdated: '2026-11-12T20:45:00Z',
  elementVersionsCount: 1,
};

test('LEO orbital velocity and period follow Keplerian mechanics', () => {
  const vStation = computeOrbitalVelocityKmS(420);
  const pStation = computeOrbitalPeriodMin(420);
  assert.ok(vStation > 7.6 && vStation < 7.72, `Expected 420 km speed ~7.66 km/s, got ${vStation}`);
  assert.ok(pStation > 92.0 && pStation < 93.8, `Expected 420 km period ~92.9 min, got ${pStation}`);
});

test('Foster 2D collision probability increases as miss distance shrinks', () => {
  const far = computeFosterCollisionProbability({
    missDistanceM: 450,
    combinedRadiusM: 8,
    sigmaXM: 85,
    sigmaYM: 48,
  });
  const close = computeFosterCollisionProbability({
    missDistanceM: 45,
    combinedRadiusM: 8,
    sigmaXM: 85,
    sigmaYM: 48,
  });
  assert.ok(close.pc > far.pc * 10);
  assert.equal(close.riskLevel, 'CRITICAL');
});

test('Mitigation burn increases miss distance, lowers Pc, and tracks simulated delta-altitude', () => {
  const res = evaluateMitigationBurn({
    currentMissDistanceM: 62,
    currentRelativeVelocityKmS: 14.2,
    combinedRadiusM: 7.8,
    sigmaXM: 85,
    sigmaYM: 48,
    deltaVMps: 0.45,
    burnDirection: 'PROGRADE',
    leadTimeHours: 6,
    spacecraftMassKg: 1130,
  });
  assert.ok(res.projectedMissDistanceM > 62);
  assert.ok((res.projectedPc ?? 1) < (res.previousPc ?? 0));
  assert.ok(res.fuelConsumedKg > 0 && res.fuelConsumedKg < 1);
  assert.ok(res.deltaAltitudeKm > 0);
});

test('ECI propagation and geodetic conversion produce valid Earth coordinates', () => {
  const eci = propagateEciState(SAMPLE_STATION, 600);
  const geo = eciToGeodetic(eci.eciKm, Date.parse('2026-11-12T20:55:00Z'));
  assert.ok(geo.latitudeDeg >= -52 && geo.latitudeDeg <= 52);
  assert.ok(geo.longitudeDeg >= -180 && geo.longitudeDeg <= 180);
  assert.ok(geo.altitudeKm > 400 && geo.altitudeKm < 440);

  const prop = propagateObjectAtTimestamp(SAMPLE_STATION, '2026-11-12T21:00:00Z');
  assert.equal(prop.provenance, 'PROPAGATED');
  assert.ok(prop.speedKmS > 7.5 && prop.speedKmS < 7.8);

  const p0 = propagateKeplerianPosition(SAMPLE_STATION, 0, 10);
  const r0 = Math.hypot(p0.x, p0.y, p0.z);
  assert.ok(r0 > 10.5 && r0 < 14);
});

test('TLE and CelesTrak GP JSON parsers validate and classify debris vs satellites', () => {
  const sampleTle = `BHARATIYA ANTARIKSH STATION
1 25544U 98067A   26316.50000000  .00016717  00000-0  10270-3 0  9005
2 25544  51.6416  42.0000 0007000 118.0000  25.0000 15.49815350481021
MICROSAT-R DEB #074
1 49863U 82092A   26316.50000000  .00024000  00000-0  15000-3 0  9991
2 49863  82.5600  43.0000 0042000 116.0000  28.0000 15.48000000123456`;

  const parsedTle = parseTleDataset(sampleTle);
  assert.equal(parsedTle.errors.length, 0);
  assert.equal(parsedTle.records.length, 2);
  assert.equal(parsedTle.records[0].category, 'SATELLITE');
  assert.equal(parsedTle.records[1].category, 'DEBRIS');

  const parsedJson = parseCelesTrakGpJson([
    {
      OBJECT_NAME: 'PSLV-C37 R/B (PS4)',
      OBJECT_ID: '2020-011B',
      NORAD_CAT_ID: 45123,
      EPOCH: '2026-11-12T18:00:00',
      MEAN_MOTION: 14.9,
      ECCENTRICITY: 0.0021,
      INCLINATION: 97.6,
      RA_OF_ASC_NODE: 120.1,
      ARG_OF_PERICENTER: 40.5,
      MEAN_ANOMALY: 180.0,
    },
  ]);
  assert.equal(parsedJson.records.length, 1);
  assert.equal(parsedJson.records[0].category, 'ROCKET_BODY');
});

test('Time-windowed screening detects close approach minima and shell statistics', () => {
  const rogueDebris: OrbitalObject = {
    ...SAMPLE_STATION,
    id: 99,
    noradId: '94752',
    name: 'PSLV-DEB #475',
    category: 'DEBRIS',
    altitudeKm: 420.1,
    inclinationDeg: 52.1,
    raanDeg: 42.02,
    argPerigeeDeg: 118,
    meanAnomalyDeg: 25.05,
    maneuverable: false,
    propellantKg: 0,
    status: 'TUMBLING',
  };

  const coOrbital = screenOrbitalConjunctions([SAMPLE_STATION, rogueDebris], [], 99);
  assert.equal(coOrbital.length, 1);

  const windowed = runTimeWindowScreening(
    [SAMPLE_STATION, rogueDebris],
    [],
    {
      startTimeUtc: '2026-11-12T20:45:00Z',
      endTimeUtc: '2026-11-12T22:45:00Z',
      stepSeconds: 60,
      thresholdKm: 25,
      categories: ['SATELLITE', 'DEBRIS'],
      dataMode: 'DEMO',
    },
    1,
  );
  assert.equal(windowed.discovered.length, 1);
  assert.ok(windowed.discovered[0].missDistanceM < 25000);
  assert.ok(windowed.discovered[0].screeningScore > 0);

  const stats = computeAltitudeShellStats([SAMPLE_STATION, rogueDebris]);
  assert.equal(stats[0].satellites, 1);
  assert.equal(stats[0].debris, 1);
});

test('runTimeWindowScreening prevents symmetric satellite pairs and avoids CDM code collisions across runs', () => {
  const satB: OrbitalObject = {
    ...SAMPLE_STATION,
    id: 2,
    noradId: '48274',
    name: 'GAGANYAAN-H1 ORBITAL',
    altitudeKm: 420.1,
    inclinationDeg: 51.66,
    raanDeg: 42.02,
    meanAnomalyDeg: 25.04,
  };
  const debC: OrbitalObject = {
    ...SAMPLE_STATION,
    id: 3,
    noradId: '49863',
    name: 'MICROSAT-R DEB #074',
    category: 'DEBRIS',
    altitudeKm: 420.2,
    inclinationDeg: 51.9,
    raanDeg: 42.03,
    meanAnomalyDeg: 25.06,
    maneuverable: false,
    propellantKg: 0,
    status: 'TUMBLING',
  };

  const run1 = runTimeWindowScreening(
    [SAMPLE_STATION, satB],
    [],
    {
      startTimeUtc: '2026-11-12T20:45:00Z',
      endTimeUtc: '2026-11-12T22:45:00Z',
      stepSeconds: 60,
      thresholdKm: 25,
      categories: ['SATELLITE'],
      dataMode: 'DEMO',
    },
    1,
  );
  assert.equal(run1.discovered.length, 1);
  const firstCdm = run1.discovered[0].cdmCode;

  // Simulate non-contiguous existingConjunctions (e.g., an earlier CDM deleted, leaving CDM-2026-9005)
  const existingWithGap = [
    {
      ...run1.discovered[0],
      id: 10,
      cdmCode: 'CDM-2026-9005',
    },
  ];
  const run2 = runTimeWindowScreening(
    [SAMPLE_STATION, satB, debC],
    existingWithGap,
    {
      startTimeUtc: '2026-11-12T20:45:00Z',
      endTimeUtc: '2026-11-12T22:45:00Z',
      stepSeconds: 60,
      thresholdKm: 25,
      categories: ['SATELLITE', 'DEBRIS'],
      dataMode: 'DEMO',
    },
    2,
  );

  const cdms = new Set([firstCdm, existingWithGap[0].cdmCode, ...run2.discovered.map((c) => c.cdmCode)]);
  assert.equal(run2.discovered.length, 2);
  assert.equal(cdms.size, 4);
});

test('runTimeWindowScreening covers full 24-hour window even when stepSeconds is 60', () => {
  // Position debris so its closest approach happens near hour 18 after window start
  const startIso = '2026-11-12T20:45:00Z';
  const satAtStart: OrbitalObject = {
    ...SAMPLE_STATION,
    id: 101,
    noradId: '99101',
    meanAnomalyDeg: 10,
  };
  const debDelayed: OrbitalObject = {
    ...SAMPLE_STATION,
    id: 102,
    noradId: '99102',
    name: 'PSLV-C54 DEB #991',
    category: 'DEBRIS',
    altitudeKm: 428, // slightly slower mean motion so station catches the 7 deg lead near ~17.5h
    meanAnomalyDeg: 17,
    maneuverable: false,
    propellantKg: 0,
    status: 'TUMBLING',
  };

  const fullDay = runTimeWindowScreening(
    [satAtStart, debDelayed],
    [],
    {
      startTimeUtc: startIso,
      endTimeUtc: '2026-11-13T20:45:00Z',
      stepSeconds: 60,
      thresholdKm: 120,
      categories: ['SATELLITE', 'DEBRIS'],
      dataMode: 'DEMO',
    },
    3,
  );
  assert.equal(fullDay.discovered.length, 1);
  assert.ok(fullDay.discovered[0].timeToTcaHours > 6, `Expected TCA after 6h, got ${fullDay.discovered[0].timeToTcaHours}h`);
});

test('formatIndianStandardTime converts UTC timestamps to UTC+05:30 including midnight rollover', () => {
  assert.equal(
    formatIndianStandardTime('2026-11-15T12:00:00Z', true),
    '2026-11-15 17:30:00 IST (+05:30)',
  );
  assert.equal(
    formatIndianStandardTime('2026-11-15T20:00:00Z', false),
    '2026-11-16 01:30:00 IST',
  );
});

test('inferCategoryFromName classifies Indian launch vehicles as ROCKET_BODY', () => {
  assert.equal(inferCategoryFromName('PSLV-C37 R/B (PS4)'), 'ROCKET_BODY');
  assert.equal(inferCategoryFromName('LVM3-M3 R/B (C25)'), 'ROCKET_BODY');
  assert.equal(inferCategoryFromName('SSLV-D2 R/B (VTM)'), 'ROCKET_BODY');
  assert.equal(inferCategoryFromName('GSLV-MKII STAGE'), 'ROCKET_BODY');
  assert.equal(inferCategoryFromName('PSLV-C16 DEB #419'), 'DEBRIS');
  assert.equal(inferCategoryFromName('CARTOSAT-2F'), 'SATELLITE');
});
