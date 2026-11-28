import { useEffect, useState } from 'react';
import { Code2, Database, Layers, Play, Table2 } from 'lucide-react';
import type { JavaSourceFile, SqlQueryResult } from '../types/orbital';

const PRESET_QUERIES: { label: string; sql: string }[] = [
  { label: 'SHOW TABLES (22)', sql: 'SHOW TABLES' },
  {
    label: 'Critical & High 3-Table JOIN',
    sql: "SELECT c.cdm_code, p.object_name AS primary_name, s.object_name AS secondary_name, c.miss_distance_m, c.screening_score, c.risk_level, c.provenance FROM conjunction_candidates c INNER JOIN orbital_objects p ON c.primary_object_id = p.id INNER JOIN orbital_objects s ON c.secondary_object_id = s.id WHERE c.risk_level IN ('CRITICAL', 'HIGH') ORDER BY c.miss_distance_m ASC",
  },
  {
    label: 'Objects + Elements JOIN',
    sql: 'SELECT o.norad_id, o.object_name, o.provenance, e.altitude_km, e.inclination_deg, e.source_format FROM orbital_objects o INNER JOIN orbital_elements e ON o.id = e.object_id WHERE e.altitude_km > 400 ORDER BY e.altitude_km ASC LIMIT 12',
  },
  {
    label: 'Maneuvers 4-Table JOIN',
    sql: 'SELECT c.cdm_code, o.object_name AS target_name, s.burn_direction, s.delta_v_mps, r.previous_miss_m, r.projected_miss_m, r.delta_altitude_km, s.provenance FROM maneuver_scenarios s INNER JOIN maneuver_results r ON s.id = r.scenario_id INNER JOIN conjunction_candidates c ON s.conjunction_id = c.id INNER JOIN orbital_objects o ON s.target_object_id = o.id ORDER BY s.id DESC',
  },
  {
    label: 'Alerts + Candidates JOIN',
    sql: 'SELECT c.cdm_code, a.severity, a.status, a.is_read, a.message FROM alerts a INNER JOIN conjunction_candidates c ON a.conjunction_id = c.id ORDER BY a.id DESC LIMIT 10',
  },
  { label: 'DESCRIBE orbital_elements', sql: 'DESCRIBE orbital_elements' },
];

const SCHEMA_DOMAINS: { domain: string; tables: { name: string; keys: string }[] }[] = [
  {
    domain: 'Identity & RBAC',
    tables: [
      { name: 'roles', keys: 'PK id · UNIQUE role_name' },
      { name: 'users', keys: 'PK id · UNIQUE operator_id, email' },
      { name: 'user_roles', keys: 'PK (user_id, role_id) · FK users, roles' },
    ],
  },
  {
    domain: 'Orbital Catalog & History',
    tables: [
      { name: 'object_categories', keys: 'PK id · UNIQUE code' },
      { name: 'orbital_objects', keys: 'PK id · UNIQUE norad_id · FK category_id' },
      { name: 'orbital_elements', keys: 'PK id · FK object_id, dataset_id (Versioned)' },
      { name: 'position_samples', keys: 'PK id · FK object_id, element_version_id' },
    ],
  },
  {
    domain: 'Ingestion & Providers',
    tables: [
      { name: 'data_providers', keys: 'PK id · UNIQUE provider_code' },
      { name: 'datasets', keys: 'PK id · FK provider_id' },
      { name: 'ingestion_runs', keys: 'PK id · UNIQUE run_code · FK provider_id' },
      { name: 'ingestion_records', keys: 'PK id · FK ingestion_run_id' },
    ],
  },
  {
    domain: 'Screening & Maneuvers',
    tables: [
      { name: 'screening_runs', keys: 'PK id · UNIQUE run_code' },
      { name: 'screening_parameters', keys: 'PK/FK screening_run_id' },
      { name: 'conjunction_candidates', keys: 'PK id · FK run, primary, secondary' },
      { name: 'screening_failures', keys: 'PK id · FK screening_run_id' },
      { name: 'maneuver_scenarios', keys: 'PK id · FK conjunction, target_object' },
      { name: 'maneuver_results', keys: 'PK id · UNIQUE FK scenario_id' },
    ],
  },
  {
    domain: 'Alerts, Reports & Audit',
    tables: [
      { name: 'alerts', keys: 'PK id · FK conjunction_id, screening_run_id' },
      { name: 'alert_acknowledgements', keys: 'PK id · FK alert_id' },
      { name: 'reports', keys: 'PK id · UNIQUE report_code' },
      { name: 'audit_logs', keys: 'PK id · IDX timestamp_utc' },
      { name: 'system_configuration', keys: 'PK config_key' },
    ],
  },
];

