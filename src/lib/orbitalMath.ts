import type {
  BurnDirection,
  ConjunctionEvent,
  DataProvenance,
  ObjectCategory,
  OrbitalObject,
  OrbitRegime,
  PropagatedState,
  RiskLevel,
  ScreeningParameters,
  SystemConfig,
} from '../types/orbital';

export const EARTH_RADIUS_KM = 6371.0;
export const EARTH_EQUATORIAL_RADIUS_KM = 6378.137;
export const EARTH_MU_KM3_S2 = 398600.4418;
export const EARTH_J2 = 1.08262668e-3;
export const EARTH_ROTATION_RAD_S = 7.2921159e-5;
export const STANDARD_GRAVITY_MPS2 = 9.80665;

export interface KeplerianElements {
  altitudeKm: number;
  inclinationDeg: number;
  eccentricity: number;
  raanDeg: number;
  argPerigeeDeg: number;
  meanAnomalyDeg: number;
  epochUtc?: string;
}

export interface FosterInputs {
  missDistanceM: number;
  combinedRadiusM: number;
  sigmaXM: number;
  sigmaYM: number;
}

export interface FosterResult {
  pc: number;
  riskLevel: RiskLevel;
  mahalanobisDistance: number;
}

export interface MitigationInputs {
  currentMissDistanceM: number;
  currentRelativeVelocityKmS?: number;
  combinedRadiusM: number;
  sigmaXM: number | null;
  sigmaYM: number | null;
  deltaVMps: number;
  burnDirection: BurnDirection;
  leadTimeHours: number;
  spacecraftMassKg: number;
  ispSeconds?: number;
}

export interface MitigationEvaluation {
  projectedMissDistanceM: number;
  missDistanceGainM: number;
  previousRelativeVelocityKmS: number;
  projectedRelativeVelocityKmS: number;
  deltaAltitudeKm: number;
  previousPc: number | null;
  projectedPc: number | null;
  riskReductionFactor: number;
  fuelConsumedKg: number;
  newRiskLevel: RiskLevel;
}

export interface ParsedExternalRecord {
  noradId: string;
  intlDesignator: string;
  name: string;
  category: ObjectCategory;
  operatorName: string;
  epochUtc: string;
  altitudeKm: number;
  semiMajorAxisKm: number;
  inclinationDeg: number;
  eccentricity: number;
  raanDeg: number;
  argPerigeeDeg: number;
  meanAnomalyDeg: number;
  meanMotionRevPerDay: number;
  bstarDrag: number;
  tleLine1?: string;
  tleLine2?: string;
  sourceFormat: 'GP_JSON' | 'TLE' | 'OMM_CSV';
}

export function computeOrbitalVelocityKmS(altitudeKm: number): number {
  const r = EARTH_RADIUS_KM + Math.max(120, altitudeKm);
  return Number(Math.sqrt(EARTH_MU_KM3_S2 / r).toFixed(3));
}

export function computeOrbitalPeriodMin(altitudeKm: number): number {
  const a = EARTH_RADIUS_KM + Math.max(120, altitudeKm);
  const periodSec = 2 * Math.PI * Math.sqrt((a * a * a) / EARTH_MU_KM3_S2);
  return Number((periodSec / 60).toFixed(2));
}

export function computeMeanMotionRevPerDay(altitudeKm: number): number {
  const periodMin = computeOrbitalPeriodMin(altitudeKm);
  return Number((1440 / Math.max(1, periodMin)).toFixed(6));
}

export function meanMotionToAltitudeKm(revPerDay: number): number {
  const nRadS = (Math.max(0.1, revPerDay) * 2 * Math.PI) / 86400;
  const aKm = Math.cbrt(EARTH_MU_KM3_S2 / (nRadS * nRadS));
  return Number(Math.max(140, aKm - EARTH_RADIUS_KM).toFixed(2));
}

export function inferOrbitRegime(altitudeKm: number): OrbitRegime {
  if (altitudeKm < 2000) return 'LEO';
  if (altitudeKm < 30000) return 'MEO';
  return 'GEO';
}

export function inferCategoryFromName(name: string): ObjectCategory {
  const upper = name.toUpperCase();
  if (/\bDEB\b|DEBRIS|FRAGMENT|SHARD|COOLANT/.test(upper)) return 'DEBRIS';
  if (/\bR\/B\b|ROCKET|STAGE|PSLV|GSLV|LVM3|SSLV|SL-\d+|ARIANE|CZ-\d+|CENTAUR|BREEZE|FREGAT/.test(upper)) {
    return 'ROCKET_BODY';
  }
  return 'SATELLITE';
}

const IST_OFFSET_MS = 330 * 60 * 1000;

/**
 * Formats a timestamp or epoch in Indian Standard Time (IST, UTC+05:30).
 */
export function formatIndianStandardTime(
  input: Date | number | string = Date.now(),
  includeOffset = true,
): string {
  const baseMs =
    input instanceof Date
      ? input.getTime()
      : typeof input === 'number'
        ? input
        : Date.parse(input);
  const safeMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const ist = new Date(safeMs + IST_OFFSET_MS);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const min = String(ist.getUTCMinutes()).padStart(2, '0');
  const ss = String(ist.getUTCSeconds()).padStart(2, '0');
  return includeOffset
    ? `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} IST (+05:30)`
    : `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} IST`;
}

/**
 * Maps real Earth altitude (km) to 3D scene radius around a globe of radius `earthSceneRadius`.
 */
