import mysql from 'mysql2/promise';
import {
  computeOrbitalPeriodMin,
  computeOrbitalVelocityKmS,
  inferOrbitRegime,
} from '../src/lib/orbitalMath.ts';
import type {
  AlertItem,
  AuditLogEntry,
  ConjunctionEvent,
  DataProvenance,
  IngestionRun,
  MitigationManeuver,
  ObjectCategory,
  OrbitalElementVersion,
  OrbitalObject,
  ReportRecord,
  ScreeningRun,
  SqlQueryResult,
} from '../src/types/orbital.ts';
import { isMySqlConfigured } from './runtimeMode.ts';

let pool: mysql.Pool | null = null;
let poolSignature = '';

function getPool(): mysql.Pool | null {
  if (!isMySqlConfigured()) return null;
  const host = process.env.MYSQL_HOST!.trim();
  const port = Number(process.env.MYSQL_PORT || 3306);
  const user = process.env.MYSQL_USER!.trim();
  const password = process.env.MYSQL_PASSWORD ?? '';
  const database = process.env.MYSQL_DATABASE!.trim();
  const sig = `${host}:${port}:${user}:${database}`;

  if (!pool || poolSignature !== sig) {
    if (pool) {
      pool.end().catch(() => {});
    }
    pool = mysql.createPool({
      host,
      port,
      user,
      password,
      database,
      waitForConnections: true,
      connectionLimit: 6,
      connectTimeout: 3000,
    });
    poolSignature = sig;
  }
  return pool;
}

export interface MySqlHealthStatus {
  configured: boolean;
  status: 'UP' | 'NOT_CONFIGURED' | 'UNAVAILABLE';
  host?: string;
  port?: number;
  database?: string;
  tablesCount: number;
  detail: string;
}

export async function probeMySqlHealth(): Promise<MySqlHealthStatus> {
  if (!isMySqlConfigured()) {
    return {
      configured: false,
      status: 'NOT_CONFIGURED',
      tablesCount: 0,
      detail: 'MYSQL_HOST, MYSQL_USER, and MYSQL_DATABASE are not configured.',
    };
  }

  const host = process.env.MYSQL_HOST!.trim();
  const port = Number(process.env.MYSQL_PORT || 3306);
  const database = process.env.MYSQL_DATABASE!.trim();
  const p = getPool();
  if (!p) {
    return {
      configured: false,
      status: 'NOT_CONFIGURED',
      tablesCount: 0,
      detail: 'MySQL connection pool unavailable.',
    };
  }

  try {
    await p.query('SELECT 1 AS ok');
    const [rows] = await p.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
      [database],
    );
    const tablesCount = Number(rows?.[0]?.cnt ?? 0);
    return {
      configured: true,
      status: 'UP',
      host,
      port,
      database,
      tablesCount,
      detail: `Connected to MySQL 8.0 (${host}:${port}/${database}, ${tablesCount} base tables).`,
    };
  } catch (err) {
    return {
      configured: true,
      status: 'UNAVAILABLE',
      host,
      port,
      database,
      tablesCount: 0,
      detail: err instanceof Error ? err.message : 'Unable to connect to MySQL server.',
    };
  }
}

export async function executeLiveMySqlQuery(rawQuery: string): Promise<SqlQueryResult> {
  const started = performance.now();
  const trimmed = rawQuery.trim().replace(/;+\s*$/, '');
  if (!trimmed) {
    return { columns: [], rows: [], executionTimeMs: 0, rowCount: 0, error: 'SQL query cannot be empty.' };
  }

  const upper = trimmed.toUpperCase();
  const isReadOnly =
    upper.startsWith('SELECT') ||
    upper.startsWith('SHOW TABLES') ||
    upper.startsWith('DESCRIBE ') ||
    upper.startsWith('DESC ') ||
    upper.startsWith('EXPLAIN ');

  if (!isReadOnly) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: Number((performance.now() - started).toFixed(2)),
      rowCount: 0,
      error: 'Console permits read-only SELECT, SHOW TABLES, DESCRIBE, or EXPLAIN queries.',
    };
  }

  const p = getPool();
  if (!p) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: Number((performance.now() - started).toFixed(2)),
      rowCount: 0,
      error: 'LIVE MySQL is not configured (set MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE).',
    };
  }

  try {
    const [rows, fields] = await p.query<mysql.RowDataPacket[]>(trimmed);
    const columns = fields ? fields.map((f) => f.name) : rows[0] ? Object.keys(rows[0]) : [];
    const normalizedRows = Array.isArray(rows)
      ? rows.map((row) => {
          const out: Record<string, string | number | boolean | null> = {};
          for (const col of columns) {
            const val = row[col];
            if (val === undefined) out[col] = null;
            else if (val instanceof Date) out[col] = val.toISOString();
            else if (typeof val === 'object' && val !== null) out[col] = JSON.stringify(val);
            else out[col] = val;
          }
          return out;
        })
      : [];
    return {
      columns,
      rows: normalizedRows,
      executionTimeMs: Number((performance.now() - started).toFixed(2)),
      rowCount: normalizedRows.length,
    };
  } catch (err) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: Number((performance.now() - started).toFixed(2)),
      rowCount: 0,
      error: err instanceof Error ? err.message : 'MySQL query failed.',
    };
  }
}

