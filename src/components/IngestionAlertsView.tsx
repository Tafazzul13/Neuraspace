import { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  CloudDownload,
  FileUp,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import type {
  AlertItem,
  ConjunctionEvent,
  DataProviderStatus,
  IngestionRun,
  OrbitalElementVersion,
  OrbitalObject,
} from '../types/orbital';

interface IngestionAlertsViewProps {
  initialTab: 'INGESTION' | 'ALERTS';
  canIngest?: boolean;
  authToken: string;
  onRefreshAuth?: () => Promise<string | null>;
  providers: DataProviderStatus[];
  ingestionRuns: IngestionRun[];
  alerts: AlertItem[];
  onIngestionComplete: (payload: {
    objects: OrbitalObject[];
    elementVersions: OrbitalElementVersion[];
    providers: DataProviderStatus[];
    ingestionRuns: IngestionRun[];
  }) => void;
  onAlertsUpdated: (alerts: AlertItem[]) => void;
  onInspectConjunctionIn3D: (conjId: number) => void;
  conjunctions: ConjunctionEvent[];
}

export function IngestionAlertsView({
  initialTab,
  canIngest = true,
  authToken,
  onRefreshAuth,
  providers,
  ingestionRuns,
  alerts,
  onIngestionComplete,
  onAlertsUpdated,
  onInspectConjunctionIn3D,
  conjunctions,
}: IngestionAlertsViewProps) {
  const [subTab, setSubTab] = useState<'INGESTION' | 'ALERTS'>(canIngest ? initialTab : 'ALERTS');

  // Ingestion state
  const [groups, setGroups] = useState<{ id: string; label: string; description: string }[]>([]);
  const [selectedGroup, setSelectedGroup] = useState('stations');
  const [importFormat, setImportFormat] = useState<'TLE' | 'GP_JSON' | 'OMM_CSV'>('TLE');
  const [payloadText, setPayloadText] = useState('');
  const [sampleTle, setSampleTle] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // Alerts state
  const [alertFilter, setAlertFilter] = useState<'ALL' | 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'>('ALL');

  useEffect(() => {
    setSubTab(canIngest ? initialTab : 'ALERTS');
  }, [initialTab, canIngest]);

  useEffect(() => {
    fetch('/api/ingestion/sample-tle')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.groups)) setGroups(d.groups);
        if (d.sampleTle) setSampleTle(d.sampleTle);
      })
      .catch(() => {});
  }, []);

  const authorizedFetch = async (url: string, init: RequestInit): Promise<Response> => {
    let token = authToken;
    if (!token && onRefreshAuth) {
      token = (await onRefreshAuth()) || '';
    }
    const buildHeaders = (t: string) => ({
      ...(init.headers || {}),
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
    });

    let res = await fetch(url, { ...init, headers: buildHeaders(token) });
    if (res.status === 401 && onRefreshAuth) {
      const fresh = await onRefreshAuth();
      if (fresh) {
        res = await fetch(url, { ...init, headers: buildHeaders(fresh) });
      }
    }
    return res;
  };

  const handleCelesTrakSync = async () => {
    setSyncBusy(true);
    setStatusMessage(null);
    try {
      const res = await authorizedFetch('/api/ingestion/celestrak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupName: selectedGroup, limit: 20 }),
      });
      const data = await res.json();
      if (Array.isArray(data.objects)) {
        onIngestionComplete({
          objects: data.objects,
          elementVersions: data.elementVersions || [],
          providers: data.providers || [],
          ingestionRuns: data.ingestionRuns || [],
        });
      }
      if (res.ok && data.ok) {
        setStatusMessage({
          ok: true,
          text: `CelesTrak (${selectedGroup}) sync succeeded: +${data.run.objectsCreated} created, ${data.run.objectsUpdated} updated, ${data.run.duplicatesSkipped} duplicate skipped.`,
        });
      } else {
        setStatusMessage({
          ok: false,
          text:
            data.error ||
            data.run?.errorSummary ||
            'CelesTrak unreachable from current network; use TLE/OMM Snapshot Importer below.',
        });
      }
    } catch {
      setStatusMessage({ ok: false, text: 'Network error invoking ingestion endpoint.' });
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSpaceTrackSync = async () => {
    setSyncBusy(true);
    setStatusMessage(null);
    try {
      const res = await authorizedFetch('/api/ingestion/spacetrack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 15 }),
      });
      const data = await res.json();
      if (Array.isArray(data.objects)) {
        onIngestionComplete({
          objects: data.objects,
          elementVersions: data.elementVersions || [],
          providers: data.providers || [],
          ingestionRuns: data.ingestionRuns || [],
        });
      }
      setStatusMessage({
        ok: Boolean(res.ok && data.ok),
        text:
          res.ok && data.ok
            ? `Space-Track sync succeeded (+${data.run.objectsCreated} new, ${data.run.objectsUpdated} updated).`
            : data.error || data.run?.errorSummary || 'Space-Track credentials required on backend.',
      });
    } catch {
      setStatusMessage({ ok: false, text: 'Error contacting Space-Track endpoint.' });
    } finally {
      setSyncBusy(false);
    }
  };

  const handleManualImport = async () => {
    if (!payloadText.trim()) {
      setStatusMessage({ ok: false, text: 'Paste TLE, GP JSON, or OMM CSV text before importing.' });
      return;
    }
    setImportBusy(true);
    setStatusMessage(null);
    try {
      const res = await authorizedFetch('/api/ingestion/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: importFormat,
          payload: payloadText,
          sourceLabel: 'CelesTrak Historical TLE/OMM Snapshot',
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.objects)) {
        onIngestionComplete({
          objects: data.objects,
          elementVersions: data.elementVersions || [],
          providers: data.providers || [],
          ingestionRuns: data.ingestionRuns || [],
        });
      }
      setStatusMessage({
        ok: Boolean(res.ok && data.ok),
        text:
          res.ok && data.ok
            ? `Imported ${importFormat}: +${data.run.objectsCreated} created, ${data.run.objectsUpdated} updated (new element version archived), ${data.run.duplicatesSkipped} duplicate skipped.`
            : data.error || data.run?.errorSummary || 'Import failed validation.',
      });
    } catch {
      setStatusMessage({ ok: false, text: 'Import request failed.' });
    } finally {
      setImportBusy(false);
    }
  };

  const handleAlertAction = async (alertId: number, action: 'READ' | 'ACKNOWLEDGE' | 'RESOLVE') => {
    try {
      const res = await authorizedFetch(`/api/alerts/${alertId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.alerts)) {
        onAlertsUpdated(data.alerts);
      }
    } catch {
      // Ignore transient error
    }
  };

  const filteredAlerts = alerts.filter((a) =>
    alertFilter === 'ALL' ? true : a.status === alertFilter,
  );

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-5 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-cyan-400">
            {canIngest ? 'Orbital Feed Ingestion & Event Triage' : 'Conjunction Event Triage'}
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-white">
            {canIngest ? 'Data Ingestion & Conjunction Alerts' : 'Conjunction Alert Centre'}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {canIngest
              ? 'Sync CelesTrak GP feeds, import TLE/OMM datasets, and triage active conjunction alerts.'
              : 'Review, acknowledge, and resolve active conjunction alerts.'}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B101B] p-1">
          {canIngest && (
            <button
              type="button"
              onClick={() => setSubTab('INGESTION')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                subTab === 'INGESTION'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Data Ingestion
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('ALERTS')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              subTab === 'ALERTS' || !canIngest
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Alert Centre ({alerts.filter((a) => a.status === 'OPEN').length} Open)
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs ${
            statusMessage.ok
              ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
              : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {subTab === 'INGESTION' && canIngest ? (
        <div className="space-y-5">
          {/* Providers Row */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {providers.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-800 bg-[#0B101B] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold text-white">{p.name}</span>
                  <span
                    className={`font-mono text-[11px] font-semibold ${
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
                <div className="truncate font-mono text-[11px] text-slate-400">{p.baseUrl}</div>
                <div className="text-[11px] text-slate-400">
                  {p.lastError
                    ? p.lastError
                    : p.lastSyncUtc
                      ? `Last Sync: ${p.lastSyncUtc.slice(0, 19).replace('T', ' ')} UTC`
                      : 'Ready for manual or scheduled sync.'}
                </div>
              </div>
            ))}
          </div>

          {/* Sync Controls + TLE/OMM Snapshot Importer */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <section className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <CloudDownload className="h-4 w-4 text-cyan-400" />
                <h3 className="font-display text-sm font-semibold text-white">
                  Live Provider Synchronization
                </h3>
              </div>

              <div>
                <label className="mb-1.5 block text-xs text-slate-400">CelesTrak GP Collection</label>
                <select
                  value={selectedGroup}
                  onChange={(e) => setSelectedGroup(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#060911] px-3 py-2 text-xs text-white"
                >
                  {(groups.length > 0
                    ? groups
                    : [{ id: 'stations', label: 'Space Stations', description: '' }]
                  ).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label} ({g.id})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={syncBusy}
                onClick={handleCelesTrakSync}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{syncBusy ? 'Connecting to CelesTrak...' : 'Sync CelesTrak GP JSON'}</span>
              </button>

              <div className="border-t border-slate-800 pt-3">
                <div className="mb-2 text-xs text-slate-400">
                  Space-Track.org Authenticated GP Feed (Backend Env Credentials)
                </div>
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={handleSpaceTrackSync}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-60"
                >
                  <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                  <span>Sync Space-Track (Optional Auth)</span>
                </button>
              </div>
            </section>

            {/* TLE / OMM / GP JSON Importer */}
            <section className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileUp className="h-4 w-4 text-cyan-400" />
                  <h3 className="font-display text-sm font-semibold text-white">
                    TLE / OMM CSV / GP JSON Dataset Importer
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setImportFormat('TLE');
                    setPayloadText(sampleTle);
                  }}
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-cyan-300 hover:bg-slate-800"
                >
                  Load Historical CelesTrak TLE Sample
                </button>
              </div>

              <div className="flex items-center gap-2">
                {(['TLE', 'GP_JSON', 'OMM_CSV'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setImportFormat(fmt)}
                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] ${
                      importFormat === fmt
                        ? 'bg-slate-800 text-cyan-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>

              <textarea
                rows={5}
                value={payloadText}
                onChange={(e) => setPayloadText(e.target.value)}
                placeholder="Paste 3-line NORAD TLE, CelesTrak GP JSON array, or OMM CSV lines..."
                className="w-full rounded-lg border border-slate-700 bg-[#060911] p-3 font-mono text-xs text-cyan-100 focus:border-cyan-500 focus:outline-none"
              />

              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400">
                  Auto-archives epochs &amp; skips duplicates.
                </span>
                <button
                  type="button"
                  disabled={importBusy}
                  onClick={handleManualImport}
                  className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
                >
                  {importBusy ? 'Ingesting...' : 'Validate & Ingest TLE / GP'}
                </button>
              </div>
            </section>
          </div>

          {/* Ingestion Run History */}
          <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5">
            <h3 className="mb-3 font-display text-sm font-semibold text-white">
              Ingestion Run History ({ingestionRuns.length})
            </h3>
            {ingestionRuns.length === 0 ? (
              <p className="text-xs text-slate-400">
                No external ingestion runs recorded yet. Trigger CelesTrak sync or load the TLE snapshot above to observe provenance versioning.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                  <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Run Code</th>
                      <th className="py-2 px-3">Provider / Group</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Created</th>
                      <th className="py-2 px-3">Updated</th>
                      <th className="py-2 px-3">Dup Skipped</th>
                      <th className="py-2 pl-3">Timestamp (UTC)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {ingestionRuns.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 text-cyan-300">{r.runCode}</td>
                        <td className="px-3 py-2 text-slate-200">{r.provider} · {r.groupName}</td>
                        <td
                          className={`px-3 py-2 font-semibold ${
                            r.status === 'SUCCESS'
                              ? 'text-emerald-400'
                              : r.status === 'PARTIAL'
                                ? 'text-amber-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {r.status}
                        </td>
                        <td className="px-3 py-2 text-white">+{r.objectsCreated}</td>
                        <td className="px-3 py-2 text-cyan-300">{r.objectsUpdated}</td>
                        <td className="px-3 py-2 text-slate-400">{r.duplicatesSkipped}</td>
                        <td className="py-2 pl-3 text-slate-400">{r.completedAtUtc.slice(0, 19).replace('T', ' ')}Z</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="rounded-xl border border-slate-800 bg-[#0B101B] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-rose-400" />
              <h3 className="font-display text-sm font-semibold text-white">
                Threshold &amp; Screening Alert Queue ({filteredAlerts.length})
              </h3>
            </div>
            <div className="flex items-center gap-1">
              {(['ALL', 'OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAlertFilter(st)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] ${
                    alertFilter === st
                      ? 'bg-slate-800 text-cyan-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredAlerts.map((a) => {
              const linkedConj = conjunctions.find((c) => c.id === a.conjunctionId);
              return (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#070A12] p-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span
                        className={`font-semibold ${
                          a.severity === 'CRITICAL'
                            ? 'text-rose-400'
                            : a.severity === 'HIGH'
                              ? 'text-amber-400'
                              : 'text-cyan-400'
                        }`}
                      >
                        {a.severity}
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-cyan-300">{a.cdmCode}</span>
                      <span className="text-slate-500">·</span>
                      <span className={a.status === 'OPEN' ? 'text-rose-300' : 'text-emerald-400'}>
                        {a.status}
                      </span>
                      {!a.isRead && <span className="text-cyan-400">· UNREAD</span>}
                    </div>
                    <div className="text-xs text-slate-100">{a.message}</div>
                    <div className="font-mono text-[10px] text-slate-500">
                      Run #{a.screeningRunId} · {a.createdAtUtc.slice(0, 19).replace('T', ' ')}Z
                      {a.acknowledgedBy ? ` · Ack by ${a.acknowledgedBy}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {linkedConj && (
                      <button
                        type="button"
                        onClick={() => onInspectConjunctionIn3D(linkedConj.id)}
                        className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-cyan-300 hover:bg-slate-800"
                      >
                        View in 3D
                      </button>
                    )}
                    {a.status === 'OPEN' && (
                      <button
                        type="button"
                        onClick={() => handleAlertAction(a.id, 'ACKNOWLEDGE')}
                        className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                      >
                        <Check className="h-3 w-3" />
                        <span>Acknowledge</span>
                      </button>
                    )}
                    {a.status !== 'RESOLVED' && (
                      <button
                        type="button"
                        onClick={() => handleAlertAction(a.id, 'RESOLVE')}
                        className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <CheckCheck className="h-3 w-3" />
                        <span>Resolve</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