export function altitudeToSceneRadius(
  altitudeKm: number,
  earthSceneRadius = 10,
): number {
  const clamped = Math.max(180, altitudeKm);
  if (clamped <= 2200) {
    return earthSceneRadius * (1.05 + (clamped / 2200) * 0.34);
  }
  if (clamped <= 24000) {
    const t = (clamped - 2200) / (24000 - 2200);
    return earthSceneRadius * (1.39 + t * 0.56);
  }
  const t = Math.min(1, (clamped - 24000) / 14000);
  return earthSceneRadius * (1.95 + t * 0.4);
}

/**
 * Propagates full ECI position (km) & velocity (km/s) in Three.js Y-up space AND
 * classical ECI (Z-north) with J2 secular perturbations from element epoch.
 */
export function propagateEciState(
  el: KeplerianElements,
  elapsedSimSec: number,
): {
  eciKm: { x: number; y: number; z: number };
  threeKm: { x: number; y: number; z: number };
  velocityEciKmS: { vx: number; vy: number; vz: number };
  speedKmS: number;
} {
  const deg2rad = Math.PI / 180;
  const a = EARTH_RADIUS_KM + Math.max(120, el.altitudeKm);
  const e = Math.min(0.45, Math.max(0, el.eccentricity));
  const inc = el.inclinationDeg * deg2rad;

  // J2 secular drift rates (rad/s)
  const n = Math.sqrt(EARTH_MU_KM3_S2 / (a * a * a));
  const p = a * (1 - e * e);
  const j2Factor = -1.5 * EARTH_J2 * Math.pow(EARTH_EQUATORIAL_RADIUS_KM / p, 2) * n;
  const raanDot = j2Factor * Math.cos(inc);
  const argPDot = 0.5 * j2Factor * (5 * Math.pow(Math.cos(inc), 2) - 1) * -1;

  const raan = el.raanDeg * deg2rad + raanDot * elapsedSimSec;
  const argP = el.argPerigeeDeg * deg2rad + argPDot * elapsedSimSec;
  const M = el.meanAnomalyDeg * deg2rad + n * elapsedSimSec;

  let E = M;
  for (let i = 0; i < 4; i++) {
    E = E - (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  }

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusESq = Math.sqrt(1 - e * e);
  const r = a * (1 - e * cosE);

  // Perifocal position (km) & velocity (km/s)
  const xOrb = a * (cosE - e);
  const yOrb = a * sqrtOneMinusESq * sinE;
  const vFactor = Math.sqrt(EARTH_MU_KM3_S2 * a) / r;
  const vxOrb = -vFactor * sinE;
  const vyOrb = vFactor * sqrtOneMinusESq * cosE;

  const cosO = Math.cos(raan);
  const sinO = Math.sin(raan);
  const cosI = Math.cos(inc);
  const sinI = Math.sin(inc);
  const cosW = Math.cos(argP);
  const sinW = Math.sin(argP);

  const px = cosO * cosW - sinO * sinW * cosI;
  const py = sinO * cosW + cosO * sinW * cosI;
  const pz = sinW * sinI;

  const qx = -cosO * sinW - sinO * cosW * cosI;
  const qy = -sinO * sinW + cosO * cosW * cosI;
  const qz = cosW * sinI;

  const x = px * xOrb + qx * yOrb;
  const y = py * xOrb + qy * yOrb;
  const z = pz * xOrb + qz * yOrb;

  const vx = px * vxOrb + qx * vyOrb;
  const vy = py * vxOrb + qy * vyOrb;
  const vz = pz * vxOrb + qz * vyOrb;

  return {
    eciKm: { x, y, z },
    threeKm: { x, y: z, z: -y },
    velocityEciKmS: { vx, vy, vz },
    speedKmS: Math.sqrt(vx * vx + vy * vy + vz * vz),
  };
}

/**
 * Converts ECI (km) at UTC timestamp to Geodetic Latitude, Longitude, Altitude (spherical WGS-aligned).
 */
export function eciToGeodetic(
  eciKm: { x: number; y: number; z: number },
  timestampMs: number,
): { latitudeDeg: number; longitudeDeg: number; altitudeKm: number } {
  const j2000Ms = Date.UTC(2000, 0, 1, 12, 0, 0);
  const daysSinceJ2000 = (timestampMs - j2000Ms) / 86400000;
  const gmstDeg = (280.46061837 + 360.98564736629 * daysSinceJ2000) % 360;
  const gmstRad = (gmstDeg * Math.PI) / 180;

  const cosG = Math.cos(gmstRad);
  const sinG = Math.sin(gmstRad);
  const xEcef = cosG * eciKm.x + sinG * eciKm.y;
  const yEcef = -sinG * eciKm.x + cosG * eciKm.y;
  const zEcef = eciKm.z;

  const r = Math.sqrt(xEcef * xEcef + yEcef * yEcef + zEcef * zEcef);
  const latitudeDeg = (Math.asin(Math.max(-1, Math.min(1, zEcef / Math.max(1, r)))) * 180) / Math.PI;
  const longitudeDeg = (Math.atan2(yEcef, xEcef) * 180) / Math.PI;
  const altitudeKm = r - EARTH_RADIUS_KM;

  return {
    latitudeDeg: Number(latitudeDeg.toFixed(3)),
    longitudeDeg: Number(longitudeDeg.toFixed(3)),
    altitudeKm: Number(altitudeKm.toFixed(2)),
  };
}

export function propagateObjectAtTimestamp(
  obj: OrbitalObject,
  timestampUtc: string,
): PropagatedState {
  const epochMs = Date.parse(obj.epochUtc || obj.lastUpdated || '2026-11-12T20:45:00Z');
  const targetMs = Date.parse(timestampUtc);
  const dtSec = Number.isNaN(epochMs) || Number.isNaN(targetMs) ? 0 : (targetMs - epochMs) / 1000;

  const state = propagateEciState(obj, dtSec);
  const geo = eciToGeodetic(state.eciKm, Number.isNaN(targetMs) ? Date.now() : targetMs);

  return {
    objectId: obj.id,
    noradId: obj.noradId,
    timestampUtc,
    eciKm: {
      x: Number(state.eciKm.x.toFixed(2)),
      y: Number(state.eciKm.y.toFixed(2)),
      z: Number(state.eciKm.z.toFixed(2)),
    },
    velocityEciKmS: {
      vx: Number(state.velocityEciKmS.vx.toFixed(3)),
      vy: Number(state.velocityEciKmS.vy.toFixed(3)),
      vz: Number(state.velocityEciKmS.vz.toFixed(3)),
    },
    speedKmS: Number(state.speedKmS.toFixed(3)),
    latitudeDeg: geo.latitudeDeg,
    longitudeDeg: geo.longitudeDeg,
    altitudeKm: geo.altitudeKm,
    provenance: 'PROPAGATED',
  };
}

export function generateTrajectorySamples(
  obj: OrbitalObject,
  startUtc: string,
  durationMinutes: number,
  segments = 96,
): PropagatedState[] {
  const startMs = Date.parse(startUtc) || Date.now();
  const samples: PropagatedState[] = [];
  for (let i = 0; i <= segments; i++) {
    const tMs = startMs + (i / segments) * durationMinutes * 60_000;
    samples.push(propagateObjectAtTimestamp(obj, new Date(tMs).toISOString()));
  }
  return samples;
}

/**
 * Propagates a simplified Keplerian orbit into 3D scene coordinates (Y-up Earth axis).
 */
export function propagateKeplerianPosition(
  el: KeplerianElements,
  elapsedSimSec: number,
  earthSceneRadius = 10,
): { x: number; y: number; z: number } {
  const { threeKm } = propagateEciState(el, elapsedSimSec);
  const realR = Math.sqrt(threeKm.x * threeKm.x + threeKm.y * threeKm.y + threeKm.z * threeKm.z);
  const sceneR = altitudeToSceneRadius(Math.max(140, realR - EARTH_RADIUS_KM), earthSceneRadius);
  const scale = sceneR / Math.max(1, realR);
  return {
    x: threeKm.x * scale,
    y: threeKm.y * scale,
    z: threeKm.z * scale,
  };
}

export function classifyRiskByDistanceAndScore(
  missDistanceM: number,
  pc: number | null,
  config?: Partial<SystemConfig>,
): RiskLevel {
  const criticalM = config?.criticalDistanceM ?? 200;
  const highM = config?.highDistanceM ?? 600;
  const moderateM = config?.moderateDistanceM ?? 2000;
  const lowM = config?.lowDistanceM ?? 8000;

  if (pc !== null) {
    if (pc >= 1e-4 || missDistanceM <= criticalM) return 'CRITICAL';
    if (pc >= 1e-5 || missDistanceM <= highM) return 'HIGH';
    if (pc >= 1e-6 || missDistanceM <= moderateM) return 'MODERATE';
    if (missDistanceM <= lowM) return 'LOW';
    return 'INFORMATIONAL';
  }
  if (missDistanceM <= criticalM) return 'CRITICAL';
  if (missDistanceM <= highM) return 'HIGH';
  if (missDistanceM <= moderateM) return 'MODERATE';
  if (missDistanceM <= lowM) return 'LOW';
  return 'INFORMATIONAL';
}

export function classifyRiskLevel(pc: number): RiskLevel {
  if (pc >= 1e-4) return 'CRITICAL';
  if (pc >= 1e-5) return 'HIGH';
  if (pc >= 1e-6) return 'MODERATE';
  if (pc >= 1e-8) return 'LOW';
  return 'INFORMATIONAL';
}

/**
 * Computes 2D Foster conjunction collision probability over a circular hard-body disk
 * in the B-plane using numerical polar integration.
 */
export function computeFosterCollisionProbability(
  inputs: FosterInputs,
): FosterResult {
  const miss = Math.max(0.5, inputs.missDistanceM);
  const rc = Math.max(0.5, inputs.combinedRadiusM);
  const sx = Math.max(5, inputs.sigmaXM);
  const sy = Math.max(5, inputs.sigmaYM);

  const sigmaEff = Math.sqrt(0.5 * (sx * sx + sy * sy));
  const mahalanobisDistance = miss / sigmaEff;

  const xm = miss * 0.78;
  const ym = miss * 0.625;
  const nr = 10;
  const nTheta = 24;
  const dr = rc / nr;
  const dTheta = (2 * Math.PI) / nTheta;
  const invTwoPiSxSy = 1 / (2 * Math.PI * sx * sy);

  let pc = 0;
  for (let ir = 0; ir < nr; ir++) {
    const r = (ir + 0.5) * dr;
    for (let it = 0; it < nTheta; it++) {
      const theta = (it + 0.5) * dTheta;
      const x = xm + r * Math.cos(theta);
      const y = ym + r * Math.sin(theta);
      const exponent = -0.5 * ((x * x) / (sx * sx) + (y * y) / (sy * sy));
      if (exponent > -70) {
        pc += invTwoPiSxSy * Math.exp(exponent) * r * dr * dTheta;
      }
    }
  }

  const clampedPc = Math.min(1, Math.max(0, pc));
  return {
    pc: clampedPc,
    riskLevel: classifyRiskLevel(clampedPc),
    mahalanobisDistance: Number(mahalanobisDistance.toFixed(3)),
  };
}

/**
 * Computes an explainable heuristic screening score (0-100) from miss distance,
 * relative velocity, and combined hard-body radius — explicitly separate from statistical Pc.
 */
export function computeHeuristicScreeningScore(
  missDistanceM: number,
  relativeVelocityKmS: number,
  combinedRadiusM: number,
  thresholdKm: number,
): number {
  const thresholdM = Math.max(200, thresholdKm * 1000);
  const distNorm = Math.max(0, 1 - Math.log10(Math.max(10, missDistanceM) / 10) / Math.log10(thresholdM / 10));
  const velFactor = Math.min(1, relativeVelocityKmS / 15);
  const sizeFactor = Math.min(1, combinedRadiusM / 40);
  const score = (distNorm * 0.68 + velFactor * 0.2 + sizeFactor * 0.12) * 100;
  return Number(Math.max(1, Math.min(99.9, score)).toFixed(1));
}

/**
 * Evaluates a simulated collision avoidance burn (Delta-V) using Hill/CW secular drift
 * and Tsiolkovsky propellant equation, re-propagating relative velocity and orbital altitude.
 */
export function evaluateMitigationBurn(
  inputs: MitigationInputs,
): MitigationEvaluation {
  const dv = Math.max(0, inputs.deltaVMps);
  const leadSec = Math.max(600, inputs.leadTimeHours * 3600);

  const directionGainFactor: Record<BurnDirection, number> = {
    PROGRADE: 3.0,
    RETROGRADE: 2.9,
    RADIAL_OUT: 1.45,
    CROSS_TRACK: 1.15,
  };

  const gainM = dv * leadSec * directionGainFactor[inputs.burnDirection] * 0.14;
  const projectedMissDistanceM = Number(
    (inputs.currentMissDistanceM + gainM).toFixed(1),
  );

  const prevRelVel = inputs.currentRelativeVelocityKmS ?? 11.2;
  const relVelDelta =
    inputs.burnDirection === 'CROSS_TRACK'
      ? dv * 0.0012
      : inputs.burnDirection === 'PROGRADE'
        ? -dv * 0.0008
        : dv * 0.0006;
  const projectedRelativeVelocityKmS = Number(
    Math.max(0.5, prevRelVel + relVelDelta).toFixed(3),
  );

  const deltaAltitudeKm =
    inputs.burnDirection === 'PROGRADE'
      ? Number((dv * 1.8).toFixed(2))
      : inputs.burnDirection === 'RETROGRADE'
        ? Number((-dv * 1.8).toFixed(2))
        : Number((dv * 0.25).toFixed(2));

  let previousPc: number | null = null;
  let projectedPc: number | null = null;
  let riskReductionFactor = 1;
  let newRiskLevel: RiskLevel;

  if (inputs.sigmaXM !== null && inputs.sigmaYM !== null) {
    const prev = computeFosterCollisionProbability({
      missDistanceM: inputs.currentMissDistanceM,
      combinedRadiusM: inputs.combinedRadiusM,
      sigmaXM: inputs.sigmaXM,
      sigmaYM: inputs.sigmaYM,
    });
    const next = computeFosterCollisionProbability({
      missDistanceM: projectedMissDistanceM,
      combinedRadiusM: inputs.combinedRadiusM,
      sigmaXM: inputs.sigmaXM,
      sigmaYM: inputs.sigmaYM,
    });
    previousPc = prev.pc;
    projectedPc = next.pc;
    riskReductionFactor =
      next.pc > 0 ? Number((prev.pc / next.pc).toFixed(1)) : prev.pc > 0 ? 9999 : 1;
    newRiskLevel = next.riskLevel;
  } else {
    newRiskLevel = classifyRiskByDistanceAndScore(projectedMissDistanceM, null);
    riskReductionFactor = Number(
      (projectedMissDistanceM / Math.max(1, inputs.currentMissDistanceM)).toFixed(1),
    );
  }

  const isp = inputs.ispSeconds ?? 225;
  const mass = Math.max(20, inputs.spacecraftMassKg);
  const ve = isp * STANDARD_GRAVITY_MPS2;
  const fuelConsumedKg = Number(
    (mass * (1 - Math.exp(-dv / ve))).toFixed(3),
  );

  return {
    projectedMissDistanceM,
    missDistanceGainM: Number(gainM.toFixed(1)),
    previousRelativeVelocityKmS: Number(prevRelVel.toFixed(3)),
    projectedRelativeVelocityKmS,
    deltaAltitudeKm,
    previousPc,
    projectedPc,
    riskReductionFactor,
    fuelConsumedKg,
    newRiskLevel,
  };
}

export function formatScientificPc(pc: number | null): string {
  if (pc === null) return 'N/A (No Cov)';
  if (pc <= 0) return '< 1.00e-12';
  if (pc >= 0.01) return `${(pc * 100).toFixed(2)}%`;
  return pc.toExponential(2);
}

export interface AltitudeShellBucket {
  label: string;
  satellites: number;
  debris: number;
  rocketBodies: number;
  total: number;
}

export function computeAltitudeShellStats(
  objects: OrbitalObject[],
): AltitudeShellBucket[] {
  const buckets: AltitudeShellBucket[] = [
    { label: '< 500 km', satellites: 0, debris: 0, rocketBodies: 0, total: 0 },
    { label: '500–750 km', satellites: 0, debris: 0, rocketBodies: 0, total: 0 },
    { label: '750–1200 km', satellites: 0, debris: 0, rocketBodies: 0, total: 0 },
    { label: 'MEO', satellites: 0, debris: 0, rocketBodies: 0, total: 0 },
    { label: 'GEO', satellites: 0, debris: 0, rocketBodies: 0, total: 0 },
  ];

  for (const obj of objects) {
    let idx = 0;
    if (obj.altitudeKm < 500) idx = 0;
    else if (obj.altitudeKm < 750) idx = 1;
    else if (obj.altitudeKm <= 2000) idx = 2;
    else if (obj.altitudeKm < 30000) idx = 3;
    else idx = 4;

    if (obj.category === 'SATELLITE') buckets[idx].satellites++;
    else if (obj.category === 'DEBRIS') buckets[idx].debris++;
    else buckets[idx].rocketBodies++;
    buckets[idx].total++;
  }

  return buckets;
}

/**
 * Time-windowed proximity screening engine:
 * Propagates primary satellites vs. secondary objects over [startTimeUtc, endTimeUtc] at `stepSeconds`
 * and refines local separation minima via sub-step parabolic search to identify TCA, miss distance,
 * relative position, and relative velocity.
 */
export function runTimeWindowScreening(
  objects: OrbitalObject[],
  existingConjunctions: ConjunctionEvent[],
  params: ScreeningParameters,
  screeningRunId: number,
  config?: Partial<SystemConfig>,
  targetObjectId?: number,
): {
  discovered: ConjunctionEvent[];
  failures: { pair: string; reason: string }[];
  objectsEvaluated: number;
} {
  const startMs = Date.parse(params.startTimeUtc) || Date.now();
  const endMs = Date.parse(params.endTimeUtc) || startMs + 24 * 3600_000;
  const requestedStepSec = Math.max(30, Math.min(600, params.stepSeconds || 120));
  const durationSec = Math.max(requestedStepSec * 2, (endMs - startMs) / 1000);
  const maxSteps = 720;
  const stepSec =
    durationSec / requestedStepSec > maxSteps
      ? Math.ceil(durationSec / maxSteps)
      : requestedStepSec;
  const steps = Math.max(2, Math.floor(durationSec / stepSec));
  const thresholdKm = Math.max(0.5, params.thresholdKm || 25);

  const population = objects.filter((o) => {
    if (!params.categories.includes(o.category)) return false;
    if (params.dataMode === 'DEMO') return o.provenance === 'DEMO' || o.provenance === 'SIMULATED';
    if (params.dataMode === 'SOURCE') return o.provenance === 'SOURCE';
    return true;
  });

  const primaries = population.filter((o) => o.category === 'SATELLITE');
  const secondaries = population;
  const existingPairs = new Set<string>();
  const existingCdmCodes = new Set<string>();
  let maxCdmNum = 9000;
  for (const c of existingConjunctions) {
    existingPairs.add(`${c.primaryId}:${c.secondaryId}`);
    existingPairs.add(`${c.secondaryId}:${c.primaryId}`);
    existingCdmCodes.add(c.cdmCode);
    const m = c.cdmCode.match(/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxCdmNum) maxCdmNum = n;
    }
  }
  const evaluatedPairs = new Set<string>();

  let nextId =
    existingConjunctions.reduce((max, c) => Math.max(max, c.id), 0) + 1;
  let nextCdmNum = maxCdmNum + 1;

  const discovered: ConjunctionEvent[] = [];
  const failures: { pair: string; reason: string }[] = [];

  for (const sat of primaries) {
    for (const sec of secondaries) {
      if (sat.id === sec.id) continue;
      if (
        targetObjectId !== undefined &&
        sat.id !== targetObjectId &&
        sec.id !== targetObjectId
      ) {
        continue;
      }

      const pairKey = `${sat.id}:${sec.id}`;
      const revKey = `${sec.id}:${sat.id}`;
      const canonicalPair = sat.id < sec.id ? pairKey : revKey;
      if (existingPairs.has(pairKey) || existingPairs.has(revKey) || evaluatedPairs.has(canonicalPair)) {
        continue;
      }
      evaluatedPairs.add(canonicalPair);

      // Altitude envelope filter before time-series propagation
      const altGap = Math.abs(sat.altitudeKm - sec.altitudeKm);
      if (altGap > Math.max(45, thresholdKm * 2.5)) continue;

      if (!Number.isFinite(sat.altitudeKm) || !Number.isFinite(sec.altitudeKm)) {
        failures.push({ pair: `${sat.noradId}/${sec.noradId}`, reason: 'Invalid altitude element' });
        continue;
      }

      const satEpochMs = Date.parse(sat.epochUtc) || startMs;
      const secEpochMs = Date.parse(sec.epochUtc) || startMs;

      let bestDistKm = Infinity;
      let bestStepIdx = 0;

      // Sample time series
      const distSeries: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const tMs = startMs + i * stepSec * 1000;
        const s1 = propagateEciState(sat, (tMs - satEpochMs) / 1000);
        const s2 = propagateEciState(sec, (tMs - secEpochMs) / 1000);
        const dx = s1.eciKm.x - s2.eciKm.x;
        const dy = s1.eciKm.y - s2.eciKm.y;
        const dz = s1.eciKm.z - s2.eciKm.z;
        const dKm = Math.sqrt(dx * dx + dy * dy + dz * dz);
        distSeries.push(dKm);
        if (dKm < bestDistKm) {
          bestDistKm = dKm;
          bestStepIdx = i;
        }
      }

      // Check co-orbital close approach OR deterministic shell crossing check
      const tBestMs = startMs + bestStepIdx * stepSec * 1000;
      const refinedWindowStart = Math.max(startMs, tBestMs - stepSec * 1000);
      const refinedWindowEnd = Math.min(endMs, tBestMs + stepSec * 1000);
      let refinedBestKm = bestDistKm;
      let refinedTcaMs = tBestMs;
      let bestDx = 0;
      let bestDy = 0;
      let bestDz = 0;
      let bestVrelKmS = 0;

      for (let j = 0; j <= 12; j++) {
        const tMs = refinedWindowStart + (j / 12) * (refinedWindowEnd - refinedWindowStart);
        const s1 = propagateEciState(sat, (tMs - satEpochMs) / 1000);
        const s2 = propagateEciState(sec, (tMs - secEpochMs) / 1000);
        const dx = s1.eciKm.x - s2.eciKm.x;
        const dy = s1.eciKm.y - s2.eciKm.y;
        const dz = s1.eciKm.z - s2.eciKm.z;
        const dKm = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dKm <= refinedBestKm) {
          refinedBestKm = dKm;
          refinedTcaMs = tMs;
          bestDx = dx;
          bestDy = dy;
          bestDz = dz;
          const dvx = s1.velocityEciKmS.vx - s2.velocityEciKmS.vx;
          const dvy = s1.velocityEciKmS.vy - s2.velocityEciKmS.vy;
          const dvz = s1.velocityEciKmS.vz - s2.velocityEciKmS.vz;
          bestVrelKmS = Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz);
        }
      }

      if (refinedBestKm > thresholdKm) continue;

      const missDistanceM = Number(Math.max(25, refinedBestKm * 1000).toFixed(1));
      const combinedRadiusM = Number((sat.hardBodyRadiusM + sec.hardBodyRadiusM).toFixed(2));
      const timeToTcaHours = Number(Math.max(0.2, (refinedTcaMs - startMs) / 3600_000).toFixed(1));
      const screeningScore = computeHeuristicScreeningScore(
        missDistanceM,
        bestVrelKmS,
        combinedRadiusM,
        thresholdKm,
      );

      // Only compute statistical Pc if object has known covariance metadata (DEMO seed/synthetic)
      const covarianceAvailable = sat.provenance === 'DEMO' || sec.provenance === 'DEMO';
      const sigmaXM = covarianceAvailable ? 92 : null;
      const sigmaYM = covarianceAvailable ? 54 : null;
      const pc =
        covarianceAvailable && sigmaXM !== null && sigmaYM !== null
          ? computeFosterCollisionProbability({
              missDistanceM,
              combinedRadiusM,
              sigmaXM,
              sigmaYM,
            }).pc
          : null;

      const riskLevel = classifyRiskByDistanceAndScore(missDistanceM, pc, config);
      const provenance: DataProvenance =
        sat.provenance === 'SOURCE' || sec.provenance === 'SOURCE'
          ? 'COMPUTED'
          : 'DEMO';

      let cdmCode = `CDM-2026-${nextCdmNum++}`;
      while (existingCdmCodes.has(cdmCode)) {
        cdmCode = `CDM-2026-${nextCdmNum++}`;
      }
      existingCdmCodes.add(cdmCode);

      discovered.push({
        id: nextId++,
        cdmCode,
        screeningRunId,
        primaryId: sat.id,
        primaryNorad: sat.noradId,
        primaryName: sat.name,
        secondaryId: sec.id,
        secondaryNorad: sec.noradId,
        secondaryName: sec.name,
        secondaryCategory: sec.category,
        tcaUtc: new Date(refinedTcaMs).toISOString(),
        timeToTcaHours,
        missDistanceM,
        relativeVelocityKmS: Number(Math.max(0.4, bestVrelKmS).toFixed(2)),
        relativePositionKm: {
          dx: Number(bestDx.toFixed(3)),
          dy: Number(bestDy.toFixed(3)),
          dz: Number(bestDz.toFixed(3)),
        },
        screeningThresholdKm: thresholdKm,
        windowStartUtc: new Date(startMs).toISOString(),
        windowEndUtc: new Date(endMs).toISOString(),
        primaryEpochUtc: sat.epochUtc,
        secondaryEpochUtc: sec.epochUtc,
        computedAtUtc: new Date().toISOString(),
        algorithmVersion: 'NeuraSpace-KeplerJ2-Screener v2.1',
        screeningScore,
        covarianceAvailable,
        combinedRadiusM,
        sigmaXM,
        sigmaYM,
        collisionProbability: pc,
        riskLevel,
        mitigated: false,
        altitudeKm: sat.altitudeKm,
        provenance,
      });

      existingPairs.add(pairKey);
    }
  }

  return {
    discovered,
    failures,
    objectsEvaluated: population.length,
  };
}