function toMysqlDatetime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
  }
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val) {
    return val.includes('T') ? val : val.replace(' ', 'T') + 'Z';
  }
  return new Date().toISOString();
}

export async function loadLiveSnapshotFromMySql(): Promise<{
  objects: OrbitalObject[];
  elementVersions: OrbitalElementVersion[];
  ingestionRuns: IngestionRun[];
  screeningRuns: ScreeningRun[];
  conjunctions: ConjunctionEvent[];
  mitigations: MitigationManeuver[];
  alerts: AlertItem[];
  reports: ReportRecord[];
  auditLogs: AuditLogEntry[];
}> {
  const p = getPool();
  if (!p) throw new Error('MySQL pool not configured.');

  const [objRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT o.id, o.norad_id, o.intl_designator, o.object_name, c.code AS category,
            o.orbit_regime, o.operator_name, o.mission_context, o.rcs_m2, o.mass_kg,
            o.hard_body_radius_m, o.propellant_kg, o.maneuverable, o.operational_status,
            o.provenance, o.updated_at,
            e.epoch_utc, e.altitude_km, e.semi_major_axis_km, e.inclination_deg,
            e.eccentricity, e.raan_deg, e.arg_perigee_deg, e.mean_anomaly_deg,
            (SELECT COUNT(*) FROM orbital_elements e_cnt WHERE e_cnt.object_id = o.id) AS versions_count
     FROM orbital_objects o
     INNER JOIN object_categories c ON o.category_id = c.id
     LEFT JOIN orbital_elements e ON e.id = (
       SELECT e2.id FROM orbital_elements e2
       WHERE e2.object_id = o.id
       ORDER BY e2.epoch_utc DESC, e2.id DESC LIMIT 1
     )
     ORDER BY o.id DESC`,
  );

  const objects: OrbitalObject[] = objRows.map((r) => {
    const alt = Number(r.altitude_km ?? 550);
    return {
      id: Number(r.id),
      noradId: String(r.norad_id),
      intlDesignator: String(r.intl_designator),
      name: String(r.object_name),
      category: String(r.category) as ObjectCategory,
      regime: inferOrbitRegime(alt),
      operatorName: String(r.operator_name),
      missionContext: r.mission_context ? String(r.mission_context) : undefined,
      altitudeKm: alt,
      semiMajorAxisKm: Number(r.semi_major_axis_km ?? 6371 + alt),
      inclinationDeg: Number(r.inclination_deg ?? 53),
      eccentricity: Number(r.eccentricity ?? 0.001),
      raanDeg: Number(r.raan_deg ?? 0),
      argPerigeeDeg: Number(r.arg_perigee_deg ?? 0),
      meanAnomalyDeg: Number(r.mean_anomaly_deg ?? 0),
      velocityKmS: computeOrbitalVelocityKmS(alt),
      periodMin: computeOrbitalPeriodMin(alt),
      rcsM2: Number(r.rcs_m2),
      massKg: Number(r.mass_kg),
      hardBodyRadiusM: Number(r.hard_body_radius_m),
      propellantKg: Number(r.propellant_kg),
      maneuverable: Boolean(r.maneuverable),
      status: String(r.operational_status) as OrbitalObject['status'],
      epochUtc: toIsoString(r.epoch_utc),
      provider: r.provenance === 'SOURCE' ? 'CelesTrak / Space-Track' : 'MySQL Seed Baseline',
      provenance: String(r.provenance) as DataProvenance,
      lastUpdated: toIsoString(r.updated_at),
      elementVersionsCount: Number(r.versions_count ?? 1),
    };
  });

  const [elRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT e.id, e.object_id, e.epoch_utc, e.altitude_km, e.semi_major_axis_km,
            e.inclination_deg, e.eccentricity, e.raan_deg, e.arg_perigee_deg,
            e.mean_anomaly_deg, e.mean_motion_rev_day, e.bstar_drag,
            e.tle_line1, e.tle_line2, e.source_format, e.provenance, e.data_quality, e.retrieved_at_utc
     FROM orbital_elements e
     ORDER BY e.id DESC LIMIT 250`,
  );

  const elementVersions: OrbitalElementVersion[] = elRows.map((e) => ({
    id: Number(e.id),
    objectId: Number(e.object_id),
    epochUtc: toIsoString(e.epoch_utc),
    altitudeKm: Number(e.altitude_km),
    semiMajorAxisKm: Number(e.semi_major_axis_km),
    inclinationDeg: Number(e.inclination_deg),
    eccentricity: Number(e.eccentricity),
    raanDeg: Number(e.raan_deg),
    argPerigeeDeg: Number(e.arg_perigee_deg),
    meanAnomalyDeg: Number(e.mean_anomaly_deg),
    meanMotionRevPerDay: Number(e.mean_motion_rev_day),
    bstarDrag: Number(e.bstar_drag ?? 0),
    tleLine1: e.tle_line1 ? String(e.tle_line1) : undefined,
    tleLine2: e.tle_line2 ? String(e.tle_line2) : undefined,
    sourceFormat: String(e.source_format) as OrbitalElementVersion['sourceFormat'],
    provider: e.provenance === 'SOURCE' ? 'External Provider' : 'MySQL Seed',
    provenance: String(e.provenance) as DataProvenance,
    dataQuality: String(e.data_quality) as OrbitalElementVersion['dataQuality'],
    retrievedAtUtc: toIsoString(e.retrieved_at_utc),
  }));

  const [ingRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT ir.id, ir.run_code, dp.provider_name, ir.group_name, ir.source_format,
            ir.started_at_utc, ir.completed_at_utc, ir.status, ir.records_fetched,
            ir.objects_created, ir.objects_updated, ir.duplicates_skipped,
            ir.validation_errors, ir.error_summary, ir.triggered_by
     FROM ingestion_runs ir
     INNER JOIN data_providers dp ON ir.provider_id = dp.id
     ORDER BY ir.id DESC LIMIT 50`,
  );

  const ingestionRuns: IngestionRun[] = ingRows.map((r) => ({
    id: Number(r.id),
    runCode: String(r.run_code),
    provider: String(r.provider_name),
    groupName: String(r.group_name),
    format: String(r.source_format) as IngestionRun['format'],
    startedAtUtc: toIsoString(r.started_at_utc),
    completedAtUtc: toIsoString(r.completed_at_utc ?? r.started_at_utc),
    status: String(r.status) as IngestionRun['status'],
    recordsFetched: Number(r.records_fetched),
    objectsCreated: Number(r.objects_created),
    objectsUpdated: Number(r.objects_updated),
    duplicatesSkipped: Number(r.duplicates_skipped),
    validationErrors: Number(r.validation_errors),
    errorSummary: r.error_summary ? String(r.error_summary) : null,
    triggeredBy: String(r.triggered_by),
    provenance: 'SOURCE',
  }));

  const [scrRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT sr.id, sr.run_code, sr.started_at_utc, sr.completed_at_utc, sr.status,
            sr.objects_evaluated, sr.candidates_found, sr.failures_count, sr.engine_version, sr.triggered_by,
            sp.window_start_utc, sp.window_end_utc, sp.step_seconds, sp.threshold_km, sp.categories_csv, sp.data_mode
     FROM screening_runs sr
     LEFT JOIN screening_parameters sp ON sr.id = sp.screening_run_id
     ORDER BY sr.id DESC LIMIT 50`,
  );

  const screeningRuns: ScreeningRun[] = scrRows.map((r) => ({
    id: Number(r.id),
    runCode: String(r.run_code),
    startedAtUtc: toIsoString(r.started_at_utc),
    completedAtUtc: toIsoString(r.completed_at_utc ?? r.started_at_utc),
    status: String(r.status) as ScreeningRun['status'],
    parameters: {
      startTimeUtc: toIsoString(r.window_start_utc ?? r.started_at_utc),
      endTimeUtc: toIsoString(r.window_end_utc ?? r.completed_at_utc ?? r.started_at_utc),
      stepSeconds: Number(r.step_seconds ?? 120),
      thresholdKm: Number(r.threshold_km ?? 25),
      categories: String(r.categories_csv || 'SATELLITE,DEBRIS,ROCKET_BODY').split(',') as ObjectCategory[],
      dataMode: (String(r.data_mode || 'MIXED') as ScreeningRun['parameters']['dataMode']),
    },
    objectsEvaluated: Number(r.objects_evaluated),
    candidatesFound: Number(r.candidates_found),
    failuresCount: Number(r.failures_count),
    engineVersion: String(r.engine_version),
    triggeredBy: String(r.triggered_by),
    provenance: 'COMPUTED',
  }));

  const [conjRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT c.id, c.cdm_code, c.screening_run_id, c.primary_object_id, c.secondary_object_id,
            p.norad_id AS primary_norad, p.object_name AS primary_name, p.hard_body_radius_m AS prim_hbr,
            s.norad_id AS secondary_norad, s.object_name AS secondary_name, s.hard_body_radius_m AS sec_hbr,
            sc.code AS secondary_category,
            pe.altitude_km AS primary_alt_km,
            c.tca_utc, c.miss_distance_m, c.relative_velocity_kms,
            c.rel_pos_x_km, c.rel_pos_y_km, c.rel_pos_z_km, c.screening_score,
            c.covariance_available, c.collision_probability, c.risk_level,
            c.primary_epoch_utc, c.secondary_epoch_utc, c.algorithm_version, c.provenance,
            c.is_mitigated, c.computed_at_utc,
            sp.threshold_km, sp.window_start_utc, sp.window_end_utc
     FROM conjunction_candidates c
     INNER JOIN orbital_objects p ON c.primary_object_id = p.id
     INNER JOIN orbital_objects s ON c.secondary_object_id = s.id
     INNER JOIN object_categories sc ON s.category_id = sc.id
     LEFT JOIN screening_parameters sp ON c.screening_run_id = sp.screening_run_id
     LEFT JOIN orbital_elements pe ON pe.id = (
       SELECT pe2.id FROM orbital_elements pe2 WHERE pe2.object_id = p.id ORDER BY pe2.epoch_utc DESC, pe2.id DESC LIMIT 1
     )
     ORDER BY c.screening_score DESC, c.miss_distance_m ASC`,
  );

  const conjunctions: ConjunctionEvent[] = conjRows.map((c) => {
    const tcaIso = toIsoString(c.tca_utc);
    const hrs = Math.max(0.1, (Date.parse(tcaIso) - Date.now()) / 3600_000);
    return {
      id: Number(c.id),
      cdmCode: String(c.cdm_code),
      screeningRunId: Number(c.screening_run_id),
      primaryId: Number(c.primary_object_id),
      primaryNorad: String(c.primary_norad),
      primaryName: String(c.primary_name),
      secondaryId: Number(c.secondary_object_id),
      secondaryNorad: String(c.secondary_norad),
      secondaryName: String(c.secondary_name),
      secondaryCategory: String(c.secondary_category) as ObjectCategory,
      tcaUtc: tcaIso,
      timeToTcaHours: Number(hrs.toFixed(1)),
      missDistanceM: Number(c.miss_distance_m),
      relativeVelocityKmS: Number(c.relative_velocity_kms),
      relativePositionKm: {
        dx: Number(c.rel_pos_x_km),
        dy: Number(c.rel_pos_y_km),
        dz: Number(c.rel_pos_z_km),
      },
      screeningThresholdKm: Number(c.threshold_km ?? 25),
      windowStartUtc: toIsoString(c.window_start_utc ?? c.computed_at_utc),
      windowEndUtc: toIsoString(c.window_end_utc ?? c.tca_utc),
      primaryEpochUtc: toIsoString(c.primary_epoch_utc),
      secondaryEpochUtc: toIsoString(c.secondary_epoch_utc),
      computedAtUtc: toIsoString(c.computed_at_utc),
      algorithmVersion: String(c.algorithm_version),
      screeningScore: Number(c.screening_score),
      covarianceAvailable: Boolean(c.covariance_available),
      combinedRadiusM: Number((Number(c.prim_hbr ?? 4) + Number(c.sec_hbr ?? 2)).toFixed(1)),
      sigmaXM: null,
      sigmaYM: null,
      collisionProbability: c.collision_probability !== null ? Number(c.collision_probability) : null,
      riskLevel: String(c.risk_level) as ConjunctionEvent['riskLevel'],
      mitigated: Boolean(c.is_mitigated),
      altitudeKm: Number(c.primary_alt_km ?? 550),
      provenance: String(c.provenance) as DataProvenance,
    };
  });

  const [manRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT ms.id, ms.conjunction_id, cc.cdm_code, ms.target_object_id, oo.object_name AS target_name,
            ms.burn_direction, ms.delta_v_mps, ms.lead_time_hours, ms.created_by, ms.created_at,
            mr.previous_miss_m, mr.projected_miss_m, mr.previous_rel_vel_kms, mr.projected_rel_vel_kms,
            mr.delta_altitude_km, mr.fuel_consumed_kg, mr.previous_pc, mr.projected_pc, mr.new_risk_level
     FROM maneuver_scenarios ms
     INNER JOIN maneuver_results mr ON ms.id = mr.scenario_id
     INNER JOIN conjunction_candidates cc ON ms.conjunction_id = cc.id
     INNER JOIN orbital_objects oo ON ms.target_object_id = oo.id
     ORDER BY ms.id DESC LIMIT 50`,
  );

  const mitigations: MitigationManeuver[] = manRows.map((m) => ({
    id: Number(m.id),
    conjunctionId: Number(m.conjunction_id),
    cdmCode: String(m.cdm_code),
    targetObjectId: Number(m.target_object_id),
    targetName: String(m.target_name),
    direction: String(m.burn_direction) as MitigationManeuver['direction'],
    deltaVMps: Number(m.delta_v_mps),
    leadTimeHours: Number(m.lead_time_hours),
    fuelConsumedKg: Number(m.fuel_consumed_kg),
    previousMissDistanceM: Number(m.previous_miss_m),
    projectedMissDistanceM: Number(m.projected_miss_m),
    previousRelativeVelocityKmS: Number(m.previous_rel_vel_kms),
    projectedRelativeVelocityKmS: Number(m.projected_rel_vel_kms),
    deltaAltitudeKm: Number(m.delta_altitude_km),
    previousPc: m.previous_pc !== null ? Number(m.previous_pc) : null,
    projectedPc: m.projected_pc !== null ? Number(m.projected_pc) : null,
    newRiskLevel: String(m.new_risk_level) as MitigationManeuver['newRiskLevel'],
    isSimulated: true,
    provenance: 'SIMULATED',
    executedBy: String(m.created_by),
    executedAt: toIsoString(m.created_at),
  }));

  const [alertRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT a.id, a.conjunction_id, a.screening_run_id, cc.cdm_code,
            p.object_name AS primary_name, s.object_name AS secondary_name,
            a.severity, a.message, a.created_at_utc, a.is_read, a.status,
            aa.acknowledged_by, aa.acted_at_utc
     FROM alerts a
     INNER JOIN conjunction_candidates cc ON a.conjunction_id = cc.id
     INNER JOIN orbital_objects p ON cc.primary_object_id = p.id
     INNER JOIN orbital_objects s ON cc.secondary_object_id = s.id
     LEFT JOIN alert_acknowledgements aa ON aa.id = (
       SELECT aa2.id FROM alert_acknowledgements aa2 WHERE aa2.alert_id = a.id ORDER BY aa2.id DESC LIMIT 1
     )
     ORDER BY a.id DESC LIMIT 80`,
  );

  const alerts: AlertItem[] = alertRows.map((a) => ({
    id: Number(a.id),
    conjunctionId: Number(a.conjunction_id),
    screeningRunId: Number(a.screening_run_id),
    cdmCode: String(a.cdm_code),
    primaryName: String(a.primary_name),
    secondaryName: String(a.secondary_name),
    severity: String(a.severity) as AlertItem['severity'],
    message: String(a.message),
    createdAtUtc: toIsoString(a.created_at_utc),
    isRead: Boolean(a.is_read),
    status: String(a.status) as AlertItem['status'],
    acknowledgedBy: a.acknowledged_by ? String(a.acknowledged_by) : null,
    acknowledgedAtUtc: a.acted_at_utc ? toIsoString(a.acted_at_utc) : null,
  }));

  const [auditRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT id, timestamp_utc, actor, actor_role, action, entity_type, entity_id, details
     FROM audit_logs ORDER BY id DESC LIMIT 100`,
  );

  const auditLogs: AuditLogEntry[] = auditRows.map((l) => ({
    id: Number(l.id),
    timestampUtc: toIsoString(l.timestamp_utc),
    actor: String(l.actor),
    role: String(l.actor_role),
    action: String(l.action),
    entityType: String(l.entity_type),
    entityId: String(l.entity_id),
    details: String(l.details),
  }));

  const [rptRows] = await p.query<mysql.RowDataPacket[]>(
    `SELECT id, report_code, report_type, format, generated_by, generated_at_utc, record_count
     FROM reports ORDER BY id DESC LIMIT 40`,
  );

  const reports: ReportRecord[] = rptRows.map((r) => ({
    id: Number(r.id),
    reportCode: String(r.report_code),
    reportType: String(r.report_type) as ReportRecord['reportType'],
    format: String(r.format) as ReportRecord['format'],
    generatedBy: String(r.generated_by),
    generatedAtUtc: toIsoString(r.generated_at_utc),
    recordCount: Number(r.record_count),
  }));

  return {
    objects,
    elementVersions,
    ingestionRuns,
    screeningRuns,
    conjunctions,
    mitigations,
    alerts,
    reports,
    auditLogs,
  };
}

