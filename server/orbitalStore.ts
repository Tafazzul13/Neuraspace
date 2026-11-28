import fs from 'node:fs';
import path from 'node:path';
import {
  computeFosterCollisionProbability,
  computeHeuristicScreeningScore,
  computeMeanMotionRevPerDay,
  computeOrbitalPeriodMin,
  computeOrbitalVelocityKmS,
  evaluateMitigationBurn,
  inferOrbitRegime,
  propagateObjectAtTimestamp,
  runTimeWindowScreening,
  screenOrbitalConjunctions,
  type ParsedExternalRecord,
} from '../src/lib/orbitalMath.ts';
import type {
  AlertItem,
  AuditLogEntry,
  AuthUser,
  BurnDirection,
  ConjunctionEvent,
  DataMode,
  DataProviderStatus,
  DataProvenance,
  IngestionRun,
  MitigationManeuver,
  ObjectCategory,
  OperatorRole,
  OrbitalElementVersion,
  OrbitalObject,
  ReportRecord,
  ScreeningParameters,
  ScreeningRun,
  SystemConfig,
} from '../src/types/orbital.ts';
import { hashPassword, verifyPassword } from './auth.ts';
import { enrichMissionContext, isSpaceTrackConfigured } from './ingestionService.ts';

export interface StoredIngestionRecord {
  id: number;
  ingestionRunId: number;
  noradId: string | null;
  processingStatus: 'CREATED' | 'UPDATED' | 'DUPLICATE_SKIPPED' | 'VALIDATION_ERROR';
  detailMessage: string;
  recordedAtUtc: string;
}

export interface StoredScreeningFailure {
  id: number;
  screeningRunId: number;
  objectPair: string;
  failureReason: string;
  occurredAtUtc: string;
}

export interface OrbitalDatabaseState {
  schemaVersion: number;
  users: (AuthUser & { passwordHash: string; isActive: boolean })[];
  providers: DataProviderStatus[];
  orbitalObjects: OrbitalObject[];
  elementVersions: OrbitalElementVersion[];
  ingestionRuns: IngestionRun[];
  ingestionRecords: StoredIngestionRecord[];
  screeningRuns: ScreeningRun[];
  screeningFailures: StoredScreeningFailure[];
  conjunctionEvents: ConjunctionEvent[];
  mitigationManeuvers: MitigationManeuver[];
  alerts: AlertItem[];
  reports: ReportRecord[];
  auditLogs: AuditLogEntry[];
  systemConfig: SystemConfig;
}

export interface SseEvent {
  type: 'INGESTION' | 'SCREENING' | 'MANEUVER' | 'ALERT' | 'CONFIG' | 'SYSTEM';
  message: string;
  timestampUtc: string;
}

const SCHEMA_VERSION = 4;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'orbital_db.json');

function makeObjectAndInitialElement(
  id: number,
  elId: number,
  noradId: string,
  intlDesignator: string,
  name: string,
  category: ObjectCategory,
  operatorName: string,
  altitudeKm: number,
  inclinationDeg: number,
  eccentricity: number,
  raanDeg: number,
  argPerigeeDeg: number,
  meanAnomalyDeg: number,
  rcsM2: number,
  massKg: number,
  hardBodyRadiusM: number,
  propellantKg: number,
  status: OrbitalObject['status'],
  provenance: DataProvenance = 'DEMO',
  provider = 'NeuraSpace Synthetic Seed',
  epochUtc = '2026-11-12T20:45:00Z',
): { obj: OrbitalObject; el: OrbitalElementVersion } {
  const semiMajorAxisKm = Number((6371.0 + altitudeKm).toFixed(2));
  const obj: OrbitalObject = {
    id,
    noradId,
    intlDesignator,
    name,
    category,
    regime: inferOrbitRegime(altitudeKm),
    operatorName,
    missionContext: enrichMissionContext(name, noradId),
    altitudeKm,
    semiMajorAxisKm,
    inclinationDeg,
    eccentricity,
    raanDeg,
    argPerigeeDeg,
    meanAnomalyDeg,
    velocityKmS: computeOrbitalVelocityKmS(altitudeKm),
    periodMin: computeOrbitalPeriodMin(altitudeKm),
    rcsM2,
    massKg,
    hardBodyRadiusM,
    propellantKg,
    maneuverable: category === 'SATELLITE' && propellantKg > 0.3,
    status,
    epochUtc,
    provider,
    provenance,
    lastUpdated: epochUtc,
    elementVersionsCount: 1,
  };

  const el: OrbitalElementVersion = {
    id: elId,
    objectId: id,
    epochUtc,
    altitudeKm,
    semiMajorAxisKm,
    inclinationDeg,
    eccentricity,
    raanDeg,
    argPerigeeDeg,
    meanAnomalyDeg,
    meanMotionRevPerDay: computeMeanMotionRevPerDay(altitudeKm),
    bstarDrag: 0.00012,
    sourceFormat: provenance === 'DEMO' ? 'SEED' : 'GP_JSON',
    provider,
    provenance,
    dataQuality: 'HIGH',
    retrievedAtUtc: epochUtc,
  };

  return { obj, el };
}

function makeSeedConjunction(
  id: number,
  cdmCode: string,
  screeningRunId: number,
  primary: OrbitalObject,
  secondary: OrbitalObject,
  timeToTcaHours: number,
  missDistanceM: number,
  relativeVelocityKmS: number,
  sigmaXM: number,
  sigmaYM: number,
  mitigated = false,
): ConjunctionEvent {
  const combinedRadiusM = Number(
    (primary.hardBodyRadiusM + secondary.hardBodyRadiusM).toFixed(2),
  );
  const { pc, riskLevel } = computeFosterCollisionProbability({
    missDistanceM,
    combinedRadiusM,
    sigmaXM,
    sigmaYM,
  });

  const tcaDate = new Date(Date.UTC(2026, 10, 13, 4, 10, 0) + timeToTcaHours * 3600_000);
  const screeningScore = computeHeuristicScreeningScore(
    missDistanceM,
    relativeVelocityKmS,
    combinedRadiusM,
    25,
  );

  return {
    id,
    cdmCode,
    screeningRunId,
    primaryId: primary.id,
    primaryNorad: primary.noradId,
    primaryName: primary.name,
    secondaryId: secondary.id,
    secondaryNorad: secondary.noradId,
    secondaryName: secondary.name,
    secondaryCategory: secondary.category,
    tcaUtc: tcaDate.toISOString(),
    timeToTcaHours,
    missDistanceM,
    relativeVelocityKmS,
    relativePositionKm: {
      dx: Number((missDistanceM / 1400).toFixed(3)),
      dy: Number((missDistanceM / 2200).toFixed(3)),
      dz: Number((-missDistanceM / 3100).toFixed(3)),
    },
    screeningThresholdKm: 25,
    windowStartUtc: '2026-11-12T20:45:00Z',
    windowEndUtc: '2026-11-14T20:45:00Z',
    primaryEpochUtc: primary.epochUtc,
    secondaryEpochUtc: secondary.epochUtc,
    computedAtUtc: '2026-11-12T20:50:00Z',
    algorithmVersion: 'NeuraSpace-KeplerJ2-Foster2D v2.1',
    screeningScore,
    covarianceAvailable: true,
    combinedRadiusM,
    sigmaXM,
    sigmaYM,
    collisionProbability: pc,
    riskLevel,
    mitigated,
    altitudeKm: primary.altitudeKm,
    provenance: 'DEMO',
  };
}

