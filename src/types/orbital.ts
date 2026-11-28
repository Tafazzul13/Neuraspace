export type ObjectCategory = 'SATELLITE' | 'DEBRIS' | 'ROCKET_BODY';
export type OrbitRegime = 'LEO' | 'MEO' | 'GEO';
export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW' | 'INFORMATIONAL';
export type BurnDirection = 'PROGRADE' | 'RETROGRADE' | 'RADIAL_OUT' | 'CROSS_TRACK';
export type DataProvenance = 'SOURCE' | 'DEMO' | 'SIMULATED' | 'COMPUTED' | 'PROPAGATED';
export type DataMode = 'DEMO' | 'SOURCE' | 'MIXED';

export type OperatorRole =
  | 'Flight Dynamics Engineer'
  | 'Conjunction Analyst'
  | 'Mission Commander'
  | 'System Administrator';

export interface OrbitalElementVersion {
  id: number;
  objectId: number;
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
  sourceFormat: 'GP_JSON' | 'TLE' | 'OMM_CSV' | 'MANUAL' | 'SEED';
  provider: string;
  provenance: DataProvenance;
  dataQuality: 'HIGH' | 'NOMINAL' | 'DEGRADED';
  retrievedAtUtc: string;
}

export interface OrbitalObject {
  id: number;
  noradId: string;
  intlDesignator: string;
  name: string;
  category: ObjectCategory;
  regime: OrbitRegime;
  operatorName: string;
  missionContext?: string;
  altitudeKm: number;
  semiMajorAxisKm: number;
  inclinationDeg: number;
  eccentricity: number;
  raanDeg: number;
  argPerigeeDeg: number;
  meanAnomalyDeg: number;
  velocityKmS: number;
  periodMin: number;
  rcsM2: number;
  massKg: number;
  hardBodyRadiusM: number;
  propellantKg: number;
  maneuverable: boolean;
  status: 'ACTIVE' | 'TUMBLING' | 'DERELICT' | 'MANEUVERING';
  epochUtc: string;
  provider: string;
  provenance: DataProvenance;
  lastUpdated: string;
  elementVersionsCount: number;
}

export interface PropagatedState {
  objectId: number;
  noradId: string;
  timestampUtc: string;
  eciKm: { x: number; y: number; z: number };
  velocityEciKmS: { vx: number; vy: number; vz: number };
  speedKmS: number;
  latitudeDeg: number;
  longitudeDeg: number;
  altitudeKm: number;
  provenance: 'PROPAGATED';
}

export interface ScreeningParameters {
  startTimeUtc: string;
  endTimeUtc: string;
  stepSeconds: number;
  thresholdKm: number;
  categories: ObjectCategory[];
  dataMode: DataMode;
}

export interface ScreeningRun {
  id: number;
  runCode: string;
  startedAtUtc: string;
  completedAtUtc: string;
  status: 'COMPLETED' | 'FAILED' | 'RUNNING';
  parameters: ScreeningParameters;
  objectsEvaluated: number;
  candidatesFound: number;
  failuresCount: number;
  engineVersion: string;
  triggeredBy: string;
  provenance: 'COMPUTED';
}

export interface ConjunctionEvent {
  id: number;
  cdmCode: string;
  screeningRunId: number;
  primaryId: number;
  primaryNorad: string;
  primaryName: string;
  secondaryId: number;
  secondaryNorad: string;
  secondaryName: string;
  secondaryCategory: ObjectCategory;
  tcaUtc: string;
  timeToTcaHours: number;
  missDistanceM: number;
  relativeVelocityKmS: number;
  relativePositionKm: { dx: number; dy: number; dz: number };
  screeningThresholdKm: number;
  windowStartUtc: string;
  windowEndUtc: string;
  primaryEpochUtc: string;
  secondaryEpochUtc: string;
  computedAtUtc: string;
  algorithmVersion: string;
  screeningScore: number; // 0-100 explainable heuristic proximity index
  covarianceAvailable: boolean;
  combinedRadiusM: number;
  sigmaXM: number | null;
  sigmaYM: number | null;
  collisionProbability: number | null; // Null when covariance unavailable
  riskLevel: RiskLevel;
  mitigated: boolean;
  altitudeKm: number;
  provenance: DataProvenance;
}

