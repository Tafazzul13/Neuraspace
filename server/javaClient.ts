import { classifyRiskByDistanceAndScore } from '../src/lib/orbitalMath.ts';
import type {
  BurnDirection,
  ConjunctionEvent,
  DataMode,
  OrbitalObject,
  PropagatedState,
  ScreeningParameters,
  ScreeningRun,
  SystemConfig,
} from '../src/types/orbital.ts';
import { isJavaComputeConfigured } from './runtimeMode.ts';

export interface JavaHealthStatus {
  configured: boolean;
  status: 'UP' | 'NOT_CONFIGURED' | 'UNAVAILABLE';
  url?: string;
  runtime?: string;
  orekitVersion?: string;
  propagator?: string;
  detail: string;
}

export interface JavaPolymorphismRow {
  runtimeClass: string;
  category: string;
  noradId: string;
  name: string;
  baseRcsM2: number;
  effectiveCrossSectionM2: number;
  riskWeightMultiplier: number;
  maneuverable: boolean;
}

export interface JavaManeuverComparison {
  originalMissM: number;
  newMissM: number;
  originalRelVelKmS: number;
  newRelVelKmS: number;
  deltaAltitudeKm: number;
  fuelConsumedKg: number;
  provenance: string;
}

function getBaseUrl(): string | null {
  if (!isJavaComputeConfigured()) return null;
  return process.env.JAVA_COMPUTE_URL!.trim().replace(/\/$/, '');
}

function toJavaDto(obj: OrbitalObject) {
  return {
    noradId: obj.noradId,
    name: obj.name,
    category: obj.category,
    epochUtc: obj.epochUtc,
    altitudeKm: obj.altitudeKm,
    inclinationDeg: obj.inclinationDeg,
    eccentricity: obj.eccentricity,
    raanDeg: obj.raanDeg,
    argPerigeeDeg: obj.argPerigeeDeg,
    meanAnomalyDeg: obj.meanAnomalyDeg,
    rcsM2: obj.rcsM2,
    massKg: obj.massKg,
    hardBodyRadiusM: obj.hardBodyRadiusM,
    operatorName: obj.operatorName,
    propellantKg: obj.propellantKg,
    provenance: obj.provenance,
  };
}

