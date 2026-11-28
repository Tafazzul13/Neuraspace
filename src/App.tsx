import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  Bell,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudDownload,
  Crosshair,
  Database,
  FileText,
  Flame,
  Globe,
  LayoutDashboard,
  List,
  LogOut,
  Menu,
  Pause,
  Play,
  Radar,
  Search,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { ArchitectureExplorer } from './components/ArchitectureExplorer';
import { IngestionAlertsView } from './components/IngestionAlertsView';
import { LoginScreen } from './components/LoginScreen';
import { MissionControlView, type NeuraModule } from './components/MissionControlView';
import { ObjectRegistryView } from './components/ObjectRegistryView';
import { ReportsAdminView } from './components/ReportsAdminView';
import { ScreeningManeuverView } from './components/ScreeningManeuverView';
import {
  detectNewCriticalConjunctions,
  getActiveCriticalConjunctions,
  getCriticalConjunctionKey,
} from './lib/criticalAlerts';
import {
  AMBIENT_DEBRIS_COUNT,
  summarizeGlobeObjects,
  type CameraPreset,
} from './lib/globeMetadata';
import {
  formatIndianStandardTime,
  formatScientificPc,
  propagateObjectAtTimestamp,
} from './lib/orbitalMath';
import type { SolarEphemeris } from './lib/solarRevolution';
import { OrbitalGlobeCanvas } from './three/OrbitalGlobeCanvas';
import type {
  AlertItem,
  AuditLogEntry,
  AuthUser,
  ConjunctionEvent,
  DataMode,
  DataProviderStatus,
  IngestionRun,
  MitigationManeuver,
  ObjectCategory,
  OrbitalElementVersion,
  OrbitalObject,
  OrbitRegime,
  ReportRecord,
  ScreeningRun,
  ServiceHealthSummary,
  SystemConfig,
} from './types/orbital';

const STORAGE_USER_KEY = 'neuraspace_operator_v2';
const STORAGE_TOKEN_KEY = 'neuraspace_jwt_v2';

const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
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

const NAV_ITEMS: { id: NeuraModule; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'DASHBOARD', label: 'Mission Control', icon: LayoutDashboard },
  { id: 'GLOBE', label: 'Global Orbital Map', icon: Globe },
  { id: 'CATALOG', label: 'Object Registry', icon: List },
  { id: 'SCREENING', label: 'Screening Centre', icon: Radar },
  { id: 'MANEUVERS', label: 'Maneuver Lab', icon: Flame },
  { id: 'INGESTION', label: 'Data Ingestion', icon: CloudDownload },
  { id: 'ALERTS', label: 'Alert Centre', icon: Bell },
  { id: 'REPORTS', label: 'Reports & Export', icon: FileText },
  { id: 'ARCHITECTURE', label: 'System Architecture', icon: Database },
  { id: 'ADMIN', label: 'Administration', icon: Settings },
];

function OrbitalBrandMark({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="14" cy="14" r="4.5" stroke="#38BDF8" strokeWidth="1.6" />
      <ellipse
        cx="14"
        cy="14"
        rx="12"
        ry="5.2"
        transform="rotate(-28 14 14)"
        stroke="#22D3EE"
        strokeWidth="1.4"
      />
      <ellipse
        cx="14"
        cy="14"
        rx="12"
        ry="5.2"
        transform="rotate(34 14 14)"
        stroke="#64748B"
        strokeWidth="1.1"
        strokeDasharray="2.5 2.5"
      />
      <circle cx="22.8" cy="8.4" r="1.8" fill="#22D3EE" />
    </svg>
  );
}

