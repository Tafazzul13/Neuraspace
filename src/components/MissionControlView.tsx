import { useMemo } from 'react';
import {
  Activity,
  ArrowUpRight,
  Database,
  Globe,
  Radar,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { computeAltitudeShellStats, formatScientificPc } from '../lib/orbitalMath';
import type {
  AlertItem,
  AuditLogEntry,
  ConjunctionEvent,
  DataMode,
  DataProviderStatus,
  IngestionRun,
  OrbitalObject,
  ScreeningRun,
  ServiceHealthSummary,
} from '../types/orbital';

export type NeuraModule =
  | 'DASHBOARD'
  | 'GLOBE'
  | 'CATALOG'
  | 'SCREENING'
  | 'MANEUVERS'
  | 'INGESTION'
  | 'ALERTS'
  | 'REPORTS'
  | 'ARCHITECTURE'
  | 'ADMIN';

interface MissionControlViewProps {
  objects: OrbitalObject[];
  conjunctions: ConjunctionEvent[];
  screeningRuns: ScreeningRun[];
  ingestionRuns: IngestionRun[];
  providers: DataProviderStatus[];
  alerts: AlertItem[];
  auditLogs: AuditLogEntry[];
  dataMode: DataMode;
  serviceHealth: ServiceHealthSummary | null;
  isAdmin: boolean;
  canIngest: boolean;
  canExecuteManeuver: boolean;
  onNavigate: (module: NeuraModule) => void;
  onInspectConjunctionIn3D: (conjId: number) => void;
  onQuickScreen: () => void;
  screeningBusy: boolean;
}

export function MissionControlView({
  objects,
  conjunctions,
  screeningRuns,
  ingestionRuns,
  providers,
  alerts,
  auditLogs,
  dataMode,
  serviceHealth,
  isAdmin,
  canIngest,
  canExecuteManeuver,
  onNavigate,
  onInspectConjunctionIn3D,
  onQuickScreen,
  screeningBusy,
}: MissionControlViewProps) {
  const filteredObjects = objects;

  const counts = useMemo(() => {
    let satellites = 0;
    let debris = 0;
    let rocketBodies = 0;
    for (const o of filteredObjects) {
      if (o.category === 'SATELLITE') satellites++;
      else if (o.category === 'DEBRIS') debris++;
      else rocketBodies++;
    }
    return { satellites, debris, rocketBodies };
  }, [filteredObjects]);

  const shells = useMemo(() => computeAltitudeShellStats(filteredObjects), [filteredObjects]);
  const maxShellTotal = Math.max(1, ...shells.map((s) => s.total));

  const priorityCandidates = useMemo(
    () =>
      [...conjunctions]
        .sort((a, b) => b.screeningScore - a.screeningScore)
        .slice(0, 5),
    [conjunctions],
  );

  const openAlertsCount = alerts.filter((a) => a.status === 'OPEN').length;
  const lastIngestion = ingestionRuns[0] ?? null;

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-5 lg:p-6">
      {/* Header & Operational Context */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
            Mission Control
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold text-white">
            NeuraSpace Orbital Situational Awareness
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Indian orbital fleet telemetry, shell density, and active conjunction screening.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            Sync: {lastIngestion ? `${lastIngestion.completedAtUtc.slice(0, 16).replace('T', ' ')}Z` : 'Catalog Seed'}
          </span>
          <div className="rounded-lg border border-cyan-500/30 bg-[#0B101B] px-3 py-1.5 font-mono text-[11px] text-cyan-300">
            {dataMode}
          </div>
        </div>
      </div>

      {serviceHealth?.operatingMode === 'LIVE' &&
        (serviceHealth.databaseStatus !== 'UP' || serviceHealth.javaStatus !== 'UP') && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/25 px-4 py-2.5 text-xs text-rose-200">
            <span className="font-mono font-semibold text-rose-300">LIVE MODE SERVICE UNAVAILABLE: </span>
            {serviceHealth.databaseStatus !== 'UP' && `MySQL (${serviceHealth.databaseDetail}) `}
            {serviceHealth.javaStatus !== 'UP' && `Java/Orekit (${serviceHealth.javaDetail})`}
          </div>
        )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
          <div className="text-xs text-slate-400">Total Tracked</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {filteredObjects.length}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">
            DEMO CATALOG
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
          <div className="text-xs text-slate-400">Active Satellites</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-cyan-300">
            {counts.satellites}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">PAYLOADS</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
          <div className="text-xs text-slate-400">Tracked Debris</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-rose-400">
            {counts.debris}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">FRAGMENTS</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
          <div className="text-xs text-slate-400">Rocket Bodies</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-400">
            {counts.rocketBodies}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">DERELICT STAGES</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
          <div className="text-xs text-slate-400">Candidates</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {conjunctions.length}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">
            {screeningRuns.length} RUNS LOGGED
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
          <div className="text-xs text-slate-400">Open Alerts</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-rose-300">
            {openAlertsCount}
          </div>
          <div className="mt-1 font-mono text-[10px] text-slate-500">
            {alerts.length} TOTAL EVENTS
          </div>
        </div>
      </div>

      {/* Main Middle Section: Kessler Shell Chart + 3D Globe Preview Card + Quick Actions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Orbital Shell Congestion SVG Chart */}
        <section className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B101B] p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Orbital Shell Congestion Profile
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Live catalog distribution across LEO, MEO, and GEO regimes
              </p>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {filteredObjects.length} total
            </span>
          </div>

          <div className="mt-5 space-y-3">
            {shells.map((b) => {
              const satW = (b.satellites / maxShellTotal) * 100;
              const debW = (b.debris / maxShellTotal) * 100;
              const rbW = (b.rocketBodies / maxShellTotal) * 100;
              return (
                <div key={b.label}>
                  <div className="mb-1 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span className="text-slate-300">{b.label}</span>
                    <span className="text-slate-400">
                      {b.total} obj ({b.satellites} sat · {b.debris} deb · {b.rocketBodies} r/b)
                    </span>
                  </div>
                  <div className="flex h-3 w-full overflow-hidden rounded bg-[#060911]">
                    {b.satellites > 0 && (
                      <div style={{ width: `${satW}%` }} className="bg-cyan-500" />
                    )}
                    {b.debris > 0 && (
                      <div style={{ width: `${debW}%` }} className="bg-rose-500" />
                    )}
                    {b.rocketBodies > 0 && (
                      <div style={{ width: `${rbW}%` }} className="bg-amber-500" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-800 pt-3 font-mono text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-cyan-500" /> Satellites
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" /> Debris
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Rocket Bodies
            </span>
          </div>
        </section>

        {/* Provider & Service Health + Quick Actions */}
        <section className="lg:col-span-4 rounded-xl border border-slate-800 bg-[#0B101B] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">
                Data Providers &amp; Service Health
              </h2>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onNavigate('ADMIN')}
                  className="font-mono text-[11px] text-cyan-400 hover:underline"
                >
                  Health Check
                </button>
              )}
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070A12] px-3 py-2 text-xs">
                <div className="min-w-0 pr-2">
                  <div className="truncate text-slate-200">MySQL 8.0 Persistence</div>
                  <div className="truncate font-mono text-[10px] text-slate-500">
                    {serviceHealth?.databaseDetail ?? 'Checking database health...'}
                  </div>
                </div>
                <span
                  className={`shrink-0 font-mono text-[10px] ${
                    serviceHealth?.databaseStatus === 'UP'
                      ? 'text-emerald-400'
                      : serviceHealth?.databaseStatus === 'DEMO_LOCAL'
                        ? 'text-cyan-300'
                        : 'text-rose-400'
                  }`}
                >
                  {serviceHealth?.databaseStatus ?? 'PROBING'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070A12] px-3 py-2 text-xs">
                <div className="min-w-0 pr-2">
                  <div className="truncate text-slate-200">Java 21 + Orekit Compute</div>
                  <div className="truncate font-mono text-[10px] text-slate-500">
                    {serviceHealth?.javaDetail ?? 'Checking compute service...'}
                  </div>
                </div>
                <span
                  className={`shrink-0 font-mono text-[10px] ${
                    serviceHealth?.javaStatus === 'UP'
                      ? 'text-emerald-400'
                      : serviceHealth?.javaStatus === 'DEMO_LOCAL'
                        ? 'text-cyan-300'
                        : 'text-rose-400'
                  }`}
                >
                  {serviceHealth?.javaStatus ?? 'PROBING'}
                </span>
              </div>
              {providers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070A12] px-3 py-2 text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate font-medium text-slate-200">{p.name}</div>
                    <div className="truncate font-mono text-[10px] text-slate-500">
                      {p.lastSyncUtc ? `Sync ${p.lastSyncUtc.slice(0, 16).replace('T', ' ')}` : p.baseUrl}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[10px] ${
                      p.status === 'CONNECTED'
                        ? 'text-emerald-400'
                        : p.status === 'CREDENTIALS_REQUIRED'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                    }`}
                  >
                    {p.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('GLOBE')}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>3D Orbital Map</span>
            </button>
            {canIngest ? (
              <button
                type="button"
                onClick={() => onNavigate('INGESTION')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5 text-cyan-400" />
                <span>Sync Data</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('ALERTS')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-cyan-400" />
                <span>Alert Centre</span>
              </button>
            )}
            <button
              type="button"
              disabled={screeningBusy}
              onClick={onQuickScreen}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-60"
            >
              <Radar className="h-3.5 w-3.5 text-amber-400" />
              <span>{screeningBusy ? 'Screening...' : 'Run Screening'}</span>
            </button>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => onNavigate('ARCHITECTURE')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Database className="h-3.5 w-3.5 text-indigo-400" />
                <span>Architecture</span>
              </button>
            ) : canExecuteManeuver ? (
              <button
                type="button"
                onClick={() => onNavigate('MANEUVERS')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Activity className="h-3.5 w-3.5 text-indigo-400" />
                <span>Maneuver Lab</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('REPORTS')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <ArrowUpRight className="h-3.5 w-3.5 text-indigo-400" />
                <span>Reports &amp; Export</span>
              </button>
            )}
          </div>
        </section>

        {/* Live Polar Orbital Radar Sweep Preview Card */}
        <section className="lg:col-span-3 rounded-xl border border-slate-800 bg-[#0B101B] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
                Constellation Radar
              </span>
              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                {filteredObjects.length} objects
              </span>
            </div>
            <h2 className="mt-1 font-display text-base font-semibold text-white">
              Global Orbital Awareness
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              3D Earth with ISRO radar sweep, J2 orbits, and conjunction uncertainty shells.
            </p>

            <div className="mt-4 flex items-center justify-center rounded-lg border border-slate-800 bg-[#050811] py-3">
              <svg viewBox="0 0 180 120" className="h-32 w-full max-w-[220px]" aria-hidden="true">
                <defs>
                  <linearGradient id="nsSweepGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {/* Polar altitude rings */}
                <circle cx="90" cy="60" r="52" fill="none" stroke="#1e293b" strokeWidth="0.8" />
                <circle cx="90" cy="60" r="38" fill="none" stroke="#0e7490" strokeWidth="0.7" strokeDasharray="3 3" />
                <circle cx="90" cy="60" r="24" fill="#081528" stroke="#22d3ee" strokeOpacity="0.5" strokeWidth="0.9" />
                {/* Crosshairs */}
                <line x1="34" y1="60" x2="146" y2="60" stroke="#1e293b" strokeWidth="0.6" />
                <line x1="90" y1="4" x2="90" y2="116" stroke="#1e293b" strokeWidth="0.6" />
                {/* Animated radar sweep wedge */}
                <g>
                  <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="0 90 60"
                    to="360 90 60"
                    dur="7s"
                    repeatCount="indefinite"
                  />
                  <path d="M90,60 L90,8 A52,52 0 0,1 135,34 Z" fill="url(#nsSweepGrad)" />
                  <line x1="90" y1="60" x2="90" y2="8" stroke="#22d3ee" strokeWidth="1" strokeOpacity="0.8" />
                </g>
                {/* Plotted tracked objects projected by RAAN & altitude shell */}
                {filteredObjects.slice(0, 60).map((o) => {
                  const rad = (o.raanDeg * Math.PI) / 180;
                  const dist = o.regime === 'GEO' ? 50 : o.regime === 'MEO' ? 43 : 27 + Math.min(12, o.altitudeKm / 120);
                  const cx = 90 + Math.cos(rad) * dist;
                  const cy = 60 + Math.sin(rad) * dist;
                  const fill =
                    o.category === 'SATELLITE'
                      ? '#22d3ee'
                      : o.category === 'DEBRIS'
                        ? '#ef4444'
                        : '#f59e0b';
                  return <circle key={o.id} cx={cx} cy={cy} r={o.category === 'SATELLITE' ? 2.2 : 1.7} fill={fill} />;
                })}
                {/* Priority conjunction reticle */}
                {priorityCandidates[0] && (
                  <circle cx="90" cy="24" r="4.5" fill="none" stroke="#ef4444" strokeWidth="1" />
                )}
              </svg>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('GLOBE')}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 whitespace-nowrap"
          >
            <span>Launch 3D Orbital Map</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </section>
      </div>

      {/* Bottom Grid: Priority Close Approaches + Recent Screening Runs & Audit Activity */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B101B] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-400" />
              <h2 className="font-display text-sm font-semibold text-white">
                Highest-Priority Screening Candidates
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('SCREENING')}
              className="font-mono text-[11px] text-cyan-400 hover:underline"
            >
              Open Screening Centre →
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                <tr>
                  <th className="py-2 pr-3 font-medium">CDM / Pair</th>
                  <th className="py-2 px-3 font-medium whitespace-nowrap">Miss Dist</th>
                  <th className="py-2 px-3 font-medium whitespace-nowrap">Rel Vel</th>
                  <th className="py-2 px-3 font-medium whitespace-nowrap">Score / Pc</th>
                  <th className="py-2 px-3 font-medium whitespace-nowrap">Severity</th>
                  <th className="py-2 pl-3 text-right font-medium">3D</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {priorityCandidates.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3">
                      <div className="font-mono text-[11px] text-cyan-300">
                        {c.cdmCode} · <span className="text-slate-500">{c.provenance}</span>
                      </div>
                      <div className="font-medium text-slate-100">
                        {c.primaryName} <span className="text-slate-500">vs.</span> {c.secondaryName}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-200 whitespace-nowrap">
                      {c.missDistanceM.toFixed(0)} m
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {c.relativeVelocityKmS.toFixed(2)} km/s
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      <div>Score {c.screeningScore.toFixed(1)}</div>
                      <div className="text-[10px] text-slate-500">
                        Pc {formatScientificPc(c.collisionProbability)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-semibold whitespace-nowrap">
                      <span
                        className={
                          c.riskLevel === 'CRITICAL'
                            ? 'text-rose-400'
                            : c.riskLevel === 'HIGH'
                              ? 'text-amber-400'
                              : c.riskLevel === 'MODERATE'
                                ? 'text-cyan-400'
                                : 'text-emerald-400'
                        }
                      >
                        {c.riskLevel}
                      </span>
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => onInspectConjunctionIn3D(c.id)}
                        className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-cyan-300 hover:bg-slate-800"
                      >
                        Focus
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B101B] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-white">
                Recent Screening Runs &amp; System Activity
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('REPORTS')}
              className="font-mono text-[11px] text-cyan-400 hover:underline"
            >
              Reports →
            </button>
          </div>

          <div className="space-y-2.5">
            {screeningRuns.slice(0, 2).map((run) => (
              <div
                key={run.id}
                className="rounded-lg border border-slate-800 bg-[#070A12] p-3 text-xs"
              >
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className="text-cyan-300">{run.runCode}</span>
                  <span className="text-emerald-400">{run.status} · {run.provenance}</span>
                </div>
                <div className="mt-1 text-slate-300">
                  Evaluated {run.objectsEvaluated} objects ({run.parameters.dataMode} mode, {run.parameters.thresholdKm} km) → {run.candidatesFound} candidates
                </div>
              </div>
            ))}

            <div className="border-t border-slate-800 pt-2">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Latest Audit Events
              </div>
              <div className="space-y-1.5">
                {auditLogs.slice(0, 4).map((log) => (
                  <div key={log.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono text-[10px] text-cyan-400">{log.action}</span>{' '}
                      <span className="text-slate-300">{log.details}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums">
                      {log.timestampUtc.slice(11, 19)}Z
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