export function ArchitectureExplorer({ authToken }: { authToken: string }) {
  const [activeTab, setActiveTab] = useState<'MYSQL' | 'JAVA' | 'STACK'>('MYSQL');
  const [sqlText, setSqlText] = useState(PRESET_QUERIES[1].sql);
  const [sqlResult, setSqlResult] = useState<SqlQueryResult | null>(null);
  const [ddlText, setDdlText] = useState('');
  const [showDdl, setShowDdl] = useState(false);
  const [runningSql, setRunningSql] = useState(false);

  const [javaFiles, setJavaFiles] = useState<JavaSourceFile[]>([]);
  const [selectedJavaFile, setSelectedJavaFile] = useState<string>('OrbitalObject.java');
  const [polyChoice, setPolyChoice] = useState<'Satellite' | 'DebrisObject' | 'RocketBody'>('Satellite');
  const [livePolyState, setLivePolyState] = useState<{
    checked: boolean;
    loading: boolean;
    available: boolean;
    source?: string;
    runtime?: string;
    orekitVersion?: string;
    detail?: string;
    rows: Array<{
      runtimeClass: string;
      category: string;
      noradId: string;
      name: string;
      baseRcsM2: number;
      effectiveCrossSectionM2: number;
      riskWeightMultiplier: number;
      maneuverable: boolean;
    }>;
  }>({
    checked: false,
    loading: false,
    available: false,
    rows: [],
  });

  const runLiveJavaDispatch = async () => {
    setLivePolyState((prev) => ({ ...prev, loading: true }));
    try {
      const res = await fetch('/api/oops-java/polymorphism-live', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      const data = await res.json();
      setLivePolyState({
        checked: true,
        loading: false,
        available: Boolean(data.available),
        source: data.source,
        runtime: data.runtime,
        orekitVersion: data.orekitVersion,
        detail: data.detail,
        rows: Array.isArray(data.rows) ? data.rows : [],
      });
    } catch {
      setLivePolyState({
        checked: true,
        loading: false,
        available: false,
        detail: 'Failed to reach /api/oops-java/polymorphism-live.',
        rows: [],
      });
    }
  };

  const runSql = async (queryToRun = sqlText) => {
    setRunningSql(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/db/query', {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: queryToRun }),
      });
      const data = (await res.json()) as SqlQueryResult;
      setSqlResult(data);
    } catch {
      setSqlResult({
        columns: [],
        rows: [],
        executionTimeMs: 0,
        rowCount: 0,
        error: 'Failed to execute query against SQL engine.',
      });
    } finally {
      setRunningSql(false);
    }
  };

  useEffect(() => {
    if (!authToken) return;
    const headers = { Authorization: `Bearer ${authToken}` };
    runSql(PRESET_QUERIES[1].sql);
    fetch('/api/db/schema', { headers })
      .then((r) => r.json())
      .then((d) => setDdlText(d.ddl || ''))
      .catch(() => {});
    fetch('/api/oops-java', { headers })
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.files)) setJavaFiles(d.files);
      })
      .catch(() => {});
  }, [authToken]);

  const currentJava = javaFiles.find((f) => f.filename === selectedJavaFile) ?? javaFiles[0] ?? null;

  const polyDemo = {
    Satellite: {
      baseRcs: 12.1,
      effectiveRcs: (12.1 * 1.15).toFixed(2),
      riskWeight: '1.00× (3-Axis Stabilized)',
      maneuverable: 'true (Tsiolkovsky Propellant Budget)',
      method: 'Satellite.computeEffectiveCrossSectionM2()',
    },
    DebrisObject: {
      baseRcs: 0.42,
      effectiveRcs: (0.42 * 1.4).toFixed(2),
      riskWeight: '1.35× (Uncontrolled Tumbling)',
      maneuverable: 'false (No Propulsion)',
      method: 'DebrisObject.computeEffectiveCrossSectionM2()',
    },
    RocketBody: {
      baseRcs: 24.6,
      effectiveRcs: (24.6 * 1.28).toFixed(2),
      riskWeight: '1.65× (Derelict Upper Stage)',
      maneuverable: 'false (Derelict Hardware)',
      method: 'DebrisObject(isRocketBody=true).getRiskWeightMultiplier()',
    },
  }[polyChoice];

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-5 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
            System Architecture · Persistence &amp; Compute
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-white">
            Relational Schema, Orbital Compute &amp; Service Topology
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Explore the 22-table MySQL 8 schema, Java 21 + Orekit domain model, and system data flow.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B101B] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('MYSQL')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              activeTab === 'MYSQL' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>MySQL (22 Tables)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('JAVA')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              activeTab === 'JAVA' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>OOPS-Java + Orekit</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('STACK')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              activeTab === 'STACK' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Node.js + React Flow</span>
          </button>
        </div>
      </div>

      {activeTab === 'MYSQL' && (
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Table2 className="h-4 w-4 text-cyan-400" />
                <h3 className="font-display text-sm font-semibold text-white">
                  MySQL 8.0 Normalized 3NF Schema (neuraspace_sda · 22 Tables)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowDdl(!showDdl)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-slate-800"
              >
                {showDdl ? 'Hide SQL DDL' : 'View Full mysql_schema.sql'}
              </button>
            </div>

            {showDdl ? (
              <pre className="mt-4 max-h-96 overflow-auto rounded-lg border border-slate-800 bg-[#060911] p-4 font-mono text-xs leading-relaxed text-slate-300">
                {ddlText}
              </pre>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
                {SCHEMA_DOMAINS.map((grp) => (
                  <div key={grp.domain} className="rounded-lg border border-slate-800 bg-[#070A12] p-3.5 space-y-2.5">
                    <div className="border-b border-slate-800 pb-1.5 font-display text-xs font-semibold text-white">
                      {grp.domain}
                    </div>
                    {grp.tables.map((t) => (
                      <div key={t.name} className="font-mono text-[11px]">
                        <div className="font-semibold text-cyan-300">{t.name}</div>
                        <div className="text-[10px] text-slate-500">{t.keys}</div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-white">
                Interactive SQL Query Console
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_QUERIES.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setSqlText(preset.sql);
                      runSql(preset.sql);
                    }}
                    className="rounded-md border border-slate-700 bg-[#070A12] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-3">
              <textarea
                aria-label="SQL query input"
                rows={3}
                value={sqlText}
                onChange={(e) => setSqlText(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] p-3 font-mono text-xs text-cyan-100 focus:border-cyan-500 focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-slate-400">
                  <span>
                    {sqlResult && !sqlResult.error
                      ? `${sqlResult.rowCount} rows returned in ${sqlResult.executionTimeMs} ms`
                      : 'Supports SELECT, INNER JOIN, WHERE, ORDER BY, LIMIT, SHOW TABLES, DESCRIBE'}
                  </span>
                  {sqlResult?.source && (
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] ${
                        sqlResult.source === 'MYSQL_8_LIVE'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : sqlResult.source === 'MYSQL_UNAVAILABLE'
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      ENGINE: {sqlResult.source}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={runningSql}
                  onClick={() => runSql()}
                  className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{runningSql ? 'Executing...' : 'Execute SQL'}</span>
                </button>
              </div>
            </div>

            {sqlResult?.error ? (
              <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 font-mono text-xs text-rose-200">
                {sqlResult.error}
              </div>
            ) : (
              sqlResult &&
              sqlResult.columns.length > 0 && (
                <div className="mt-4 max-h-80 overflow-auto rounded-lg border border-slate-800 bg-[#070A12]">
                  <table className="w-full border-collapse text-left font-mono text-xs">
                    <thead className="border-b border-slate-800 bg-[#0E1523] text-slate-300">
                      <tr>
                        {sqlResult.columns.map((col) => (
                          <th key={col} className="px-3.5 py-2 font-medium">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {sqlResult.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-800/30">
                          {sqlResult.columns.map((col) => (
                            <td
                              key={col}
                              className="px-3.5 py-2 tabular-nums text-slate-200 whitespace-nowrap"
                            >
                              {row[col] === null ? 'NULL' : String(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        </div>
      )}

      {activeTab === 'JAVA' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="xl:col-span-5 space-y-5">
            <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5">
              <h3 className="font-display text-sm font-semibold text-white">
                Java 21 + Spring Boot + Orekit Classes (com.neuraspace)
              </h3>
              <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto pr-1">
                {javaFiles.map((jf) => (
                  <button
                    key={jf.filename}
                    type="button"
                    onClick={() => setSelectedJavaFile(jf.filename)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      currentJava?.filename === jf.filename
                        ? 'border-cyan-500/70 bg-cyan-500/10'
                        : 'border-slate-800 bg-[#070A12] hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-white">{jf.filename}</span>
                      <span className="font-mono text-[10px] text-cyan-400">{jf.oopConcept}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">{jf.summary}</p>
                  </button>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Polymorphic Dispatch Inspector
                </h3>
                <button
                  type="button"
                  disabled={livePolyState.loading}
                  onClick={runLiveJavaDispatch}
                  className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-60"
                >
                  <Play className="h-3 w-3" />
                  <span>{livePolyState.loading ? 'Calling JVM...' : 'Execute on Live JVM'}</span>
                </button>
              </div>
              <p className="font-mono text-xs text-slate-400">
                OrbitalObject obj = new {polyChoice}(...); (Static Class Preview)
              </p>

              <div className="flex gap-1.5">
                {(['Satellite', 'DebrisObject', 'RocketBody'] as const).map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => setPolyChoice(cls)}
                    className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium ${
                      polyChoice === cls
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                        : 'border-slate-800 bg-[#070A12] text-slate-400'
                    }`}
                  >
                    {cls}
                  </button>
                ))}
              </div>

              <div className="space-y-2 rounded-lg border border-slate-800 bg-[#070A12] p-3.5 font-mono text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="shrink-0 text-slate-400">Dispatched Method:</span>
                  <span className="text-right break-words text-[11px] text-cyan-300">{polyDemo.method}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-slate-400">Effective Cross-Section:</span>
                  <span className="tabular-nums text-white">{polyDemo.effectiveRcs} m²</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-slate-400">Risk Weight Factor:</span>
                  <span className="text-right text-amber-300">{polyDemo.riskWeight}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="shrink-0 text-slate-400">isManeuverable():</span>
                  <span className="text-right text-emerald-400">{polyDemo.maneuverable}</span>
                </div>
              </div>

              {livePolyState.checked && (
                <div className="rounded-lg border border-slate-800 bg-[#060911] p-3 font-mono text-[11px]">
                  {livePolyState.available ? (
                    <div className="space-y-2">
                      <div className={livePolyState.source === 'JAVA_SPRING_BOOT' ? 'text-emerald-400' : 'text-cyan-300'}>
                        {livePolyState.source === 'JAVA_SPRING_BOOT'
                          ? `LIVE JVM VERIFIED: ${livePolyState.runtime} · Orekit ${livePolyState.orekitVersion}`
                          : `DEMO PARITY MIRROR: ${livePolyState.runtime} · Orekit ${livePolyState.orekitVersion}`}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[11px]">
                          <thead className="border-b border-slate-800 text-slate-400">
                            <tr>
                              <th className="py-1 pr-2">Object</th>
                              <th className="py-1 px-2">Class</th>
                              <th className="py-1 px-2">Eff. RCS</th>
                              <th className="py-1 px-2">Risk Mult</th>
                              <th className="py-1 pl-2">Maneuverable</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70 text-slate-200">
                            {livePolyState.rows.map((r) => (
                              <tr key={r.noradId}>
                                <td className="py-1 pr-2 text-white">{r.name}</td>
                                <td className="py-1 px-2 text-cyan-300">{r.runtimeClass}</td>
                                <td className="py-1 px-2 tabular-nums">{r.effectiveCrossSectionM2.toFixed(2)} m²</td>
                                <td className="py-1 px-2 tabular-nums">{r.riskWeightMultiplier}x</td>
                                <td className="py-1 pl-2">{String(r.maneuverable)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1 text-amber-300">
                      <div>JAVA SERVICE OFFLINE ({livePolyState.detail})</div>
                      <div className="text-slate-400">
                        Run <code className="text-cyan-300">cd java &amp;&amp; mvn spring-boot:run</code> and set{' '}
                        <code className="text-cyan-300">JAVA_COMPUTE_URL=http://localhost:8081</code>.
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          <section className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#0B101B] p-5 flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <div className="font-mono text-sm font-semibold text-cyan-300">
                  {currentJava?.packagePath}.{currentJava?.className}
                </div>
                <div className="mt-0.5 text-xs text-slate-400">{currentJava?.oopConcept}</div>
              </div>
              <span className="font-mono text-xs text-slate-500">Java 21 · Spring Boot · Orekit</span>
            </div>
            <pre className="mt-4 flex-1 max-h-[580px] overflow-auto rounded-lg border border-slate-800 bg-[#060911] p-4 font-mono text-xs leading-relaxed text-slate-200">
              {currentJava?.code || 'Loading Java source...'}
            </pre>
          </section>
        </div>
      )}

      {activeTab === 'STACK' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-2.5">
            <div className="font-mono text-xs text-cyan-400">1. NODE.JS + REACT + THREE.JS</div>
            <h3 className="font-display text-base font-semibold text-white">Orchestration &amp; Visualization</h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
              <li>· Express REST API with scrypt password hashing + HMAC-SHA256 JWT + RBAC middleware</li>
              <li>· Server-Sent Events (<code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-cyan-200">/api/events</code>) pushing live ingestion, screening, and alert telemetry</li>
              <li>· Real CelesTrak GP JSON client + Space-Track credential-guarded connector + TLE/OMM parser</li>
              <li>· Three.js WebGL 3D Globe with day/night lighting, clouds, radar cones, and computed Keplerian paths</li>
            </ul>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-2.5">
            <div className="font-mono text-xs text-amber-400">2. JAVA 21 + SPRING BOOT + OREKIT</div>
            <h3 className="font-display text-base font-semibold text-white">Astrodynamics Compute Layer</h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
              <li>· Abstract <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">OrbitalObject</code> base class extended by <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">Satellite</code> and <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">DebrisObject</code></li>
              <li>· <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">OrbitPropagator</code> interface implemented by <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">OrekitKeplerPropagator</code> (ECI + GMST geodetic)</li>
              <li>· <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">ScreeningEngine</code> evaluating separation minima and TCA over configurable time windows</li>
              <li>· <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-amber-200">ManeuverEvaluator</code> comparing original vs. simulated post-burn states + JUnit 5 suite</li>
            </ul>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-2.5">
            <div className="font-mono text-xs text-emerald-400">3. MYSQL 8.0 RELATIONAL DBMS</div>
            <h3 className="font-display text-base font-semibold text-white">22-Table 3NF Persistence</h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
              <li>· Immutable <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">orbital_elements</code> versioning preserving historical TLE/GP epochs</li>
              <li>· Strict provenance tracking (<code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">SOURCE</code>, <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">DEMO</code>, <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">SIMULATED</code>, <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">COMPUTED</code>)</li>
              <li>· Full ingestion lineage (<code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">ingestion_runs</code>, <code className="rounded bg-slate-800/80 px-1 py-0.5 font-mono text-[11px] text-emerald-200">ingestion_records</code>) &amp; screening runs</li>
              <li>· Referential foreign keys, check constraints, composite indexes, and audit logs</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