function GlobeLiveHud({
  trackedCount,
  dataMode,
  selectedObject,
  selectedConjunction,
  simElapsedRef,
  solarEphemeris,
}: {
  trackedCount: number;
  dataMode: DataMode;
  selectedObject: OrbitalObject | null;
  selectedConjunction: ConjunctionEvent | null;
  simElapsedRef: MutableRefObject<number>;
  solarEphemeris?: SolarEphemeris | null;
}) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => (t + 1) % 1000000), 500);
    return () => window.clearInterval(id);
  }, []);

  void tick;
  const nowMs = Date.now();
  const simIso = new Date(nowMs + simElapsedRef.current * 1000).toISOString();
  const currentIst = formatIndianStandardTime(nowMs);
  const simIst = formatIndianStandardTime(simIso, false);
  const telemetry = selectedObject ? propagateObjectAtTimestamp(selectedObject, simIso) : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-slate-800/70 pb-1.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono tabular-nums">
        <span
          data-testid="globe-ist-clock"
          className="text-[10px] text-cyan-300"
        >
          {trackedCount} Tracked · {currentIst}
          {Math.abs(simElapsedRef.current) > 2 ? ` · Sim ${simIst}` : ''}
        </span>
        {solarEphemeris && (
          <span
            data-testid="globe-solar-indicator"
            className="rounded border border-amber-800/50 bg-amber-950/40 px-1.5 py-0.5 text-[10px] text-amber-300"
            title="Earth-Sun astronomical revolution and diurnal day/night cycle referenced to IST"
          >
            Sun Dec {solarEphemeris.declinationDeg >= 0 ? '+' : ''}{solarEphemeris.declinationDeg.toFixed(1)}° · India {solarEphemeris.indiaDayNightLabel} ({solarEphemeris.indiaSolarElevationDeg > 0 ? '+' : ''}{solarEphemeris.indiaSolarElevationDeg.toFixed(0)}°) · Orbit {solarEphemeris.dayOfYear}/365 ({Math.round(solarEphemeris.annualRevolutionFraction * 100)}%)
          </span>
        )}
        {selectedConjunction && (
          <span className="text-[10px]">
            <span
              className={
                selectedConjunction.riskLevel === 'CRITICAL'
                  ? 'font-semibold text-rose-400'
                  : 'font-semibold text-amber-400'
              }
            >
              {selectedConjunction.cdmCode} ({selectedConjunction.riskLevel})
            </span>{' '}
            <span className="text-slate-300">
              Miss {selectedConjunction.missDistanceM.toFixed(0)} m · Vrel{' '}
              {selectedConjunction.relativeVelocityKmS.toFixed(1)} km/s · Pc{' '}
              {formatScientificPc(selectedConjunction.collisionProbability)}
            </span>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
        <span className="text-[11px] font-medium text-slate-100">
          {telemetry && selectedObject
            ? `${selectedObject.name} (${selectedObject.regime})`
            : 'Select an object to inspect'}
        </span>
        {telemetry && selectedObject && (
          <span className="text-[10px] text-slate-400">
            {telemetry.latitudeDeg.toFixed(1)}°, {telemetry.longitudeDeg.toFixed(1)}° · {telemetry.altitudeKm.toFixed(0)} km · {selectedObject.velocityKmS.toFixed(2)} km/s · {selectedObject.inclinationDeg.toFixed(1)}°
          </span>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      return {
        id: 1,
        operatorId: 'NS-FDO-01',
        fullName: 'Ganesh',
        email: 'operator@neuraspace.io',
        role: 'Flight Dynamics Engineer',
      };
    }
    try {
      const saved = sessionStorage.getItem(STORAGE_USER_KEY);
      return saved ? (JSON.parse(saved) as AuthUser) : null;
    } catch {
      return null;
    }
  });

  const [authToken, setAuthToken] = useState<string>(() => {
    try {
      return sessionStorage.getItem(STORAGE_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  });

  const [activeModule, setActiveModule] = useState<NeuraModule>('DASHBOARD');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const dataMode: DataMode = 'DEMO';

  // Domain State
  const [objects, setObjects] = useState<OrbitalObject[]>([]);
  const [elementVersions, setElementVersions] = useState<OrbitalElementVersion[]>([]);
  const [conjunctions, setConjunctions] = useState<ConjunctionEvent[]>([]);
  const [screeningRuns, setScreeningRuns] = useState<ScreeningRun[]>([]);
  const [mitigations, setMitigations] = useState<MitigationManeuver[]>([]);
  const [providers, setProviders] = useState<DataProviderStatus[]>([]);
  const [ingestionRuns, setIngestionRuns] = useState<IngestionRun[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [systemConfig, setSystemConfig] = useState<SystemConfig>(DEFAULT_SYSTEM_CONFIG);
  const [directoryUsers, setDirectoryUsers] = useState<AuthUser[]>([]);
  const [serviceHealth, setServiceHealth] = useState<ServiceHealthSummary | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  // 3D Globe State
  const [selectedObjectId, setSelectedObjectId] = useState<number | null>(null);
  const [selectedConjunctionId, setSelectedConjunctionId] = useState<number | null>(null);
  const [timeScale, setTimeScale] = useState<number>(30);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | OrbitRegime>('ALL');
  const [visibleCategories, setVisibleCategories] = useState<ObjectCategory[]>([
    'SATELLITE',
    'DEBRIS',
    'ROCKET_BODY',
  ]);
  const [showOrbits, setShowOrbits] = useState<boolean>(true);
  const [showRadarSites, setShowRadarSites] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(false);
  const [showEcliptic, setShowEcliptic] = useState<boolean>(true);
  const [solarEphemeris, setSolarEphemeris] = useState<SolarEphemeris | null>(null);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('GLOBAL');
  const [cameraNonce, setCameraNonce] = useState<number>(0);
  const [focusNonce, setFocusNonce] = useState<number>(0);
  const [globeSearch, setGlobeSearch] = useState('');
  const simElapsedRef = useRef<number>(0);
  const selectedConjIdRef = useRef<number | null>(selectedConjunctionId);
  selectedConjIdRef.current = selectedConjunctionId;

  const [dockCollapsed, setDockCollapsed] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth < 640,
  );
  const [screeningBusy, setScreeningBusy] = useState(false);

  // New CRITICAL Risk Conjunction Header Alert Tracking
  const [criticalBaselineReady, setCriticalBaselineReady] = useState(false);
  const [acknowledgedCriticalKeys, setAcknowledgedCriticalKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const criticalBaselineReadyRef = useRef(false);

  // SSE Toast
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const refreshAuthToken = useCallback(async (): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/demo-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user?.email }),
      });
      if (!res.ok) {
        if (res.status === 403) {
          // LIVE mode requires explicit sign-in when token is missing/expired
          handleLogout();
        }
        return null;
      }
      const data = await res.json();
      if (data.user && data.token) {
        const freshToken = String(data.token);
        setUser(data.user as AuthUser);
        setAuthToken(freshToken);
        try {
          sessionStorage.setItem(STORAGE_USER_KEY, JSON.stringify(data.user));
          sessionStorage.setItem(STORAGE_TOKEN_KEY, freshToken);
        } catch {
          // Ignore storage errors
        }
        return freshToken;
      }
    } catch {
      // Ignore transient startup error
    }
    return null;
  }, [user?.email]);

  // Hydrate or validate real JWT whenever a session is active (handles ?autostart=1 and expired storage tokens)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      if (authToken) {
        try {
          const meRes = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${authToken}` },
          });
          if (meRes.ok) return;
        } catch {
          return;
        }
      }
      if (!cancelled) {
        await refreshAuthToken();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, authToken, refreshAuthToken]);

  const loadOverview = useCallback(async () => {
    setLoadingData(true);
    try {
      const headers: Record<string, string> = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch('/api/overview', { headers });
      const data = await res.json();
      if (Array.isArray(data.objects)) setObjects(data.objects);
      if (Array.isArray(data.elementVersions)) setElementVersions(data.elementVersions);
      if (Array.isArray(data.conjunctions)) {
        setConjunctions(data.conjunctions);
        if (!criticalBaselineReadyRef.current) {
          criticalBaselineReadyRef.current = true;
          setCriticalBaselineReady(true);
          setAcknowledgedCriticalKeys(
            new Set(
              getActiveCriticalConjunctions(data.conjunctions).map(
                getCriticalConjunctionKey,
              ),
            ),
          );
        }
        if (data.conjunctions.length > 0 && selectedConjIdRef.current === null) {
          setSelectedConjunctionId(data.conjunctions[0].id);
          setSelectedObjectId(data.conjunctions[0].primaryId);
        }
      }
      if (Array.isArray(data.screeningRuns)) setScreeningRuns(data.screeningRuns);
      if (Array.isArray(data.mitigations)) setMitigations(data.mitigations);
      if (Array.isArray(data.providers)) setProviders(data.providers);
      if (Array.isArray(data.ingestionRuns)) setIngestionRuns(data.ingestionRuns);
      if (Array.isArray(data.alerts)) setAlerts(data.alerts);
      if (Array.isArray(data.reports)) setReports(data.reports);
      if (Array.isArray(data.auditLogs)) setAuditLogs(data.auditLogs);
      if (data.systemConfig) setSystemConfig(data.systemConfig);
      if (data.serviceHealth) setServiceHealth(data.serviceHealth);
      setDirectoryUsers(Array.isArray(data.users) ? data.users : []);
    } catch {
      // Offline fallback
    } finally {
      setLoadingData(false);
    }
  }, [authToken]);

  useEffect(() => {
    if (user) {
      loadOverview();
    }
  }, [user, loadOverview]);

  // Real-time Server-Sent Events Subscription
  useEffect(() => {
    if (!user) return;
    const es = new EventSource('/api/events');
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { type?: string; message?: string };
        if (parsed.type && parsed.type !== 'SYSTEM' && parsed.message) {
          setToastMsg(`${parsed.type}: ${parsed.message}`);
          setTimeout(() => setToastMsg(null), 5000);
          if (parsed.type === 'SCREENING' || parsed.type === 'ALERT') {
            fetch('/api/conjunctions')
              .then((res) => (res.ok ? res.json() : null))
              .then((payload) => {
                if (payload && Array.isArray(payload.conjunctions)) {
                  setConjunctions(payload.conjunctions);
                }
              })
              .catch(() => {
                // Ignore transient SSE refresh error
              });
          }
        }
      } catch {
        // Ignore malformed event
      }
    };
    return () => es.close();
  }, [user]);

  // Keyboard shortcut 'H' for 3D bottom control dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        activeModule === 'GLOBE' &&
        (e.key === 'h' || e.key === 'H') &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModule]);

  const isAdmin = user?.role === 'System Administrator';
  const canIngest = user?.role === 'Flight Dynamics Engineer' || isAdmin;
  const canModifyCatalog = user?.role === 'Flight Dynamics Engineer' || isAdmin;
  const canExecuteManeuver =
    user?.role === 'Flight Dynamics Engineer' ||
    user?.role === 'Mission Commander' ||
    isAdmin;

  useEffect(() => {
    if (!user) return;
    if (!isAdmin && (activeModule === 'ARCHITECTURE' || activeModule === 'ADMIN')) {
      setActiveModule('DASHBOARD');
    } else if (!canIngest && activeModule === 'INGESTION') {
      setActiveModule('DASHBOARD');
    }
  }, [user, isAdmin, canIngest, activeModule]);

  const handleLoginSuccess = (authedUser: AuthUser, token: string) => {
    setUser(authedUser);
    setAuthToken(token);
    setActiveModule('DASHBOARD');
    if (authedUser.role !== 'System Administrator') {
      setDirectoryUsers([]);
    }
    try {
      sessionStorage.setItem(STORAGE_USER_KEY, JSON.stringify(authedUser));
      sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
    } catch {
      // Ignore storage errors
    }
  };

  const handleLogout = () => {
    setUser(null);
    setAuthToken('');
    setActiveModule('DASHBOARD');
    setDirectoryUsers([]);
    criticalBaselineReadyRef.current = false;
    setCriticalBaselineReady(false);
    setAcknowledgedCriticalKeys(new Set());
    try {
      sessionStorage.removeItem(STORAGE_USER_KEY);
      sessionStorage.removeItem(STORAGE_TOKEN_KEY);
    } catch {
      // Ignore
    }
  };

  const handleQuickScreen = async () => {
    setScreeningBusy(true);
    try {
      const res = await fetch('/api/screening/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ dataMode }),
      });
      const data = await res.json();
      if (Array.isArray(data.conjunctions)) setConjunctions(data.conjunctions);
      if (Array.isArray(data.screeningRuns)) setScreeningRuns(data.screeningRuns);
      if (Array.isArray(data.alerts)) setAlerts(data.alerts);
    } catch {
      // Ignore transient error
    } finally {
      setScreeningBusy(false);
    }
  };

  const handleResetDemo = async (): Promise<{ ok: boolean; message: string }> => {
    try {
      let tokenToUse = authToken;
      let res = await fetch('/api/reset', {
        method: 'POST',
        headers: tokenToUse ? { Authorization: `Bearer ${tokenToUse}` } : undefined,
      });
      if (res.status === 401) {
        const refreshed = await refreshAuthToken();
        if (refreshed) {
          tokenToUse = refreshed;
          res = await fetch('/api/reset', {
            method: 'POST',
            headers: { Authorization: `Bearer ${tokenToUse}` },
          });
        }
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          typeof data?.error === 'string' && data.error
            ? data.error
            : 'Unable to reset DEMO state.';
        setToastMsg(msg);
        setTimeout(() => setToastMsg(null), 5000);
        return { ok: false, message: msg };
      }

      const resetObjs: OrbitalObject[] = Array.isArray(data.objects) ? data.objects : [];
      const resetConjs: ConjunctionEvent[] = Array.isArray(data.conjunctions)
        ? data.conjunctions
        : [];
      setObjects(resetObjs);
      setElementVersions(data.elementVersions || []);
      setConjunctions(resetConjs);
      setScreeningRuns(data.screeningRuns || []);
      setMitigations(data.mitigations || []);
      if (Array.isArray(data.providers)) setProviders(data.providers);
      if (Array.isArray(data.ingestionRuns)) setIngestionRuns(data.ingestionRuns);
      setAlerts(data.alerts || []);
      if (Array.isArray(data.reports)) setReports(data.reports);
      setAuditLogs(data.auditLogs || []);
      if (data.systemConfig) setSystemConfig(data.systemConfig);
      criticalBaselineReadyRef.current = true;
      setCriticalBaselineReady(true);
      setAcknowledgedCriticalKeys(
        new Set(
          getActiveCriticalConjunctions(resetConjs).map(getCriticalConjunctionKey),
        ),
      );
      setSelectedConjunctionId(resetConjs[0]?.id ?? null);
      setSelectedObjectId(resetConjs[0]?.primaryId ?? resetObjs[0]?.id ?? null);
      const okMsg = `DEMO dataset restored (${resetObjs.length} objects, ${resetConjs.length} conjunction candidates).`;
      setToastMsg(okMsg);
      setTimeout(() => setToastMsg(null), 5000);
      return { ok: true, message: okMsg };
    } catch {
      const errMsg = 'Network error while resetting DEMO dataset.';
      setToastMsg(errMsg);
      setTimeout(() => setToastMsg(null), 5000);
      return { ok: false, message: errMsg };
    }
  };

  const visibleGlobeObjects = objects;

  const globeSummary = useMemo(
    () => summarizeGlobeObjects(visibleGlobeObjects),
    [visibleGlobeObjects],
  );

  const selectCameraPreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraNonce((n) => n + 1);
  };

  const globeSearchResults = useMemo(() => {
    const q = globeSearch.trim().toLowerCase();
    if (!q) return [];
    return visibleGlobeObjects
      .filter((o) => o.name.toLowerCase().includes(q) || o.noradId.toLowerCase().includes(q))
      .slice(0, 6);
  }, [visibleGlobeObjects, globeSearch]);

  const selectedObject = useMemo(
    () => objects.find((o) => o.id === selectedObjectId) ?? null,
    [objects, selectedObjectId],
  );

  const selectedConjunction = useMemo(
    () => conjunctions.find((c) => c.id === selectedConjunctionId) ?? null,
    [conjunctions, selectedConjunctionId],
  );

  const openAlertsCount = useMemo(
    () => alerts.filter((a) => a.status === 'OPEN').length,
    [alerts],
  );

  const newCriticalConjunctions = useMemo(() => {
    if (!criticalBaselineReady) return [];
    return detectNewCriticalConjunctions(acknowledgedCriticalKeys, conjunctions);
  }, [criticalBaselineReady, acknowledgedCriticalKeys, conjunctions]);

  const handleAcknowledgeCriticalBadge = () => {
    if (newCriticalConjunctions.length === 0) return;
    const newest = newCriticalConjunctions[0];
    setAcknowledgedCriticalKeys((prev) => {
      const next = new Set(prev);
      for (const item of newCriticalConjunctions) {
        next.add(getCriticalConjunctionKey(item));
      }
      return next;
    });
    setSelectedConjunctionId(newest.id);
    setSelectedObjectId(newest.primaryId);
    setActiveModule('SCREENING');
  };

  const toggleGlobeCategory = (cat: ObjectCategory) => {
    setVisibleCategories((prev) =>
      prev.includes(cat)
        ? prev.length > 1
          ? prev.filter((c) => c !== cat)
          : prev
        : [...prev, cat],
    );
  };

  if (!user) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div
      data-state="authenticated"
      className="flex h-screen w-full flex-col overflow-hidden bg-[#07090E] text-slate-100"
    >
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-6 border-b border-slate-800 bg-[#090D16] px-4 lg:px-5">
        {/* Zone 1: Brand Wordmark + Mobile Sidebar Toggle */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            aria-label="Toggle module navigation"
            onClick={() => setMobileNavOpen(!mobileNavOpen)}
            className="rounded border border-slate-800 p-1.5 text-slate-300 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('DASHBOARD')}
            className="inline-flex items-center gap-2 font-display text-base font-bold tracking-tight text-white whitespace-nowrap"
          >
            <OrbitalBrandMark className="h-5 w-5 shrink-0" />
            <span>NEURASPACE</span>
          </button>
        </div>

        {/* Zone 2: Concise Top-Level Quick Navigation Links */}
        <nav
          aria-label="Primary workspace navigation"
          className="hidden md:flex items-center gap-6 overflow-x-auto text-xs font-medium"
        >
          {(
            [
              ['DASHBOARD', 'Mission Control'],
              ['GLOBE', '3D Orbital Map'],
              ['SCREENING', 'Screening & Risk'],
              canIngest ? ['INGESTION', 'Data Sync'] : ['ALERTS', 'Alert Centre'],
              ...(isAdmin ? ([['ARCHITECTURE', 'Architecture']] as [NeuraModule, string][]) : []),
            ] as [NeuraModule, string][]
          ).map(([modKey, label]) => {
            const active = activeModule === modKey;
            return (
              <button
                key={modKey}
                type="button"
                onClick={() => setActiveModule(modKey)}
                className={`border-b-2 py-3.5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-cyan-400 text-white font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: New CRITICAL Conjunction Alert Badge + Sign Out */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {newCriticalConjunctions.length > 0 && (
            <button
              type="button"
              data-testid="critical-notification-badge"
              onClick={handleAcknowledgeCriticalBadge}
              aria-label={`${newCriticalConjunctions.length} new CRITICAL risk conjunction${newCriticalConjunctions.length > 1 ? 's' : ''} detected (${newCriticalConjunctions[0].cdmCode}). Click to inspect.`}
              title={`New CRITICAL conjunction: ${newCriticalConjunctions[0].cdmCode} (${newCriticalConjunctions[0].primaryName} vs ${newCriticalConjunctions[0].secondaryName}, Miss ${newCriticalConjunctions[0].missDistanceM.toFixed(0)} m)`}
              className="relative inline-flex items-center gap-1.5 sm:gap-2 rounded-lg border border-red-500/80 bg-red-950/70 px-2 sm:px-2.5 py-1.5 text-xs font-medium text-red-100 shadow-[0_0_18px_rgba(239,68,68,0.4)] transition-colors hover:border-red-400 hover:bg-red-900/80 whitespace-nowrap"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-lg bg-red-500/20 ring-1 ring-red-500/70 animate-pulse"
              />
              <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-90" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
              </span>
              <ShieldAlert className="relative hidden sm:block h-3.5 w-3.5 shrink-0 text-red-400" />
              <span className="relative font-mono text-[11px] font-semibold tracking-wide text-red-100">
                <span className="hidden sm:inline">NEW </span>CRITICAL
              </span>
              <span className="relative inline-flex items-center justify-center rounded bg-red-600 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-white tabular-nums">
                {newCriticalConjunctions.length}
              </span>
            </button>
          )}
          <span className="hidden xl:inline font-mono text-[11px] text-slate-400">
            {user.fullName}
          </span>
          <button
            type="button"
            aria-label="Sign Out"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0D131F] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5 text-slate-400" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Workspace Body: Collapsible Left Navigation + Active Module Stage */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Left Navigation Sidebar */}
        <aside
          className={`${
            mobileNavOpen ? 'absolute inset-y-0 left-0 z-30 flex' : 'hidden'
          } lg:flex shrink-0 flex-col justify-between border-r border-slate-800 bg-[#090D16] transition-all ${
            sidebarCollapsed ? 'w-16' : 'w-56'
          }`}
        >
          <div className="space-y-1 overflow-y-auto p-2.5">
            {NAV_ITEMS.filter((item) => {
              if (!isAdmin && (item.id === 'ARCHITECTURE' || item.id === 'ADMIN')) return false;
              if (!canIngest && item.id === 'INGESTION') return false;
              return true;
            }).map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  onClick={() => {
                    setActiveModule(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && (
                    <span className="flex-1 truncate text-left">{item.label}</span>
                  )}
                  {!sidebarCollapsed && item.id === 'ALERTS' && openAlertsCount > 0 && (
                    <span className="font-mono text-[10px] font-semibold text-rose-400 tabular-nums">
                      {openAlertsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="border-t border-slate-800 p-2.5">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="hidden lg:flex w-full items-center justify-center rounded-lg border border-slate-800 py-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </button>
          </div>
        </aside>

        {/* Main Active Module Viewport */}
        <main className="relative flex-1 overflow-hidden">
          {toastMsg && (
            <div className="pointer-events-auto absolute bottom-4 right-4 z-40 flex items-center gap-3 rounded-lg border border-cyan-500/50 bg-[#0B101B] px-3.5 py-2 font-mono text-xs text-cyan-200 shadow-xl">
              <span>{toastMsg}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setToastMsg(null)}
                className="text-slate-400 hover:text-white"
              >
                ×
              </button>
            </div>
          )}

          {activeModule === 'DASHBOARD' && (
            <div className="h-full overflow-y-auto">
              <MissionControlView
                objects={objects}
                conjunctions={conjunctions}
                screeningRuns={screeningRuns}
                ingestionRuns={ingestionRuns}
                providers={providers}
                alerts={alerts}
                auditLogs={auditLogs}
                dataMode={dataMode}
                serviceHealth={serviceHealth}
                isAdmin={isAdmin}
                canIngest={canIngest}
                canExecuteManeuver={canExecuteManeuver}
                onNavigate={setActiveModule}
                onInspectConjunctionIn3D={(conjId) => {
                  setSelectedConjunctionId(conjId);
                  const c = conjunctions.find((x) => x.id === conjId);
                  if (c) setSelectedObjectId(c.primaryId);
                  selectCameraPreset('CONJUNCTION');
                  setActiveModule('GLOBE');
                }}
                onQuickScreen={handleQuickScreen}
                screeningBusy={screeningBusy}
              />
            </div>
          )}

          {activeModule === 'GLOBE' && (
            <div className="flex h-full flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
              {/* Left Stage: Unobstructed 3D Globe Framed by Dedicated Top & Bottom Bars */}
              <div className="flex shrink-0 flex-col bg-[#050811] lg:flex-1 lg:min-w-0 lg:overflow-hidden">
                {/* Dedicated Top Telemetry, Search & Camera Angle Bar (Never Covers Globe) */}
                <div className="shrink-0 space-y-1.5 border-b border-slate-800 bg-[#090D16] px-4 py-2">
                  <GlobeLiveHud
                    trackedCount={visibleGlobeObjects.length}
                    dataMode={dataMode}
                    selectedObject={selectedObject}
                    selectedConjunction={selectedConjunction}
                    simElapsedRef={simElapsedRef}
                    solarEphemeris={solarEphemeris}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    {/* Compact Object Search */}
                    <div className="relative z-30 w-52 sm:w-60">
                      <div className="relative rounded-md border border-slate-700/90 bg-[#060911]">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          value={globeSearch}
                          onChange={(e) => setGlobeSearch(e.target.value)}
                          placeholder="Search NORAD or name..."
                          className="w-full rounded-md bg-transparent py-1 pl-8 pr-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                        />
                      </div>
                      {globeSearchResults.length > 0 && (
                        <div className="absolute left-0 mt-1 w-64 rounded-lg border border-slate-700 bg-[#090D16] p-1 shadow-xl">
                          {globeSearchResults.map((obj) => (
                            <button
                              key={obj.id}
                              type="button"
                              onClick={() => {
                                setSelectedObjectId(obj.id);
                                setSelectedConjunctionId(null);
                                setFocusNonce((n) => n + 1);
                                setGlobeSearch('');
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] text-slate-200 hover:bg-slate-800"
                            >
                              <span className="truncate">{obj.name}</span>
                              <span className="font-mono text-[10px] text-cyan-400">{obj.noradId}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Separate Camera Angle Bar */}
                    <section
                      aria-label="Camera Angle"
                      className="flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-[#060911] px-2 py-1"
                    >
                      <span className="mr-1 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-cyan-300">
                        <Camera className="h-3 w-3" />
                        <span>Camera Angle</span>
                      </span>
                      {(
                        [
                          ['GLOBAL', 'Global'],
                          ['INDIA', 'India'],
                          ['SOLAR', 'Solar (IST)'],
                          ['LEO', 'LEO'],
                          ['POLAR', 'Polar'],
                          ['EQUATORIAL', 'Equator'],
                          ['CONJUNCTION', 'TCA Pair'],
                        ] as [CameraPreset, string][]
                      ).map(([preset, label]) => {
                        const disabled = preset === 'CONJUNCTION' && !selectedConjunction;
                        const active = cameraPreset === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            disabled={disabled}
                            onClick={() => selectCameraPreset(preset)}
                            className={`rounded px-2 py-0.5 font-mono text-[10px] transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-cyan-500/20 text-cyan-200 font-semibold ring-1 ring-cyan-400/60'
                                : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                            } disabled:opacity-40 disabled:cursor-not-allowed`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </section>
                  </div>
                </div>

                {/* Unobstructed 3D Orbital Canvas */}
                <div className="relative h-[380px] shrink-0 overflow-hidden bg-[#02040a] lg:h-auto lg:flex-1 lg:min-h-[360px]">
                  <OrbitalGlobeCanvas
                    objects={visibleGlobeObjects}
                    conjunctions={conjunctions}
                    selectedObjectId={selectedObjectId}
                    selectedConjunctionId={selectedConjunctionId}
                    timeScale={timeScale}
                    isPaused={isPaused}
                    regimeFilter={regimeFilter}
                    visibleCategories={visibleCategories}
                    showOrbits={showOrbits}
                    showRadarSites={showRadarSites}
                    showLabels={showLabels}
                    showEcliptic={showEcliptic}
                    cameraPreset={cameraPreset}
                    cameraNonce={cameraNonce}
                    focusNonce={focusNonce}
                    simElapsedRef={simElapsedRef}
                    onSelectObject={(oid) => setSelectedObjectId(oid)}
                    onSolarEphemerisUpdate={setSolarEphemeris}
                  />
                </div>

                {/* Dedicated Bottom Control & Orbital Legend Strip (Outside Canvas) */}
                <div className="shrink-0 border-t border-slate-800 bg-[#090D16] px-3 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {!dockCollapsed ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1 border-r border-slate-800 pr-2">
                          <button
                            type="button"
                            aria-label={isPaused ? 'Resume orbital simulation' : 'Pause orbital simulation'}
                            onClick={() => setIsPaused(!isPaused)}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-700 bg-slate-900 text-cyan-400 hover:bg-slate-800"
                          >
                            {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                          </button>
                          {[1, 30, 120].map((spd) => (
                            <button
                              key={spd}
                              type="button"
                              onClick={() => {
                                setIsPaused(false);
                                setTimeScale(spd);
                              }}
                              className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                                !isPaused && timeScale === spd ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:bg-slate-800'
                              }`}
                            >
                              {spd}x
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1 border-r border-slate-800 pr-2">
                          {(['ALL', 'LEO', 'MEO', 'GEO'] as const).map((reg) => (
                            <button
                              key={reg}
                              type="button"
                              onClick={() => setRegimeFilter(reg)}
                              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                regimeFilter === reg ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {reg}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1 border-r border-slate-800 pr-2">
                          {(
                            [
                              ['SATELLITE', 'Sats', 'Toggle active satellites'],
                              ['DEBRIS', 'Debris', 'Toggle tracked debris & fragment cloud'],
                              ['ROCKET_BODY', 'R/B', 'Toggle derelict rocket bodies'],
                            ] as [ObjectCategory, string, string][]
                          ).map(([cat, lbl, tip]) => (
                            <button
                              key={cat}
                              type="button"
                              title={tip}
                              onClick={() => toggleGlobeCategory(cat)}
                              className={`rounded border px-1.5 py-0.5 text-[11px] ${
                                visibleCategories.includes(cat)
                                  ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300'
                                  : 'border-slate-800 text-slate-500'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setShowOrbits(!showOrbits)}
                            className={`rounded border px-1.5 py-0.5 text-[11px] ${
                              showOrbits ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300' : 'border-slate-800 text-slate-400'
                            }`}
                          >
                            Orbits
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowRadarSites(!showRadarSites)}
                            className={`rounded border px-1.5 py-0.5 text-[11px] whitespace-nowrap ${
                              showRadarSites ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300' : 'border-slate-800 text-slate-400'
                            }`}
                          >
                            Radars
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowLabels(!showLabels)}
                            className={`rounded border px-1.5 py-0.5 text-[11px] whitespace-nowrap ${
                              showLabels ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300' : 'border-slate-800 text-slate-400'
                            }`}
                          >
                            Labels
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowEcliptic(!showEcliptic)}
                            title="Toggle 23.44° Ecliptic Sun-Earth Revolution Orbit"
                            className={`rounded border px-1.5 py-0.5 text-[11px] whitespace-nowrap ${
                              showEcliptic ? 'border-amber-500/50 bg-amber-500/10 text-amber-300' : 'border-slate-800 text-slate-400'
                            }`}
                          >
                            Ecliptic
                          </button>
                        </div>
                      </div>
                    ) : (
                      <span className="font-mono text-[10px] text-slate-400">
                        Orbital controls collapsed — press H or click Show Controls
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => setDockCollapsed(!dockCollapsed)}
                      aria-expanded={!dockCollapsed}
                      className="inline-flex items-center gap-1 rounded border border-slate-700/90 bg-[#060911] px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:text-white whitespace-nowrap"
                    >
                      {dockCollapsed ? <ChevronUp className="h-3 w-3 text-cyan-400" /> : <ChevronDown className="h-3 w-3 text-cyan-400" />}
                      <span>{dockCollapsed ? 'Show Controls (H)' : 'Hide Controls (H)'}</span>
                    </button>
                  </div>

                  {!dockCollapsed && (
                    <section
                      aria-label="Orbital Map Legend"
                      className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-800/80 pt-1.5 font-mono text-[10px] text-slate-300 tabular-nums"
                    >
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-2 rounded-sm bg-cyan-400" />
                          <span>Sats {globeSummary.satellites}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-2 rounded-sm bg-rose-500" />
                          <span>Debris {globeSummary.debris}+{AMBIENT_DEBRIS_COUNT}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-2 rounded-sm bg-amber-400" />
                          <span>R/B {globeSummary.rocketBodies}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full border border-rose-400 bg-rose-500/30" />
                          <span>TCA {conjunctions.length} Pairs</span>
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
                        <span className="text-cyan-300">LEO {globeSummary.leo}</span>
                        <span className="text-indigo-300">MEO {globeSummary.meo}</span>
                        <span className="text-amber-300">GEO {globeSummary.geo}</span>
                        <span>Ecliptic 23.4° (IST) · 6 ISRO Radars</span>
                      </div>
                    </section>
                  )}
                </div>
              </div>

              {/* Right Intelligence & Conjunction Triage Sidebar */}
              <aside className="flex w-full shrink-0 flex-col border-t border-slate-800 bg-[#090D16] lg:w-[356px] lg:border-l lg:border-t-0 lg:overflow-hidden">
                {selectedObject && (
                  <div className="border-b border-slate-800 bg-[#0B101B] p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] text-cyan-400">
                        NORAD {selectedObject.noradId} · {selectedObject.regime}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFocusNonce((n) => n + 1)}
                        className="inline-flex items-center gap-1 font-mono text-[10px] text-cyan-300 hover:underline"
                      >
                        <Crosshair className="h-3 w-3" />
                        <span>Focus</span>
                      </button>
                    </div>
                    <div className="font-display text-sm font-semibold text-white">{selectedObject.name}</div>
                    <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums text-slate-300">
                      <div>Alt {selectedObject.altitudeKm.toFixed(0)}km</div>
                      <div>Inc {selectedObject.inclinationDeg.toFixed(1)}°</div>
                      <div>Vel {selectedObject.velocityKmS.toFixed(2)}km/s</div>
                    </div>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Conjunction Queue
                    </h2>
                    <button
                      type="button"
                      disabled={screeningBusy}
                      onClick={handleQuickScreen}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-cyan-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Radar className="h-3 w-3" />
                      <span>{screeningBusy ? 'Running' : 'Screen'}</span>
                    </button>
                  </div>

                  {loadingData && conjunctions.length === 0 ? (
                    <p className="text-xs text-slate-400">Loading orbital telemetry...</p>
                  ) : (
                    <div className="space-y-2">
                      {conjunctions.map((c) => {
                        const active = c.id === selectedConjunctionId;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setSelectedConjunctionId(c.id);
                              setSelectedObjectId(c.primaryId);
                              selectCameraPreset('CONJUNCTION');
                            }}
                            className={`w-full rounded-lg border p-3 text-left transition-colors ${
                              active
                                ? 'border-cyan-500/70 bg-cyan-500/10'
                                : 'border-slate-800 bg-[#0D131F] hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center justify-between font-mono text-[11px]">
                              <span className="text-cyan-300">{c.cdmCode}</span>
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
                                {c.riskLevel === 'CRITICAL' ? '▲ CRITICAL' : c.riskLevel === 'HIGH' ? '◆ HIGH' : `● ${c.riskLevel}`}
                              </span>
                            </div>
                            <div className="mt-1 text-xs font-medium text-slate-100 truncate">
                              {c.primaryName}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              vs. {c.secondaryName}
                            </div>
                            <div className="mt-2 flex items-center justify-between border-t border-slate-800/80 pt-1.5 font-mono text-[10px] tabular-nums text-slate-300">
                              <span>Miss {c.missDistanceM.toFixed(0)}m</span>
                              <span>Vrel {c.relativeVelocityKmS.toFixed(1)}km/s</span>
                              <span>Pc {formatScientificPc(c.collisionProbability)}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {selectedConjunction && (
                  <div className="border-t border-slate-800 bg-[#0B101B] p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                      <span>TCA: {formatIndianStandardTime(selectedConjunction.tcaUtc, false)}</span>
                      <span>T-{selectedConjunction.timeToTcaHours.toFixed(1)}h</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveModule('MANEUVERS')}
                      className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                    >
                      <span>Open Maneuver Analysis</span>
                    </button>
                  </div>
                )}
              </aside>
            </div>
          )}

          {activeModule === 'CATALOG' && (
            <div className="h-full overflow-y-auto">
              <ObjectRegistryView
                objects={objects}
                elementVersions={elementVersions}
                conjunctions={conjunctions}
                authToken={authToken}
                dataMode={dataMode}
                canModifyCatalog={canModifyCatalog}
                onInspectIn3D={(objectId) => {
                  setSelectedObjectId(objectId);
                  setSelectedConjunctionId(null);
                  setFocusNonce((n) => n + 1);
                  setActiveModule('GLOBE');
                }}
                onCatalogUpdated={({ objects: nextObjs, conjunctions: nextConjs }) => {
                  setObjects(nextObjs);
                  setConjunctions(nextConjs);
                }}
              />
            </div>
          )}

          {(activeModule === 'SCREENING' || activeModule === 'MANEUVERS') && (
            <div className="h-full overflow-y-auto">
              <ScreeningManeuverView
                key={activeModule}
                initialTab={activeModule === 'MANEUVERS' ? 'MANEUVERS' : 'SCREENING'}
                user={user}
                authToken={authToken}
                objects={objects}
                conjunctions={conjunctions}
                screeningRuns={screeningRuns}
                mitigations={mitigations}
                selectedConjunctionId={selectedConjunctionId}
                dataMode={dataMode}
                canExecuteManeuver={canExecuteManeuver}
                onSelectConjunction={setSelectedConjunctionId}
                onInspectIn3D={(conjId) => {
                  setSelectedConjunctionId(conjId);
                  const c = conjunctions.find((item) => item.id === conjId);
                  if (c) setSelectedObjectId(c.primaryId);
                  selectCameraPreset('CONJUNCTION');
                  setActiveModule('GLOBE');
                }}
                onScreeningComplete={(payload) => {
                  setConjunctions(payload.conjunctions);
                  setScreeningRuns(payload.screeningRuns);
                  if (Array.isArray(payload.alerts)) {
                    setAlerts(payload.alerts);
                  }
                }}
                onMitigationSuccess={(payload) => {
                  setObjects(payload.objects);
                  setConjunctions(payload.conjunctions);
                  setMitigations(payload.mitigations);
                }}
                onResetDemo={handleResetDemo}
              />
            </div>
          )}

          {((activeModule === 'INGESTION' && canIngest) || activeModule === 'ALERTS') && (
            <div className="h-full overflow-y-auto">
              <IngestionAlertsView
                initialTab={!canIngest || activeModule === 'ALERTS' ? 'ALERTS' : 'INGESTION'}
                canIngest={canIngest}
                authToken={authToken}
                onRefreshAuth={refreshAuthToken}
                providers={providers}
                ingestionRuns={ingestionRuns}
                alerts={alerts}
                conjunctions={conjunctions}
                onIngestionComplete={(payload) => {
                  if (payload.objects.length > 0) setObjects(payload.objects);
                  if (payload.elementVersions.length > 0) setElementVersions(payload.elementVersions);
                  if (payload.providers.length > 0) setProviders(payload.providers);
                  if (payload.ingestionRuns.length > 0) setIngestionRuns(payload.ingestionRuns);
                }}
                onAlertsUpdated={setAlerts}
                onInspectConjunctionIn3D={(conjId) => {
                  setSelectedConjunctionId(conjId);
                  const c = conjunctions.find((item) => item.id === conjId);
                  if (c) setSelectedObjectId(c.primaryId);
                  selectCameraPreset('CONJUNCTION');
                  setActiveModule('GLOBE');
                }}
              />
            </div>
          )}

          {(activeModule === 'REPORTS' || (activeModule === 'ADMIN' && isAdmin)) && (
            <div className="h-full overflow-y-auto">
              <ReportsAdminView
                initialTab={activeModule === 'ADMIN' && isAdmin ? 'ADMIN' : 'REPORTS'}
                user={user}
                authToken={authToken}
                objects={objects}
                conjunctions={conjunctions}
                screeningRuns={screeningRuns}
                mitigations={mitigations}
                reports={reports}
                auditLogs={auditLogs}
                systemConfig={systemConfig}
                users={directoryUsers}
                onReportsUpdated={setReports}
                onConfigUpdated={setSystemConfig}
                onUsersUpdated={setDirectoryUsers}
              />
            </div>
          )}

          {activeModule === 'ARCHITECTURE' && isAdmin && (
            <div className="h-full overflow-y-auto">
              <ArchitectureExplorer authToken={authToken} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
