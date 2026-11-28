import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  attachAuthUser,
  requireAuth,
  requireRole,
  signAuthToken,
  type AuthedRequest,
} from './server/auth.ts';
import {
  BUILTIN_HISTORICAL_TLE_SAMPLE,
  CELESTRAK_GROUPS,
  fetchCelesTrakGroup,
  fetchSpaceTrackGp,
  parseSubmittedOrbitalPayload,
} from './server/ingestionService.ts';
import {
  buildScreeningParams,
  callJavaManeuverCheck,
  callJavaPolymorphismDemo,
  callJavaPropagate,
  callJavaScreen,
  probeJavaHealth,
} from './server/javaClient.ts';
import { ensureLocalJavaService } from './server/javaLauncher.ts';
import {
  deleteObjectFromMySql,
  executeLiveMySqlQuery,
  loadLiveSnapshotFromMySql,
  persistAlertActionToMySql,
  persistAuditLogToMySql,
  persistIngestionRunToMySql,
  persistManeuverToMySql,
  persistObjectsToMySql,
  persistReportToMySql,
  persistScreeningToMySql,
  probeMySqlHealth,
} from './server/mysqlAdapter.ts';
import { orbitalStore } from './server/orbitalStore.ts';
import { getLiveInfraSummary, getOperatingMode } from './server/runtimeMode.ts';
import { executeSqlQuery } from './server/sqlRunner.ts';
import { generateTrajectorySamples, propagateObjectAtTimestamp } from './src/lib/orbitalMath.ts';
import type {
  BurnDirection,
  DataMode,
  JavaSourceFile,
  ObjectCategory,
  OperatorRole,
  ReportRecord,
} from './src/types/orbital.ts';

process.env.NEURASPACE_MODE = 'DEMO';
const PORT = Number(process.env.PORT || 3000);

function loadJavaSources(): JavaSourceFile[] {
  const javaRoot = path.resolve(process.cwd(), 'java/src/main/java/com/neuraspace');
  const testRoot = path.resolve(process.cwd(), 'java/src/test/java/com/neuraspace');

  const specs: (Omit<JavaSourceFile, 'code'> & { fullPath: string })[] = [
    {
      filename: 'OrbitalObject.java',
      packagePath: 'com.neuraspace.domain',
      className: 'OrbitalObject',
      oopConcept: 'Abstraction & Encapsulation',
      summary: 'Abstract base class encapsulating NORAD telemetry and Keplerian speed/period invariants.',
      fullPath: path.join(javaRoot, 'domain/OrbitalObject.java'),
    },
    {
      filename: 'Satellite.java',
      packagePath: 'com.neuraspace.domain',
      className: 'Satellite',
      oopConcept: 'Inheritance & Overriding',
      summary: 'Maneuverable spacecraft subclass implementing Tsiolkovsky propellant budgeting.',
      fullPath: path.join(javaRoot, 'domain/Satellite.java'),
    },
    {
      filename: 'DebrisObject.java',
      packagePath: 'com.neuraspace.domain',
      className: 'DebrisObject',
      oopConcept: 'Polymorphism & Tumbling Model',
      summary: 'Uncontrolled debris or derelict rocket body modeling tumble-rate RCS and risk weight.',
      fullPath: path.join(javaRoot, 'domain/DebrisObject.java'),
    },
    {
      filename: 'OrbitalElements.java',
      packagePath: 'com.neuraspace.domain',
      className: 'OrbitalElements',
      oopConcept: 'Immutable Value Object',
      summary: 'Validated Keplerian/OMM orbital elements with epoch and provenance tracking.',
      fullPath: path.join(javaRoot, 'domain/OrbitalElements.java'),
    },
    {
      filename: 'OrbitalState.java',
      packagePath: 'com.neuraspace.domain',
      className: 'OrbitalState',
      oopConcept: 'Java 21 Record (ECI & Geodetic)',
      summary: 'Immutable propagated state holding ECI PositionVector, VelocityVector, and Lat/Lon/Alt.',
      fullPath: path.join(javaRoot, 'domain/OrbitalState.java'),
    },
    {
      filename: 'OrbitPropagator.java',
      packagePath: 'com.neuraspace.service',
      className: 'OrbitPropagator',
      oopConcept: 'Service Interface',
      summary: 'Propagation contract decoupling orbital mechanics algorithms from screening services.',
      fullPath: path.join(javaRoot, 'service/OrbitPropagator.java'),
    },
    {
      filename: 'OrekitKeplerPropagator.java',
      packagePath: 'com.neuraspace.service',
      className: 'OrekitKeplerPropagator',
      oopConcept: 'Spring Service & J2 Mechanics',
      summary: 'Orekit-compatible Keplerian + J2 secular propagator with GMST geodetic conversion.',
      fullPath: path.join(javaRoot, 'service/OrekitKeplerPropagator.java'),
    },
    {
      filename: 'ScreeningEngine.java',
      packagePath: 'com.neuraspace.service',
      className: 'ScreeningEngine',
      oopConcept: 'Dependency Injection & Screening',
      summary: 'Time-windowed proximity screener evaluating local separation minima and TCA.',
      fullPath: path.join(javaRoot, 'service/ScreeningEngine.java'),
    },
    {
      filename: 'ManeuverEvaluator.java',
      packagePath: 'com.neuraspace.service',
      className: 'ManeuverEvaluator',
      oopConcept: 'Simulated Burn Re-Propagation',
      summary: 'Evaluates hypothetical avoidance maneuvers and compares before/after TCA miss distances.',
      fullPath: path.join(javaRoot, 'service/ManeuverEvaluator.java'),
    },
    {
      filename: 'OrbitalComputeController.java',
      packagePath: 'com.neuraspace.api',
      className: 'OrbitalComputeController',
      oopConcept: 'Spring Boot REST Controller',
      summary: 'Exposes /api/java/health, /propagate, /screen, and /maneuver endpoints.',
      fullPath: path.join(javaRoot, 'api/OrbitalComputeController.java'),
    },
    {
      filename: 'ScreeningEngineTest.java',
      packagePath: 'com.neuraspace',
      className: 'ScreeningEngineTest',
      oopConcept: 'JUnit 5 Unit Tests',
      summary: 'Verifies polymorphism, propagation, proximity screening, and simulated maneuver gains.',
      fullPath: path.join(testRoot, 'ScreeningEngineTest.java'),
    },
  ];

  return specs.map(({ fullPath, ...meta }) => {
    let code = '// Source file unavailable';
    try {
      code = fs.readFileSync(fullPath, 'utf-8');
    } catch {
      // Ignore missing read
    }
    return { ...meta, code };
  });
}

