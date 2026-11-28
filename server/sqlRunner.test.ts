import test from 'node:test';
import assert from 'node:assert/strict';
import { orbitalStore } from './orbitalStore.ts';
import { executeSqlQuery } from './sqlRunner.ts';

test('SHOW TABLES lists all 22 normalized MySQL tables', () => {
  const res = executeSqlQuery('SHOW TABLES', orbitalStore.getState());
  assert.equal(res.error, undefined);
  assert.equal(res.rowCount, 22);
});

test('SELECT with WHERE and ORDER BY filters and sorts conjunction_candidates', () => {
  const res = executeSqlQuery(
    "SELECT cdm_code, miss_distance_m, screening_score, risk_level FROM conjunction_candidates WHERE risk_level IN ('CRITICAL', 'HIGH') ORDER BY miss_distance_m ASC",
    orbitalStore.getState(),
  );
  assert.equal(res.error, undefined);
  assert.ok(res.rowCount >= 2);
  assert.ok(Number(res.rows[0].miss_distance_m) <= Number(res.rows[1].miss_distance_m));
});

test('INNER JOIN between orbital_objects and orbital_elements returns versioned telemetry', () => {
  const res = executeSqlQuery(
    'SELECT o.norad_id, o.object_name, o.provenance, e.altitude_km, e.inclination_deg FROM orbital_objects o INNER JOIN orbital_elements e ON o.id = e.object_id WHERE e.altitude_km > 700 LIMIT 5',
    orbitalStore.getState(),
  );
  assert.equal(res.error, undefined);
  assert.ok(res.rowCount > 0 && res.rowCount <= 5);
  assert.ok(Number(res.rows[0].altitude_km) > 700);
});

test('LEFT JOIN preserves unmatched left rows with NULL right columns', () => {
  const res = executeSqlQuery(
    'SELECT c.cdm_code, m.burn_direction FROM conjunction_candidates c LEFT JOIN maneuver_scenarios m ON c.id = m.conjunction_id ORDER BY c.id ASC',
    orbitalStore.getState(),
  );
  assert.equal(res.error, undefined);
  assert.equal(res.rowCount, orbitalStore.getState().conjunctionEvents.length);
  assert.ok(res.rows.some((r) => r.burn_direction === null));
});

test('Seeded catalog includes expanded Indian satellites, space stations, and uniform 4-quadrant RAAN coverage', () => {
  const objects = orbitalStore.getState().orbitalObjects;
  assert.ok(objects.length >= 50, `Expected >= 50 catalog objects, got ${objects.length}`);

  const stations = objects.filter((o) => /BHARATIYA|BAS-|GAGANYAAN|TESTBED STATION/i.test(o.name));
  assert.ok(stations.length >= 6, `Expected >= 6 Indian space station/crew modules, got ${stations.length}`);

  const regimes = new Set(objects.map((o) => o.regime));
  assert.deepEqual([...regimes].sort(), ['GEO', 'LEO', 'MEO']);

  // Verify satellites span all four 90-degree RAAN quadrants uniformly
  const quads = [0, 0, 0, 0];
  for (const obj of objects) {
    const q = Math.min(3, Math.floor((((obj.raanDeg % 360) + 360) % 360) / 90));
    quads[q]++;
  }
  for (let q = 0; q < 4; q++) {
    assert.ok(quads[q] >= 10, `Expected >= 10 objects in RAAN quadrant ${q}, got ${quads[q]}`);
  }

  const users = orbitalStore.getState().users;
  assert.equal(users.find((u) => u.role === 'System Administrator')?.fullName, 'Mohammed Tafazzul');
  assert.equal(users.find((u) => u.role === 'Flight Dynamics Engineer')?.fullName, 'Ganesh');
  assert.equal(users.find((u) => u.role === 'Mission Commander')?.fullName, 'Manish');
  assert.equal(users.find((u) => u.role === 'Conjunction Analyst')?.fullName, 'Rajendar');
});
