import type { SqlQueryResult } from '../src/types/orbital.ts';
import type { OrbitalDatabaseState } from './orbitalStore.ts';

type Row = Record<string, string | number | boolean | null>;

function buildRelationalTables(state: OrbitalDatabaseState): Record<string, Row[]> {
  const rolesList = [
    { id: 1, role_name: 'Flight Dynamics Engineer', permissions: 'SCREEN,MANEUVER,INGEST' },
    { id: 2, role_name: 'Conjunction Analyst', permissions: 'SCREEN,ALERTS,REPORTS' },
    { id: 3, role_name: 'Mission Commander', permissions: 'APPROVE_MANEUVER,REPORTS' },
    { id: 4, role_name: 'System Administrator', permissions: 'ALL' },
  ];

  const roles: Row[] = rolesList;

  const users: Row[] = state.users.map((u) => ({
    id: u.id,
    operator_id: u.operatorId,
    full_name: u.fullName,
    email: u.email,
    role: u.role,
    is_active: u.isActive,
  }));

  const user_roles: Row[] = state.users.map((u) => {
    const r = rolesList.find((rl) => rl.role_name === u.role) ?? rolesList[0];
    return {
      user_id: u.id,
      role_id: r.id,
      role_name: r.role_name,
    };
  });

  const object_categories: Row[] = [
    { id: 1, code: 'SATELLITE', description: 'Active or controlled payload spacecraft' },
    { id: 2, code: 'DEBRIS', description: 'Uncontrolled fragmentation or mission-related debris' },
    { id: 3, code: 'ROCKET_BODY', description: 'Spent upper stage or booster hardware' },
  ];

  const data_providers: Row[] = state.providers.map((p, idx) => ({
    id: idx + 1,
    provider_code: p.id,
    provider_name: p.name,
    base_url: p.baseUrl,
    requires_auth: p.requiresAuth,
    status: p.status,
    last_sync_utc: p.lastSyncUtc,
  }));

  const datasets: Row[] = [
    {
      id: 1,
      provider_id: 3,
      dataset_name: 'NeuraSpace Synthetic Seed v2',
      source_format: 'SEED',
      provenance: 'DEMO',
      freshness_ttl_minutes: 1440,
    },
    {
      id: 2,
      provider_id: 1,
      dataset_name: 'CelesTrak GP Catalog',
      source_format: 'GP_JSON',
      provenance: 'SOURCE',
      freshness_ttl_minutes: 360,
    },
  ];

  const orbital_objects: Row[] = state.orbitalObjects.map((o) => ({
    id: o.id,
    norad_id: o.noradId,
    intl_designator: o.intlDesignator,
    object_name: o.name,
    category: o.category,
    orbit_regime: o.regime,
    operator_name: o.operatorName,
    rcs_m2: o.rcsM2,
    mass_kg: o.massKg,
    hard_body_radius_m: o.hardBodyRadiusM,
    propellant_kg: o.propellantKg,
    maneuverable: o.maneuverable,
    operational_status: o.status,
    provenance: o.provenance,
    epoch_utc: o.epochUtc,
  }));

  const orbital_elements: Row[] = state.elementVersions.map((e) => ({
    id: e.id,
    object_id: e.objectId,
    epoch_utc: e.epochUtc,
    altitude_km: e.altitudeKm,
    semi_major_axis_km: e.semiMajorAxisKm,
    inclination_deg: e.inclinationDeg,
    eccentricity: e.eccentricity,
    raan_deg: e.raanDeg,
    arg_perigee_deg: e.argPerigeeDeg,
    mean_anomaly_deg: e.meanAnomalyDeg,
    mean_motion_rev_day: e.meanMotionRevPerDay,
    source_format: e.sourceFormat,
    provider: e.provider,
    provenance: e.provenance,
    data_quality: e.dataQuality,
  }));

  const ingestion_runs: Row[] = state.ingestionRuns.map((r) => ({
    id: r.id,
    run_code: r.runCode,
    provider: r.provider,
    group_name: r.groupName,
    source_format: r.format,
    status: r.status,
    records_fetched: r.recordsFetched,
    objects_created: r.objectsCreated,
    objects_updated: r.objectsUpdated,
    duplicates_skipped: r.duplicatesSkipped,
    validation_errors: r.validationErrors,
    triggered_by: r.triggeredBy,
    completed_at_utc: r.completedAtUtc,
  }));

  const ingestion_records: Row[] = state.ingestionRecords.map((ir) => ({
    id: ir.id,
    ingestion_run_id: ir.ingestionRunId,
    norad_id: ir.noradId,
    processing_status: ir.processingStatus,
    detail_message: ir.detailMessage,
    recorded_at_utc: ir.recordedAtUtc,
  }));

  const position_samples: Row[] = state.orbitalObjects.slice(0, 12).map((o, idx) => ({
    id: idx + 1,
    object_id: o.id,
    norad_id: o.noradId,
    sample_utc: o.epochUtc,
    altitude_km: o.altitudeKm,
    velocity_kms: o.velocityKmS,
    period_min: o.periodMin,
    provenance: 'PROPAGATED',
  }));

  const screening_runs: Row[] = state.screeningRuns.map((r) => ({
    id: r.id,
    run_code: r.runCode,
    status: r.status,
    objects_evaluated: r.objectsEvaluated,
    candidates_found: r.candidatesFound,
    failures_count: r.failuresCount,
    engine_version: r.engineVersion,
    triggered_by: r.triggeredBy,
    completed_at_utc: r.completedAtUtc,
    provenance: r.provenance,
  }));

  const screening_parameters: Row[] = state.screeningRuns.map((r) => ({
    screening_run_id: r.id,
    window_start_utc: r.parameters.startTimeUtc,
    window_end_utc: r.parameters.endTimeUtc,
    step_seconds: r.parameters.stepSeconds,
    threshold_km: r.parameters.thresholdKm,
    categories_csv: r.parameters.categories.join(','),
    data_mode: r.parameters.dataMode,
  }));

  const conjunction_candidates: Row[] = state.conjunctionEvents.map((c) => ({
    id: c.id,
    cdm_code: c.cdmCode,
    screening_run_id: c.screeningRunId,
    primary_object_id: c.primaryId,
    primary_name: c.primaryName,
    secondary_object_id: c.secondaryId,
    secondary_name: c.secondaryName,
    tca_utc: c.tcaUtc,
    miss_distance_m: c.missDistanceM,
    relative_velocity_kms: c.relativeVelocityKmS,
    screening_score: c.screeningScore,
    covariance_available: c.covarianceAvailable,
    collision_probability:
      c.collisionProbability !== null ? Number(c.collisionProbability.toExponential(3)) : null,
    risk_level: c.riskLevel,
    is_mitigated: c.mitigated,
    provenance: c.provenance,
  }));

  const screening_failures: Row[] = state.screeningFailures.map((sf) => ({
    id: sf.id,
    screening_run_id: sf.screeningRunId,
    object_pair: sf.objectPair,
    failure_reason: sf.failureReason,
    occurred_at_utc: sf.occurredAtUtc,
  }));

  const maneuver_scenarios: Row[] = state.mitigationManeuvers.map((m) => ({
    id: m.id,
    conjunction_id: m.conjunctionId,
    cdm_code: m.cdmCode,
    target_object_id: m.targetObjectId,
    target_name: m.targetName,
    burn_direction: m.direction,
    delta_v_mps: m.deltaVMps,
    lead_time_hours: m.leadTimeHours,
    is_simulated: m.isSimulated,
    provenance: m.provenance,
    created_by: m.executedBy,
  }));

  const maneuver_results: Row[] = state.mitigationManeuvers.map((m) => ({
    id: m.id,
    scenario_id: m.id,
    previous_miss_m: m.previousMissDistanceM,
    projected_miss_m: m.projectedMissDistanceM,
    previous_rel_vel_kms: m.previousRelativeVelocityKmS,
    projected_rel_vel_kms: m.projectedRelativeVelocityKmS,
    delta_altitude_km: m.deltaAltitudeKm,
    fuel_consumed_kg: m.fuelConsumedKg,
    new_risk_level: m.newRiskLevel,
    evaluated_at: m.executedAt,
  }));

  const alerts: Row[] = state.alerts.map((a) => ({
    id: a.id,
    conjunction_id: a.conjunctionId,
    screening_run_id: a.screeningRunId,
    cdm_code: a.cdmCode,
    severity: a.severity,
    status: a.status,
    is_read: a.isRead,
    message: a.message,
    created_at_utc: a.createdAtUtc,
  }));

  const alert_acknowledgements: Row[] = state.alerts
    .filter((a) => a.acknowledgedBy !== null)
    .map((a, idx) => ({
      id: idx + 1,
      alert_id: a.id,
      acknowledged_by: a.acknowledgedBy,
      action_taken: a.status,
      acted_at_utc: a.acknowledgedAtUtc,
    }));

  const reports: Row[] = state.reports.map((r) => ({
    id: r.id,
    report_code: r.reportCode,
    report_type: r.reportType,
    format: r.format,
    generated_by: r.generatedBy,
    generated_at_utc: r.generatedAtUtc,
    record_count: r.recordCount,
  }));

  const audit_logs: Row[] = state.auditLogs.map((l) => ({
    id: l.id,
    timestamp_utc: l.timestampUtc,
    actor: l.actor,
    actor_role: l.role,
    action: l.action,
    entity_type: l.entityType,
    entity_id: l.entityId,
    details: l.details,
  }));

  const system_configuration: Row[] = Object.entries(state.systemConfig).map(([k, v]) => ({
    config_key: k,
    config_value: String(v),
  }));

  return {
    roles,
    users,
    user_roles,
    object_categories,
    data_providers,
    datasets,
    orbital_objects,
    orbital_elements,
    ingestion_runs,
    ingestion_records,
    position_samples,
    screening_runs,
    screening_parameters,
    conjunction_candidates,
    screening_failures,
    maneuver_scenarios,
    maneuver_results,
    alerts,
    alert_acknowledgements,
    reports,
    audit_logs,
    system_configuration,
  };
}

