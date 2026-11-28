import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  History,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConjunctionEvent,
  DataMode,
  ObjectCategory,
  OrbitalElementVersion,
  OrbitalObject,
  OrbitRegime,
  PropagatedState,
} from '../types/orbital';

interface ObjectRegistryViewProps {
  objects: OrbitalObject[];
  elementVersions: OrbitalElementVersion[];
  conjunctions: ConjunctionEvent[];
  authToken: string;
  dataMode: DataMode;
  canModifyCatalog: boolean;
  onInspectIn3D: (objectId: number) => void;
  onCatalogUpdated: (payload: {
    objects: OrbitalObject[];
    conjunctions: ConjunctionEvent[];
  }) => void;
}

type SortKey = 'noradId' | 'name' | 'altitudeKm' | 'inclinationDeg' | 'periodMin';

export function ObjectRegistryView({
  objects,
  elementVersions,
  conjunctions,
  authToken,
  dataMode,
  canModifyCatalog,
  onInspectIn3D,
  onCatalogUpdated,
}: ObjectRegistryViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ObjectCategory>('ALL');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | OrbitRegime>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('altitudeKm');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Profile Drawer State
  const [profileObjId, setProfileObjId] = useState<number | null>(null);
  const [propState, setPropState] = useState<PropagatedState | null>(null);
  const [trajectory, setTrajectory] = useState<PropagatedState[]>([]);
  const [objVersions, setObjVersions] = useState<OrbitalElementVersion[]>([]);
  const [propTimestamp, setPropTimestamp] = useState(() => new Date().toISOString().slice(0, 16));
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Register Object Modal State
  const [showAddForm, setShowAddForm] = useState(false);
  const [noradId, setNoradId] = useState('99421');
  const [name, setName] = useState('PSLV-DEB #421');
  const [category, setCategory] = useState<ObjectCategory>('DEBRIS');
  const [operatorName, setOperatorName] = useState('ISRO Fragmentation Debris');
  const [altitudeKm, setAltitudeKm] = useState('420.5');
  const [inclinationDeg, setInclinationDeg] = useState('52.2');
  const [eccentricity, setEccentricity] = useState('0.0021');
  const [raanDeg, setRaanDeg] = useState('42.1');
  const [rcsM2, setRcsM2] = useState('0.48');
  const [massKg, setMassKg] = useState('54');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = objects.filter((o) => {
      if (categoryFilter !== 'ALL' && o.category !== categoryFilter) return false;
      if (regimeFilter !== 'ALL' && o.regime !== regimeFilter) return false;
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        o.noradId.toLowerCase().includes(q) ||
        o.intlDesignator.toLowerCase().includes(q) ||
        o.operatorName.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [objects, dataMode, categoryFilter, regimeFilter, search, sortBy, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pagedObjects = filtered.slice((page - 1) * pageSize, page * pageSize);

  const profileObj = useMemo(
    () => objects.find((o) => o.id === profileObjId) ?? null,
    [objects, profileObjId],
  );

  const profileConjunctions = useMemo(
    () =>
      conjunctions.filter(
        (c) => c.primaryId === profileObjId || c.secondaryId === profileObjId,
      ),
    [conjunctions, profileObjId],
  );

  useEffect(() => {
    if (!profileObjId) return;
    setLoadingProfile(true);
    const parsedTs = propTimestamp ? Date.parse(propTimestamp) : NaN;
    const iso = Number.isFinite(parsedTs)
      ? new Date(parsedTs).toISOString()
      : new Date().toISOString();
    Promise.all([
      fetch(`/api/objects/${profileObjId}/propagate?timestampUtc=${encodeURIComponent(iso)}`).then((r) => r.json()),
      fetch(`/api/objects/${profileObjId}/elements`).then((r) => r.json()),
    ])
      .then(([propRes, elRes]) => {
        if (propRes.state) setPropState(propRes.state);
        if (Array.isArray(propRes.trajectory)) setTrajectory(propRes.trajectory);
        if (Array.isArray(elRes.versions)) {
          setObjVersions(elRes.versions);
        } else {
          setObjVersions(elementVersions.filter((e) => e.objectId === profileObjId));
        }
      })
      .catch(() => {})
      .finally(() => setLoadingProfile(false));
  }, [profileObjId, propTimestamp, elementVersions]);

  const handleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortAsc(!sortAsc);
    } else {
      setSortBy(key);
      setSortAsc(true);
    }
  };

  const handleCreateObject = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/objects', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          noradId: noradId.trim(),
          name: name.trim(),
          category,
          operatorName: operatorName.trim(),
          altitudeKm: Number(altitudeKm),
          inclinationDeg: Number(inclinationDeg),
          eccentricity: Number(eccentricity),
          raanDeg: Number(raanDeg),
          rcsM2: Number(rcsM2),
          massKg: Number(massKg),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Failed to register orbital object.');
        return;
      }
      onCatalogUpdated({ objects: data.objects, conjunctions: data.conjunctions });
      setShowAddForm(false);
      setFeedback(
        `Registered ${data.object.name} (${data.object.noradId}) · ${data.newConjunctions.length} conjunction(s) flagged.`,
      );
    } catch {
      setFeedback('Network error communicating with NeuraSpace catalog API.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      const res = await fetch(`/api/objects/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok) {
        if (profileObjId === id) setProfileObjId(null);
        onCatalogUpdated({ objects: data.objects, conjunctions: data.conjunctions });
      }
    } catch {
      // Ignore transient error
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-5 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
            Orbital Catalog &amp; Telemetry Profiles
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-white">
            Orbital Object Registry
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Search Indian &amp; tracked NORAD objects, inspect propagated coordinates, and view orbital element history.
          </p>
        </div>

        {canModifyCatalog && (
          <button
            type="button"
            onClick={() => setShowAddForm(!showAddForm)}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{showAddForm ? 'Close Form' : 'Register Synthetic Object'}</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/30 px-4 py-2.5 text-xs text-cyan-200">
          {feedback}
        </div>
      )}

      {canModifyCatalog && showAddForm && (
        <form
          onSubmit={handleCreateObject}
          className="rounded-xl border border-slate-800 bg-[#0B101B] p-5"
        >
          <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-display text-sm font-semibold text-white">
              Insert Simulated Orbital Object &amp; Run Co-Orbital Screening
            </h3>
            <span className="font-mono text-[11px] text-amber-300">PROVENANCE: SIMULATED</span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs text-slate-400">NORAD ID</label>
              <input
                type="text"
                required
                value={noradId}
                onChange={(e) => setNoradId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Object Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ObjectCategory)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
              >
                <option value="DEBRIS">DEBRIS</option>
                <option value="SATELLITE">SATELLITE</option>
                <option value="ROCKET_BODY">ROCKET_BODY</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Altitude (km)</label>
              <input
                type="number"
                step="0.1"
                value={altitudeKm}
                onChange={(e) => setAltitudeKm(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Inclination (°)</label>
              <input
                type="number"
                step="0.01"
                value={inclinationDeg}
                onChange={(e) => setInclinationDeg(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Eccentricity</label>
              <input
                type="number"
                step="0.0001"
                value={eccentricity}
                onChange={(e) => setEccentricity(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">RAAN (°)</label>
              <input
                type="number"
                step="0.1"
                value={raanDeg}
                onChange={(e) => setRaanDeg(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">RCS (m²)</label>
              <input
                type="number"
                step="0.01"
                value={rcsM2}
                onChange={(e) => setRcsM2(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Mass (kg)</label>
              <input
                type="number"
                step="1"
                value={massKg}
                onChange={(e) => setMassKg(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Operator / Origin</label>
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
            >
              {submitting ? 'Persisting & Screening...' : 'Save Object & Screen'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0B101B] p-3.5">
        <div className="relative min-w-[260px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search NORAD ID, COSPAR designator, object name, or operator..."
            className="w-full rounded-lg border border-slate-800 bg-[#060911] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as 'ALL' | ObjectCategory);
              setPage(1);
            }}
            className="rounded-lg border border-slate-800 bg-[#060911] px-3 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="ALL">All Types</option>
            <option value="SATELLITE">Satellites</option>
            <option value="DEBRIS">Debris</option>
            <option value="ROCKET_BODY">Rocket Bodies</option>
          </select>

          <select
            aria-label="Filter by orbit regime"
            value={regimeFilter}
            onChange={(e) => {
              setRegimeFilter(e.target.value as 'ALL' | OrbitRegime);
              setPage(1);
            }}
            className="rounded-lg border border-slate-800 bg-[#060911] px-3 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="ALL">All Regimes</option>
            <option value="LEO">LEO</option>
            <option value="MEO">MEO</option>
            <option value="GEO">GEO</option>
          </select>

          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {filtered.length} matched
          </span>
        </div>
      </div>

      {/* Main Split: Registry Table + Optional Intelligence Profile Drawer */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div
          className={`${profileObj ? 'xl:col-span-8' : 'xl:col-span-12'} overflow-x-auto rounded-xl border border-slate-800 bg-[#0B101B]`}
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-slate-800 bg-[#0D131F] text-[11px] text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">
                  <button type="button" onClick={() => handleSort('noradId')} className="hover:text-white whitespace-nowrap">
                    NORAD {sortBy === 'noradId' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="px-3 py-3 font-medium">
                  <button type="button" onClick={() => handleSort('name')} className="hover:text-white whitespace-nowrap">
                    Object / COSPAR {sortBy === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="px-3 py-3 font-medium whitespace-nowrap">Type / Regime</th>
                <th className="px-3 py-3 font-medium">
                  <button type="button" onClick={() => handleSort('altitudeKm')} className="hover:text-white whitespace-nowrap">
                    Alt (km) {sortBy === 'altitudeKm' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="px-3 py-3 font-medium">
                  <button type="button" onClick={() => handleSort('inclinationDeg')} className="hover:text-white whitespace-nowrap">
                    Inc (°) {sortBy === 'inclinationDeg' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                {!profileObj && <th className="px-3 py-3 font-medium">Ecc</th>}
                {!profileObj && (
                  <th className="px-3 py-3 font-medium">
                    <button type="button" onClick={() => handleSort('periodMin')} className="hover:text-white whitespace-nowrap">
                      Period {sortBy === 'periodMin' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                )}
                <th className="px-3 py-3 font-medium whitespace-nowrap">Provenance</th>
                <th className="px-3 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {pagedObjects.map((o) => {
                const selected = o.id === profileObjId;
                return (
                  <tr
                    key={o.id}
                    onClick={() => setProfileObjId(o.id)}
                    className={`cursor-pointer transition-colors ${
                      selected ? 'bg-cyan-500/10' : 'hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="px-3 py-2.5 font-mono font-medium text-cyan-300 tabular-nums whitespace-nowrap">
                      {o.noradId}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-100">{o.name}</div>
                      <div className="font-mono text-[10px] text-slate-500">
                        {o.intlDesignator} · {o.operatorName}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                      <span
                        className={
                          o.category === 'SATELLITE'
                            ? 'text-cyan-400'
                            : o.category === 'DEBRIS'
                              ? 'text-rose-400'
                              : 'text-amber-400'
                        }
                      >
                        {o.category}
                      </span>
                      <div className="text-[10px] text-slate-500">{o.regime}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-200 whitespace-nowrap">
                      {o.altitudeKm.toFixed(1)}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {o.inclinationDeg.toFixed(2)}°
                    </td>
                    {!profileObj && (
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {o.eccentricity.toFixed(4)}
                      </td>
                    )}
                    {!profileObj && (
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {o.periodMin.toFixed(1)}m
                      </td>
                    )}
                    <td className="px-3 py-2.5 font-mono text-[10px] whitespace-nowrap">
                      <div
                        className={
                          o.provenance === 'SOURCE'
                            ? 'text-emerald-400'
                            : o.provenance === 'SIMULATED'
                              ? 'text-indigo-300'
                              : 'text-amber-300'
                        }
                      >
                        {o.provenance} · v{o.elementVersionsCount}
                      </div>
                      <div className="text-slate-500 tabular-nums">
                        {o.epochUtc.slice(0, 16).replace('T', ' ')}Z
                      </div>
                    </td>
                    <td
                      className="px-3 py-2.5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onInspectIn3D(o.id)}
                        className="mr-1.5 inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-cyan-300 hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Crosshair className="h-3 w-3" />
                        <span>3D</span>
                      </button>
                      {canModifyCatalog && (
                        <button
                          type="button"
                          aria-label={`Remove ${o.name}`}
                          onClick={() => handleDelete(o.id)}
                          className="inline-flex items-center rounded border border-slate-800 p-1 text-slate-500 hover:border-rose-500/40 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Pagination Footer */}
          <div className="flex items-center justify-between border-t border-slate-800 px-4 py-2.5 text-xs text-slate-400">
            <span className="font-mono text-[11px] tabular-nums">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-700 p-1 hover:bg-slate-800 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-700 p-1 hover:bg-slate-800 disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Module D: Object Intelligence Profile Panel */}
        {profileObj && (
          <aside className="xl:col-span-4 rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <div className="font-mono text-[11px] text-cyan-400">
                  NORAD {profileObj.noradId} · {profileObj.intlDesignator} · {profileObj.provenance}
                </div>
                <h3 className="mt-0.5 font-display text-lg font-semibold text-white">
                  {profileObj.name}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {profileObj.missionContext}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileObjId(null)}
                className="rounded border border-slate-700 p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Propagated State Calculation */}
            <div className="rounded-lg border border-slate-800 bg-[#070A12] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-cyan-300">
                  PROPAGATED STATE (ECI &amp; GEODETIC)
                </span>
                <input
                  type="datetime-local"
                  value={propTimestamp}
                  onChange={(e) => setPropTimestamp(e.target.value)}
                  className="rounded border border-slate-700 bg-[#060911] px-2 py-1 font-mono text-[11px] text-slate-200 [color-scheme:dark]"
                />
              </div>

              {loadingProfile && !propState ? (
                <div className="text-xs text-slate-400">Propagating state vectors...</div>
              ) : propState ? (
                <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                  <div className="rounded border border-slate-800/80 bg-[#090D16] p-2">
                    <div className="text-[10px] text-slate-500">Latitude</div>
                    <div className="text-white">{propState.latitudeDeg.toFixed(3)}°</div>
                  </div>
                  <div className="rounded border border-slate-800/80 bg-[#090D16] p-2">
                    <div className="text-[10px] text-slate-500">Longitude</div>
                    <div className="text-white">{propState.longitudeDeg.toFixed(3)}°</div>
                  </div>
                  <div className="rounded border border-slate-800/80 bg-[#090D16] p-2">
                    <div className="text-[10px] text-slate-500">Speed</div>
                    <div className="text-cyan-300">{propState.speedKmS.toFixed(3)} km/s</div>
                  </div>
                  <div className="col-span-3 flex items-center justify-between rounded border border-slate-800/80 bg-[#090D16] px-2.5 py-1.5 text-[11px]">
                    <span className="text-slate-500">ECI (km)</span>
                    <span className="text-slate-200">
                      X {propState.eciKm.x} · Y {propState.eciKm.y} · Z {propState.eciKm.z}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Ground Track Mini SVG */}
              {trajectory.length > 2 && (
                <div className="pt-1">
                  <div className="mb-1 flex justify-between font-mono text-[10px] text-slate-500">
                    <span>Propagated Ground Track ({trajectory.length} pts)</span>
                    <span>ECI / Geodetic</span>
                  </div>
                  <svg viewBox="-180 -90 360 180" className="h-24 w-full rounded border border-slate-800 bg-[#050811]">
                    <line x1="-180" y1="0" x2="180" y2="0" stroke="#1e293b" strokeWidth="1" />
                    <line x1="0" y1="-90" x2="0" y2="90" stroke="#1e293b" strokeWidth="1" />
                    {trajectory.map((pt, idx) => (
                      <circle
                        key={idx}
                        cx={pt.longitudeDeg}
                        cy={-pt.latitudeDeg}
                        r={idx === 0 ? 3.5 : 1.4}
                        fill={idx === 0 ? '#22d3ee' : '#38bdf8'}
                        opacity={idx === 0 ? 1 : 0.65}
                      />
                    ))}
                  </svg>
                </div>
              )}
            </div>

            {/* Historical Orbital Element Versions */}
            <div className="rounded-lg border border-slate-800 bg-[#070A12] p-3.5">
              <div className="mb-2 flex items-center gap-1.5 font-mono text-[11px] text-slate-300">
                <History className="h-3.5 w-3.5 text-cyan-400" />
                <span>Historical Orbital Element Versions ({objVersions.length})</span>
              </div>
              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {objVersions.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between rounded border border-slate-800/80 bg-[#090D16] px-2.5 py-1.5 font-mono text-[11px] tabular-nums"
                  >
                    <div>
                      <span className="text-cyan-300">{ev.sourceFormat}</span> ·{' '}
                      <span className="text-slate-300">{ev.epochUtc.slice(0, 16).replace('T', ' ')}Z</span>
                    </div>
                    <div className="text-slate-400">
                      {ev.altitudeKm.toFixed(1)} km · {ev.provenance}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Associated Conjunctions */}
            <div className="flex items-center justify-between border-t border-slate-800 pt-3">
              <span className="text-xs text-slate-400">
                Associated Conjunctions: <strong className="font-mono text-white">{profileConjunctions.length}</strong>
              </span>
              <button
                type="button"
                onClick={() => onInspectIn3D(profileObj.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>Focus in 3D Globe</span>
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
