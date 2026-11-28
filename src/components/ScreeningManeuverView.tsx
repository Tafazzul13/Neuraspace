import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Flame,
  Radar,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { evaluateMitigationBurn, formatScientificPc } from '../lib/orbitalMath';
import type {
  AlertItem,
  AuthUser,
  BurnDirection,
  ConjunctionEvent,
  DataMode,
  MitigationManeuver,
  ObjectCategory,
  OrbitalObject,
  RiskLevel,
  ScreeningRun,
} from '../types/orbital';

interface ScreeningManeuverViewProps {
  initialTab: 'SCREENING' | 'MANEUVERS';
  user: AuthUser;
  authToken: string;
  objects: OrbitalObject[];
  conjunctions: ConjunctionEvent[];
  screeningRuns: ScreeningRun[];
  mitigations: MitigationManeuver[];
  selectedConjunctionId: number | null;
  dataMode: DataMode;
  canExecuteManeuver?: boolean;
  onSelectConjunction: (id: number) => void;
  onInspectIn3D: (conjId: number) => void;
  onScreeningComplete: (payload: {
    conjunctions: ConjunctionEvent[];
    screeningRuns: ScreeningRun[];
    alerts?: AlertItem[];
  }) => void;
  onMitigationSuccess: (payload: {
    objects: OrbitalObject[];
    conjunctions: ConjunctionEvent[];
    mitigations: MitigationManeuver[];
  }) => void;
  onResetDemo: () => Promise<{ ok: boolean; message: string }>;
}

