import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {
  buildScreeningParams,
  callJavaManeuverCheck,
  callJavaPolymorphismDemo,
  callJavaPropagate,
  callJavaScreen,
  probeJavaHealth,
} from './javaClient.ts';
import { fetchCelesTrakGroup } from './ingestionService.ts';
import type { OrbitalObject, SystemConfig } from '../src/types/orbital.ts';

const SAMPLE_SAT: OrbitalObject = {
  id: 5,
  noradId: '40697',
  intlDesignator: '2015-028A',
  name: 'CARTOSAT-2F',
  category: 'SATELLITE',
  regime: 'LEO',
  operatorName: 'ISRO / NRSC',
  altitudeKm: 786,
  semiMajorAxisKm: 7157,
  inclinationDeg: 98.56,
  eccentricity: 0.0001,
  raanDeg: 240,
  argPerigeeDeg: 95,
  meanAnomalyDeg: 310,
  velocityKmS: 7.46,
  periodMin: 100.6,
  rcsM2: 12.1,
  massKg: 1130,
  hardBodyRadiusM: 5.4,
  propellantKg: 88.5,
  maneuverable: true,
  status: 'ACTIVE',
  epochUtc: '2026-11-12T20:45:00Z',
  provider: 'ISRO',
  provenance: 'SOURCE',
  lastUpdated: '2026-11-12T20:45:00Z',
  elementVersionsCount: 1,
};

const SAMPLE_DEB: OrbitalObject = {
  ...SAMPLE_SAT,
  id: 9,
  noradId: '40258',
  name: 'PSLV-C16 DEB #419',
  category: 'DEBRIS',
  altitudeKm: 787,
  inclinationDeg: 74.03,
  maneuverable: false,
  propellantKg: 0,
  status: 'TUMBLING',
};

const DEFAULT_CFG: SystemConfig = {
  schedulerEnabled: false,
  syncIntervalMinutes: 360,
  activeCelesTrakGroup: 'stations',
  defaultThresholdKm: 25,
  defaultStepSeconds: 120,
  defaultWindowHours: 24,
  criticalDistanceM: 200,
  highDistanceM: 600,
  moderateDistanceM: 2000,
  lowDistanceM: 8000,
};

test('MySQL adapter column references match database/mysql_schema.sql', () => {
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), 'database/mysql_schema.sql'),
    'utf-8',
  );
  const adapterTs = fs.readFileSync(
    path.resolve(process.cwd(), 'server/mysqlAdapter.ts'),
    'utf-8',
  );

  // Guard against regressions where TS code queries non-existent columns on 3NF tables
  const forbiddenLegacyColumns = [
    'triggered_by_user_id',
    'conjunction_candidates.primary_name',
    'conjunction_candidates.secondary_name',
    'maneuver_scenarios.cdm_code',
    'maneuver_scenarios.target_name',
    'alerts.cdm_code',
  ];
  for (const bad of forbiddenLegacyColumns) {
    assert.equal(
      adapterTs.includes(bad),
      false,
      `mysqlAdapter.ts must not reference non-existent column ${bad}`,
    );
  }

  // Every required 3NF table must exist in mysql_schema.sql and be queried by mysqlAdapter.ts
  const requiredTables = [
    'orbital_objects',
    'orbital_elements',
    'ingestion_runs',
    'screening_runs',
    'screening_parameters',
    'conjunction_candidates',
    'maneuver_scenarios',
    'maneuver_results',
    'alerts',
    'alert_acknowledgements',
    'reports',
    'audit_logs',
  ];
  for (const tbl of requiredTables) {
    assert.ok(schemaSql.includes(`CREATE TABLE ${tbl}`), `Missing table ${tbl} in mysql_schema.sql`);
    assert.ok(adapterTs.includes(tbl), `Missing persistence/load coverage for ${tbl} in mysqlAdapter.ts`);
  }
});

