# NEURASPACE — System & Software Architecture

## 1. High-Level Topology

```
+-----------------------------------------------------------------------+
|                    React 19 + TypeScript + Three.js                   |
|  Mission Control | 3D Globe | Object Registry | Screening | Maneuver  |
|  Ingestion | Alerts | Reports | MySQL & Java Explorer | Admin         |
+-----------------------------------+-----------------------------------+
                                    | REST JSON + Bearer JWT + SSE
                                    v
+-----------------------------------------------------------------------+
|                    Node.js 22 + Express Orchestrator                  |
|  server.ts | server/auth.ts | server/ingestionService.ts              |
|  server/orbitalStore.ts | server/sqlRunner.ts | SSE Event Bus         |
+---------+-------------------------+-------------------------+---------+
          |                         |                         |
          v                         v                         v
+-------------------+   +-----------------------+   +-------------------+
| MySQL 8.0 / Store |   | Java 21 + Spring Boot |   | External Sources  |
| 22-Table 3NF DDL  |   | Orekit 12.1.2 Compute |   | CelesTrak GP JSON |
| orbital_db.json   |   | /api/java/* (8081)    |   | Space-Track (opt) |
+-------------------+   +-----------------------+   +-------------------+
```

---

## 2. Responsibility Boundaries

### A. Frontend (`src/`)
- **`src/App.tsx`**: Collapsible Left Mission-Control Navigation, 3-zone Top System Bar, SSE toast listener, and active module routing across all 10 application sections.
- **`src/three/OrbitalGlobeCanvas.tsx` & `src/three/proceduralTextures.ts`**: WebGL 3D Earth with procedural albedo, bathymetry specular mask, city night lights, rotating cloud layer, Fresnel atmosphere, 5 LeoLabs-style S-band radar cones, J2-propagated satellite/debris/rocket-body markers, computed orbital trajectories, and conjunction encounter highlighting.
- **`src/lib/orbitalMath.ts` & `src/lib/criticalAlerts.ts`**: Pure TypeScript orbital propagation (`propagateEciState`, `eciToGeodetic`), time-window screening (`runTimeWindowScreening`), heuristic screening score vs. Foster 2D $P_c$, TLE / OMM CSV / GP JSON parsers, Tsiolkovsky maneuver evaluator, and new `CRITICAL` conjunction alert detection.
- **UI Modules (`src/components/`)**:
  - `LoginScreen.tsx` (animated Three.js galaxy backdrop + role quick-fill)
  - `MissionControlView.tsx` (Module A: KPIs, Data Mode switcher `DEMO`/`SOURCE`/`MIXED`, Kessler shell chart, provider health)
  - `ObjectRegistryView.tsx` (Modules C & D: 12-column searchable/sortable catalog + Object Intelligence Profile drawer with SVG ground track & historical element versions)
  - `ScreeningManeuverView.tsx` (Modules E & F: time-window screening job builder, calculation context modal, Maneuver Lab marked `SIMULATED` with before/after separation chart)
  - `IngestionAlertsView.tsx` (Modules G & H: CelesTrak fetch, Space-Track credential status flow, TLE/OMM importer, ingestion logs, Alert Centre)
  - `ReportsAdminView.tsx` (Modules I & J: CSV/Markdown/Print-PDF reports with provenance, `/api/health` diagnostics, threshold & scheduler config, RBAC user management, audit logs)
  - `ArchitectureExplorer.tsx` (Interactive 22-table SQL console + Java source browser & polymorphism inspector)

### B. Node.js Orchestration Backend (`server/` + `server.ts`)
- **Authentication & RBAC (`server/auth.ts`)**: `scryptSync` per-user salted password hashing (`timingSafeEqual`), HMAC-SHA256 JWT tokens, and route-level `requireAuth` + `requireRole` middleware.
- **Ingestion Service (`server/ingestionService.ts`)**: Live CelesTrak GP JSON client (`fetchCelesTrakGroup`), credential-guarded Space-Track client (`fetchSpaceTrackGp`, never exposes secrets to frontend), `BUILTIN_HISTORICAL_TLE_SAMPLE`, and `parseSubmittedOrbitalPayload`.
- **Persistence & Event Bus (`server/orbitalStore.ts`)**: Maintains `schemaVersion: 2` persisted store (`data/orbital_db.json`), preserves historical `orbital_elements` versions, logs `ingestion_runs` and `ingestion_records`, executes background screening & simulated maneuvers, and broadcasts real-time SSE events (`INGESTION`, `SCREENING`, `MANEUVER`, `ALERT`, `ADMIN`).
- **Relational SQL Engine (`server/sqlRunner.ts`)**: Executes `SHOW TABLES`, `DESCRIBE <table>`, and `SELECT ... FROM ... INNER JOIN ... WHERE ... ORDER BY ... LIMIT ...` across all 22 tables modeled in `/database/mysql_schema.sql`.