export function ScreeningManeuverView({
  initialTab,
  user,
  authToken,
  objects,
  conjunctions,
  screeningRuns,
  mitigations,
  selectedConjunctionId,
  dataMode,
  canExecuteManeuver = true,
  onSelectConjunction,
  onInspectIn3D,
  onScreeningComplete,
  onMitigationSuccess,
  onResetDemo,
}: ScreeningManeuverViewProps) {
  const [subTab, setSubTab] = useState<'SCREENING' | 'MANEUVERS'>(initialTab);
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskLevel>('ALL');

  // Screening job form
  const [windowHours, setWindowHours] = useState(24);
  const [stepSeconds, setStepSeconds] = useState(120);
  const [thresholdKm, setThresholdKm] = useState(25);
  const [categories, setCategories] = useState<ObjectCategory[]>(['SATELLITE', 'DEBRIS', 'ROCKET_BODY']);
  const [screeningBusy, setScreeningBusy] = useState(false);

  // Maneuver form
  const [direction, setDirection] = useState<BurnDirection>('PROGRADE');
  const [deltaVMps, setDeltaVMps] = useState(0.45);
  const [leadTimeHours, setLeadTimeHours] = useState(6.0);
  const [burnBusy, setBurnBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const filteredConjunctions = useMemo(
    () =>
      conjunctions.filter((c) =>
        riskFilter === 'ALL' ? true : c.riskLevel === riskFilter,
      ),
    [conjunctions, riskFilter],
  );

  const selectedConj = useMemo(
    () =>
      conjunctions.find((c) => c.id === selectedConjunctionId) ??
      conjunctions[0] ??
      null,
    [conjunctions, selectedConjunctionId],
  );

  const primarySat = useMemo(
    () =>
      selectedConj
        ? objects.find((o) => o.id === selectedConj.primaryId) ?? null
        : null,
    [objects, selectedConj],
  );

  const livePreview = useMemo(() => {
    if (!selectedConj || !primarySat) return null;
    return evaluateMitigationBurn({
      currentMissDistanceM: selectedConj.missDistanceM,
      currentRelativeVelocityKmS: selectedConj.relativeVelocityKmS,
      combinedRadiusM: selectedConj.combinedRadiusM,
      sigmaXM: selectedConj.sigmaXM,
      sigmaYM: selectedConj.sigmaYM,
      deltaVMps,
      burnDirection: direction,
      leadTimeHours,
      spacecraftMassKg: primarySat.massKg,
    });
  }, [selectedConj, primarySat, deltaVMps, direction, leadTimeHours]);

  const toggleCategory = (cat: ObjectCategory) => {
    setCategories((prev) =>
      prev.includes(cat)
        ? prev.length > 1
          ? prev.filter((c) => c !== cat)
          : prev
        : [...prev, cat],
    );
  };

  const handleRunScreening = async () => {
    setScreeningBusy(true);
    setBanner(null);
    const start = new Date();
    const end = new Date(start.getTime() + windowHours * 3600_000);
    try {
      const res = await fetch('/api/screening/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          startTimeUtc: start.toISOString(),
          endTimeUtc: end.toISOString(),
          stepSeconds,
          thresholdKm,
          categories,
          dataMode: dataMode || 'DEMO',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner(data.error || 'Screening run failed.');
        return;
      }
      onScreeningComplete({
        conjunctions: data.conjunctions || [],
        screeningRuns: data.screeningRuns || [],
        alerts: Array.isArray(data.alerts) ? data.alerts : undefined,
      });
      setBanner(
        `Screening ${data.run.runCode} completed (${data.run.objectsEvaluated} objects, ${data.discoveredCount} new candidates).`,
      );
    } catch {
      setBanner('Unable to reach NeuraSpace screening service.');
    } finally {
      setScreeningBusy(false);
    }
  };

  const handleExecuteBurn = async () => {
    if (!selectedConj) return;
    setBurnBusy(true);
    setBanner(null);
    try {
      const res = await fetch('/api/maneuvers/simulate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          conjunctionId: selectedConj.id,
          direction,
          deltaVMps,
          leadTimeHours,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner(data.error || 'Simulated maneuver failed.');
        return;
      }
      onMitigationSuccess({
        objects: data.objects,
        conjunctions: data.conjunctions,
        mitigations: data.mitigations,
      });
      setBanner(
        `SIMULATED burn executed on ${data.maneuver.targetName}: miss distance ${data.maneuver.previousMissDistanceM.toFixed(0)}m → ${data.maneuver.projectedMissDistanceM.toFixed(0)}m.`,
      );
    } catch {
      setBanner('Network error evaluating simulated maneuver.');
    } finally {
      setBurnBusy(false);
    }
  };

  const handleResetClick = async () => {
    setResetBusy(true);
    setBanner(null);
    try {
      const result = await onResetDemo();
      if (result.ok) {
        setRiskFilter('ALL');
        setWindowHours(24);
        setStepSeconds(120);
        setThresholdKm(25);
        setCategories(['SATELLITE', 'DEBRIS', 'ROCKET_BODY']);
        setDirection('PROGRADE');
        setDeltaVMps(0.45);
        setLeadTimeHours(6.0);
      }
      setBanner(result.message);
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-5 lg:p-6">
      {/* Header & Sub-Module Switch */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
            Proximity Screening &amp; Avoidance Lab
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-white">
            Conjunction Screening &amp; Avoidance Lab
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Time-windowed propagation screening, Foster 2D collision probability, and avoidance burn analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B101B] p-1">
            <button
              type="button"
              onClick={() => setSubTab('SCREENING')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === 'SCREENING'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Screening Centre
            </button>
            <button
              type="button"
              onClick={() => setSubTab('MANEUVERS')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === 'MANEUVERS'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Maneuver Analysis (SIMULATED)
            </button>
          </div>

          {user.role === 'System Administrator' && (
            <button
              type="button"
              disabled={resetBusy}
              onClick={handleResetClick}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0B101B] px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-60"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${resetBusy ? 'animate-spin' : ''}`} />
              <span>{resetBusy ? 'Resetting...' : 'Reset Demo'}</span>
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/30 px-4 py-2.5 text-xs text-cyan-200">
          {banner}
        </div>
      )}

      {/* Configurable Screening Job Builder */}
      {subTab === 'SCREENING' && (
        <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-cyan-400" />
              <h3 className="font-display text-sm font-semibold text-white">
                Configure Time-Window Screening Job
              </h3>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              Latest Run: {screeningRuns[0]?.runCode ?? 'None'} · {screeningRuns.length} total
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Window Duration (hours)</label>
              <select
                value={windowHours}
                onChange={(e) => setWindowHours(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white"
              >
                <option value={6}>6 Hours</option>
                <option value={12}>12 Hours</option>
                <option value={24}>24 Hours</option>
                <option value={48}>48 Hours</option>
                <option value={72}>72 Hours</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Step Size (sec)</label>
              <select
                value={stepSeconds}
                onChange={(e) => setStepSeconds(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white"
              >
                <option value={60}>60 s (Fine)</option>
                <option value={120}>120 s (Nominal)</option>
                <option value={300}>300 s (Coarse)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Threshold (km)</label>
              <input
                type="number"
                min={1}
                max={200}
                value={thresholdKm}
                onChange={(e) => setThresholdKm(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div className="flex flex-col justify-end">
              <button
                type="button"
                disabled={screeningBusy}
                onClick={handleRunScreening}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
              >
                <Radar className="h-3.5 w-3.5" />
                <span>{screeningBusy ? 'Propagating...' : 'Execute Screening Job'}</span>
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <span>Categories:</span>
            {(['SATELLITE', 'DEBRIS', 'ROCKET_BODY'] as ObjectCategory[]).map((cat) => (
              <label key={cat} className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px]">
                <input
                  type="checkbox"
                  checked={categories.includes(cat)}
                  onChange={() => toggleCategory(cat)}
                  className="accent-cyan-500"
                />
                <span>{cat}</span>
              </label>
            ))}
          </div>
        </section>
      )}

      {/* Main Split: Candidates Queue + Selected Context / Maneuver Lab */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Candidate List */}
        <section className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#0B101B] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <h3 className="font-display text-sm font-semibold text-white">
              Conjunction Candidates ({filteredConjunctions.length})
            </h3>
            <select
              aria-label="Filter candidates by risk tier"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value as 'ALL' | RiskLevel)}
              className="rounded border border-slate-700 bg-[#060911] px-2.5 py-1 font-mono text-[11px] text-slate-200"
            >
              <option value="ALL">All Tiers</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MODERATE">MODERATE</option>
              <option value="LOW">LOW</option>
              <option value="INFORMATIONAL">INFORMATIONAL</option>
            </select>
          </div>

          <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
            {filteredConjunctions.map((c) => {
              const active = c.id === selectedConj?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectConjunction(c.id)}
                  className={`w-full rounded-lg border p-3 text-left transition-colors ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/10'
                      : 'border-slate-800 bg-[#070A12] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-cyan-300">
                      {c.cdmCode} · <span className="text-slate-500">{c.provenance}</span>
                    </span>
                    <span
                      className={`font-semibold ${
                        c.riskLevel === 'CRITICAL'
                          ? 'text-rose-400'
                          : c.riskLevel === 'HIGH'
                            ? 'text-amber-400'
                            : c.riskLevel === 'MODERATE'
                              ? 'text-cyan-400'
                              : 'text-emerald-400'
                      }`}
                    >
                      {c.mitigated ? '✓ MITIGATED' : c.riskLevel}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-white">
                    {c.primaryName} <span className="text-slate-500">vs.</span> {c.secondaryName}
                  </div>
                  <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-400">
                    <span>Miss {c.missDistanceM.toFixed(0)} m</span>
                    <span>Vrel {c.relativeVelocityKmS.toFixed(2)} km/s</span>
                    <span>Score {c.screeningScore.toFixed(1)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right: Candidate Calculation Context + Simulated Maneuver Lab */}
        {selectedConj && (
          <section className="xl:col-span-7 space-y-5">
            {/* Calculation Transparency Card */}
            <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
                <div>
                  <div className="font-mono text-[11px] text-cyan-400">
                    {selectedConj.cdmCode} · {selectedConj.algorithmVersion} · {selectedConj.provenance}
                  </div>
                  <h3 className="mt-1 font-display text-lg font-semibold text-white">
                    {selectedConj.primaryName} ({selectedConj.primaryNorad}) vs. {selectedConj.secondaryName} ({selectedConj.secondaryNorad})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectIn3D(selectedConj.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-slate-800"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>Inspect Encounter in 3D</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs tabular-nums">
                <div className="rounded-lg border border-slate-800 bg-[#070A12] p-3">
                  <div className="text-[10px] text-slate-400">Miss Distance</div>
                  <div className="mt-1 text-base font-semibold text-white">
                    {selectedConj.missDistanceM.toFixed(1)} m
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070A12] p-3">
                  <div className="text-[10px] text-slate-400">Relative Velocity</div>
                  <div className="mt-1 text-base font-semibold text-cyan-300">
                    {selectedConj.relativeVelocityKmS.toFixed(2)} km/s
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070A12] p-3">
                  <div className="text-[10px] text-slate-400">Heuristic Score</div>
                  <div className="mt-1 text-base font-semibold text-amber-300">
                    {selectedConj.screeningScore.toFixed(1)} / 100
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070A12] p-3">
                  <div className="text-[10px] text-slate-400">
                    Foster 2D Pc {selectedConj.covarianceAvailable ? '(Cov)' : '(No Cov)'}
                  </div>
                  <div className="mt-1 text-base font-semibold text-rose-300">
                    {formatScientificPc(selectedConj.collisionProbability)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-800 bg-[#070A12] p-3 font-mono text-[11px] text-slate-300 sm:grid-cols-2">
                <div>TCA (UTC): <span className="text-white">{selectedConj.tcaUtc.slice(0, 19).replace('T', ' ')}Z</span></div>
                <div>Rel Pos Δ (km): <span className="text-white">({selectedConj.relativePositionKm.dx}, {selectedConj.relativePositionKm.dy}, {selectedConj.relativePositionKm.dz})</span></div>
                <div>Primary Epoch: <span className="text-slate-400">{selectedConj.primaryEpochUtc.slice(0, 19)}Z</span></div>
                <div>Secondary Epoch: <span className="text-slate-400">{selectedConj.secondaryEpochUtc.slice(0, 19)}Z</span></div>
              </div>
            </div>

            {/* Simulated Maneuver Analysis Panel */}
            <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-amber-400" />
                  <h3 className="font-display text-sm font-semibold text-white">
                    Collision Avoidance Maneuver Analysis
                  </h3>
                </div>
                <span className="font-mono text-[11px] font-semibold text-indigo-300">
                  STATUS: SIMULATED HYPOTHETICAL BURN
                </span>
              </div>

              {!primarySat?.maneuverable ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">
                  {primarySat?.name ?? 'Primary object'} has no active onboard propulsion (0 kg propellant). Avoidance maneuver simulation requires an active maneuverable spacecraft.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs text-slate-400">Burn Direction</label>
                      <select
                        value={direction}
                        onChange={(e) => setDirection(e.target.value as BurnDirection)}
                        className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white"
                      >
                        <option value="PROGRADE">PROGRADE (+Along-Track)</option>
                        <option value="RETROGRADE">RETROGRADE (-Along-Track)</option>
                        <option value="RADIAL_OUT">RADIAL_OUT</option>
                        <option value="CROSS_TRACK">CROSS_TRACK</option>
                      </select>
                    </div>
                    <div>
                      <div className="mb-1.5 flex justify-between text-xs">
                        <span className="text-slate-400">Delta-V (m/s)</span>
                        <span className="font-mono text-cyan-300 tabular-nums">{deltaVMps.toFixed(2)} m/s</span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={2.5}
                        step={0.05}
                        value={deltaVMps}
                        onChange={(e) => setDeltaVMps(Number(e.target.value))}
                        className="w-full accent-cyan-400"
                      />
                    </div>
                    <div>
                      <div className="mb-1.5 flex justify-between text-xs">
                        <span className="text-slate-400">Lead Time (h)</span>
                        <span className="font-mono text-cyan-300 tabular-nums">{leadTimeHours.toFixed(1)} h</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={24}
                        step={0.5}
                        value={leadTimeHours}
                        onChange={(e) => setLeadTimeHours(Number(e.target.value))}
                        className="w-full accent-cyan-400"
                      />
                    </div>
                  </div>

                  {/* Before vs After Comparison + Trajectory SVG */}
                  {livePreview && (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                      <div className="lg:col-span-7 overflow-x-auto rounded-lg border border-slate-800 bg-[#070A12] p-3">
                        <div className="mb-2 font-mono text-[10px] uppercase text-slate-400">
                          Simulated Before vs. After Comparison
                        </div>
                        <table className="w-full text-left font-mono text-xs tabular-nums">
                          <thead className="border-b border-slate-800 text-[10px] text-slate-500">
                            <tr>
                              <th className="py-1.5">Metric</th>
                              <th className="py-1.5">Original</th>
                              <th className="py-1.5">Simulated Post-Burn</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70 text-slate-200">
                            <tr>
                              <td className="py-1.5 text-slate-400">Miss Distance</td>
                              <td>{selectedConj.missDistanceM.toFixed(1)} m</td>
                              <td className="text-emerald-400">{livePreview.projectedMissDistanceM.toFixed(1)} m</td>
                            </tr>
                            <tr>
                              <td className="py-1.5 text-slate-400">Rel Velocity</td>
                              <td>{livePreview.previousRelativeVelocityKmS} km/s</td>
                              <td>{livePreview.projectedRelativeVelocityKmS} km/s</td>
                            </tr>
                            <tr>
                              <td className="py-1.5 text-slate-400">Δ Altitude</td>
                              <td>0.00 km</td>
                              <td className="text-cyan-300">
                                {livePreview.deltaAltitudeKm >= 0 ? '+' : ''}
                                {livePreview.deltaAltitudeKm} km
                              </td>
                            </tr>
                            <tr>
                              <td className="py-1.5 text-slate-400">Propellant Used</td>
                              <td>—</td>
                              <td className="text-amber-300">{livePreview.fuelConsumedKg.toFixed(3)} kg</td>
                            </tr>
                            <tr>
                              <td className="py-1.5 text-slate-400">Risk Tier</td>
                              <td>{selectedConj.riskLevel}</td>
                              <td className="text-emerald-400">{livePreview.newRiskLevel}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      {/* Visual Trajectory Comparison Chart */}
                      <div className="lg:col-span-5 rounded-lg border border-slate-800 bg-[#070A12] p-3">
                        <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                          <span>TCA Trajectory Separation</span>
                          <span className="text-indigo-300">SIMULATED</span>
                        </div>
                        <svg viewBox="0 0 260 120" className="h-28 w-full rounded bg-[#050811]">
                          <line x1="15" y1="68" x2="245" y2="68" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 3" />
                          <path d="M 20 70 Q 130 69 240 67" fill="none" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="4 2" />
                          <circle cx="150" cy="68" r="4.5" fill="#ef4444" />
                          <text x="150" y="84" textAnchor="middle" fill="#fca5a5" fontSize="8" fontFamily="monospace">
                            Debris TCA
                          </text>
                          <text x="22" y="102" fill="#94a3b8" fontSize="7.5" fontFamily="monospace">
                            Baseline Unmitigated Trajectory
                          </text>
                          <path
                            d={`M 20 70 Q 115 ${Math.max(14, 62 - Math.min(44, livePreview.missDistanceGainM / 45))} 240 ${Math.max(14, 52 - Math.min(36, livePreview.missDistanceGainM / 55))}`}
                            fill="none"
                            stroke="#22d3ee"
                            strokeWidth="2"
                          />
                          <text x="22" y="18" fill="#67e8f9" fontSize="8" fontFamily="monospace">
                            Post-Burn Trajectory (+{livePreview.missDistanceGainM.toFixed(0)} m)
                          </text>
                        </svg>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="font-mono text-[11px] text-slate-400">
                      Operator: {user.fullName} ({user.role}) · Propellant Left: {primarySat.propellantKg.toFixed(1)} kg
                    </span>
                    {canExecuteManeuver ? (
                      <button
                        type="button"
                        disabled={burnBusy}
                        onClick={handleExecuteBurn}
                        className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
                      >
                        <Flame className="h-3.5 w-3.5" />
                        <span>{burnBusy ? 'Simulating...' : 'Commit Simulated Maneuver'}</span>
                      </button>
                    ) : (
                      <span className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-1.5 font-mono text-[11px] text-amber-300">
                        Read-Only Preview · Burn execution requires Commander or Flight Dynamics privilege
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Maneuver Audit Log */}
            <div className="rounded-xl border border-slate-800 bg-[#0B101B] p-4">
              <div className="mb-2 flex items-center gap-2 font-display text-xs font-semibold text-white">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>Simulated Maneuver History ({mitigations.length})</span>
              </div>
              <div className="space-y-2">
                {mitigations.slice(0, 4).map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#070A12] px-3 py-2 font-mono text-[11px] tabular-nums"
                  >
                    <div>
                      <span className="text-indigo-300">{m.provenance}</span> ·{' '}
                      <span className="text-white">{m.targetName}</span> ({m.direction} {m.deltaVMps} m/s)
                    </div>
                    <div className="text-emerald-400">
                      {m.previousMissDistanceM.toFixed(0)}m → {m.projectedMissDistanceM.toFixed(0)}m · ΔAlt {m.deltaAltitudeKm >= 0 ? '+' : ''}{m.deltaAltitudeKm} km
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