test('Java Spring Boot HTTP wire contract integration (health, polymorphism, propagate, screen, maneuver)', async () => {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf-8');
      const parsed = bodyStr ? JSON.parse(bodyStr) : null;
      res.setHeader('Content-Type', 'application/json');

      if (req.url === '/api/java/health') {
        res.end(
          JSON.stringify({
            status: 'UP',
            runtime: 'Java 21 + Spring Boot 3.3',
            orekitVersion: '12.1.2',
            propagator: 'OrekitKeplerPropagator',
          }),
        );
        return;
      }

      if (req.url === '/api/java/polymorphism-demo') {
        res.end(
          JSON.stringify([
            {
              runtimeClass: 'Satellite',
              category: 'SATELLITE',
              noradId: '40697',
              name: 'CARTOSAT-2F',
              baseRcsM2: 12.1,
              effectiveCrossSectionM2: 13.915,
              riskWeightMultiplier: 1.0,
              maneuverable: true,
            },
            {
              runtimeClass: 'DebrisObject',
              category: 'DEBRIS',
              noradId: '40258',
              name: 'PSLV-C16 DEB #419',
              baseRcsM2: 0.42,
              effectiveCrossSectionM2: 0.588,
              riskWeightMultiplier: 1.35,
              maneuverable: false,
            },
          ]),
        );
        return;
      }

      if (req.url === '/api/java/propagate') {
        assert.equal(parsed.object.noradId, '40697');
        const state = {
          noradId: '40697',
          timestampUtc: parsed.targetTimeUtc,
          positionKm: { xKm: 4120.5, yKm: 5210.2, zKm: 2450.1 },
          velocityKmS: { vxKmS: -4.2, vyKmS: 5.1, vzKmS: 3.6 },
          latitudeDeg: 21.5,
          longitudeDeg: 51.7,
          altitudeKm: 786.0,
          provenance: 'PROPAGATED',
        };
        res.end(JSON.stringify({ state, trajectory: [state] }));
        return;
      }

      if (req.url === '/api/java/screen') {
        assert.equal(parsed.population.length, 2);
        res.end(
          JSON.stringify({
            runCode: 'SCR-JAVA-9001',
            computedAtUtc: '2026-11-12T21:00:00Z',
            objectsEvaluated: 2,
            thresholdKm: parsed.thresholdKm,
            stepSeconds: parsed.stepSeconds,
            engineVersion: 'NeuraSpace-Java21-OrekitEngine v2.0',
            provenance: 'COMPUTED',
            candidates: [
              {
                cdmCode: 'CDM-JAVA-9001-001',
                primaryNoradId: '40697',
                primaryName: 'CARTOSAT-2F',
                secondaryNoradId: '40258',
                secondaryName: 'PSLV-C16 DEB #419',
                tcaUtc: '2026-11-13T04:10:00Z',
                missDistanceM: 4500.0,
                relativeVelocityKmS: 14.1,
                relativePositionKm: { xKm: 2.1, yKm: 3.2, zKm: -2.4 },
                screeningScore: 68.5,
                riskLevel: 'LOW',
                provenance: 'COMPUTED',
              },
              {
                // Symmetric duplicate candidate that should be filtered out
                cdmCode: 'CDM-JAVA-9001-002',
                primaryNoradId: '40258',
                primaryName: 'PSLV-C16 DEB #419',
                secondaryNoradId: '40697',
                secondaryName: 'CARTOSAT-2F',
                tcaUtc: '2026-11-13T04:10:00Z',
                missDistanceM: 4500.0,
                relativeVelocityKmS: 14.1,
                relativePositionKm: { xKm: -2.1, yKm: -3.2, zKm: 2.4 },
                screeningScore: 68.5,
                riskLevel: 'LOW',
                provenance: 'COMPUTED',
              },
            ],
          }),
        );
        return;
      }

      if (req.url === '/api/java/maneuver') {
        assert.equal(parsed.direction, 'PROGRADE');
        res.end(
          JSON.stringify({
            originalMissM: 145.2,
            newMissM: 912.4,
            originalRelVelKmS: 14.1,
            newRelVelKmS: 14.099,
            deltaAltitudeKm: 0.64,
            fuelConsumedKg: 0.125,
            provenance: 'SIMULATED',
          }),
        );
        return;
      }

      res.statusCode = 404;
      res.end('{}');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const prevJavaUrl = process.env.JAVA_COMPUTE_URL;
  process.env.JAVA_COMPUTE_URL = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await probeJavaHealth();
    assert.equal(health.status, 'UP');
    assert.equal(health.orekitVersion, '12.1.2');

    const poly = await callJavaPolymorphismDemo();
    assert.equal(poly.length, 2);
    assert.equal(poly[0].runtimeClass, 'Satellite');
    assert.equal(poly[1].runtimeClass, 'DebrisObject');

    const prop = await callJavaPropagate(SAMPLE_SAT, '2026-11-12T21:00:00Z', 95, 10);
    assert.equal(prop.state.noradId, '40697');
    assert.equal(prop.state.eciKm.x, 4120.5);
    assert.equal(prop.state.velocityEciKmS.vx, -4.2);
    assert.equal(prop.state.provenance, 'PROPAGATED');

    const params = buildScreeningParams({ thresholdKm: 25, stepSeconds: 120 }, DEFAULT_CFG);
    const screen = await callJavaScreen(
      [SAMPLE_SAT, SAMPLE_DEB],
      params,
      [],
      99,
      500,
      'Faculty Reviewer',
      DEFAULT_CFG,
    );
    assert.equal(screen.run.engineVersion, 'NeuraSpace-Java21-OrekitEngine v2.0');
    assert.equal(screen.newConjunctions.length, 1);
    const cand = screen.newConjunctions[0];
    assert.equal(cand.cdmCode, 'CDM-JAVA-9001-001');
    assert.equal(cand.algorithmVersion, 'NeuraSpace-Java21-OrekitEngine v2.0');
    assert.deepEqual(cand.relativePositionKm, { dx: 2.1, dy: 3.2, dz: -2.4 });
    assert.equal(cand.covarianceAvailable, false);
    assert.equal(cand.collisionProbability, null);
    assert.equal(cand.screeningScore, 68.5);
    // 4500m miss distance with null Pc must classify as LOW (not CRITICAL from screeningScore=68.5)
    assert.equal(cand.riskLevel, 'LOW');

    // Re-run with reverse existing pair skips duplicate conjunction
    const rerunReverse = await callJavaScreen(
      [SAMPLE_SAT, SAMPLE_DEB],
      params,
      [
        {
          ...cand,
          primaryId: SAMPLE_DEB.id,
          primaryNorad: SAMPLE_DEB.noradId,
          primaryName: SAMPLE_DEB.name,
          secondaryId: SAMPLE_SAT.id,
          secondaryNorad: SAMPLE_SAT.noradId,
          secondaryName: SAMPLE_SAT.name,
          cdmCode: 'CDM-EXISTING-001',
        },
      ],
      100,
      501,
      'Faculty Reviewer',
      DEFAULT_CFG,
    );
    assert.equal(rerunReverse.newConjunctions.length, 0);

    // Re-run with unrelated pair sharing same cdmCode disambiguates cdmCode instead of colliding
    const rerunCdmCollision = await callJavaScreen(
      [SAMPLE_SAT, SAMPLE_DEB],
      params,
      [
        {
          ...cand,
          primaryNorad: '99991',
          secondaryNorad: '99992',
          cdmCode: 'CDM-JAVA-9001-001',
        },
      ],
      101,
      502,
      'Faculty Reviewer',
      DEFAULT_CFG,
    );
    assert.equal(rerunCdmCollision.newConjunctions.length, 1);
    assert.notEqual(rerunCdmCollision.newConjunctions[0].cdmCode, 'CDM-JAVA-9001-001');
    assert.ok(rerunCdmCollision.newConjunctions[0].cdmCode.length <= 40);

    const maneuver = await callJavaManeuverCheck(
      SAMPLE_SAT,
      SAMPLE_DEB,
      'PROGRADE',
      0.5,
      6,
      '2026-11-13T04:10:00Z',
    );
    assert.ok(maneuver.newMissM > maneuver.originalMissM);
    assert.equal(maneuver.provenance, 'SIMULATED');
  } finally {
    if (prevJavaUrl === undefined) delete process.env.JAVA_COMPUTE_URL;
    else process.env.JAVA_COMPUTE_URL = prevJavaUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('CelesTrak GP JSON ingestion parses genuine HTTP payload when endpoint responds', async () => {
  const gpPayload = [
    {
      OBJECT_NAME: 'BHARATIYA ANTARIKSH STATION',
      OBJECT_ID: '1998-067A',
      EPOCH: '2026-11-12T18:00:00.000000',
      MEAN_MOTION: 15.4956,
      ECCENTRICITY: 0.00068,
      INCLINATION: 51.6416,
      RA_OF_ASC_NODE: 42.12,
      ARG_OF_PERICENTER: 118.4,
      MEAN_ANOMALY: 25.0,
      NORAD_CAT_ID: 25544,
      BSTAR: 0.00011,
      RCS_SIZE: 'LARGE',
    },
  ];

  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(gpPayload));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const prevBase = process.env.CELESTRAK_BASE_URL;
  process.env.CELESTRAK_BASE_URL = `http://127.0.0.1:${addr.port}/gp.php`;

  try {
    const result = await fetchCelesTrakGroup('stations', 5);
    assert.equal(result.ok, true);
    assert.equal(result.records.length, 1);
    assert.equal(result.records[0].noradId, '25544');
    assert.equal(result.records[0].sourceFormat, 'GP_JSON');
  } finally {
    if (prevBase === undefined) delete process.env.CELESTRAK_BASE_URL;
    else process.env.CELESTRAK_BASE_URL = prevBase;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