function createSeedState(): OrbitalDatabaseState {
  const users: OrbitalDatabaseState['users'] = [
    {
      id: 1,
      operatorId: 'NS-FDO-01',
      fullName: 'Ganesh',
      email: 'operator@neuraspace.io',
      passwordHash: hashPassword('neuraspace2026'),
      role: 'Flight Dynamics Engineer',
      isActive: true,
    },
    {
      id: 2,
      operatorId: 'NS-ANA-02',
      fullName: 'Rajendar',
      email: 'analyst@neuraspace.io',
      passwordHash: hashPassword('analyst2026'),
      role: 'Conjunction Analyst',
      isActive: true,
    },
    {
      id: 3,
      operatorId: 'NS-CMD-03',
      fullName: 'Manish',
      email: 'commander@neuraspace.io',
      passwordHash: hashPassword('commander2026'),
      role: 'Mission Commander',
      isActive: true,
    },
    {
      id: 4,
      operatorId: 'NS-ADM-04',
      fullName: 'Mohammed Tafazzul',
      email: 'admin@neuraspace.io',
      passwordHash: hashPassword('admin2026'),
      role: 'System Administrator',
      isActive: true,
    },
  ];

  const seedSpecs: Parameters<typeof makeObjectAndInitialElement>[] = [
    // Baseline 1..18 (preserved IDs & NORADs for test & conjunction continuity)
    [1, 1, '25544', '2028-001A', 'BHARATIYA ANTARIKSH STATION', 'SATELLITE', 'ISRO HSFC', 420, 51.64, 0.0007, 42, 118, 25, 402.0, 420000, 38.0, 1840.0, 'ACTIVE'],
    [2, 2, '48274', '2026-035A', 'GAGANYAAN-H1 ORBITAL', 'SATELLITE', 'ISRO HSFC', 392, 41.47, 0.0005, 115, 74, 140, 165.0, 66000, 22.0, 920.0, 'ACTIVE'],
    [3, 3, '20580', '2015-052A', 'ASTROSAT-1', 'SATELLITE', 'ISRO / IUCAA', 535, 28.47, 0.0003, 198, 12, 215, 42.5, 11110, 9.5, 0.0, 'ACTIVE'],
    [4, 4, '43013', '2022-158A', 'OCEANSAT-3 (EOS-06)', 'SATELLITE', 'ISRO NRSC', 824, 98.74, 0.0002, 76, 210, 64, 18.4, 2540, 6.8, 142.0, 'ACTIVE'],
    [5, 5, '40697', '2018-004A', 'CARTOSAT-2F', 'SATELLITE', 'ISRO / NRSC', 786, 98.56, 0.0001, 240, 95, 310, 12.1, 1130, 5.4, 88.5, 'ACTIVE'],
    [6, 6, '44713', '2024-149A', 'EOS-08 (MICROSAT-2)', 'SATELLITE', 'ISRO / URSC', 550, 53.05, 0.0002, 18, 45, 92, 4.8, 260, 4.2, 16.4, 'ACTIVE'],
    [7, 7, '55102', '2019-081A', 'RISAT-2BR1', 'SATELLITE', 'ISRO ISTRAC', 1200, 87.9, 0.0003, 305, 160, 188, 3.6, 148, 3.8, 11.2, 'ACTIVE'],
    [8, 8, '43226', '2024-033A', 'INSAT-3DS', 'SATELLITE', 'ISRO / IMD', 35786, 0.06, 0.0002, 85, 22, 44, 28.0, 5192, 8.2, 410.0, 'ACTIVE'],
    [9, 9, '40258', '2011-015PX', 'PSLV-C16 DEB #419', 'DEBRIS', 'PSLV Stage Fragment', 787, 74.03, 0.0085, 238, 92, 308, 0.42, 48, 2.4, 0.0, 'TUMBLING'],
    [10, 10, '34454', '2018-004DK', 'PSLV-C40 DEB #1182', 'DEBRIS', 'Payload Adapter Fragment', 826, 98.89, 0.014, 77, 206, 62, 0.28, 31, 2.1, 0.0, 'TUMBLING'],
    [11, 11, '31114', '2019-006AK', 'MICROSAT-R DEB #074', 'DEBRIS', 'Mission Shakti Fragment', 421, 82.56, 0.0042, 43, 116, 28, 0.65, 62, 2.8, 0.0, 'TUMBLING'],
    [12, 12, '16908', '2017-008B', 'PSLV-C37 R/B (PS4)', 'ROCKET_BODY', 'ISRO Spent Upper Stage', 842, 71.0, 0.0031, 148, 60, 275, 24.6, 8900, 7.6, 0.0, 'DERELICT'],
    [13, 13, '28931', '2019-042C', 'GSLV-MKII DEB (SYLDA)', 'DEBRIS', 'Dual-Launch Adapter', 552, 51.9, 0.0068, 20, 48, 95, 1.9, 210, 3.5, 0.0, 'TUMBLING'],
    [14, 14, '37820', '2005-017B', 'CARTOSAT-1 DEB #09', 'DEBRIS', 'Thermal Blanket Shard', 393, 42.8, 0.0029, 116, 75, 143, 0.51, 38, 2.2, 0.0, 'TUMBLING'],
    [15, 15, '41859', '2016-027A', 'NAVIC-1G (IRNSS-1G)', 'SATELLITE', 'ISRO Navigation (ISTRAC)', 20180, 55.0, 0.004, 165, 34, 120, 14.2, 1630, 5.8, 64.0, 'ACTIVE'],
    [16, 16, '27386', '2023-042B', 'LVM3-M3 R/B (C25)', 'ROCKET_BODY', 'ISRO Cryogenic Stage', 772, 98.55, 0.0012, 241, 88, 314, 34.0, 8211, 10.5, 0.0, 'DERELICT'],
    [17, 17, '49104', '2023-019B', 'SSLV-D2 R/B (VTM)', 'ROCKET_BODY', 'ISRO Trimming Stage', 537, 97.4, 0.0018, 196, 15, 219, 11.4, 3950, 6.2, 0.0, 'DERELICT'],
    [18, 18, '51044', '2022-158M', 'PSLV-C54 DEB #3192', 'DEBRIS', 'Solar Array Shard', 549, 53.2, 0.0011, 19, 44, 90, 0.19, 14, 1.6, 0.0, 'TUMBLING'],

    // Additional Indian Space Stations & Crewed Modules (evenly distributed around LEO)
    [19, 19, '61001', '2028-004A', 'BAS-SCIENCE LAB MODULE', 'SATELLITE', 'ISRO HSFC', 422, 51.64, 0.0006, 132, 85, 115, 285.0, 18500, 18.0, 960.0, 'ACTIVE'],
    [20, 20, '61002', '2029-002A', 'BAS-ORBITAL HABITAT NODE', 'SATELLITE', 'ISRO HSFC', 418, 51.64, 0.0005, 222, 140, 205, 240.0, 16200, 16.5, 840.0, 'ACTIVE'],
    [21, 21, '61003', '2029-008A', 'BAS-DOCKING & AIRLOCK', 'SATELLITE', 'ISRO HSFC', 424, 51.64, 0.0004, 312, 210, 295, 145.0, 11400, 13.5, 620.0, 'ACTIVE'],
    [22, 22, '61004', '2027-012A', 'GAGANYAAN-G2 CREW MODULE', 'SATELLITE', 'ISRO HSFC', 396, 41.5, 0.0005, 295, 62, 320, 98.0, 8200, 10.2, 540.0, 'ACTIVE'],
    [23, 23, '61005', '2028-019A', 'ISRO ORBITAL TESTBED STATION', 'SATELLITE', 'ISRO HSFC / URSC', 445, 28.5, 0.0004, 185, 30, 65, 112.0, 9800, 11.4, 480.0, 'ACTIVE'],

    // Additional Indian LEO Earth Observation, SAR Radar & Science Satellites (uniform RAAN/inc coverage)
    [24, 24, '44804', '2019-081C', 'CARTOSAT-3', 'SATELLITE', 'ISRO / NRSC', 509, 97.5, 0.0008, 15, 128, 48, 14.5, 1625, 5.6, 110.0, 'ACTIVE'],
    [25, 25, '41877', '2016-074A', 'RESOURCESAT-2A', 'SATELLITE', 'ISRO / NRSC', 817, 98.72, 0.0003, 162, 64, 192, 13.8, 1230, 5.2, 92.0, 'ACTIVE'],
    [26, 26, '51656', '2022-013A', 'EOS-04 (RISAT-1A)', 'SATELLITE', 'ISRO / NRSC', 529, 97.6, 0.0009, 95, 190, 274, 16.2, 1710, 6.1, 105.0, 'ACTIVE'],
    [27, 27, '46905', '2020-081A', 'RISAT-2BR2 (EOS-01)', 'SATELLITE', 'ISRO ISTRAC', 576, 37.0, 0.0007, 268, 42, 136, 9.4, 628, 4.8, 48.0, 'ACTIVE'],
    [28, 28, '58694', '2024-001A', 'XPOSAT (X-RAY OBS)', 'SATELLITE', 'ISRO / RRI', 650, 6.0, 0.0011, 64, 112, 312, 7.2, 469, 4.4, 28.0, 'ACTIVE'],
    [29, 29, '61006', '2025-044A', 'NISAR (NASA-ISRO SAR)', 'SATELLITE', 'ISRO / JPL', 747, 98.4, 0.0002, 330, 78, 84, 34.0, 2800, 9.8, 210.0, 'ACTIVE'],
    [30, 30, '39086', '2013-009A', 'SARAL-ALTIKA', 'SATELLITE', 'ISRO / CNES', 781, 98.55, 0.0003, 128, 250, 248, 8.6, 409, 4.3, 32.0, 'ACTIVE'],
    [31, 31, '37838', '2011-058A', 'MEGHA-TROPIQUES-1', 'SATELLITE', 'ISRO / CNES', 867, 20.0, 0.0005, 212, 15, 156, 11.4, 1000, 5.0, 44.0, 'ACTIVE'],
    [32, 32, '55562', '2023-019A', 'EOS-07 (ISRO URSC)', 'SATELLITE', 'ISRO / URSC', 450, 37.2, 0.0006, 350, 90, 18, 4.1, 156, 3.6, 14.0, 'ACTIVE'],
    [33, 33, '61007', '2026-061A', 'TRISHNA-EO (ISRO-CNES)', 'SATELLITE', 'ISRO / CNES', 761, 98.5, 0.0002, 48, 175, 122, 10.5, 780, 4.9, 62.0, 'ACTIVE'],
    [34, 34, '61008', '2026-072A', 'ANVESH-HS (HYPERSPECTRAL)', 'SATELLITE', 'ISRO / URSC', 518, 97.45, 0.0004, 284, 305, 228, 5.8, 390, 4.1, 24.0, 'ACTIVE'],
    [35, 35, '41790', '2016-059A', 'SCATSAT-1', 'SATELLITE', 'ISRO / SAC', 720, 98.1, 0.0003, 192, 54, 35, 8.2, 371, 4.2, 22.0, 'ACTIVE'],
    [36, 36, '61009', '2026-089A', 'ADITYA-RELAY HUB', 'SATELLITE', 'ISRO ISTRAC', 680, 28.5, 0.0004, 82, 144, 170, 9.8, 640, 4.7, 58.0, 'ACTIVE'],

    // Indian MEO NavIC / IRNSS Constellation (uniform 360° MEO coverage)
    [37, 37, '39199', '2013-034A', 'NAVIC-1A (IRNSS-1A)', 'SATELLITE', 'ISRO Navigation', 20200, 29.0, 0.0021, 45, 120, 30, 14.0, 1425, 5.8, 52.0, 'ACTIVE'],
    [38, 38, '39635', '2014-017A', 'NAVIC-1B (IRNSS-1B)', 'SATELLITE', 'ISRO Navigation', 20190, 31.0, 0.0019, 105, 210, 160, 14.1, 1432, 5.8, 54.0, 'ACTIVE'],
    [39, 39, '41384', '2016-015A', 'NAVIC-1F (IRNSS-1F)', 'SATELLITE', 'ISRO Navigation', 20210, 5.0, 0.0015, 225, 45, 240, 14.2, 1425, 5.8, 58.0, 'ACTIVE'],
    [40, 40, '43286', '2018-035A', 'NAVIC-1I (IRNSS-1I)', 'SATELLITE', 'ISRO Navigation', 20185, 29.0, 0.0018, 285, 88, 300, 14.2, 1425, 5.8, 61.0, 'ACTIVE'],
    [41, 41, '56759', '2023-076A', 'NVS-01 (IRNSS-1J)', 'SATELLITE', 'ISRO Navigation', 20220, 28.5, 0.0012, 345, 190, 80, 16.4, 2232, 6.4, 118.0, 'ACTIVE'],
    [42, 42, '61010', '2025-011A', 'NVS-02 (IRNSS-1K)', 'SATELLITE', 'ISRO Navigation', 20205, 30.2, 0.0014, 8, 65, 200, 16.4, 2250, 6.4, 124.0, 'ACTIVE'],

    // Indian GEO Communications & Meteorology Fleet (INSAT / GSAT / CMS evenly around GEO)
    [43, 43, '41752', '2016-054A', 'INSAT-3DR', 'SATELLITE', 'ISRO / IMD', 35788, 0.08, 0.0002, 145, 40, 104, 27.5, 2211, 8.0, 310.0, 'ACTIVE'],
    [44, 44, '39234', '2013-044A', 'GSAT-7 (RUKMINI)', 'SATELLITE', 'ISRO / MCF Hassan', 35785, 2.4, 0.0003, 205, 110, 164, 24.8, 2650, 7.6, 280.0, 'ACTIVE'],
    [45, 45, '43864', '2018-105A', 'GSAT-7A (ANGRY BIRD)', 'SATELLITE', 'ISRO / MCF Hassan', 35790, 1.8, 0.0002, 265, 180, 224, 25.2, 2250, 7.5, 295.0, 'ACTIVE'],
    [46, 46, '43824', '2018-100A', 'GSAT-11 (HIGH THROUGHPUT)', 'SATELLITE', 'ISRO / MCF Hassan', 35786, 0.05, 0.0001, 325, 250, 284, 38.4, 5854, 9.6, 520.0, 'ACTIVE'],
    [47, 47, '61011', '2024-210A', 'GSAT-20 (GSAT-N2)', 'SATELLITE', 'ISRO / NSIL', 35787, 0.1, 0.0002, 25, 300, 344, 34.0, 4700, 9.0, 460.0, 'ACTIVE'],
    [48, 48, '52904', '2022-067A', 'GSAT-24 (NSIL)', 'SATELLITE', 'ISRO / NSIL', 35786, 0.09, 0.0002, 115, 72, 74, 29.0, 4180, 8.4, 390.0, 'ACTIVE'],
    [49, 49, '47256', '2020-099A', 'CMS-01 (GSAT-12R)', 'SATELLITE', 'ISRO / MCF Hassan', 35785, 0.12, 0.0003, 235, 155, 194, 19.6, 1410, 6.6, 210.0, 'ACTIVE'],

    // Additional Evenly Distributed Indian Rocket Stages & Tracked Debris
    [50, 50, '58918', '2024-033B', 'GSLV-F14 R/B (CUS)', 'ROCKET_BODY', 'ISRO Cryogenic Stage', 748, 98.42, 0.0024, 331, 79, 86, 28.0, 7400, 8.8, 0.0, 'DERELICT'],
    [51, 51, '57755', '2023-132B', 'PSLV-C57 R/B (PS4)', 'ROCKET_BODY', 'ISRO Spent Upper Stage', 511, 97.48, 0.0021, 16, 129, 50, 21.5, 6200, 7.2, 0.0, 'DERELICT'],
    [52, 52, '57322', '2023-098B', 'LVM3-M4 DEB (ADAPTER)', 'DEBRIS', 'Payload Fairing Ring', 20182, 54.9, 0.0042, 166, 35, 122, 1.4, 185, 3.2, 0.0, 'TUMBLING'],
    [53, 53, '61012', '2024-118C', 'PSLV-C58 DEB #714', 'DEBRIS', 'Solar Hinge Fragment', 423, 51.6, 0.0019, 133, 86, 117, 0.36, 29, 2.0, 0.0, 'TUMBLING'],
    [54, 54, '61013', '2022-144F', 'GSLV-F12 DEB #208', 'DEBRIS', 'Cryo Adapter Shard', 35786, 0.11, 0.0006, 146, 41, 106, 0.85, 92, 2.9, 0.0, 'TUMBLING'],
  ];

  const orbitalObjects: OrbitalObject[] = [];
  const elementVersions: OrbitalElementVersion[] = [];
  for (const args of seedSpecs) {
    const { obj, el } = makeObjectAndInitialElement(...args);
    orbitalObjects.push(obj);
    elementVersions.push(el);
  }

  const byId = (id: number) => orbitalObjects.find((o) => o.id === id)!;

  const screeningRuns: ScreeningRun[] = [
    {
      id: 1,
      runCode: 'SCR-DEMO-2026-001',
      startedAtUtc: '2026-11-12T20:49:40Z',
      completedAtUtc: '2026-11-12T20:50:00Z',
      status: 'COMPLETED',
      parameters: {
        startTimeUtc: '2026-11-12T20:45:00Z',
        endTimeUtc: '2026-11-14T20:45:00Z',
        stepSeconds: 120,
        thresholdKm: 25,
        categories: ['SATELLITE', 'DEBRIS', 'ROCKET_BODY'],
        dataMode: 'DEMO',
      },
      objectsEvaluated: orbitalObjects.length,
      candidatesFound: 11,
      failuresCount: 0,
      engineVersion: 'NeuraSpace-KeplerJ2-Foster2D v2.1',
      triggeredBy: 'Ganesh',
      provenance: 'COMPUTED',
    },
  ];

  const conjunctionEvents: ConjunctionEvent[] = [
    makeSeedConjunction(1, 'CDM-2026-8841', 1, byId(5), byId(9), 3.4, 62, 14.32, 85, 48),
    makeSeedConjunction(2, 'CDM-2026-8847', 1, byId(4), byId(10), 6.8, 78, 13.85, 92, 54),
    makeSeedConjunction(3, 'CDM-2026-8852', 1, byId(1), byId(11), 11.2, 195, 11.64, 110, 68),
    makeSeedConjunction(4, 'CDM-2026-8860', 1, byId(6), byId(13), 14.5, 118, 9.72, 74, 42),
    makeSeedConjunction(5, 'CDM-2026-8869', 1, byId(2), byId(14), 19.8, 285, 10.14, 95, 60),
    makeSeedConjunction(6, 'CDM-2026-8874', 1, byId(3), byId(17), 27.4, 420, 12.91, 120, 72),
    makeSeedConjunction(7, 'CDM-2026-8881', 1, byId(7), byId(12), 34.1, 690, 8.43, 140, 88),
    makeSeedConjunction(8, 'CDM-2026-8885', 1, byId(29), byId(50), 8.2, 142, 13.12, 82, 51),
    makeSeedConjunction(9, 'CDM-2026-8889', 1, byId(19), byId(53), 12.6, 215, 10.85, 96, 58),
    makeSeedConjunction(10, 'CDM-2026-8892', 1, byId(24), byId(51), 16.4, 340, 12.44, 105, 66),
    makeSeedConjunction(11, 'CDM-2026-8897', 1, byId(15), byId(52), 23.1, 510, 3.85, 135, 84),
  ];

  const mitigationManeuvers: MitigationManeuver[] = [
    {
      id: 1,
      conjunctionId: 6,
      cdmCode: 'CDM-2026-8830',
      targetObjectId: 6,
      targetName: 'EOS-08 (MICROSAT-2)',
      direction: 'PROGRADE',
      deltaVMps: 0.35,
      leadTimeHours: 8.5,
      fuelConsumedKg: 0.041,
      previousMissDistanceM: 84,
      projectedMissDistanceM: 534.3,
      previousRelativeVelocityKmS: 12.41,
      projectedRelativeVelocityKmS: 12.409,
      deltaAltitudeKm: 0.63,
      previousPc: 3.12e-4,
      projectedPc: 1.45e-9,
      newRiskLevel: 'INFORMATIONAL',
      isSimulated: true,
      provenance: 'SIMULATED',
      executedBy: 'Ganesh',
      executedAt: '2026-11-12T18:20:00Z',
    },
  ];

  const alerts: AlertItem[] = conjunctionEvents
    .filter((c) => c.riskLevel === 'CRITICAL' || c.riskLevel === 'HIGH')
    .map((c, idx) => ({
      id: idx + 1,
      conjunctionId: c.id,
      screeningRunId: c.screeningRunId,
      cdmCode: c.cdmCode,
      primaryName: c.primaryName,
      secondaryName: c.secondaryName,
      severity: c.riskLevel,
      message: `${c.cdmCode}: ${c.primaryName} close approach with ${c.secondaryName} (${c.missDistanceM.toFixed(0)} m, Vrel ${c.relativeVelocityKmS} km/s)`,
      createdAtUtc: c.computedAtUtc,
      isRead: idx > 1,
      status: idx > 2 ? 'ACKNOWLEDGED' : 'OPEN',
      acknowledgedBy: idx > 2 ? 'Manish' : null,
      acknowledgedAtUtc: idx > 2 ? '2026-11-12T20:55:00Z' : null,
    }));

  const providers: DataProviderStatus[] = [
    {
      id: 'celestrak',
      name: 'CelesTrak GP API',
      baseUrl: 'https://celestrak.org/NORAD/elements/gp.php',
      enabled: true,
      requiresAuth: false,
      configured: true,
      status: 'CONNECTED',
      lastSyncUtc: null,
      lastError: null,
    },
    {
      id: 'spacetrack',
      name: 'Space-Track.org',
      baseUrl: 'https://www.space-track.org/basicspacedata/query',
      enabled: true,
      requiresAuth: true,
      configured: isSpaceTrackConfigured(),
      status: isSpaceTrackConfigured() ? 'CONNECTED' : 'CREDENTIALS_REQUIRED',
      lastSyncUtc: null,
      lastError: isSpaceTrackConfigured()
        ? null
        : 'Optional backend credentials (SPACETRACK_IDENTITY / SPACETRACK_PASSWORD) not configured.',
    },
    {
      id: 'neuraspace-seed',
      name: 'NeuraSpace Synthetic Seed',
      baseUrl: 'local://database/seed_demo.sql',
      enabled: true,
      requiresAuth: false,
      configured: true,
      status: 'CONNECTED',
      lastSyncUtc: '2026-11-12T20:45:00Z',
      lastError: null,
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: 1,
      timestampUtc: '2026-11-12T20:45:00Z',
      actor: 'System Bootstrap',
      role: 'System Administrator',
      action: 'SEED_DATABASE',
      entityType: 'orbital_objects',
      entityId: `1..${orbitalObjects.length}`,
      details: `Initialized ${orbitalObjects.length} Indian orbital catalog objects and initial element versions.`,
    },
    {
      id: 2,
      timestampUtc: '2026-11-12T20:50:00Z',
      actor: 'Ganesh',
      role: 'Flight Dynamics Engineer',
      action: 'RUN_SCREENING',
      entityType: 'screening_runs',
      entityId: 'SCR-DEMO-2026-001',
      details: `Screened ${orbitalObjects.length} objects over 48h window; generated ${conjunctionEvents.length} conjunction candidates.`,
    },
  ];

  const systemConfig: SystemConfig = {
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

  return {
    schemaVersion: SCHEMA_VERSION,
    users,
    providers,
    orbitalObjects,
    elementVersions,
    ingestionRuns: [],
    ingestionRecords: [],
    screeningRuns,
    screeningFailures: [],
    conjunctionEvents,
    mitigationManeuvers,
    alerts,
    reports: [],
    auditLogs,
    systemConfig,
  };
}

class OrbitalStore {
  private state: OrbitalDatabaseState;
  private subscribers = new Set<(ev: SseEvent) => void>();

  constructor() {
    this.state = this.loadOrSeed();
    // Refresh live Space-Track env detection on boot
    const st = this.state.providers.find((p) => p.id === 'spacetrack');
    if (st) {
      st.configured = isSpaceTrackConfigured();
      if (!st.configured && st.status !== 'CREDENTIALS_REQUIRED') {
        st.status = 'CREDENTIALS_REQUIRED';
      }
    }
  }

  subscribe(listener: (ev: SseEvent) => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  emitEvent(type: SseEvent['type'], message: string): void {
    const ev: SseEvent = {
      type,
      message,
      timestampUtc: new Date().toISOString(),
    };
    for (const listener of this.subscribers) {
      try {
        listener(ev);
      } catch {
        // Ignore disconnected subscriber
      }
    }
  }

  private loadOrSeed(): OrbitalDatabaseState {
    try {
      if (fs.existsSync(DB_FILE)) {
        const raw = fs.readFileSync(DB_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as OrbitalDatabaseState;
        if (
          parsed &&
          parsed.schemaVersion === SCHEMA_VERSION &&
          Array.isArray(parsed.orbitalObjects) &&
          Array.isArray(parsed.elementVersions) &&
          Array.isArray(parsed.alerts)
        ) {
          return parsed;
        }
      }
    } catch {
      // Fall back to fresh NeuraSpace v2 seed if missing or old schema
    }
    const seed = createSeedState();
    this.persist(seed);
    return seed;
  }

  private persist(nextState: OrbitalDatabaseState = this.state): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(DB_FILE, JSON.stringify(nextState, null, 2), 'utf-8');
    } catch {
      // Ignore write failure in read-only env
    }
  }

  private addAudit(
    actor: string,
    role: string,
    action: string,
    entityType: string,
    entityId: string,
    details: string,
  ): void {
    const nextId = this.state.auditLogs.reduce((m, l) => Math.max(m, l.id), 0) + 1;
    this.state.auditLogs.unshift({
      id: nextId,
      timestampUtc: new Date().toISOString(),
      actor,
      role,
      action,
      entityType,
      entityId,
      details,
    });
    if (this.state.auditLogs.length > 200) {
      this.state.auditLogs.length = 200;
    }
  }

  getState(): OrbitalDatabaseState {
    return this.state;
  }

  getSafeUsers(): AuthUser[] {
    return this.state.users.map(({ passwordHash: _p, isActive: _a, ...safe }) => safe);
  }

  authenticate(email: string, password: string): AuthUser | null {
    const normalized = email.trim().toLowerCase();
    const found = this.state.users.find(
      (u) =>
        u.isActive &&
        (u.email.toLowerCase() === normalized ||
          u.operatorId.toLowerCase() === normalized) &&
        verifyPassword(password, u.passwordHash),
    );
    if (!found) return null;
    const { passwordHash: _ignored, isActive: _a, ...safeUser } = found;
    this.addAudit(found.fullName, found.role, 'AUTH_LOGIN', 'users', found.operatorId, 'Signed in with scrypt verification.');
    this.persist();
    return safeUser;
  }

  registerUser(input: {
    fullName: string;
    email: string;
    password: string;
    role: OperatorRole;
  }): AuthUser {
    const emailNorm = input.email.trim().toLowerCase();
    if (!input.fullName.trim() || !emailNorm || input.password.length < 6) {
      throw new Error('Full name, valid email, and access key (min 6 chars) are required.');
    }
    const exists = this.state.users.some((u) => u.email.toLowerCase() === emailNorm);
    if (exists) {
      throw new Error(`Operator account ${emailNorm} already exists.`);
    }
    const nextId = this.state.users.reduce((m, u) => Math.max(m, u.id), 0) + 1;
    const safeRole: OperatorRole =
      input.role === 'System Administrator' ? 'Flight Dynamics Engineer' : input.role;
    const newUser = {
      id: nextId,
      operatorId: `NS-OP-${String(nextId).padStart(2, '0')}`,
      fullName: input.fullName.trim(),
      email: emailNorm,
      passwordHash: hashPassword(input.password),
      role: safeRole,
      isActive: true,
    };
    this.state.users.push(newUser);
    this.addAudit(newUser.fullName, newUser.role, 'AUTH_REGISTER', 'users', newUser.operatorId, `Registered operator ${emailNorm}`);
    this.persist();
    const { passwordHash: _ignored, isActive: _a, ...safeUser } = newUser;
    return safeUser;
  }

  updateUserRole(userId: number, role: OperatorRole, actor: AuthUser): AuthUser[] {
    const target = this.state.users.find((u) => u.id === userId);
    if (!target) throw new Error('User not found.');
    const prev = target.role;
    target.role = role;
    this.addAudit(actor.fullName, actor.role, 'UPDATE_ROLE', 'users', target.operatorId, `Role changed ${prev} -> ${role}`);
    this.persist();
    return this.getSafeUsers();
  }

  listObjects(): OrbitalObject[] {
    return [...this.state.orbitalObjects];
  }

  listConjunctions(): ConjunctionEvent[] {
    return [...this.state.conjunctionEvents].sort((a, b) => {
      if (a.collisionProbability !== null && b.collisionProbability !== null) {
        return b.collisionProbability - a.collisionProbability;
      }
      return b.screeningScore - a.screeningScore;
    });
  }

  addObject(
    input: {
      noradId: string;
      name: string;
      category: ObjectCategory;
      operatorName: string;
      altitudeKm: number;
      inclinationDeg: number;
      eccentricity: number;
      raanDeg?: number;
      rcsM2: number;
      massKg: number;
      hardBodyRadiusM?: number;
      propellantKg?: number;
    },
    actorName = 'Operator',
    actorRole = 'Flight Dynamics Engineer',
  ): { object: OrbitalObject; newConjunctions: ConjunctionEvent[] } {
    const duplicate = this.state.orbitalObjects.find((o) => o.noradId === input.noradId.trim());
    if (duplicate) {
      throw new Error(`NORAD ID ${input.noradId} is already registered.`);
    }

    const nextId = this.state.orbitalObjects.reduce((max, o) => Math.max(max, o.id), 0) + 1;
    const nextElId = this.state.elementVersions.reduce((max, e) => Math.max(max, e.id), 0) + 1;
    const nowIso = new Date().toISOString();

    const { obj, el } = makeObjectAndInitialElement(
      nextId,
      nextElId,
      input.noradId.trim(),
      `2026-${String(nextId).padStart(3, '0')}A`,
      input.name.trim(),
      input.category,
      input.operatorName.trim() || 'Tracked Object',
      Number(input.altitudeKm),
      Number(input.inclinationDeg),
      Number(input.eccentricity),
      input.raanDeg ?? (nextId * 47) % 360,
      (nextId * 31) % 360,
      (nextId * 67) % 360,
      Number(input.rcsM2),
      Number(input.massKg),
      input.hardBodyRadiusM ?? (input.category === 'DEBRIS' ? 2.1 : 4.8),
      input.propellantKg ?? (input.category === 'SATELLITE' ? 25.0 : 0),
      input.category === 'SATELLITE'
        ? 'ACTIVE'
        : input.category === 'DEBRIS'
          ? 'TUMBLING'
          : 'DERELICT',
      'SIMULATED',
      'Manual Registration',
      nowIso,
    );
    el.sourceFormat = 'MANUAL';

    this.state.orbitalObjects.unshift(obj);
    this.state.elementVersions.unshift(el);

    const nextRunId = this.state.screeningRuns.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    const newConjunctions = screenOrbitalConjunctions(
      this.state.orbitalObjects,
      this.state.conjunctionEvents,
      obj.id,
      nextRunId,
    );
    if (newConjunctions.length > 0) {
      this.state.conjunctionEvents.unshift(...newConjunctions);
      this.createAlertsForConjunctions(newConjunctions);
    }

    this.addAudit(actorName, actorRole, 'REGISTER_OBJECT', 'orbital_objects', obj.noradId, `Registered ${obj.name} (${obj.category}, ${obj.altitudeKm} km).`);
    this.persist();
    this.emitEvent('SYSTEM', `Registered object ${obj.name} (${obj.noradId})`);
    return { object: obj, newConjunctions };
  }

  deleteObject(id: number, actorName = 'Operator', actorRole = 'System Administrator'): void {
    const idx = this.state.orbitalObjects.findIndex((o) => o.id === id);
    if (idx === -1) throw new Error('Orbital object not found.');
    const removed = this.state.orbitalObjects[idx];
    this.state.orbitalObjects.splice(idx, 1);
    this.state.elementVersions = this.state.elementVersions.filter((e) => e.objectId !== id);
    const removedConjIds = new Set(
      this.state.conjunctionEvents
        .filter((c) => c.primaryId === id || c.secondaryId === id)
        .map((c) => c.id),
    );
    this.state.conjunctionEvents = this.state.conjunctionEvents.filter(
      (c) => !removedConjIds.has(c.id),
    );
    this.state.alerts = this.state.alerts.filter((a) => !removedConjIds.has(a.conjunctionId));
    this.addAudit(actorName, actorRole, 'DELETE_OBJECT', 'orbital_objects', removed.noradId, `Removed ${removed.name}`);
    this.persist();
  }

  ingestRecords(params: {
    providerId: string;
    providerName: string;
    groupName: string;
    format: 'GP_JSON' | 'TLE' | 'OMM_CSV';
    records: ParsedExternalRecord[];
    validationErrors: string[];
    fetchErrorMessage?: string;
    triggeredBy: string;
    actorRole: string;
  }): IngestionRun {
    const startedAt = new Date().toISOString();
    const nextRunId = this.state.ingestionRuns.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    const runCode = `ING-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(nextRunId).padStart(3, '0')}`;

    const prov = this.state.providers.find((p) => p.id === params.providerId);

    if (params.fetchErrorMessage) {
      if (prov) {
        prov.status = prov.requiresAuth && !prov.configured ? 'CREDENTIALS_REQUIRED' : 'OFFLINE';
        prov.lastError = params.fetchErrorMessage;
      }
      const failedRun: IngestionRun = {
        id: nextRunId,
        runCode,
        provider: params.providerName,
        groupName: params.groupName,
        format: params.format,
        startedAtUtc: startedAt,
        completedAtUtc: new Date().toISOString(),
        status: 'FAILED',
        recordsFetched: 0,
        objectsCreated: 0,
        objectsUpdated: 0,
        duplicatesSkipped: 0,
        validationErrors: params.validationErrors.length || 1,
        errorSummary: params.fetchErrorMessage,
        triggeredBy: params.triggeredBy,
        provenance: 'SOURCE',
      };
      this.state.ingestionRuns.unshift(failedRun);
      this.addAudit(params.triggeredBy, params.actorRole, 'INGESTION_FAILED', 'ingestion_runs', runCode, params.fetchErrorMessage);
      this.persist();
      this.emitEvent('INGESTION', `Ingestion ${runCode} failed: ${params.fetchErrorMessage}`);
      return failedRun;
    }

    let objectsCreated = 0;
    let objectsUpdated = 0;
    let duplicatesSkipped = 0;
    let nextRecId = this.state.ingestionRecords.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    let nextObjId = this.state.orbitalObjects.reduce((m, o) => Math.max(m, o.id), 0) + 1;
    let nextElId = this.state.elementVersions.reduce((m, e) => Math.max(m, e.id), 0) + 1;
    const nowIso = new Date().toISOString();

    for (const errMsg of params.validationErrors) {
      this.state.ingestionRecords.unshift({
        id: nextRecId++,
        ingestionRunId: nextRunId,
        noradId: null,
        processingStatus: 'VALIDATION_ERROR',
        detailMessage: errMsg.slice(0, 250),
        recordedAtUtc: nowIso,
      });
    }

    for (const rec of params.records) {
      const existing = this.state.orbitalObjects.find((o) => o.noradId === rec.noradId);
      if (existing) {
        // Duplicate epoch check
        const dupElement = this.state.elementVersions.some(
          (ev) =>
            ev.objectId === existing.id &&
            ev.epochUtc === rec.epochUtc &&
            Math.abs(ev.meanMotionRevPerDay - rec.meanMotionRevPerDay) < 1e-5,
        );
        if (dupElement) {
          duplicatesSkipped++;
          this.state.ingestionRecords.unshift({
            id: nextRecId++,
            ingestionRunId: nextRunId,
            noradId: rec.noradId,
            processingStatus: 'DUPLICATE_SKIPPED',
            detailMessage: `Epoch ${rec.epochUtc} already archived for NORAD ${rec.noradId}.`,
            recordedAtUtc: nowIso,
          });
          continue;
        }

        // Preserve history: insert a NEW orbital_elements version instead of overwriting
        const newEl: OrbitalElementVersion = {
          id: nextElId++,
          objectId: existing.id,
          epochUtc: rec.epochUtc,
          altitudeKm: rec.altitudeKm,
          semiMajorAxisKm: rec.semiMajorAxisKm,
          inclinationDeg: rec.inclinationDeg,
          eccentricity: rec.eccentricity,
          raanDeg: rec.raanDeg,
          argPerigeeDeg: rec.argPerigeeDeg,
          meanAnomalyDeg: rec.meanAnomalyDeg,
          meanMotionRevPerDay: rec.meanMotionRevPerDay,
          bstarDrag: rec.bstarDrag,
          tleLine1: rec.tleLine1,
          tleLine2: rec.tleLine2,
          sourceFormat: rec.sourceFormat,
          provider: params.providerName,
          provenance: 'SOURCE',
          dataQuality: 'HIGH',
          retrievedAtUtc: nowIso,
        };
        this.state.elementVersions.unshift(newEl);

        existing.altitudeKm = rec.altitudeKm;
        existing.semiMajorAxisKm = rec.semiMajorAxisKm;
        existing.inclinationDeg = rec.inclinationDeg;
        existing.eccentricity = rec.eccentricity;
        existing.raanDeg = rec.raanDeg;
        existing.argPerigeeDeg = rec.argPerigeeDeg;
        existing.meanAnomalyDeg = rec.meanAnomalyDeg;
        existing.velocityKmS = computeOrbitalVelocityKmS(rec.altitudeKm);
        existing.periodMin = computeOrbitalPeriodMin(rec.altitudeKm);
        existing.regime = inferOrbitRegime(rec.altitudeKm);
        existing.epochUtc = rec.epochUtc;
        existing.provider = params.providerName;
        existing.provenance = 'SOURCE';
        existing.lastUpdated = nowIso;
        existing.elementVersionsCount += 1;

        objectsUpdated++;
        this.state.ingestionRecords.unshift({
          id: nextRecId++,
          ingestionRunId: nextRunId,
          noradId: rec.noradId,
          processingStatus: 'UPDATED',
          detailMessage: `Archived new element version (${rec.sourceFormat}) for ${existing.name}.`,
          recordedAtUtc: nowIso,
        });
      } else {
        const objId = nextObjId++;
        const { obj, el } = makeObjectAndInitialElement(
          objId,
          nextElId++,
          rec.noradId,
          rec.intlDesignator,
          rec.name,
          rec.category,
          rec.operatorName,
          rec.altitudeKm,
          rec.inclinationDeg,
          rec.eccentricity,
          rec.raanDeg,
          rec.argPerigeeDeg,
          rec.meanAnomalyDeg,
          rec.category === 'DEBRIS' ? 0.55 : rec.category === 'ROCKET_BODY' ? 14.2 : 6.4,
          rec.category === 'DEBRIS' ? 45 : rec.category === 'ROCKET_BODY' ? 3200 : 680,
          rec.category === 'DEBRIS' ? 2.2 : rec.category === 'ROCKET_BODY' ? 6.5 : 4.6,
          rec.category === 'SATELLITE' ? 45 : 0,
          rec.category === 'SATELLITE'
            ? 'ACTIVE'
            : rec.category === 'DEBRIS'
              ? 'TUMBLING'
              : 'DERELICT',
          'SOURCE',
          params.providerName,
          rec.epochUtc,
        );
        el.sourceFormat = rec.sourceFormat;
        el.tleLine1 = rec.tleLine1;
        el.tleLine2 = rec.tleLine2;
        el.retrievedAtUtc = nowIso;
        obj.lastUpdated = nowIso;

        this.state.orbitalObjects.unshift(obj);
        this.state.elementVersions.unshift(el);
        objectsCreated++;
        this.state.ingestionRecords.unshift({
          id: nextRecId++,
          ingestionRunId: nextRunId,
          noradId: rec.noradId,
          processingStatus: 'CREATED',
          detailMessage: `Created SOURCE object ${rec.name} (${rec.category}).`,
          recordedAtUtc: nowIso,
        });
      }
    }

    if (this.state.ingestionRecords.length > 400) {
      this.state.ingestionRecords.length = 400;
    }

    if (prov) {
      prov.status = 'CONNECTED';
      prov.lastSyncUtc = nowIso;
      prov.lastError = null;
    }

    const runStatus: IngestionRun['status'] =
      params.validationErrors.length > 0 && params.records.length > 0
        ? 'PARTIAL'
        : params.records.length === 0 && params.validationErrors.length > 0
          ? 'FAILED'
          : 'SUCCESS';

    const run: IngestionRun = {
      id: nextRunId,
      runCode,
      provider: params.providerName,
      groupName: params.groupName,
      format: params.format,
      startedAtUtc: startedAt,
      completedAtUtc: nowIso,
      status: runStatus,
      recordsFetched: params.records.length + params.validationErrors.length,
      objectsCreated,
      objectsUpdated,
      duplicatesSkipped,
      validationErrors: params.validationErrors.length,
      errorSummary: params.validationErrors.length > 0 ? params.validationErrors[0] : null,
      triggeredBy: params.triggeredBy,
      provenance: 'SOURCE',
    };
    this.state.ingestionRuns.unshift(run);
    this.addAudit(
      params.triggeredBy,
      params.actorRole,
      'INGESTION_COMPLETED',
      'ingestion_runs',
      runCode,
      `${params.providerName} (${params.groupName}): +${objectsCreated} created, ${objectsUpdated} updated, ${duplicatesSkipped} duplicate skipped.`,
    );
    this.persist();
    this.emitEvent(
      'INGESTION',
      `Ingestion ${runCode}: +${objectsCreated} new, ${objectsUpdated} updated (${params.providerName})`,
    );
    return run;
  }

  runScreeningJob(
    params?: Partial<ScreeningParameters>,
    targetObjectId?: number,
    triggeredBy = 'Flight Dynamics Operator',
    actorRole = 'Flight Dynamics Engineer',
  ): { run: ScreeningRun; newConjunctions: ConjunctionEvent[] } {
    const startedAt = new Date().toISOString();
    const cfg = this.state.systemConfig;
    const startMs = params?.startTimeUtc ? Date.parse(params.startTimeUtc) : Date.now();
    const windowHours = cfg.defaultWindowHours || 24;
    const endMs = params?.endTimeUtc
      ? Date.parse(params.endTimeUtc)
      : startMs + windowHours * 3600_000;

    const fullParams: ScreeningParameters = {
      startTimeUtc: new Date(startMs).toISOString(),
      endTimeUtc: new Date(endMs).toISOString(),
      stepSeconds: params?.stepSeconds ?? cfg.defaultStepSeconds,
      thresholdKm: params?.thresholdKm ?? cfg.defaultThresholdKm,
      categories:
        params?.categories && params.categories.length > 0
          ? params.categories
          : ['SATELLITE', 'DEBRIS', 'ROCKET_BODY'],
      dataMode: params?.dataMode ?? 'MIXED',
    };

    const nextRunId = this.state.screeningRuns.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    const runCode = `SCR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(nextRunId).padStart(3, '0')}`;

    const timeResult = runTimeWindowScreening(
      this.state.orbitalObjects,
      this.state.conjunctionEvents,
      fullParams,
      nextRunId,
      cfg,
      targetObjectId,
    );

    const coOrbitalFallback =
      timeResult.discovered.length === 0
        ? screenOrbitalConjunctions(
            this.state.orbitalObjects.filter((o) => {
              if (!fullParams.categories.includes(o.category)) return false;
              if (fullParams.dataMode === 'DEMO') return o.provenance === 'DEMO' || o.provenance === 'SIMULATED';
              if (fullParams.dataMode === 'SOURCE') return o.provenance === 'SOURCE';
              return true;
            }),
            this.state.conjunctionEvents,
            targetObjectId,
            nextRunId,
          )
        : [];

    const combinedDiscovered = [...timeResult.discovered, ...coOrbitalFallback];

    if (combinedDiscovered.length > 0) {
      this.state.conjunctionEvents.unshift(...combinedDiscovered);
      this.createAlertsForConjunctions(combinedDiscovered);
    }

    let nextFailId = this.state.screeningFailures.reduce((m, f) => Math.max(m, f.id), 0) + 1;
    const nowIso = new Date().toISOString();
    for (const f of timeResult.failures) {
      this.state.screeningFailures.unshift({
        id: nextFailId++,
        screeningRunId: nextRunId,
        objectPair: f.pair,
        failureReason: f.reason,
        occurredAtUtc: nowIso,
      });
    }

    const run: ScreeningRun = {
      id: nextRunId,
      runCode,
      startedAtUtc: startedAt,
      completedAtUtc: nowIso,
      status: 'COMPLETED',
      parameters: fullParams,
      objectsEvaluated: timeResult.objectsEvaluated,
      candidatesFound: combinedDiscovered.length,
      failuresCount: timeResult.failures.length,
      engineVersion: 'NeuraSpace-KeplerJ2-Screener v2.1',
      triggeredBy,
      provenance: 'COMPUTED',
    };
    this.state.screeningRuns.unshift(run);
    this.addAudit(
      triggeredBy,
      actorRole,
      'RUN_SCREENING',
      'screening_runs',
      runCode,
      `Screened ${timeResult.objectsEvaluated} objects (${fullParams.dataMode} mode, ${fullParams.thresholdKm} km); found ${combinedDiscovered.length} new candidates.`,
    );
    this.persist();
    this.emitEvent(
      'SCREENING',
      `Screening ${runCode} completed: ${combinedDiscovered.length} new candidates across ${timeResult.objectsEvaluated} objects`,
    );
    return { run, newConjunctions: combinedDiscovered };
  }

  private createAlertsForConjunctions(conjs: ConjunctionEvent[]): void {
    let nextAlertId = this.state.alerts.reduce((m, a) => Math.max(m, a.id), 0) + 1;
    for (const c of conjs) {
      if (c.riskLevel === 'CRITICAL' || c.riskLevel === 'HIGH' || c.riskLevel === 'MODERATE') {
        this.state.alerts.unshift({
          id: nextAlertId++,
          conjunctionId: c.id,
          screeningRunId: c.screeningRunId,
          cdmCode: c.cdmCode,
          primaryName: c.primaryName,
          secondaryName: c.secondaryName,
          severity: c.riskLevel,
          message: `${c.cdmCode}: ${c.primaryName} vs ${c.secondaryName} · Miss ${c.missDistanceM.toFixed(0)} m · Vrel ${c.relativeVelocityKmS} km/s`,
          createdAtUtc: new Date().toISOString(),
          isRead: false,
          status: 'OPEN',
          acknowledgedBy: null,
          acknowledgedAtUtc: null,
        });
      }
    }
  }

  executeMitigation(params: {
    conjunctionId: number;
    direction: BurnDirection;
    deltaVMps: number;
    leadTimeHours: number;
    executedBy: string;
    actorRole?: string;
  }): { maneuver: MitigationManeuver; conjunction: ConjunctionEvent } {
    const conj = this.state.conjunctionEvents.find((c) => c.id === params.conjunctionId);
    if (!conj) throw new Error('Conjunction candidate not found.');

    const primary = this.state.orbitalObjects.find((o) => o.id === conj.primaryId);
    if (!primary) throw new Error('Primary spacecraft not found.');
    if (!primary.maneuverable) {
      throw new Error(`${primary.name} does not have active propulsion.`);
    }

    const evalResult = evaluateMitigationBurn({
      currentMissDistanceM: conj.missDistanceM,
      currentRelativeVelocityKmS: conj.relativeVelocityKmS,
      combinedRadiusM: conj.combinedRadiusM,
      sigmaXM: conj.sigmaXM,
      sigmaYM: conj.sigmaYM,
      deltaVMps: params.deltaVMps,
      burnDirection: params.direction,
      leadTimeHours: params.leadTimeHours,
      spacecraftMassKg: primary.massKg,
    });

    if (evalResult.fuelConsumedKg > primary.propellantKg) {
      throw new Error(`Insufficient propellant (${primary.propellantKg.toFixed(2)} kg available).`);
    }

    const prevMiss = conj.missDistanceM;
    const prevRelVel = conj.relativeVelocityKmS;
    const prevPc = conj.collisionProbability;

    conj.missDistanceM = evalResult.projectedMissDistanceM;
    conj.relativeVelocityKmS = evalResult.projectedRelativeVelocityKmS;
    conj.collisionProbability = evalResult.projectedPc;
    conj.riskLevel = evalResult.newRiskLevel;
    conj.mitigated = true;

    primary.propellantKg = Number(Math.max(0, primary.propellantKg - evalResult.fuelConsumedKg).toFixed(3));
    if (params.direction === 'PROGRADE' || params.direction === 'RETROGRADE') {
      primary.altitudeKm = Number(Math.max(180, primary.altitudeKm + evalResult.deltaAltitudeKm).toFixed(2));
      primary.semiMajorAxisKm = Number((6371.0 + primary.altitudeKm).toFixed(2));
      primary.velocityKmS = computeOrbitalVelocityKmS(primary.altitudeKm);
      primary.periodMin = computeOrbitalPeriodMin(primary.altitudeKm);
      conj.altitudeKm = primary.altitudeKm;
    }
    primary.status = 'MANEUVERING';
    primary.lastUpdated = new Date().toISOString();

    const nextMitId = this.state.mitigationManeuvers.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const maneuver: MitigationManeuver = {
      id: nextMitId,
      conjunctionId: conj.id,
      cdmCode: conj.cdmCode,
      targetObjectId: primary.id,
      targetName: primary.name,
      direction: params.direction,
      deltaVMps: params.deltaVMps,
      leadTimeHours: params.leadTimeHours,
      fuelConsumedKg: evalResult.fuelConsumedKg,
      previousMissDistanceM: prevMiss,
      projectedMissDistanceM: evalResult.projectedMissDistanceM,
      previousRelativeVelocityKmS: prevRelVel,
      projectedRelativeVelocityKmS: evalResult.projectedRelativeVelocityKmS,
      deltaAltitudeKm: evalResult.deltaAltitudeKm,
      previousPc: prevPc,
      projectedPc: evalResult.projectedPc,
      newRiskLevel: evalResult.newRiskLevel,
      isSimulated: true,
      provenance: 'SIMULATED',
      executedBy: params.executedBy,
      executedAt: new Date().toISOString(),
    };

    this.state.mitigationManeuvers.unshift(maneuver);
    this.addAudit(
      params.executedBy,
      params.actorRole ?? 'Flight Dynamics Engineer',
      'SIMULATE_MANEUVER',
      'maneuver_scenarios',
      conj.cdmCode,
      `Simulated ${params.direction} ${params.deltaVMps} m/s burn on ${primary.name}: miss ${prevMiss.toFixed(0)}m -> ${evalResult.projectedMissDistanceM.toFixed(0)}m.`,
    );
    this.persist();
    this.emitEvent('MANEUVER', `Simulated avoidance burn on ${primary.name} (${conj.cdmCode})`);
    return { maneuver, conjunction: conj };
  }

  recordExternalScreeningResult(
    run: ScreeningRun,
    newConjunctions: ConjunctionEvent[],
    actorRole = 'Flight Dynamics Engineer',
  ): { run: ScreeningRun; newConjunctions: ConjunctionEvent[] } {
    if (newConjunctions.length > 0) {
      this.state.conjunctionEvents.unshift(...newConjunctions);
      this.createAlertsForConjunctions(newConjunctions);
    }
    this.state.screeningRuns.unshift(run);
    this.addAudit(
      run.triggeredBy,
      actorRole,
      'RUN_SCREENING_JAVA',
      'screening_runs',
      run.runCode,
      `Java 21 + Orekit screened ${run.objectsEvaluated} objects (${run.parameters.dataMode} mode, ${run.parameters.thresholdKm} km); found ${newConjunctions.length} new candidates.`,
    );
    this.persist();
    this.emitEvent(
      'SCREENING',
      `Java Orekit screening ${run.runCode} completed: ${newConjunctions.length} new candidates`,
    );
    return { run, newConjunctions };
  }

  recordExternalManeuverResult(params: {
    conjunctionId: number;
    direction: BurnDirection;
    deltaVMps: number;
    leadTimeHours: number;
    executedBy: string;
    actorRole?: string;
    javaComparison: {
      originalMissM: number;
      newMissM: number;
      originalRelVelKmS: number;
      newRelVelKmS: number;
      deltaAltitudeKm: number;
      fuelConsumedKg: number;
    };
  }): { maneuver: MitigationManeuver; conjunction: ConjunctionEvent } {
    const conj = this.state.conjunctionEvents.find((c) => c.id === params.conjunctionId);
    if (!conj) throw new Error('Conjunction candidate not found.');
    const primary = this.state.orbitalObjects.find((o) => o.id === conj.primaryId);
    if (!primary) throw new Error('Primary spacecraft not found.');
    if (!primary.maneuverable) {
      throw new Error(`${primary.name} does not have active propulsion.`);
    }

    const jc = params.javaComparison;
    if (jc.fuelConsumedKg > primary.propellantKg) {
      throw new Error(`Insufficient propellant (${primary.propellantKg.toFixed(2)} kg available).`);
    }

    const prevMiss = conj.missDistanceM;
    const prevRelVel = conj.relativeVelocityKmS;
    const prevPc = conj.collisionProbability;

    const newMiss = Number(jc.newMissM.toFixed(1));
    const newRelVel = Number(jc.newRelVelKmS.toFixed(3));
    const projectedPc =
      conj.covarianceAvailable && conj.sigmaXM && conj.sigmaYM
        ? computeFosterCollisionProbability({
            missDistanceM: newMiss,
            combinedRadiusM: conj.combinedRadiusM,
            sigmaXM: conj.sigmaXM,
            sigmaYM: conj.sigmaYM,
          }).pc
        : null;

    const cfg = this.state.systemConfig;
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

    conj.missDistanceM = newMiss;
    conj.relativeVelocityKmS = newRelVel;
    conj.collisionProbability = projectedPc;
    conj.riskLevel = newRiskLevel;
    conj.mitigated = true;

    primary.propellantKg = Number(Math.max(0, primary.propellantKg - jc.fuelConsumedKg).toFixed(3));
    if (params.direction === 'PROGRADE' || params.direction === 'RETROGRADE') {
      primary.altitudeKm = Number(Math.max(180, primary.altitudeKm + jc.deltaAltitudeKm).toFixed(2));
      primary.semiMajorAxisKm = Number((6371.0 + primary.altitudeKm).toFixed(2));
      primary.velocityKmS = computeOrbitalVelocityKmS(primary.altitudeKm);
      primary.periodMin = computeOrbitalPeriodMin(primary.altitudeKm);
      conj.altitudeKm = primary.altitudeKm;
    }
    primary.status = 'MANEUVERING';
    primary.lastUpdated = new Date().toISOString();

    const nextMitId = this.state.mitigationManeuvers.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const maneuver: MitigationManeuver = {
      id: nextMitId,
      conjunctionId: conj.id,
      cdmCode: conj.cdmCode,
      targetObjectId: primary.id,
      targetName: primary.name,
      direction: params.direction,
      deltaVMps: params.deltaVMps,
      leadTimeHours: params.leadTimeHours,
      fuelConsumedKg: Number(jc.fuelConsumedKg.toFixed(4)),
      previousMissDistanceM: prevMiss,
      projectedMissDistanceM: newMiss,
      previousRelativeVelocityKmS: prevRelVel,
      projectedRelativeVelocityKmS: newRelVel,
      deltaAltitudeKm: Number(jc.deltaAltitudeKm.toFixed(3)),
      previousPc: prevPc,
      projectedPc,
      newRiskLevel,
      isSimulated: true,
      provenance: 'SIMULATED',
      executedBy: params.executedBy,
      executedAt: new Date().toISOString(),
    };

    this.state.mitigationManeuvers.unshift(maneuver);
    this.addAudit(
      params.executedBy,
      params.actorRole ?? 'Flight Dynamics Engineer',
      'SIMULATE_MANEUVER_JAVA',
      'maneuver_scenarios',
      conj.cdmCode,
      `Java 21 ManeuverEvaluator (${params.direction} ${params.deltaVMps} m/s) on ${primary.name}: miss ${prevMiss.toFixed(0)}m -> ${newMiss.toFixed(0)}m.`,
    );
    this.persist();
    this.emitEvent('MANEUVER', `Java Orekit simulated burn on ${primary.name} (${conj.cdmCode})`);
    return { maneuver, conjunction: conj };
  }

  updateAlert(
    alertId: number,
    action: 'READ' | 'ACKNOWLEDGE' | 'RESOLVE',
    actor: AuthUser,
  ): AlertItem[] {
    const alert = this.state.alerts.find((a) => a.id === alertId);
    if (!alert) throw new Error('Alert not found.');
    const nowIso = new Date().toISOString();
    if (action === 'READ') {
      alert.isRead = true;
    } else if (action === 'ACKNOWLEDGE') {
      alert.isRead = true;
      alert.status = 'ACKNOWLEDGED';
      alert.acknowledgedBy = actor.fullName;
      alert.acknowledgedAtUtc = nowIso;
    } else if (action === 'RESOLVE') {
      alert.isRead = true;
      alert.status = 'RESOLVED';
      alert.acknowledgedBy = actor.fullName;
      alert.acknowledgedAtUtc = nowIso;
    }
    this.addAudit(actor.fullName, actor.role, `ALERT_${action}`, 'alerts', String(alertId), `${alert.cdmCode} marked ${alert.status}`);
    this.persist();
    this.emitEvent('ALERT', `Alert ${alert.cdmCode} ${alert.status.toLowerCase()} by ${actor.fullName}`);
    return [...this.state.alerts];
  }

  updateSystemConfig(patch: Partial<SystemConfig>, actor: AuthUser): SystemConfig {
    this.state.systemConfig = {
      ...this.state.systemConfig,
      ...patch,
    };
    this.addAudit(
      actor.fullName,
      actor.role,
      'UPDATE_CONFIG',
      'system_configuration',
      'global',
      `Updated thresholds/scheduler (${JSON.stringify(patch)}).`,
    );
    this.persist();
    this.emitEvent('CONFIG', `System configuration updated by ${actor.fullName}`);
    return this.state.systemConfig;
  }

  logReport(
    reportType: ReportRecord['reportType'],
    format: ReportRecord['format'],
    recordCount: number,
    actor: AuthUser,
  ): ReportRecord {
    const nextId = this.state.reports.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    const report: ReportRecord = {
      id: nextId,
      reportCode: `RPT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(nextId).padStart(3, '0')}`,
      reportType,
      format,
      generatedBy: actor.fullName,
      generatedAtUtc: new Date().toISOString(),
      recordCount,
    };
    this.state.reports.unshift(report);
    this.addAudit(actor.fullName, actor.role, 'EXPORT_REPORT', 'reports', report.reportCode, `Exported ${format} ${reportType} (${recordCount} records).`);
    this.persist();
    return report;
  }

  propagateSummaryForObject(objectId: number, timestampUtc: string) {
    const obj = this.state.orbitalObjects.find((o) => o.id === objectId);
    if (!obj) throw new Error('Orbital object not found.');
    return propagateObjectAtTimestamp(obj, timestampUtc);
  }

  resetDemoState(actorName = 'Operator', actorRole = 'System Administrator'): OrbitalDatabaseState {
    const fresh = createSeedState();
    // Preserve non-seed users if any were created, keeping fresh orbital state
    const existingUsers = this.state.users;
    fresh.users = existingUsers.length >= 4 ? existingUsers : fresh.users;
    this.state = fresh;
    this.addAudit(actorName, actorRole, 'RESET_DEMO', 'system', 'all', 'Restored clean DEMO orbital dataset.');
    this.persist();
    this.emitEvent('SYSTEM', 'Restored baseline DEMO orbital catalog');
    return this.state;
  }
}

export const orbitalStore = new OrbitalStore();