export async function probeJavaHealth(): Promise<JavaHealthStatus> {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    return {
      configured: false,
      status: 'NOT_CONFIGURED',
      detail: 'JAVA_COMPUTE_URL is not configured.',
    };
  }

  try {
    const res = await fetch(`${baseUrl}/api/java/health`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      return {
        configured: true,
        status: 'UNAVAILABLE',
        url: baseUrl,
        detail: `Java compute service responded HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as {
      status?: string;
      runtime?: string;
      orekitVersion?: string;
      propagator?: string;
    };
    return {
      configured: true,
      status: json.status === 'UP' ? 'UP' : 'UNAVAILABLE',
      url: baseUrl,
      runtime: json.runtime,
      orekitVersion: json.orekitVersion || '12.1.2',
      propagator: json.propagator,
      detail: `Connected to ${json.runtime || 'Java 21'} + Orekit ${json.orekitVersion || '12.1.2'} (${json.propagator || 'OrekitKeplerPropagator'}).`,
    };
  } catch (err) {
    return {
      configured: true,
      status: 'UNAVAILABLE',
      url: baseUrl,
      detail: err instanceof Error ? err.message : 'Unable to reach Java computation service.',
    };
  }
}

export async function callJavaPolymorphismDemo(): Promise<JavaPolymorphismRow[]> {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    throw new Error('JAVA_COMPUTE_URL is not configured.');
  }
  const res = await fetch(`${baseUrl}/api/java/polymorphism-demo`, {
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) {
    throw new Error(`Java /api/java/polymorphism-demo returned HTTP ${res.status}`);
  }
  return (await res.json()) as JavaPolymorphismRow[];
}

export async function callJavaPropagate(
  obj: OrbitalObject,
  timestampUtc: string,
  durationMinutes: number,
  samples: number,
): Promise<{
  state: PropagatedState;
  trajectory: PropagatedState[];
}> {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    throw new Error('JAVA_COMPUTE_URL is not configured.');
  }

  const res = await fetch(`${baseUrl}/api/java/propagate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      object: toJavaDto(obj),
      targetTimeUtc: timestampUtc,
      durationMinutes,
      samples,
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    throw new Error(`Java /api/java/propagate failed with HTTP ${res.status}`);
  }

  type RawJavaPosition = {
    xKm?: number;
    yKm?: number;
    zKm?: number;
    x?: number;
    y?: number;
    z?: number;
  };
  type RawJavaVelocity = {
    vxKmS?: number;
    vyKmS?: number;
    vzKmS?: number;
    vx?: number;
    vy?: number;
    vz?: number;
  };
  type RawJavaState = {
    noradId: string;
    timestampUtc: string;
    positionKm: RawJavaPosition;
    velocityKmS: RawJavaVelocity;
    latitudeDeg: number;
    longitudeDeg: number;
    altitudeKm: number;
  };

  const json = (await res.json()) as {
    state: RawJavaState;
    trajectory: RawJavaState[];
  };

  const mapState = (s: RawJavaState): PropagatedState => {
    const x = s.positionKm?.xKm ?? s.positionKm?.x ?? 0;
    const y = s.positionKm?.yKm ?? s.positionKm?.y ?? 0;
    const z = s.positionKm?.zKm ?? s.positionKm?.z ?? 0;
    const vx = s.velocityKmS?.vxKmS ?? s.velocityKmS?.vx ?? 0;
    const vy = s.velocityKmS?.vyKmS ?? s.velocityKmS?.vy ?? 0;
    const vz = s.velocityKmS?.vzKmS ?? s.velocityKmS?.vz ?? 0;
    const speed = Math.sqrt(vx ** 2 + vy ** 2 + vz ** 2);
    return {
      objectId: obj.id,
      noradId: s.noradId,
      timestampUtc: s.timestampUtc,
      eciKm: { x, y, z },
      velocityEciKmS: { vx, vy, vz },
      speedKmS: Number(speed.toFixed(4)),
      latitudeDeg: s.latitudeDeg,
      longitudeDeg: s.longitudeDeg,
      altitudeKm: s.altitudeKm,
      provenance: 'PROPAGATED',
    };
  };

  return {
    state: mapState(json.state),
    trajectory: json.trajectory.map(mapState),
  };
}

export async function callJavaScreen(
  population: OrbitalObject[],
  params: ScreeningParameters,
  existingConjunctions: ConjunctionEvent[],
  nextRunId: number,
  nextConjIdStart: number,
  triggeredBy: string,
  cfg: SystemConfig,
): Promise<{
  run: ScreeningRun;
  newConjunctions: ConjunctionEvent[];
}> {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    throw new Error('JAVA_COMPUTE_URL is not configured.');
  }

  const filtered = population.filter((o) => {
    if (!params.categories.includes(o.category)) return false;
    if (params.dataMode === 'DEMO') return o.provenance === 'DEMO' || o.provenance === 'SIMULATED';
    if (params.dataMode === 'SOURCE') return o.provenance === 'SOURCE';
    return true;
  });

  const startedAtUtc = new Date().toISOString();
  const res = await fetch(`${baseUrl}/api/java/screen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      population: filtered.map(toJavaDto),
      windowStartUtc: params.startTimeUtc,
      windowEndUtc: params.endTimeUtc,
      stepSeconds: params.stepSeconds,
      thresholdKm: params.thresholdKm,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`Java /api/java/screen failed with HTTP ${res.status}`);
  }

  const javaRes = (await res.json()) as {
    runCode: string;
    computedAtUtc: string;
    objectsEvaluated: number;
    thresholdKm: number;
    stepSeconds: number;
    engineVersion?: string;
    algorithmVersion?: string;
    provenance?: string;
    candidates: Array<{
      cdmCode: string;
      primaryNoradId: string;
      primaryName: string;
      secondaryNoradId: string;
      secondaryName: string;
      tcaUtc: string;
      missDistanceM: number;
      relativeVelocityKmS: number;
      relativePositionKm: {
        xKm?: number;
        yKm?: number;
        zKm?: number;
        dx?: number;
        dy?: number;
        dz?: number;
      };
      screeningScore: number;
      riskLevel: ConjunctionEvent['riskLevel'];
      provenance?: string;
    }>;
  };

  const resolvedVersion =
    javaRes.engineVersion ||
    javaRes.algorithmVersion ||
    'NeuraSpace-Java21-OrekitEngine v2.0';
  const completedAtUtc = javaRes.computedAtUtc || new Date().toISOString();
  const seenPairs = new Set<string>();
  const existingCdmCodes = new Set<string>();
  for (const c of existingConjunctions) {
    seenPairs.add(`${c.primaryNorad}:${c.secondaryNorad}`);
    seenPairs.add(`${c.secondaryNorad}:${c.primaryNorad}`);
    existingCdmCodes.add(c.cdmCode);
  }
  const byNorad = new Map(filtered.map((o) => [o.noradId, o]));
  let nextId = nextConjIdStart;
  const newConjunctions: ConjunctionEvent[] = [];

  for (const jc of javaRes.candidates || []) {
    const pairKey = `${jc.primaryNoradId}:${jc.secondaryNoradId}`;
    const revKey = `${jc.secondaryNoradId}:${jc.primaryNoradId}`;
    if (seenPairs.has(pairKey) || seenPairs.has(revKey)) continue;
    const pObj = byNorad.get(jc.primaryNoradId);
    const sObj = byNorad.get(jc.secondaryNoradId);
    if (!pObj || !sObj) continue;

    seenPairs.add(pairKey);
    seenPairs.add(revKey);
    const assignedId = nextId++;
    const cdmCode = existingCdmCodes.has(jc.cdmCode)
      ? `${jc.cdmCode}-${assignedId}`.slice(0, 40)
      : jc.cdmCode;
    existingCdmCodes.add(cdmCode);

    const tcaMs = Date.parse(jc.tcaUtc);
    const timeToTcaHours = Number(Math.max(0.1, (tcaMs - Date.now()) / 3600_000).toFixed(1));
    const relPos = jc.relativePositionKm ?? {};
    const dx = relPos.xKm ?? relPos.dx ?? 0;
    const dy = relPos.yKm ?? relPos.dy ?? 0;
    const dz = relPos.zKm ?? relPos.dz ?? 0;
    // Covariance is not available from Java/Orekit GP screening; Pc remains null and screeningScore is strictly heuristic.
    const covarianceAvailable = false;
    const collisionProbability: number | null = null;
    const riskLevel = classifyRiskByDistanceAndScore(
      jc.missDistanceM,
      collisionProbability,
      cfg,
    );

    newConjunctions.push({
      id: assignedId,
      cdmCode,
      screeningRunId: nextRunId,
      primaryId: pObj.id,
      primaryNorad: pObj.noradId,
      primaryName: pObj.name,
      secondaryId: sObj.id,
      secondaryNorad: sObj.noradId,
      secondaryName: sObj.name,
      secondaryCategory: sObj.category,
      tcaUtc: jc.tcaUtc,
      timeToTcaHours,
      missDistanceM: Number(jc.missDistanceM.toFixed(1)),
      relativeVelocityKmS: Number(jc.relativeVelocityKmS.toFixed(2)),
      relativePositionKm: {
        dx: Number(dx.toFixed(3)),
        dy: Number(dy.toFixed(3)),
        dz: Number(dz.toFixed(3)),
      },
      screeningThresholdKm: params.thresholdKm,
      windowStartUtc: params.startTimeUtc,
      windowEndUtc: params.endTimeUtc,
      primaryEpochUtc: pObj.epochUtc,
      secondaryEpochUtc: sObj.epochUtc,
      computedAtUtc: completedAtUtc,
      algorithmVersion: resolvedVersion,
      screeningScore: Number(jc.screeningScore.toFixed(1)),
      covarianceAvailable,
      combinedRadiusM: Number((pObj.hardBodyRadiusM + sObj.hardBodyRadiusM).toFixed(1)),
      sigmaXM: null,
      sigmaYM: null,
      collisionProbability,
      riskLevel,
      mitigated: false,
      altitudeKm: pObj.altitudeKm,
      provenance: 'COMPUTED',
    });
  }

  const run: ScreeningRun = {
    id: nextRunId,
    runCode: javaRes.runCode || `SCR-JAVA-${nextRunId}`,
    startedAtUtc,
    completedAtUtc,
    status: 'COMPLETED',
    parameters: params,
    objectsEvaluated: javaRes.objectsEvaluated ?? filtered.length,
    candidatesFound: newConjunctions.length,
    failuresCount: 0,
    engineVersion: resolvedVersion,
    triggeredBy,
    provenance: 'COMPUTED',
  };

  return { run, newConjunctions };
}

export async function callJavaManeuverCheck(
  primary: OrbitalObject,
  secondary: OrbitalObject,
  direction: BurnDirection,
  deltaVMps: number,
  leadTimeHours: number,
  tcaUtc: string,
): Promise<JavaManeuverComparison> {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    throw new Error('JAVA_COMPUTE_URL is not configured.');
  }
  const res = await fetch(`${baseUrl}/api/java/maneuver`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      primary: toJavaDto(primary),
      secondary: toJavaDto(secondary),
      direction,
      deltaVMps,
      leadTimeHours,
      tcaUtc,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Java /api/java/maneuver failed with HTTP ${res.status}`);
  }
  return (await res.json()) as JavaManeuverComparison;
}

export function buildScreeningParams(
  body: Record<string, unknown>,
  cfg: SystemConfig,
): ScreeningParameters {
  const startMs = body.startTimeUtc ? Date.parse(String(body.startTimeUtc)) : Date.now();
  const windowHours = cfg.defaultWindowHours || 24;
  const endMs = body.endTimeUtc
    ? Date.parse(String(body.endTimeUtc))
    : startMs + windowHours * 3600_000;
  return {
    startTimeUtc: new Date(startMs).toISOString(),
    endTimeUtc: new Date(endMs).toISOString(),
    stepSeconds: body.stepSeconds ? Number(body.stepSeconds) : cfg.defaultStepSeconds,
    thresholdKm: body.thresholdKm ? Number(body.thresholdKm) : cfg.defaultThresholdKm,
    categories:
      Array.isArray(body.categories) && body.categories.length > 0
        ? (body.categories as OrbitalObject['category'][])
        : ['SATELLITE', 'DEBRIS', 'ROCKET_BODY'],
    dataMode: (body.dataMode as DataMode) || 'MIXED',
  };
}
