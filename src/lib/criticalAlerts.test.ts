import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectNewCriticalConjunctions,
  getActiveCriticalConjunctions,
  getCriticalConjunctionKey,
} from './criticalAlerts';
import type { ConjunctionEvent } from '../types/orbital';

function makeConjunction(
  overrides: Partial<ConjunctionEvent> = {},
): ConjunctionEvent {
  return {
    id: 1,
    cdmCode: 'CDM-2026-9001',
    screeningRunId: 1,
    primaryId: 6,
    primaryNorad: '44713',
    primaryName: 'EOS-08 (MICROSAT-2)',
    secondaryId: 18,
    secondaryNorad: '51044',
    secondaryName: 'PSLV-C54 DEB #3192',
    secondaryCategory: 'DEBRIS',
    tcaUtc: '2026-11-15T12:00:00.000Z',
    timeToTcaHours: 4.5,
    missDistanceM: 42.5,
    relativeVelocityKmS: 11.8,
    relativePositionKm: { dx: 0.03, dy: 0.02, dz: 0.01 },
    screeningThresholdKm: 25,
    windowStartUtc: '2026-11-15T07:30:00.000Z',
    windowEndUtc: '2026-11-16T07:30:00.000Z',
    primaryEpochUtc: '2026-11-12T20:45:00Z',
    secondaryEpochUtc: '2026-11-12T20:45:00Z',
    computedAtUtc: '2026-11-15T07:30:00.000Z',
    algorithmVersion: 'NeuraSpace-KeplerJ2-Screener v2.1',
    screeningScore: 95.4,
    covarianceAvailable: true,
    combinedRadiusM: 5.8,
    sigmaXM: 92,
    sigmaYM: 54,
    collisionProbability: 2.1e-3,
    riskLevel: 'CRITICAL',
    mitigated: false,
    altitudeKm: 550,
    provenance: 'DEMO',
    ...overrides,
  };
}

test('getActiveCriticalConjunctions excludes mitigated and non-CRITICAL conjunctions', () => {
  const list = [
    makeConjunction({ id: 1, cdmCode: 'CDM-1', riskLevel: 'CRITICAL', mitigated: false }),
    makeConjunction({ id: 2, cdmCode: 'CDM-2', riskLevel: 'CRITICAL', mitigated: true }),
    makeConjunction({ id: 3, cdmCode: 'CDM-3', riskLevel: 'HIGH', mitigated: false }),
    makeConjunction({ id: 4, cdmCode: 'CDM-4', riskLevel: 'MODERATE', mitigated: false }),
  ];

  const active = getActiveCriticalConjunctions(list);
  assert.equal(active.length, 1);
  assert.equal(active[0].cdmCode, 'CDM-1');
});

test('detectNewCriticalConjunctions ignores acknowledged baseline criticals and detects new ones sorted newest first', () => {
  const baseline = makeConjunction({
    id: 1,
    cdmCode: 'CDM-2026-8841',
    computedAtUtc: '2026-11-12T20:50:00Z',
  });
  const olderNew = makeConjunction({
    id: 8,
    cdmCode: 'CDM-2026-9001',
    computedAtUtc: '2026-11-15T08:00:00Z',
    screeningScore: 91.2,
  });
  const newerNew = makeConjunction({
    id: 9,
    cdmCode: 'CDM-2026-9002',
    computedAtUtc: '2026-11-15T08:05:00Z',
    screeningScore: 89.0,
  });

  const acknowledged = new Set<string>([getCriticalConjunctionKey(baseline)]);
  const detected = detectNewCriticalConjunctions(acknowledged, [
    baseline,
    olderNew,
    newerNew,
  ]);

  assert.equal(detected.length, 2);
  assert.equal(detected[0].cdmCode, 'CDM-2026-9002');
  assert.equal(detected[1].cdmCode, 'CDM-2026-9001');
});

test('detectNewCriticalConjunctions clears once acknowledged or mitigated', () => {
  const newCrit = makeConjunction({ id: 10, cdmCode: 'CDM-2026-9010' });
  const acknowledged = new Set<string>();

  assert.equal(detectNewCriticalConjunctions(acknowledged, [newCrit]).length, 1);

  acknowledged.add(getCriticalConjunctionKey(newCrit));
  assert.equal(detectNewCriticalConjunctions(acknowledged, [newCrit]).length, 0);

  const mitigatedCopy = makeConjunction({
    id: 11,
    cdmCode: 'CDM-2026-9011',
    mitigated: true,
  });
  assert.equal(detectNewCriticalConjunctions(new Set(), [mitigatedCopy]).length, 0);
});