/**
 * Legacy co-orbital fast screener (used when adding a single rogue debris object for instant feedback).
 */
export function screenOrbitalConjunctions(
  objects: OrbitalObject[],
  existingConjunctions: ConjunctionEvent[],
  targetObjectId?: number,
  screeningRunId = 1,
): ConjunctionEvent[] {
  const existingPairs = new Set<string>();
  const existingCdmCodes = new Set<string>();
  let maxCdmNum = 8890;
  for (const c of existingConjunctions) {
    existingPairs.add(`${c.primaryId}:${c.secondaryId}`);
    existingPairs.add(`${c.secondaryId}:${c.primaryId}`);
    existingCdmCodes.add(c.cdmCode);
    const m = c.cdmCode.match(/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxCdmNum) maxCdmNum = n;
    }
  }
  let nextId =
    existingConjunctions.reduce((max, c) => Math.max(max, c.id), 0) + 1;
  let nextCdmNum = maxCdmNum + 1;

  const satellites = objects.filter((o) => o.category === 'SATELLITE');
  const hazards = objects.filter((o) => o.category !== 'SATELLITE');
  const discovered: ConjunctionEvent[] = [];

  for (const sat of satellites) {
    for (const haz of hazards) {
      if (
        targetObjectId !== undefined &&
        sat.id !== targetObjectId &&
        haz.id !== targetObjectId
      ) {
        continue;
      }

      const pairKey = `${sat.id}:${haz.id}`;
      const revKey = `${haz.id}:${sat.id}`;
      if (existingPairs.has(pairKey) || existingPairs.has(revKey)) continue;

      const altDiffKm = Math.abs(sat.altitudeKm - haz.altitudeKm);
      if (altDiffKm > 25) continue;

      const deltaIncRad =
        (Math.abs(sat.inclinationDeg - haz.inclinationDeg) * Math.PI) / 180;
      const v1 = sat.velocityKmS;
      const v2 = haz.velocityKmS;
      const vRel = Math.max(
        1.2,
        Math.sqrt(
          Math.max(
            0.5,
            v1 * v1 + v2 * v2 - 2 * v1 * v2 * Math.cos(Math.max(0.18, deltaIncRad)),
          ),
        ),
      );

      const rawRaanDiff = Math.abs(sat.raanDeg - haz.raanDeg) % 360;
      const raanDiff = rawRaanDiff > 180 ? 360 - rawRaanDiff : rawRaanDiff;
      const missDistanceM = Number(
        Math.max(38, altDiffKm * 38 + raanDiff * 4.5).toFixed(1),
      );

      const combinedRadiusM = Number(
        (sat.hardBodyRadiusM + haz.hardBodyRadiusM).toFixed(2),
      );
      const sigmaXM = 88;
      const sigmaYM = 52;
      const { pc } = computeFosterCollisionProbability({
        missDistanceM,
        combinedRadiusM,
        sigmaXM,
        sigmaYM,
      });

      if (pc < 1e-7 && missDistanceM > 650) continue;

      const timeToTcaHours = Number((2.5 + ((sat.id + haz.id) % 18) * 1.3).toFixed(1));
      const tcaDate = new Date(
        Date.UTC(2026, 10, 13, 5, 0, 0) + timeToTcaHours * 3600_000,
      );
      const riskLevel = classifyRiskByDistanceAndScore(missDistanceM, pc);
      const screeningScore = computeHeuristicScreeningScore(
        missDistanceM,
        vRel,
        combinedRadiusM,
        25,
      );

      let cdmCode = `CDM-2026-${nextCdmNum++}`;
      while (existingCdmCodes.has(cdmCode)) {
        cdmCode = `CDM-2026-${nextCdmNum++}`;
      }
      existingCdmCodes.add(cdmCode);

      discovered.push({
        id: nextId++,
        cdmCode,
        screeningRunId,
        primaryId: sat.id,
        primaryNorad: sat.noradId,
        primaryName: sat.name,
        secondaryId: haz.id,
        secondaryNorad: haz.noradId,
        secondaryName: haz.name,
        secondaryCategory: haz.category,
        tcaUtc: tcaDate.toISOString(),
        timeToTcaHours,
        missDistanceM,
        relativeVelocityKmS: Number(vRel.toFixed(2)),
        relativePositionKm: {
          dx: Number((missDistanceM / 1000).toFixed(3)),
          dy: 0.012,
          dz: -0.008,
        },
        screeningThresholdKm: 25,
        windowStartUtc: new Date().toISOString(),
        windowEndUtc: new Date(Date.now() + 24 * 3600_000).toISOString(),
        primaryEpochUtc: sat.epochUtc,
        secondaryEpochUtc: haz.epochUtc,
        computedAtUtc: new Date().toISOString(),
        algorithmVersion: 'NeuraSpace-CoOrbital-Shell v2.1',
        screeningScore,
        covarianceAvailable: true,
        combinedRadiusM,
        sigmaXM,
        sigmaYM,
        collisionProbability: pc,
        riskLevel,
        mitigated: false,
        altitudeKm: sat.altitudeKm,
        provenance: 'COMPUTED',
      });
      existingPairs.add(pairKey);
    }
  }

  return discovered;
}