export async function persistObjectsToMySql(
  objects: OrbitalObject[],
  sourceFormat: 'GP_JSON' | 'TLE' | 'OMM_CSV' | 'MANUAL' | 'SEED' = 'GP_JSON',
): Promise<{ ok: boolean; error?: string }> {
  const p = getPool();
  if (!p) return { ok: false, error: 'MySQL not configured.' };
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    for (const o of objects) {
      const catId = o.category === 'SATELLITE' ? 1 : o.category === 'DEBRIS' ? 2 : 3;
      const prov = o.provenance === 'SOURCE' ? 'SOURCE' : o.provenance === 'SIMULATED' ? 'SIMULATED' : 'DEMO';
      await conn.query(
        `INSERT INTO orbital_objects
          (norad_id, intl_designator, object_name, category_id, orbit_regime, operator_name, mission_context,
           rcs_m2, mass_kg, hard_body_radius_m, propellant_kg, maneuverable, operational_status, provenance)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           object_name = VALUES(object_name),
           orbit_regime = VALUES(orbit_regime),
           propellant_kg = VALUES(propellant_kg),
           operational_status = VALUES(operational_status),
           provenance = VALUES(provenance)`,
        [
          o.noradId,
          o.intlDesignator,
          o.name,
          catId,
          o.regime,
          o.operatorName,
          o.missionContext ?? null,
          o.rcsM2,
          o.massKg,
          o.hardBodyRadiusM,
          o.propellantKg,
          o.maneuverable ? 1 : 0,
          o.status,
          prov,
        ],
      );

      const [objRows] = await conn.query<mysql.RowDataPacket[]>(
        'SELECT id FROM orbital_objects WHERE norad_id = ? LIMIT 1',
        [o.noradId],
      );
      const dbObjId = objRows[0]?.id;
      if (dbObjId) {
        const epochSql = toMysqlDatetime(o.epochUtc);
        const [existingEl] = await conn.query<mysql.RowDataPacket[]>(
          'SELECT id FROM orbital_elements WHERE object_id = ? AND epoch_utc = ? LIMIT 1',
          [dbObjId, epochSql],
        );
        if (!existingEl[0]) {
          await conn.query(
            `INSERT INTO orbital_elements
              (object_id, epoch_utc, altitude_km, semi_major_axis_km, inclination_deg, eccentricity,
               raan_deg, arg_perigee_deg, mean_anomaly_deg, mean_motion_rev_day, source_format, provenance, retrieved_at_utc)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
              dbObjId,
              epochSql,
              o.altitudeKm,
              o.semiMajorAxisKm,
              o.inclinationDeg,
              o.eccentricity,
              o.raanDeg,
              o.argPerigeeDeg,
              o.meanAnomalyDeg,
              1440 / Math.max(1, o.periodMin),
              sourceFormat,
              prov,
            ],
          );
        }
      }
    }
    await conn.commit();
    return { ok: true };
  } catch (err) {
    await conn.rollback().catch(() => {});
    return { ok: false, error: err instanceof Error ? err.message : 'MySQL persistence failed.' };
  } finally {
    conn.release();
  }
}

export async function persistIngestionRunToMySql(run: IngestionRun): Promise<void> {
  const p = getPool();
  if (!p) return;
  try {
    const provId = run.provider.toLowerCase().includes('space-track') ? 2 : 1;
    await p.query(
      `INSERT INTO ingestion_runs
        (run_code, provider_id, group_name, source_format, started_at_utc, completed_at_utc, status,
         records_fetched, objects_created, objects_updated, duplicates_skipped, validation_errors, error_summary, triggered_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), completed_at_utc = VALUES(completed_at_utc)`,
      [
        run.runCode,
        provId,
        run.groupName,
        run.format,
        toMysqlDatetime(run.startedAtUtc),
        toMysqlDatetime(run.completedAtUtc),
        run.status,
        run.recordsFetched,
        run.objectsCreated,
        run.objectsUpdated,
        run.duplicatesSkipped,
        run.validationErrors,
        run.errorSummary,
        run.triggeredBy,
      ],
    );
  } catch (err) {
    console.error('[MySQL persistIngestionRunToMySql]', err instanceof Error ? err.message : err);
  }
}

export async function persistScreeningToMySql(
  run: ScreeningRun,
  newConjunctions: ConjunctionEvent[],
): Promise<void> {
  const p = getPool();
  if (!p) return;
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO screening_runs
        (run_code, started_at_utc, completed_at_utc, status, objects_evaluated,
         candidates_found, failures_count, engine_version, triggered_by, provenance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPUTED')
       ON DUPLICATE KEY UPDATE candidates_found = VALUES(candidates_found), completed_at_utc = VALUES(completed_at_utc)`,
      [
        run.runCode,
        toMysqlDatetime(run.startedAtUtc),
        toMysqlDatetime(run.completedAtUtc),
        run.status,
        run.objectsEvaluated,
        run.candidatesFound,
        run.failuresCount,
        run.engineVersion,
        run.triggeredBy,
      ],
    );
    const [runRows] = await conn.query<mysql.RowDataPacket[]>(
      'SELECT id FROM screening_runs WHERE run_code = ? LIMIT 1',
      [run.runCode],
    );
    const dbRunId = runRows[0]?.id;
    if (dbRunId) {
      await conn.query(
        `INSERT INTO screening_parameters
          (screening_run_id, window_start_utc, window_end_utc, step_seconds, threshold_km, categories_csv, data_mode)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE threshold_km = VALUES(threshold_km)`,
        [
          dbRunId,
          toMysqlDatetime(run.parameters.startTimeUtc),
          toMysqlDatetime(run.parameters.endTimeUtc),
          run.parameters.stepSeconds,
          run.parameters.thresholdKm,
          run.parameters.categories.join(','),
          run.parameters.dataMode,
        ],
      );

      for (const c of newConjunctions) {
        const [pRows] = await conn.query<mysql.RowDataPacket[]>(
          'SELECT id FROM orbital_objects WHERE norad_id = ? LIMIT 1',
          [c.primaryNorad],
        );
        const [sRows] = await conn.query<mysql.RowDataPacket[]>(
          'SELECT id FROM orbital_objects WHERE norad_id = ? LIMIT 1',
          [c.secondaryNorad],
        );
        if (pRows[0]?.id && sRows[0]?.id) {
          await conn.query(
            `INSERT IGNORE INTO conjunction_candidates
              (cdm_code, screening_run_id, primary_object_id, secondary_object_id, tca_utc, miss_distance_m,
               relative_velocity_kms, rel_pos_x_km, rel_pos_y_km, rel_pos_z_km, screening_score,
               covariance_available, collision_probability, risk_level, primary_epoch_utc, secondary_epoch_utc,
               algorithm_version, provenance, is_mitigated, computed_at_utc)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              c.cdmCode,
              dbRunId,
              pRows[0].id,
              sRows[0].id,
              toMysqlDatetime(c.tcaUtc),
              c.missDistanceM,
              c.relativeVelocityKmS,
              c.relativePositionKm.dx,
              c.relativePositionKm.dy,
              c.relativePositionKm.dz,
              c.screeningScore,
              c.covarianceAvailable ? 1 : 0,
              c.collisionProbability,
              c.riskLevel,
              toMysqlDatetime(c.primaryEpochUtc),
              toMysqlDatetime(c.secondaryEpochUtc),
              c.algorithmVersion,
              c.provenance === 'DEMO' ? 'DEMO' : c.provenance === 'SOURCE' ? 'SOURCE' : 'COMPUTED',
              c.mitigated ? 1 : 0,
              toMysqlDatetime(c.computedAtUtc),
            ],
          );
          if (c.riskLevel === 'CRITICAL' || c.riskLevel === 'HIGH' || c.riskLevel === 'MODERATE') {
            const [candRow] = await conn.query<mysql.RowDataPacket[]>(
              'SELECT id FROM conjunction_candidates WHERE cdm_code = ? LIMIT 1',
              [c.cdmCode],
            );
            if (candRow[0]?.id) {
              await conn.query(
                `INSERT INTO alerts (conjunction_id, screening_run_id, severity, message, is_read, status, created_at_utc)
                 VALUES (?, ?, ?, ?, FALSE, 'OPEN', NOW())`,
                [
                  candRow[0].id,
                  dbRunId,
                  c.riskLevel,
                  `${c.cdmCode}: ${c.primaryName} vs ${c.secondaryName} · Miss ${c.missDistanceM.toFixed(0)} m · Vrel ${c.relativeVelocityKmS} km/s`,
                ],
              );
            }
          }
        }
      }
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[MySQL persistScreeningToMySql]', err instanceof Error ? err.message : err);
  } finally {
    conn.release();
  }
}

export async function persistManeuverToMySql(m: MitigationManeuver): Promise<void> {
  const p = getPool();
  if (!p) return;
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    const [candRows] = await conn.query<mysql.RowDataPacket[]>(
      'SELECT id, primary_object_id FROM conjunction_candidates WHERE cdm_code = ? LIMIT 1',
      [m.cdmCode],
    );
    if (!candRows[0]) {
      await conn.rollback();
      return;
    }
    const [res] = await conn.query<mysql.ResultSetHeader>(
      `INSERT INTO maneuver_scenarios
        (conjunction_id, target_object_id, burn_direction, delta_v_mps, lead_time_hours, is_simulated, provenance, created_by)
       VALUES (?, ?, ?, ?, ?, TRUE, 'SIMULATED', ?)`,
      [candRows[0].id, candRows[0].primary_object_id, m.direction, m.deltaVMps, m.leadTimeHours, m.executedBy],
    );
    if (res.insertId) {
      await conn.query(
        `INSERT INTO maneuver_results
          (scenario_id, previous_miss_m, projected_miss_m, previous_rel_vel_kms,
           projected_rel_vel_kms, delta_altitude_km, fuel_consumed_kg, previous_pc, projected_pc, new_risk_level)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          res.insertId,
          m.previousMissDistanceM,
          m.projectedMissDistanceM,
          m.previousRelativeVelocityKmS,
          m.projectedRelativeVelocityKmS,
          m.deltaAltitudeKm,
          m.fuelConsumedKg,
          m.previousPc,
          m.projectedPc,
          m.newRiskLevel,
        ],
      );
      await conn.query(
        `UPDATE conjunction_candidates
         SET miss_distance_m = ?, relative_velocity_kms = ?, risk_level = ?, is_mitigated = TRUE
         WHERE id = ?`,
        [m.projectedMissDistanceM, m.projectedRelativeVelocityKmS, m.newRiskLevel, candRows[0].id],
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[MySQL persistManeuverToMySql]', err instanceof Error ? err.message : err);
  } finally {
    conn.release();
  }
}

export async function persistAuditLogToMySql(
  actor: string,
  actorRole: string,
  action: string,
  entityType: string,
  entityId: string,
  details: string,
): Promise<void> {
  const p = getPool();
  if (!p) return;
  try {
    await p.query(
      `INSERT INTO audit_logs (timestamp_utc, actor, actor_role, action, entity_type, entity_id, details)
       VALUES (NOW(), ?, ?, ?, ?, ?, ?)`,
      [actor, actorRole, action, entityType, entityId, details],
    );
  } catch {
    // Non-fatal guard
  }
}

export async function persistAlertActionToMySql(
  alertId: number,
  action: 'READ' | 'ACKNOWLEDGE' | 'RESOLVE',
  actorName: string,
): Promise<void> {
  const p = getPool();
  if (!p) return;
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    if (action === 'READ') {
      await conn.query('UPDATE alerts SET is_read = TRUE WHERE id = ?', [alertId]);
    } else {
      const nextStatus = action === 'RESOLVE' ? 'RESOLVED' : 'ACKNOWLEDGED';
      await conn.query('UPDATE alerts SET is_read = TRUE, status = ? WHERE id = ?', [
        nextStatus,
        alertId,
      ]);
      await conn.query(
        `INSERT INTO alert_acknowledgements (alert_id, acknowledged_by, action_taken, acted_at_utc)
         VALUES (?, ?, ?, NOW())`,
        [alertId, actorName, nextStatus],
      );
    }
    await conn.commit();
  } catch {
    await conn.rollback().catch(() => {});
  } finally {
    conn.release();
  }
}

export async function persistReportToMySql(report: ReportRecord): Promise<void> {
  const p = getPool();
  if (!p) return;
  try {
    await p.query(
      `INSERT IGNORE INTO reports (report_code, report_type, format, generated_by, generated_at_utc, record_count)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        report.reportCode,
        report.reportType,
        report.format,
        report.generatedBy,
        toMysqlDatetime(report.generatedAtUtc),
        report.recordCount,
      ],
    );
  } catch {
    // Non-fatal guard
  }
}

export async function deleteObjectFromMySql(id: number): Promise<{ deleted: boolean; noradId?: string; name?: string }> {
  const p = getPool();
  if (!p) return { deleted: false };
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      'SELECT id, norad_id, object_name FROM orbital_objects WHERE id = ? LIMIT 1',
      [id],
    );
    if (!rows[0]) {
      await conn.rollback();
      return { deleted: false };
    }
    const noradId = String(rows[0].norad_id);
    const name = String(rows[0].object_name);

    await conn.query(
      'DELETE FROM conjunction_candidates WHERE primary_object_id = ? OR secondary_object_id = ?',
      [id, id],
    );
    await conn.query('DELETE FROM maneuver_scenarios WHERE target_object_id = ?', [id]);
    await conn.query('DELETE FROM orbital_objects WHERE id = ?', [id]);
    await conn.commit();
    return { deleted: true, noradId, name };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