// Simple sliding-window API rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (req.path === '/events' || req.path === '/health') {
    next();
    return;
  }
  const ip = req.ip || 'local';
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  bucket.count += 1;
  if (bucket.count > 240) {
    res.status(429).json({ error: 'Rate limit exceeded. Retry shortly.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Security & CORS headers
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use('/api', rateLimiter);
  app.use('/api', attachAuthUser);

  // Health Checks for Node.js, Store/MySQL, Java compute service, and Providers
  app.get('/api/health', async (_req, res) => {
    const mode = getOperatingMode();
    const [mysqlHealth, javaHealth] = await Promise.all([
      probeMySqlHealth(),
      probeJavaHealth(),
    ]);
    const state = orbitalStore.getState();

    const databaseComponent =
      mysqlHealth.status === 'UP'
        ? {
            status: 'UP',
            dialect: 'MySQL 8.0 External Server',
            host: mysqlHealth.host,
            port: mysqlHealth.port,
            database: mysqlHealth.database,
            tablesCount: mysqlHealth.tablesCount,
            detail: mysqlHealth.detail,
          }
        : mode === 'DEMO'
          ? {
              status: 'DEMO_LOCAL',
              dialect: 'Local JSON + 22-Table Relational SQL Runner',
              tablesCount: 22,
              objectsCount: state.orbitalObjects.length,
              elementVersionsCount: state.elementVersions.length,
              detail: 'DEMO mode active: external MySQL not required; using local persisted store & 22-table SQL engine.',
            }
          : {
              status: 'UNAVAILABLE',
              dialect: 'MySQL 8.0 External Server',
              tablesCount: 0,
              detail: `LIVE mode requires MySQL 8.0: ${mysqlHealth.detail}`,
            };

    const javaComponent =
      javaHealth.status === 'UP'
        ? javaHealth
        : mode === 'DEMO'
          ? {
              status: 'DEMO_LOCAL',
              detail: 'DEMO mode active: Java Spring Boot service optional; Node/TS Keplerian+J2 mirror active.',
            }
          : {
              status: 'UNAVAILABLE',
              url: javaHealth.url,
              detail: `LIVE mode requires Java 21 + Orekit service: ${javaHealth.detail}`,
            };

    const overallStatus =
      mode === 'LIVE' && (databaseComponent.status !== 'UP' || javaComponent.status !== 'UP')
        ? 'DEGRADED'
        : 'UP';

    res.json({
      service: 'neuraspace-api',
      operatingMode: mode,
      status: overallStatus,
      timestampUtc: new Date().toISOString(),
      infraConfig: getLiveInfraSummary(),
      components: {
        nodejs: { status: 'UP', version: process.version },
        database: databaseComponent,
        javaCompute: javaComponent,
        providers: state.providers,
      },
    });
  });

  // Authentication & Registration
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ error: 'Operator email/ID and access key are required.' });
      return;
    }
    const user = orbitalStore.authenticate(String(email), String(password));
    if (!user) {
      res.status(401).json({
        error: 'Invalid operator credentials. Use demo operator@neuraspace.io / neuraspace2026.',
      });
      return;
    }
    const token = signAuthToken(user);
    res.json({ user, token });
  });

  app.post('/api/auth/register', (req, res) => {
    try {
      const { fullName, email, password, role } = req.body ?? {};
      const user = orbitalStore.registerUser({
        fullName: String(fullName ?? ''),
        email: String(email ?? ''),
        password: String(password ?? ''),
        role: (role as OperatorRole) || 'Flight Dynamics Engineer',
      });
      const token = signAuthToken(user);
      res.status(201).json({ user, token });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to register operator.',
      });
    }
  });

  app.post('/api/auth/demo-session', (req, res) => {
    if (getOperatingMode() !== 'DEMO') {
      res.status(403).json({ error: 'Instant demo session is disabled when NEURASPACE_MODE=LIVE.' });
      return;
    }
    const requestedEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const safeUsers = orbitalStore.getSafeUsers();
    const demoUser =
      (requestedEmail
        ? safeUsers.find((u) => u.email.toLowerCase() === requestedEmail)
        : undefined) ??
      safeUsers.find((u) => u.email === 'operator@neuraspace.io') ??
      safeUsers[0];
    if (!demoUser) {
      res.status(500).json({ error: 'Demo operator account unavailable.' });
      return;
    }
    const token = signAuthToken(demoUser);
    res.json({ user: demoUser, token });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Server-Sent Events stream for real-time updates
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    send({ type: 'SYSTEM', message: 'NeuraSpace SSE telemetry connected', timestampUtc: new Date().toISOString() });

    const unsubscribe = orbitalStore.subscribe((ev) => send(ev));
    const keepAlive = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  // Mission Overview Payload
  app.get('/api/overview', async (req: AuthedRequest, res) => {
    const mode = getOperatingMode();
    const state = orbitalStore.getState();
    const isAdmin = req.authUser?.role === 'System Administrator';
    const [mysqlHealth, javaHealth] = await Promise.all([
      probeMySqlHealth(),
      probeJavaHealth(),
    ]);

    let objects = orbitalStore.listObjects();
    let elementVersions = state.elementVersions.slice(0, 250);
    let conjunctions = orbitalStore.listConjunctions();
    let screeningRuns = state.screeningRuns.slice(0, 50);
    let mitigations = state.mitigationManeuvers.slice(0, 50);
    let ingestionRuns = state.ingestionRuns.slice(0, 50);
    let alerts = state.alerts.slice(0, 80);
    let reports = state.reports.slice(0, 40);
    let auditLogs = state.auditLogs.slice(0, 100);
    let mysqlLoadError: string | null = null;

    if (mode === 'LIVE') {
      if (mysqlHealth.status === 'UP') {
        try {
          const live = await loadLiveSnapshotFromMySql();
          objects = live.objects;
          elementVersions = live.elementVersions;
          conjunctions = live.conjunctions;
          screeningRuns = live.screeningRuns;
          mitigations = live.mitigations;
          ingestionRuns = live.ingestionRuns;
          alerts = live.alerts;
          reports = live.reports;
          auditLogs = live.auditLogs;
        } catch (err) {
          mysqlLoadError = err instanceof Error ? err.message : 'Failed to query MySQL live snapshot.';
          objects = [];
          elementVersions = [];
          conjunctions = [];
          screeningRuns = [];
          mitigations = [];
          ingestionRuns = [];
          alerts = [];
          reports = [];
          auditLogs = [];
        }
      } else {
        // LIVE mode refuses to silently substitute offline DEMO JSON when MySQL is unavailable
        objects = [];
        elementVersions = [];
        conjunctions = [];
        screeningRuns = [];
        mitigations = [];
        ingestionRuns = [];
        alerts = [];
        reports = [];
        auditLogs = [];
      }
    }

    res.json({
      operatingMode: mode,
      serviceHealth: {
        operatingMode: mode,
        databaseStatus:
          mysqlLoadError
            ? 'UNAVAILABLE'
            : mysqlHealth.status === 'UP'
              ? 'UP'
              : mode === 'DEMO'
                ? 'DEMO_LOCAL'
                : 'UNAVAILABLE',
        databaseDetail:
          mysqlLoadError
            ? mysqlLoadError
            : mysqlHealth.status === 'UP'
              ? mysqlHealth.detail
              : mode === 'DEMO'
                ? 'Local 22-table SQL engine & JSON store active.'
                : mysqlHealth.detail,
        javaStatus:
          javaHealth.status === 'UP'
            ? 'UP'
            : mode === 'DEMO'
              ? 'DEMO_LOCAL'
              : 'UNAVAILABLE',
        javaDetail:
          javaHealth.status === 'UP'
            ? javaHealth.detail
            : mode === 'DEMO'
              ? 'Local TypeScript Keplerian+J2 mirror active.'
              : javaHealth.detail,
      },
      objects,
      elementVersions,
      conjunctions,
      screeningRuns,
      mitigations,
      providers: state.providers,
      ingestionRuns,
      alerts,
      reports,
      auditLogs,
      systemConfig: state.systemConfig,
      users: isAdmin ? orbitalStore.getSafeUsers() : undefined,
    });
  });

  app.get('/api/objects', async (_req, res) => {
    const mode = getOperatingMode();
    if (mode === 'LIVE') {
      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status !== 'UP') {
        res.status(503).json({ error: `LIVE mode MySQL unavailable: ${mysqlHealth.detail}`, objects: [] });
        return;
      }
      const live = await loadLiveSnapshotFromMySql();
      res.json({ objects: live.objects, source: 'MYSQL_LIVE' });
      return;
    }
    res.json({ objects: orbitalStore.listObjects(), source: 'DEMO_LOCAL' });
  });

  app.get('/api/objects/:id/elements', async (req, res) => {
    const id = Number(req.params.id);
    const mode = getOperatingMode();
    if (mode === 'LIVE') {
      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status === 'UP') {
        const live = await loadLiveSnapshotFromMySql();
        res.json({ versions: live.elementVersions.filter((e) => e.objectId === id) });
        return;
      }
    }
    const versions = orbitalStore
      .getState()
      .elementVersions.filter((e) => e.objectId === id);
    res.json({ versions });
  });

  app.get('/api/objects/:id/propagate', async (req, res) => {
    const id = Number(req.params.id);
    const mode = getOperatingMode();
    let obj = orbitalStore.getState().orbitalObjects.find((o) => o.id === id);

    if (mode === 'LIVE') {
      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status !== 'UP') {
        res.status(503).json({ error: `LIVE mode MySQL unavailable: ${mysqlHealth.detail}` });
        return;
      }
      const live = await loadLiveSnapshotFromMySql();
      obj = live.objects.find((o) => o.id === id);
    }

    if (!obj) {
      res.status(404).json({ error: 'Orbital object not found.' });
      return;
    }
    const rawTs = typeof req.query.timestampUtc === 'string' && req.query.timestampUtc ? req.query.timestampUtc : '';
    const parsedTs = rawTs ? Date.parse(rawTs) : Date.now();
    const ts = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : new Date().toISOString();
    const durationMin = Math.round(obj.periodMin || 95);

    if (mode === 'LIVE') {
      try {
        const javaResult = await callJavaPropagate(obj, ts, durationMin, 60);
        res.json({ ...javaResult, engine: 'JAVA_OREKIT' });
        return;
      } catch (err) {
        res.status(503).json({
          error: `LIVE mode propagation requires the Java orbital service (JAVA_COMPUTE_URL): ${
            err instanceof Error ? err.message : 'Service unavailable'
          }`,
        });
        return;
      }
    }

    const javaHealth = await probeJavaHealth();
    if (javaHealth.status === 'UP') {
      try {
        const javaResult = await callJavaPropagate(obj, ts, durationMin, 60);
        res.json({ ...javaResult, engine: 'JAVA_OREKIT' });
        return;
      } catch {
        // DEMO fallback allowed when optional Java service fails mid-call
      }
    }

    const state = propagateObjectAtTimestamp(obj, ts);
    const trajectory = generateTrajectorySamples(obj, ts, durationMin, 60);
    res.json({ state, trajectory, engine: 'DEMO_TS_J2_MIRROR' });
  });

  app.post(
    '/api/objects',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'System Administrator']),
    async (req: AuthedRequest, res) => {
      try {
        const body = req.body ?? {};
        if (!body.noradId || !body.name || !body.category) {
          res.status(400).json({ error: 'NORAD ID, object name, and category are required.' });
          return;
        }
        const mode = getOperatingMode();
        const mysqlHealth = await probeMySqlHealth();
        if (mode === 'LIVE' && mysqlHealth.status !== 'UP') {
          res.status(503).json({ error: `LIVE mode MySQL unavailable: ${mysqlHealth.detail}` });
          return;
        }

        const { object, newConjunctions } = orbitalStore.addObject(
          {
            noradId: String(body.noradId),
            name: String(body.name),
            category: body.category as ObjectCategory,
            operatorName: String(body.operatorName ?? 'Tracked Object'),
            altitudeKm: Number(body.altitudeKm ?? 550),
            inclinationDeg: Number(body.inclinationDeg ?? 53),
            eccentricity: Number(body.eccentricity ?? 0.001),
            raanDeg: body.raanDeg !== undefined ? Number(body.raanDeg) : undefined,
            rcsM2: Number(body.rcsM2 ?? 1.2),
            massKg: Number(body.massKg ?? 150),
            hardBodyRadiusM: body.hardBodyRadiusM ? Number(body.hardBodyRadiusM) : undefined,
            propellantKg: body.propellantKg !== undefined ? Number(body.propellantKg) : undefined,
          },
          req.authUser?.fullName,
          req.authUser?.role,
        );
        if (mysqlHealth.status === 'UP') {
          await persistObjectsToMySql([object], 'MANUAL');
          await persistAuditLogToMySql(
            req.authUser?.fullName || 'Operator',
            req.authUser?.role || 'Flight Dynamics Engineer',
            'REGISTER_OBJECT',
            'orbital_objects',
            object.noradId,
            `Registered ${object.name} (${object.category}, ${object.altitudeKm} km).`,
          );
          if (mode === 'LIVE') {
            const live = await loadLiveSnapshotFromMySql();
            res.status(201).json({
              object,
              newConjunctions: [],
              objects: live.objects,
              conjunctions: live.conjunctions,
              alerts: live.alerts,
            });
            return;
          }
        }
        res.status(201).json({
          object,
          newConjunctions,
          objects: orbitalStore.listObjects(),
          conjunctions: orbitalStore.listConjunctions(),
          alerts: orbitalStore.getState().alerts,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to register object.' });
      }
    },
  );

  app.delete(
    '/api/objects/:id',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'System Administrator']),
    async (req: AuthedRequest, res) => {
      try {
        const id = Number(req.params.id);
        const mode = getOperatingMode();
        const mysqlHealth = await probeMySqlHealth();

        if (mode === 'LIVE') {
          if (mysqlHealth.status !== 'UP') {
            res.status(503).json({ error: `LIVE mode MySQL unavailable: ${mysqlHealth.detail}` });
            return;
          }
          const del = await deleteObjectFromMySql(id);
          if (!del.deleted) {
            res.status(404).json({ error: 'Orbital object not found in MySQL.' });
            return;
          }
          await persistAuditLogToMySql(
            req.authUser?.fullName || 'Operator',
            req.authUser?.role || 'System Administrator',
            'DELETE_OBJECT',
            'orbital_objects',
            del.noradId || String(id),
            `Removed ${del.name || id}`,
          );
          const live = await loadLiveSnapshotFromMySql();
          res.json({
            objects: live.objects,
            conjunctions: live.conjunctions,
            alerts: live.alerts,
          });
          return;
        }

        orbitalStore.deleteObject(id, req.authUser?.fullName, req.authUser?.role);
        if (mysqlHealth.status === 'UP') {
          await deleteObjectFromMySql(id).catch(() => {});
        }
        res.json({
          objects: orbitalStore.listObjects(),
          conjunctions: orbitalStore.listConjunctions(),
          alerts: orbitalStore.getState().alerts,
        });
      } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : 'Unable to delete object.' });
      }
    },
  );

  // Data Ingestion Endpoints
  app.get('/api/ingestion/sample-tle', (_req, res) => {
    res.json({
      groups: CELESTRAK_GROUPS,
      sampleTle: BUILTIN_HISTORICAL_TLE_SAMPLE,
      records: orbitalStore.getState().ingestionRecords.slice(0, 80),
    });
  });

  app.post(
    '/api/ingestion/celestrak',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'System Administrator']),
    async (req: AuthedRequest, res) => {
      const groupName = String(req.body?.groupName || orbitalStore.getState().systemConfig.activeCelesTrakGroup || 'stations');
      const limit = Math.min(50, Math.max(5, Number(req.body?.limit || 20)));
      const fetchRes = await fetchCelesTrakGroup(groupName, limit);

      const run = orbitalStore.ingestRecords({
        providerId: 'celestrak',
        providerName: fetchRes.provider,
        groupName: fetchRes.groupName,
        format: fetchRes.format,
        records: fetchRes.records,
        validationErrors: fetchRes.errors,
        fetchErrorMessage: fetchRes.ok ? undefined : fetchRes.errorMessage,
        triggeredBy: req.authUser!.fullName,
        actorRole: req.authUser!.role,
      });

      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status === 'UP') {
        await persistObjectsToMySql(orbitalStore.listObjects());
        await persistIngestionRunToMySql(run);
      }

      const status = fetchRes.ok ? 200 : 502;
      res.status(status).json({
        ok: fetchRes.ok,
        run,
        objects: orbitalStore.listObjects(),
        elementVersions: orbitalStore.getState().elementVersions.slice(0, 250),
        providers: orbitalStore.getState().providers,
        ingestionRuns: orbitalStore.getState().ingestionRuns.slice(0, 50),
        ingestionRecords: orbitalStore.getState().ingestionRecords.slice(0, 80),
      });
    },
  );

  app.post(
    '/api/ingestion/spacetrack',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'System Administrator']),
    async (req: AuthedRequest, res) => {
      const fetchRes = await fetchSpaceTrackGp(Number(req.body?.limit || 20));
      const run = orbitalStore.ingestRecords({
        providerId: 'spacetrack',
        providerName: fetchRes.provider,
        groupName: fetchRes.groupName,
        format: fetchRes.format,
        records: fetchRes.records,
        validationErrors: fetchRes.errors,
        fetchErrorMessage: fetchRes.ok ? undefined : fetchRes.errorMessage,
        triggeredBy: req.authUser!.fullName,
        actorRole: req.authUser!.role,
      });

      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status === 'UP') {
        await persistObjectsToMySql(orbitalStore.listObjects());
        await persistIngestionRunToMySql(run);
      }

      res.status(fetchRes.ok ? 200 : 428).json({
        ok: fetchRes.ok,
        run,
        providers: orbitalStore.getState().providers,
        ingestionRuns: orbitalStore.getState().ingestionRuns.slice(0, 50),
        objects: orbitalStore.listObjects(),
      });
    },
  );

  app.post(
    '/api/ingestion/import',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'System Administrator']),
    async (req: AuthedRequest, res) => {
      const format = (req.body?.format as 'TLE' | 'GP_JSON' | 'OMM_CSV') || 'TLE';
      const payload = String(req.body?.payload ?? '');
      const sourceLabel = String(req.body?.sourceLabel || 'Manual TLE/OMM Snapshot');
      if (!payload.trim()) {
        res.status(400).json({ error: 'Orbital element payload text is required.' });
        return;
      }
      const parsed = parseSubmittedOrbitalPayload(format, payload);
      const run = orbitalStore.ingestRecords({
        providerId: 'celestrak',
        providerName: sourceLabel,
        groupName: format.toLowerCase(),
        format,
        records: parsed.records,
        validationErrors: parsed.errors,
        fetchErrorMessage:
          parsed.records.length === 0 && parsed.errors.length > 0
            ? parsed.errors[0]
            : undefined,
        triggeredBy: req.authUser!.fullName,
        actorRole: req.authUser!.role,
      });

      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status === 'UP') {
        await persistObjectsToMySql(orbitalStore.listObjects());
        await persistIngestionRunToMySql(run);
      }

      res.status(run.status === 'FAILED' ? 400 : 200).json({
        ok: run.status !== 'FAILED',
        run,
        objects: orbitalStore.listObjects(),
        elementVersions: orbitalStore.getState().elementVersions.slice(0, 250),
        providers: orbitalStore.getState().providers,
        ingestionRuns: orbitalStore.getState().ingestionRuns.slice(0, 50),
        ingestionRecords: orbitalStore.getState().ingestionRecords.slice(0, 80),
      });
    },
  );

  // Proximity Screening & Conjunctions
  app.post(
    '/api/screening/run',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'Conjunction Analyst', 'Mission Commander', 'System Administrator']),
    async (req: AuthedRequest, res) => {
      const mode = getOperatingMode();
      const [mysqlHealth, javaHealth] = await Promise.all([
        probeMySqlHealth(),
        probeJavaHealth(),
      ]);

      if (mode === 'LIVE' && (mysqlHealth.status !== 'UP' || javaHealth.status !== 'UP')) {
        res.status(503).json({
          error: `LIVE mode screening requires MySQL 8.0 (${mysqlHealth.status}) and Java Compute Service (${javaHealth.status}). Switch NEURASPACE_MODE=DEMO or launch external services.`,
        });
        return;
      }

      const body = req.body ?? {};

      if (mode === 'LIVE') {
        try {
          const live = await loadLiveSnapshotFromMySql();
          const params = buildScreeningParams(body, orbitalStore.getState().systemConfig);
          const nextRunId =
            Math.max(
              live.screeningRuns.reduce((m, r) => Math.max(m, r.id), 0),
              orbitalStore.getState().screeningRuns.reduce((m, r) => Math.max(m, r.id), 0),
            ) + 1;
          const nextConjIdStart =
            Math.max(
              live.conjunctions.reduce((m, c) => Math.max(m, c.id), 0),
              orbitalStore.getState().conjunctionEvents.reduce((m, c) => Math.max(m, c.id), 0),
            ) + 1;

          const javaScreening = await callJavaScreen(
            live.objects,
            params,
            live.conjunctions,
            nextRunId,
            nextConjIdStart,
            req.authUser!.fullName,
            orbitalStore.getState().systemConfig,
          );

          await persistScreeningToMySql(javaScreening.run, javaScreening.newConjunctions);
          await persistAuditLogToMySql(
            req.authUser!.fullName,
            req.authUser!.role,
            'RUN_SCREENING_JAVA',
            'screening_runs',
            javaScreening.run.runCode,
            `Java 21 + Orekit screened ${javaScreening.run.objectsEvaluated} MySQL objects; discovered ${javaScreening.newConjunctions.length} candidates.`,
          );
          orbitalStore.recordExternalScreeningResult(
            javaScreening.run,
            javaScreening.newConjunctions,
            req.authUser!.role,
          );

          const refreshed = await loadLiveSnapshotFromMySql();
          res.json({
            engine: 'JAVA_OREKIT',
            run: javaScreening.run,
            discoveredCount: javaScreening.newConjunctions.length,
            newConjunctions: javaScreening.newConjunctions,
            conjunctions: refreshed.conjunctions,
            screeningRuns: refreshed.screeningRuns,
            alerts: refreshed.alerts,
          });
          return;
        } catch (err) {
          res.status(502).json({
            error: `LIVE Java/MySQL screening failed: ${
              err instanceof Error ? err.message : 'Service execution error'
            }`,
          });
          return;
        }
      }

      const targetId = body.targetObjectId !== undefined ? Number(body.targetObjectId) : undefined;
      const { run, newConjunctions } = orbitalStore.runScreeningJob(
        {
          startTimeUtc: body.startTimeUtc ? String(body.startTimeUtc) : undefined,
          endTimeUtc: body.endTimeUtc ? String(body.endTimeUtc) : undefined,
          stepSeconds: body.stepSeconds ? Number(body.stepSeconds) : undefined,
          thresholdKm: body.thresholdKm ? Number(body.thresholdKm) : undefined,
          categories: Array.isArray(body.categories) ? (body.categories as ObjectCategory[]) : undefined,
          dataMode: body.dataMode as DataMode | undefined,
        },
        targetId,
        req.authUser!.fullName,
        req.authUser!.role,
      );

      if (mysqlHealth.status === 'UP') {
        await persistScreeningToMySql(run, newConjunctions);
      }

      res.json({
        engine: 'DEMO_TS_J2_MIRROR',
        run,
        discoveredCount: newConjunctions.length,
        newConjunctions,
        conjunctions: orbitalStore.listConjunctions(),
        screeningRuns: orbitalStore.getState().screeningRuns.slice(0, 50),
        alerts: orbitalStore.getState().alerts.slice(0, 80),
      });
    },
  );

  app.get('/api/conjunctions', async (_req, res) => {
    if (getOperatingMode() === 'LIVE') {
      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status !== 'UP') {
        res.status(503).json({ error: `LIVE mode MySQL unavailable: ${mysqlHealth.detail}`, conjunctions: [] });
        return;
      }
      const live = await loadLiveSnapshotFromMySql();
      res.json({ conjunctions: live.conjunctions });
      return;
    }
    res.json({ conjunctions: orbitalStore.listConjunctions() });
  });

  // Simulated Maneuver Evaluation (both /api/maneuvers/simulate and /api/mitigation)
  const handleManeuverSimulate = async (req: AuthedRequest, res: express.Response) => {
    try {
      const { conjunctionId, direction, deltaVMps, leadTimeHours } = req.body ?? {};
      if (!conjunctionId || !direction || !deltaVMps) {
        res.status(400).json({ error: 'Conjunction ID, burn direction, and delta-V are required.' });
        return;
      }

      const mode = getOperatingMode();
      const [mysqlHealth, javaHealth] = await Promise.all([
        probeMySqlHealth(),
        probeJavaHealth(),
      ]);

      if (mode === 'LIVE' && (mysqlHealth.status !== 'UP' || javaHealth.status !== 'UP')) {
        res.status(503).json({
          error: `LIVE mode maneuver evaluation requires MySQL 8.0 (${mysqlHealth.status}) and Java Compute Service (${javaHealth.status}).`,
        });
        return;
      }

      if (mode === 'LIVE') {
        const live = await loadLiveSnapshotFromMySql();
        const conj = live.conjunctions.find((c) => c.id === Number(conjunctionId));
        if (!conj) {
          res.status(404).json({ error: 'Conjunction candidate not found in MySQL catalog.' });
          return;
        }
        const pObj = live.objects.find((o) => o.id === conj.primaryId);
        const sObj = live.objects.find((o) => o.id === conj.secondaryId);
        if (!pObj || !sObj) {
          res.status(404).json({ error: 'Primary or secondary orbital object missing in MySQL.' });
          return;
        }

        const javaCmp = await callJavaManeuverCheck(
          pObj,
          sObj,
          direction as BurnDirection,
          Number(deltaVMps),
          Number(leadTimeHours ?? 6),
          conj.tcaUtc,
        );

        const cfg = orbitalStore.getState().systemConfig;
        const newMiss = Number(javaCmp.newMissM.toFixed(1));
        const newRiskLevel =
          newMiss <= cfg.criticalDistanceM
            ? 'CRITICAL'
            : newMiss <= cfg.highDistanceM
              ? 'HIGH'
              : newMiss <= cfg.moderateDistanceM
                ? 'MODERATE'
                : newMiss <= cfg.lowDistanceM
                  ? 'LOW'
                  : 'INFORMATIONAL';

        const maneuver: import('./src/types/orbital.ts').MitigationManeuver = {
          id: Date.now(),
          conjunctionId: conj.id,
          cdmCode: conj.cdmCode,
          targetObjectId: pObj.id,
          targetName: pObj.name,
          direction: direction as BurnDirection,
          deltaVMps: Number(deltaVMps),
          leadTimeHours: Number(leadTimeHours ?? 6),
          fuelConsumedKg: Number(javaCmp.fuelConsumedKg.toFixed(4)),
          previousMissDistanceM: conj.missDistanceM,
          projectedMissDistanceM: newMiss,
          previousRelativeVelocityKmS: conj.relativeVelocityKmS,
          projectedRelativeVelocityKmS: Number(javaCmp.newRelVelKmS.toFixed(3)),
          deltaAltitudeKm: Number(javaCmp.deltaAltitudeKm.toFixed(3)),
          previousPc: conj.collisionProbability,
          projectedPc: null,
          newRiskLevel,
          isSimulated: true,
          provenance: 'SIMULATED',
          executedBy: req.authUser!.fullName,
          executedAt: new Date().toISOString(),
        };

        await persistManeuverToMySql(maneuver);
        await persistAuditLogToMySql(
          req.authUser!.fullName,
          req.authUser!.role,
          'SIMULATE_MANEUVER_JAVA',
          'maneuver_scenarios',
          conj.cdmCode,
          `Java 21 ManeuverEvaluator (${direction} ${deltaVMps} m/s): miss ${conj.missDistanceM.toFixed(0)}m -> ${newMiss.toFixed(0)}m.`,
        );

        // Keep local cache synchronized if present
        if (orbitalStore.listConjunctions().some((c) => c.id === conj.id)) {
          orbitalStore.recordExternalManeuverResult({
            conjunctionId: conj.id,
            direction: direction as BurnDirection,
            deltaVMps: Number(deltaVMps),
            leadTimeHours: Number(leadTimeHours ?? 6),
            executedBy: req.authUser!.fullName,
            actorRole: req.authUser!.role,
            javaComparison: javaCmp,
          });
        }

        const refreshed = await loadLiveSnapshotFromMySql();
        const updatedConj = refreshed.conjunctions.find((c) => c.cdmCode === conj.cdmCode) ?? {
          ...conj,
          missDistanceM: newMiss,
          relativeVelocityKmS: maneuver.projectedRelativeVelocityKmS,
          riskLevel: newRiskLevel,
          mitigated: true,
        };

        res.status(201).json({
          engine: 'JAVA_OREKIT',
          maneuver: refreshed.mitigations[0] ?? maneuver,
          conjunction: updatedConj,
          objects: refreshed.objects,
          conjunctions: refreshed.conjunctions,
          mitigations: refreshed.mitigations,
        });
        return;
      }

      const result = orbitalStore.executeMitigation({
        conjunctionId: Number(conjunctionId),
        direction: direction as BurnDirection,
        deltaVMps: Number(deltaVMps),
        leadTimeHours: Number(leadTimeHours ?? 6),
        executedBy: req.authUser!.fullName,
        actorRole: req.authUser!.role,
      });

      if (mysqlHealth.status === 'UP') {
        await persistManeuverToMySql(result.maneuver);
      }

      res.status(201).json({
        engine: 'DEMO_TS_J2_MIRROR',
        ...result,
        objects: orbitalStore.listObjects(),
        conjunctions: orbitalStore.listConjunctions(),
        mitigations: orbitalStore.getState().mitigationManeuvers.slice(0, 50),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to execute simulated maneuver.' });
    }
  };

  app.post(
    '/api/mitigation',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'Mission Commander', 'System Administrator']),
    handleManeuverSimulate,
  );
  app.post(
    '/api/maneuvers/simulate',
    requireAuth,
    requireRole(['Flight Dynamics Engineer', 'Mission Commander', 'System Administrator']),
    handleManeuverSimulate,
  );

  // Alerts
  app.patch('/api/alerts/:id', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const alertId = Number(req.params.id);
      const action = (req.body?.action as 'READ' | 'ACKNOWLEDGE' | 'RESOLVE') || 'ACKNOWLEDGE';
      const mysqlHealth = await probeMySqlHealth();
      if (getOperatingMode() === 'LIVE' && mysqlHealth.status === 'UP') {
        await persistAlertActionToMySql(alertId, action, req.authUser!.fullName);
        await persistAuditLogToMySql(
          req.authUser!.fullName,
          req.authUser!.role,
          `ALERT_${action}`,
          'alerts',
          String(alertId),
          `Alert #${alertId} marked ${action}`,
        );
        const live = await loadLiveSnapshotFromMySql();
        res.json({ alerts: live.alerts });
        return;
      }
      const alerts = orbitalStore.updateAlert(alertId, action, req.authUser!);
      res.json({ alerts });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Alert not found.' });
    }
  });

  // Reports audit logging
  app.post('/api/reports/log', requireAuth, async (req: AuthedRequest, res) => {
    const reportType = (req.body?.reportType as ReportRecord['reportType']) || 'SCREENING_SUMMARY';
    const format = (req.body?.format as ReportRecord['format']) || 'CSV';
    const recordCount = Number(req.body?.recordCount ?? 0);
    const report = orbitalStore.logReport(reportType, format, recordCount, req.authUser!);
    const mysqlHealth = await probeMySqlHealth();
    if (mysqlHealth.status === 'UP') {
      await persistReportToMySql(report);
      await persistAuditLogToMySql(
        req.authUser!.fullName,
        req.authUser!.role,
        'EXPORT_REPORT',
        'reports',
        report.reportCode,
        `Exported ${format} ${reportType} (${recordCount} records).`,
      );
    }
    res.status(201).json({ report, reports: orbitalStore.getState().reports.slice(0, 40) });
  });

  // System Administration & RBAC
  app.patch(
    '/api/admin/config',
    requireAuth,
    requireRole(['System Administrator']),
    (req: AuthedRequest, res) => {
      const systemConfig = orbitalStore.updateSystemConfig(req.body ?? {}, req.authUser!);
      res.json({ systemConfig });
    },
  );

  app.patch(
    '/api/admin/users/:id/role',
    requireAuth,
    requireRole(['System Administrator']),
    (req: AuthedRequest, res) => {
      try {
        const users = orbitalStore.updateUserRole(
          Number(req.params.id),
          req.body?.role as OperatorRole,
          req.authUser!,
        );
        res.json({ users });
      } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : 'User not found.' });
      }
    },
  );

  app.post(
    '/api/reset',
    requireAuth,
    requireRole(['System Administrator']),
    (req: AuthedRequest, res) => {
      const state = orbitalStore.resetDemoState(req.authUser?.fullName, req.authUser?.role);
      res.json({
        objects: orbitalStore.listObjects(),
        elementVersions: state.elementVersions.slice(0, 250),
        conjunctions: orbitalStore.listConjunctions(),
        screeningRuns: state.screeningRuns.slice(0, 50),
        mitigations: state.mitigationManeuvers.slice(0, 50),
        providers: state.providers,
        ingestionRuns: state.ingestionRuns.slice(0, 50),
        alerts: state.alerts.slice(0, 80),
        reports: state.reports.slice(0, 40),
        auditLogs: state.auditLogs.slice(0, 100),
        systemConfig: state.systemConfig,
      });
    },
  );

  app.post(
    '/api/admin/seed-mysql',
    requireAuth,
    requireRole(['System Administrator']),
    async (req: AuthedRequest, res) => {
      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status !== 'UP') {
        res.status(503).json({ error: `MySQL 8.0 unavailable: ${mysqlHealth.detail}` });
        return;
      }
      const state = orbitalStore.getState();
      const objRes = await persistObjectsToMySql(state.orbitalObjects, 'SEED');
      if (!objRes.ok) {
        res.status(500).json({ error: objRes.error || 'Failed to seed MySQL orbital catalog.' });
        return;
      }
      if (state.screeningRuns[0]) {
        await persistScreeningToMySql(state.screeningRuns[0], state.conjunctionEvents);
      }
      for (const m of state.mitigationManeuvers) {
        await persistManeuverToMySql(m);
      }
      await persistAuditLogToMySql(
        req.authUser!.fullName,
        req.authUser!.role,
        'SEED_MYSQL_DEMO',
        'orbital_objects',
        `1..${state.orbitalObjects.length}`,
        'Populated MySQL 8.0 tables with clearly labelled DEMO baseline dataset.',
      );
      res.json({
        ok: true,
        seededObjects: state.orbitalObjects.length,
        seededConjunctions: state.conjunctionEvents.length,
      });
    },
  );

  // Database Schema & Interactive SQL Console (System Administrator only)
  app.get('/api/db/schema', requireAuth, requireRole(['System Administrator']), (_req, res) => {
    try {
      const ddl = fs.readFileSync(path.resolve(process.cwd(), 'database/mysql_schema.sql'), 'utf-8');
      res.json({ ddl });
    } catch {
      res.status(500).json({ error: 'Unable to load MySQL schema DDL.' });
    }
  });

  app.post('/api/db/query', requireAuth, requireRole(['System Administrator']), async (req, res) => {
    const query = String(req.body?.query ?? '');
    const mode = getOperatingMode();
    if (mode === 'LIVE') {
      const mysqlHealth = await probeMySqlHealth();
      if (mysqlHealth.status !== 'UP') {
        res.status(503).json({
          columns: [],
          rows: [],
          executionTimeMs: 0,
          rowCount: 0,
          source: 'MYSQL_UNAVAILABLE',
          error: `LIVE mode MySQL database unavailable: ${mysqlHealth.detail}`,
        });
        return;
      }
      const liveResult = await executeLiveMySqlQuery(query);
      res.json({ ...liveResult, source: 'MYSQL_8_LIVE' });
      return;
    }
    const result = executeSqlQuery(query, orbitalStore.getState());
    res.json({ ...result, source: 'DEMO_SQL_RUNNER' });
  });

  app.get('/api/oops-java', requireAuth, requireRole(['System Administrator']), (_req, res) => {
    res.json({ files: loadJavaSources() });
  });

  app.get(
    '/api/oops-java/polymorphism-live',
    requireAuth,
    requireRole(['System Administrator']),
    async (_req, res) => {
    const javaHealth = await probeJavaHealth();
    if (javaHealth.status !== 'UP') {
      if (getOperatingMode() === 'DEMO') {
        const objects = orbitalStore.getState().orbitalObjects;
        const sat = objects.find((o) => o.category === 'SATELLITE') ?? objects[0];
        const deb = objects.find((o) => o.category === 'DEBRIS');
        const rb = objects.find((o) => o.category === 'ROCKET_BODY');
        const rows = [
          sat && {
            runtimeClass: 'Satellite',
            category: sat.category,
            noradId: sat.noradId,
            name: sat.name,
            baseRcsM2: sat.rcsM2,
            effectiveCrossSectionM2: Number((sat.rcsM2 * 1.15).toFixed(2)),
            riskWeightMultiplier: 1.0,
            maneuverable: sat.maneuverable,
          },
          deb && {
            runtimeClass: 'DebrisObject',
            category: deb.category,
            noradId: deb.noradId,
            name: deb.name,
            baseRcsM2: deb.rcsM2,
            effectiveCrossSectionM2: Number((deb.rcsM2 * 1.4).toFixed(2)),
            riskWeightMultiplier: 1.35,
            maneuverable: false,
          },
          rb && {
            runtimeClass: 'RocketBody',
            category: rb.category,
            noradId: rb.noradId,
            name: rb.name,
            baseRcsM2: rb.rcsM2,
            effectiveCrossSectionM2: Number((rb.rcsM2 * 1.28).toFixed(2)),
            riskWeightMultiplier: 1.65,
            maneuverable: false,
          },
        ].filter(Boolean);

        res.json({
          available: true,
          source: 'DEMO_LOCAL',
          runtime: 'Node/TS Parity Mirror (Java 21 + Orekit Rules)',
          orekitVersion: '12.1.2-mirror',
          propagator: 'KeplerianJ2Mirror',
          detail: 'DEMO_LOCAL active (no JVM binary in host container).',
          rows,
        });
        return;
      }

      res.json({
        available: false,
        source: 'UNAVAILABLE',
        detail: javaHealth.detail,
        rows: [],
      });
      return;
    }
    try {
      const rows = await callJavaPolymorphismDemo();
      res.json({
        available: true,
        source: 'JAVA_SPRING_BOOT',
        runtime: javaHealth.runtime,
        orekitVersion: javaHealth.orekitVersion,
        propagator: javaHealth.propagator,
        rows,
      });
    } catch (err) {
      res.json({
        available: false,
        source: 'UNAVAILABLE',
        detail: err instanceof Error ? err.message : 'Unable to reach /api/java/polymorphism-demo',
        rows: [],
      });
    }
  });

  // Background Ingestion Scheduler (non-blocking)
  let lastAutoSyncMs = 0;
  setInterval(async () => {
    const cfg = orbitalStore.getState().systemConfig;
    if (!cfg.schedulerEnabled) return;
    const intervalMs = Math.max(5, cfg.syncIntervalMinutes) * 60_000;
    if (Date.now() - lastAutoSyncMs < intervalMs) return;
    lastAutoSyncMs = Date.now();
    const res = await fetchCelesTrakGroup(cfg.activeCelesTrakGroup || 'stations', 15);
    orbitalStore.ingestRecords({
      providerId: 'celestrak',
      providerName: res.provider,
      groupName: res.groupName,
      format: res.format,
      records: res.records,
      validationErrors: res.errors,
      fetchErrorMessage: res.ok ? undefined : res.errorMessage,
      triggeredBy: 'Scheduler Daemon',
      actorRole: 'System Administrator',
    });
  }, 60_000);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  await ensureLocalJavaService();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NeuraSpace Orbital Intelligence API running at http://localhost:${PORT}`);
  });
}

startServer();