export interface MitigationManeuver {
  id: number;
  conjunctionId: number;
  cdmCode: string;
  targetObjectId: number;
  targetName: string;
  direction: BurnDirection;
  deltaVMps: number;
  leadTimeHours: number;
  fuelConsumedKg: number;
  previousMissDistanceM: number;
  projectedMissDistanceM: number;
  previousRelativeVelocityKmS: number;
  projectedRelativeVelocityKmS: number;
  deltaAltitudeKm: number;
  previousPc: number | null;
  projectedPc: number | null;
  newRiskLevel: RiskLevel;
  isSimulated: true;
  provenance: 'SIMULATED';
  executedBy: string;
  executedAt: string;
}

export interface DataProviderStatus {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  requiresAuth: boolean;
  configured: boolean;
  status: 'CONNECTED' | 'DEGRADED' | 'CREDENTIALS_REQUIRED' | 'OFFLINE';
  lastSyncUtc: string | null;
  lastError: string | null;
}

export interface IngestionRun {
  id: number;
  runCode: string;
  provider: string;
  groupName: string;
  format: 'GP_JSON' | 'TLE' | 'OMM_CSV';
  startedAtUtc: string;
  completedAtUtc: string;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  recordsFetched: number;
  objectsCreated: number;
  objectsUpdated: number;
  duplicatesSkipped: number;
  validationErrors: number;
  errorSummary: string | null;
  triggeredBy: string;
  provenance: DataProvenance;
}

export interface AlertItem {
  id: number;
  conjunctionId: number;
  screeningRunId: number;
  cdmCode: string;
  primaryName: string;
  secondaryName: string;
  severity: RiskLevel;
  message: string;
  createdAtUtc: string;
  isRead: boolean;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  acknowledgedBy: string | null;
  acknowledgedAtUtc: string | null;
}

export interface AuditLogEntry {
  id: number;
  timestampUtc: string;
  actor: string;
  role: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
}

export interface SystemConfig {
  schedulerEnabled: boolean;
  syncIntervalMinutes: number;
  activeCelesTrakGroup: string;
  defaultThresholdKm: number;
  defaultStepSeconds: number;
  defaultWindowHours: number;
  criticalDistanceM: number;
  highDistanceM: number;
  moderateDistanceM: number;
  lowDistanceM: number;
}

export interface AuthUser {
  id: number;
  operatorId: string;
  fullName: string;
  email: string;
  role: OperatorRole;
}

export interface JavaSourceFile {
  filename: string;
  packagePath: string;
  className: string;
  oopConcept: string;
  summary: string;
  code: string;
}

export interface ReportRecord {
  id: number;
  reportCode: string;
  reportType: 'SCREENING_SUMMARY' | 'OBJECT_DOSSIER' | 'MANEUVER_BRIEF';
  format: 'CSV' | 'PDF' | 'MARKDOWN' | 'JSON';
  generatedBy: string;
  generatedAtUtc: string;
  recordCount: number;
}

export interface SqlQueryResult {
  columns: string[];
  rows: Record<string, string | number | boolean | null>[];
  executionTimeMs: number;
  rowCount: number;
  source?: string;
  error?: string;
}

export interface ServiceHealthSummary {
  operatingMode: 'DEMO' | 'LIVE';
  databaseStatus: string;
  databaseDetail: string;
  javaStatus: string;
  javaDetail: string;
}

export interface NeuraSpaceOverview {
  operatingMode?: 'DEMO' | 'LIVE';
  serviceHealth?: ServiceHealthSummary;
  objects: OrbitalObject[];
  elementVersions: OrbitalElementVersion[];
  conjunctions: ConjunctionEvent[];
  screeningRuns: ScreeningRun[];
  mitigations: MitigationManeuver[];
  providers: DataProviderStatus[];
  ingestionRuns: IngestionRun[];
  alerts: AlertItem[];
  reports: ReportRecord[];
  auditLogs: AuditLogEntry[];
  systemConfig: SystemConfig;
  users?: AuthUser[];
}