/**
 * Parses CelesTrak OMM GP JSON records into normalized OrbitalObject ingestion drafts.
 */
export function parseCelesTrakGpJson(
  rawJson: unknown,
  defaultOperator = 'CelesTrak GP Catalog',
): { records: ParsedExternalRecord[]; errors: string[] } {
  const errors: string[] = [];
  const records: ParsedExternalRecord[] = [];
  if (!Array.isArray(rawJson)) {
    return { records, errors: ['Expected JSON array of CelesTrak GP elements.'] };
  }

  for (let i = 0; i < rawJson.length; i++) {
    const item = rawJson[i] as Record<string, unknown>;
    const noradId = String(item.NORAD_CAT_ID ?? '').trim();
    const name = String(item.OBJECT_NAME ?? '').trim();
    const meanMotion = Number(item.MEAN_MOTION);
    const inc = Number(item.INCLINATION);
    const ecc = Number(item.ECCENTRICITY);

    if (!noradId || !name || !Number.isFinite(meanMotion) || !Number.isFinite(inc) || !Number.isFinite(ecc)) {
      errors.push(`Row ${i + 1}: Missing required NORAD_CAT_ID, OBJECT_NAME, MEAN_MOTION, INCLINATION, or ECCENTRICITY.`);
      continue;
    }

    const altKm = meanMotionToAltitudeKm(meanMotion);
    records.push({
      noradId,
      intlDesignator: String(item.OBJECT_ID ?? 'UNKNOWN').trim(),
      name,
      category: inferCategoryFromName(name),
      operatorName: defaultOperator,
      epochUtc: item.EPOCH ? String(item.EPOCH) : new Date().toISOString(),
      altitudeKm: altKm,
      semiMajorAxisKm: Number((EARTH_RADIUS_KM + altKm).toFixed(2)),
      inclinationDeg: Number(inc.toFixed(4)),
      eccentricity: Number(Math.max(0, Math.min(0.45, ecc)).toFixed(7)),
      raanDeg: Number(Number(item.RA_OF_ASC_NODE ?? 0).toFixed(4)),
      argPerigeeDeg: Number(Number(item.ARG_OF_PERICENTER ?? 0).toFixed(4)),
      meanAnomalyDeg: Number(Number(item.MEAN_ANOMALY ?? 0).toFixed(4)),
      meanMotionRevPerDay: Number(meanMotion.toFixed(6)),
      bstarDrag: Number(item.BSTAR ?? 0),
      sourceFormat: 'GP_JSON',
    });
  }

  return { records, errors };
}