function splitTopLevelCommas(str: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "'" && str[i - 1] !== '\\') inQuotes = !inQuotes;
    if (!inQuotes) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function resolveField(row: Row, fieldExpr: string): string | number | boolean | null {
  const clean = fieldExpr.trim();
  if (clean in row) return row[clean];
  const dotIdx = clean.indexOf('.');
  if (dotIdx !== -1) {
    const afterDot = clean.slice(dotIdx + 1);
    if (afterDot in row) return row[afterDot];
    for (const key of Object.keys(row)) {
      if (key.endsWith(`.${afterDot}`)) return row[key];
    }
  }
  return null;
}

function parseScalar(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.toUpperCase() === 'TRUE') return true;
  if (trimmed.toUpperCase() === 'FALSE') return false;
  const num = Number(trimmed);
  if (!Number.isNaN(num) && trimmed !== '') return num;
  return trimmed;
}

function evaluateWhereClause(row: Row, whereClause: string): boolean {
  const orParts = whereClause.split(/\s+OR\s+/i);
  return orParts.some((orPart) => {
    const andParts = orPart.split(/\s+AND\s+/i);
    return andParts.every((cond) => {
      const trimmed = cond.trim();

      const inMatch = trimmed.match(/^([a-zA-Z0-9_.]+)\s+IN\s*\((.+)\)$/i);
      if (inMatch) {
        const val = resolveField(row, inMatch[1]);
        const list = splitTopLevelCommas(inMatch[2]).map(parseScalar);
        return list.some((item) => String(item).toUpperCase() === String(val).toUpperCase());
      }

      const likeMatch = trimmed.match(/^([a-zA-Z0-9_.]+)\s+LIKE\s+(.+)$/i);
      if (likeMatch) {
        const val = String(resolveField(row, likeMatch[1]) ?? '').toLowerCase();
        const pattern = String(parseScalar(likeMatch[2])).toLowerCase().replace(/%/g, '.*');
        return new RegExp(`^${pattern}$`).test(val);
      }

      const cmpMatch = trimmed.match(/^([a-zA-Z0-9_.]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
      if (cmpMatch) {
        const left = resolveField(row, cmpMatch[1]);
        const op = cmpMatch[2];
        const right = parseScalar(cmpMatch[3]);
        if (left === null) return false;
        if (typeof left === 'number' && typeof right === 'number') {
          if (op === '=') return left === right;
          if (op === '!=' || op === '<>') return left !== right;
          if (op === '>') return left > right;
          if (op === '<') return left < right;
          if (op === '>=') return left >= right;
          if (op === '<=') return left <= right;
        }
        const lStr = String(left).toLowerCase();
        const rStr = String(right).toLowerCase();
        if (op === '=') return lStr === rStr;
        if (op === '!=' || op === '<>') return lStr !== rStr;
        if (op === '>') return lStr > rStr;
        if (op === '<') return lStr < rStr;
        if (op === '>=') return lStr >= rStr;
        if (op === '<=') return lStr <= rStr;
      }

      return true;
    });
  });
}

export function executeSqlQuery(
  rawQuery: string,
  state: OrbitalDatabaseState,
): SqlQueryResult {
  const start = performance.now();
  const sql = rawQuery.trim().replace(/;+\s*$/, '');
  const tables = buildRelationalTables(state);

  if (!sql) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: 0,
      rowCount: 0,
      error: 'Enter a SQL statement (e.g., SELECT * FROM conjunction_candidates).',
    };
  }

  if (/^SHOW\s+TABLES$/i.test(sql)) {
    const rows = Object.entries(tables).map(([name, tableRows]) => ({
      Tables_in_neuraspace_sda: name,
      row_count: tableRows.length,
    }));
    return {
      columns: ['Tables_in_neuraspace_sda', 'row_count'],
      rows,
      executionTimeMs: Number((performance.now() - start).toFixed(2)),
      rowCount: rows.length,
    };
  }

  const descMatch = sql.match(/^(?:DESCRIBE|DESC)\s+([a-zA-Z0-9_]+)$/i);
  if (descMatch) {
    const tableName = descMatch[1].toLowerCase();
    const target = tables[tableName];
    if (!target) {
      return {
        columns: [],
        rows: [],
        executionTimeMs: Number((performance.now() - start).toFixed(2)),
        rowCount: 0,
        error: `Table '${tableName}' does not exist in neuraspace_sda.`,
      };
    }
    const sample = target[0] ?? {};
    const rows = Object.entries(sample).map(([col, val], idx) => ({
      Field: col,
      Type:
        typeof val === 'number'
          ? Number.isInteger(val)
            ? 'BIGINT / INT'
            : 'DOUBLE'
          : typeof val === 'boolean'
            ? 'BOOLEAN'
            : 'VARCHAR(120)',
      Null: val === null ? 'YES' : 'NO',
      Key: idx === 0 ? 'PRI' : col.endsWith('_id') ? 'MUL' : '',
    }));
    return {
      columns: ['Field', 'Type', 'Null', 'Key'],
      rows,
      executionTimeMs: Number((performance.now() - start).toFixed(2)),
      rowCount: rows.length,
    };
  }

  if (!/^SELECT\s+/i.test(sql)) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: Number((performance.now() - start).toFixed(2)),
      rowCount: 0,
      error:
        'Interactive SQL Console supports read-only SELECT, SHOW TABLES, and DESCRIBE statements across all 22 tables.',
    };
  }

  const selectMatch = sql.match(
    /^SELECT\s+([\s\S]+?)\s+FROM\s+([a-zA-Z0-9_]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?([\s\S]*)$/i,
  );
  if (!selectMatch) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: Number((performance.now() - start).toFixed(2)),
      rowCount: 0,
      error: 'Syntax error: expected SELECT <columns> FROM <table>.',
    };
  }

  const selectClause = selectMatch[1].trim();
  const baseTableName = selectMatch[2].toLowerCase();
  const baseAlias = (
    selectMatch[3] && !/^(INNER|LEFT|WHERE|ORDER|LIMIT)$/i.test(selectMatch[3])
      ? selectMatch[3]
      : baseTableName
  ).toLowerCase();
  let remainder = (
    selectMatch[3] && /^(INNER|LEFT|WHERE|ORDER|LIMIT)$/i.test(selectMatch[3])
      ? `${selectMatch[3]} ${selectMatch[4]}`
      : selectMatch[4]
  ).trim();

  const baseTable = tables[baseTableName];
  if (!baseTable) {
    return {
      columns: [],
      rows: [],
      executionTimeMs: Number((performance.now() - start).toFixed(2)),
      rowCount: 0,
      error: `Unknown table '${baseTableName}'. Run SHOW TABLES to list all 22 tables.`,
    };
  }

  let workingRows: Row[] = baseTable.map((r) => {
    const prefixed: Row = { ...r };
    for (const [k, v] of Object.entries(r)) {
      prefixed[`${baseAlias}.${k}`] = v;
    }
    return prefixed;
  });

  const joinRegex =
    /^(?:(INNER|LEFT)\s+)?JOIN\s+([a-zA-Z0-9_]+)(?:\s+(?:AS\s+)?([a-zA-Z0-9_]+))?\s+ON\s+([a-zA-Z0-9_.]+)\s*=\s*([a-zA-Z0-9_.]+)\s*/i;
  while (true) {
    const jm = remainder.match(joinRegex);
    if (!jm) break;
    const joinKind = (jm[1] ?? 'INNER').toUpperCase();
    const joinTableName = jm[2].toLowerCase();
    const joinAlias = (jm[3] ?? joinTableName).toLowerCase();
    const leftKey = jm[4];
    const rightKey = jm[5];
    const joinRows = tables[joinTableName];
    if (!joinRows) {
      return {
        columns: [],
        rows: [],
        executionTimeMs: Number((performance.now() - start).toFixed(2)),
        rowCount: 0,
        error: `Unknown joined table '${joinTableName}'.`,
      };
    }

    const joined: Row[] = [];
    for (const lr of workingRows) {
      let matched = false;
      for (const rr of joinRows) {
        const rrPrefixed: Row = {};
        for (const [k, v] of Object.entries(rr)) {
          rrPrefixed[`${joinAlias}.${k}`] = v;
        }
        const combined = { ...lr, ...rrPrefixed };
        const lv = resolveField(combined, leftKey);
        const rv = resolveField(combined, rightKey);
        if (lv !== null && lv === rv) {
          matched = true;
          joined.push({ ...rr, ...combined });
        }
      }
      if (!matched && joinKind === 'LEFT') {
        const sampleRight = joinRows[0] ?? {};
        const nullRight: Row = {};
        for (const k of Object.keys(sampleRight)) {
          nullRight[`${joinAlias}.${k}`] = null;
        }
        joined.push({ ...lr, ...nullRight });
      }
    }
    workingRows = joined;
    remainder = remainder.slice(jm[0].length).trim();
  }

  let whereClause = '';
  let orderClause = '';
  let limitNum: number | null = null;

  const limitMatch = remainder.match(/\bLIMIT\s+(\d+)\s*$/i);
  if (limitMatch) {
    limitNum = Number(limitMatch[1]);
    remainder = remainder.slice(0, limitMatch.index).trim();
  }

  const orderMatch = remainder.match(/\bORDER\s+BY\s+([\s\S]+)$/i);
  if (orderMatch) {
    orderClause = orderMatch[1].trim();
    remainder = remainder.slice(0, orderMatch.index).trim();
  }

  const whereMatch = remainder.match(/^WHERE\s+([\s\S]+)$/i);
  if (whereMatch) {
    whereClause = whereMatch[1].trim();
  }

  if (whereClause) {
    workingRows = workingRows.filter((row) => evaluateWhereClause(row, whereClause));
  }

  const countMatch = selectClause.match(/^COUNT\(\*\)(?:\s+AS\s+([a-zA-Z0-9_]+))?$/i);
  if (countMatch) {
    const colName = countMatch[1] ?? 'total_count';
    return {
      columns: [colName],
      rows: [{ [colName]: workingRows.length }],
      executionTimeMs: Number((performance.now() - start).toFixed(2)),
      rowCount: 1,
    };
  }

  if (orderClause) {
    const parts = orderClause.split(/\s+/);
    const orderCol = parts[0];
    const desc = (parts[1] ?? 'ASC').toUpperCase() === 'DESC';
    workingRows.sort((a, b) => {
      const av = resolveField(a, orderCol);
      const bv = resolveField(b, orderCol);
      if (av === bv) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return desc ? -cmp : cmp;
    });
  }

  if (limitNum !== null) {
    workingRows = workingRows.slice(0, limitNum);
  }

  let columns: string[] = [];
  let projectedRows: Row[] = [];

  if (selectClause === '*') {
    const baseSample = baseTable[0] ?? {};
    columns = Object.keys(baseSample);
    projectedRows = workingRows.map((r) => {
      const out: Row = {};
      for (const col of columns) {
        out[col] = r[col] ?? r[`${baseAlias}.${col}`] ?? null;
      }
      return out;
    });
  } else {
    const colExprs = splitTopLevelCommas(selectClause);
    const specs = colExprs.map((expr) => {
      const aliasMatch = expr.match(/^(.+?)\s+AS\s+([a-zA-Z0-9_]+)$/i);
      const source = aliasMatch ? aliasMatch[1].trim() : expr.trim();
      const output = aliasMatch
        ? aliasMatch[2].trim()
        : source.includes('.')
          ? source.split('.').pop()!
          : source;
      return { source, output };
    });
    columns = specs.map((s) => s.output);
    projectedRows = workingRows.map((r) => {
      const out: Row = {};
      for (const s of specs) {
        out[s.output] = resolveField(r, s.source);
      }
      return out;
    });
  }

  return {
    columns,
    rows: projectedRows,
    executionTimeMs: Number((performance.now() - start).toFixed(2)),
    rowCount: projectedRows.length,
  };
}