### C. OOPS-Java 21 + Spring Boot + Orekit (`java/`)
- **Domain Hierarchy (`com.neuraspace.domain`)**:
  - `OrbitalObject` (abstract base class with encapsulated NORAD telemetry and orbital period/velocity invariants)
  - `Satellite` (extends `OrbitalObject`, models maneuverability & Tsiolkovsky propellant reserve)
  - `DebrisObject` (extends `OrbitalObject`, models uncontrolled tumbling RCS and fragmentation risk weight)
  - `OrbitalElements`, `OrbitalState` (Java 21 `record`), `PositionVector`, `VelocityVector`, `ConjunctionCandidate`, `ScreeningResult`, `Maneuver`
- **Services (`com.neuraspace.service`)**:
  - `OrbitPropagator` (interface) -> `OrekitKeplerPropagator` (`@Service`, J2 secular propagation + GMST geodetic conversion)
  - `ScreeningEngine` (`@Service`, constructor-injected `OrbitPropagator`, detects local separation minima over configurable time windows)
  - `ManeuverEvaluator` (`@Service`, applies delta-V impulse, re-propagates, and evaluates before/after miss distance)
- **REST API (`com.neuraspace.api.OrbitalComputeController`)**: Exposes `/api/java/health`, `/propagate`, `/screen`, and `/maneuver`.

---

## 3. Data Integrity & Provenance Rules
Every tracked object, orbital element version, screening run, candidate, maneuver, and report explicitly tags its provenance:
- **`SOURCE`**: Imported from an external catalog (CelesTrak GP JSON, Space-Track, or authentic TLE/OMM snapshot).
- **`DEMO`**: Seeded synthetic demonstration records for academic walkthroughs.
- **`SIMULATED`**: Generated for hypothetical collision-avoidance maneuver scenarios.
- **`COMPUTED`**: Derived metrics (TCA, miss distance, relative velocity, heuristic screening score).
- **`PROPAGATED`**: ECI / Geodetic state computed at a specific UTC timestamp.

Heuristic screening scores (0–100) are clearly distinguished from statistically validated Foster 2D collision probabilities ($P_c$, marked unavailable `null` when covariance matrices are absent).

---

## 4. API Reference Summary

| Method & Path | Auth / Role | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Node.js, 22-table DB, Java microservice, & provider status |
| `GET /api/events` | Public | Server-Sent Events (SSE) stream |
| `POST /api/auth/login` | Public | Verify `scrypt` hash & issue JWT |
| `POST /api/auth/register` | Public | Create operator account |
| `GET /api/overview` | Optional JWT | Full telemetry snapshot (admin user list gated by role) |
| `GET /api/objects/:id/propagate` | Public | Compute ECI/Geodetic state + trajectory samples at UTC timestamp |
| `POST /api/objects` | Authenticated | Register tracked orbital object + screen initial pairs |
| `DELETE /api/objects/:id` | Engineer / Admin | Remove tracked object |
| `POST /api/ingestion/celestrak` | Engineer / Analyst / Admin | Fetch live CelesTrak GP JSON & persist element versions |
| `POST /api/ingestion/spacetrack` | Engineer / Admin | Credential-guarded Space-Track query (returns `428` if unconfigured) |
| `POST /api/ingestion/import` | Engineer / Analyst / Admin | Parse & ingest TLE, GP JSON, or OMM CSV payloads |
| `POST /api/screening/run` | Authenticated | Execute time-window proximity screening job |
| `POST /api/maneuvers/simulate` | Engineer / Commander / Admin | Run hypothetical avoidance maneuver (`SIMULATED`) |
| `PATCH /api/alerts/:id` | Authenticated | Read / Acknowledge / Resolve alert |
| `POST /api/reports/log` | Authenticated | Record report export in audit history |
| `PATCH /api/admin/config` | Commander / Admin | Update thresholds & background scheduler config |
| `PATCH /api/admin/users/:id/role` | Admin | Assign operator role |
| `GET /api/db/schema` & `POST /api/db/query` | Public | Inspect DDL & execute read-only SQL queries across 22 tables |
| `GET /api/oops-java` | Public | Retrieve Java 21 / Spring Boot / Orekit source files |