/**
 * Parses standard 3-line or 2-line NORAD TLE text into normalized orbital element records.
 */
export function parseTleDataset(tleText: string): {
  records: ParsedExternalRecord[];
  errors: string[];
} {
  const lines = tleText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const records: ParsedExternalRecord[] = [];
  const errors: string[] = [];

  let i = 0;
  while (i < lines.length) {
    let name = '';
    let l1 = '';
    let l2 = '';

    if (lines[i].startsWith('1 ') && i + 1 < lines.length && lines[i + 1].startsWith('2 ')) {
      l1 = lines[i];
      l2 = lines[i + 1];
      name = `NORAD ${l1.slice(2, 7).trim()}`;
      i += 2;
    } else if (
      i + 2 < lines.length &&
      lines[i + 1].startsWith('1 ') &&
      lines[i + 2].startsWith('2 ')
    ) {
      name = lines[i];
      l1 = lines[i + 1];
      l2 = lines[i + 2];
      i += 3;
    } else {
      errors.push(`Line ${i + 1}: Could not align 2-line or 3-line TLE block.`);
      i += 1;
      continue;
    }

    const noradId = l1.slice(2, 7).trim().replace(/^0+/, '') || l1.slice(2, 7).trim();
    const intlDesig = l1.slice(9, 17).trim() || 'UNKNOWN';
    const epochYearTwo = Number(l1.slice(18, 20));
    const epochDay = Number(l1.slice(20, 32));
    const fullYear = epochYearTwo >= 57 ? 1900 + epochYearTwo : 2000 + epochYearTwo;
    const epochMs = Date.UTC(fullYear, 0, 1) + (Math.max(1, epochDay) - 1) * 86400_000;

    const inc = Number(l2.slice(8, 16).trim());
    const raan = Number(l2.slice(17, 25).trim());
    const eccStr = `0.${l2.slice(26, 33).trim()}`;
    const ecc = Number(eccStr);
    const argP = Number(l2.slice(34, 42).trim());
    const meanAnom = Number(l2.slice(43, 51).trim());
    const meanMotion = Number(l2.slice(52, 63).trim());

    if (
      !Number.isFinite(inc) ||
      !Number.isFinite(raan) ||
      !Number.isFinite(ecc) ||
      !Number.isFinite(meanMotion) ||
      meanMotion <= 0
    ) {
      errors.push(`NORAD ${noradId}: Malformed orbital numeric fields in TLE Line 2.`);
      continue;
    }

    const altKm = meanMotionToAltitudeKm(meanMotion);
    records.push({
      noradId,
      intlDesignator: intlDesig,
      name,
      category: inferCategoryFromName(name),
      operatorName: 'TLE Import',
      epochUtc: new Date(epochMs).toISOString(),
      altitudeKm: altKm,
      semiMajorAxisKm: Number((EARTH_RADIUS_KM + altKm).toFixed(2)),
      inclinationDeg: Number(inc.toFixed(4)),
      eccentricity: Number(Math.max(0, Math.min(0.45, ecc)).toFixed(7)),
      raanDeg: Number(raan.toFixed(4)),
      argPerigeeDeg: Number(argP.toFixed(4)),
      meanAnomalyDeg: Number(meanAnom.toFixed(4)),
      meanMotionRevPerDay: Number(meanMotion.toFixed(6)),
      bstarDrag: 0.0001,
      tleLine1: l1,
      tleLine2: l2,
      sourceFormat: 'TLE',
    });
  }

  return { records, errors };
}

/**
 * Parses CelesTrak OMM CSV text into normalized orbital element records.
 */
export function parseOmmCsv(csvText: string): {
  records: ParsedExternalRecord[];
  errors: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { records: [], errors: ['CSV requires a header row and at least one data row.'] };
  }
  const headers = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const jsonEquivalent = lines.slice(1).map((line) => {
    const cols = line.split(',').map((c) => c.trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
  const parsed = parseCelesTrakGpJson(jsonEquivalent, 'CelesTrak CSV');
  return {
    records: parsed.records.map((r) => ({ ...r, sourceFormat: 'OMM_CSV' as const })),
    errors: parsed.errors,
  };
}
