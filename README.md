# NEURASPACE — Orbital Intelligence & Monitoring System

**Space Debris Tracking, Collision Risk Screening & Mitigation Management Platform**

NeuraSpace is an academic and engineering Space Situational Awareness (SSA) platform demonstrating three core computer science disciplines working together end-to-end:

1. **Node.js + React.js + Three.js**: Express orchestration API, `scrypt` + HMAC-SHA256 JWT authentication & RBAC, CelesTrak GP JSON / TLE / OMM CSV orbital data ingestion, Server-Sent Events (`/api/events`), background scheduler, 10 interactive React modules, and an interactive Three.js 3D orbital globe.
2. **OOPS-Java (Java 21 + Spring Boot 3.3.4 + Orekit 12.1.2)**: Complete object-oriented astrodynamics computation microservice (`OrbitalObject` -> `Satellite` / `DebrisObject`, `OrbitPropagator` -> `OrekitKeplerPropagator`, `ScreeningEngine`, `ManeuverEvaluator`) with JUnit 5 tests.
3. **DBMS-MySQL 8.0**: 22-table 3NF normalized relational schema (`/database/mysql_schema.sql`), historical `orbital_elements` versioning (never silently overwritten), strict data provenance (`SOURCE`, `DEMO`, `SIMULATED`, `COMPUTED`, `PROPAGATED`), seed SQL (`/database/seed_demo.sql`), and a built-in interactive SQL console.

---

## Quick Start (Node.js Workspace / Windows 11 & 10)

### 1. Prerequisites on Windows 11 / 10
- **Node.js 22 LTS** (`node -v`)
- **Java 21 LTS** (`java -version`) & **Apache Maven 3.9+** (`mvn -version`) — for running the standalone Spring Boot + Orekit microservice
- **MySQL 8.0+** (`mysql --version`) — for running the full 22-table MySQL database server

### 2. Environment Configuration
Copy `.env.example` to `.env` and customize values if needed:
```powershell
copy .env.example .env
```
Key variables:
- `NEURASPACE_MODE=DEMO` (`DEMO` works standalone without external MySQL/Java; set `LIVE` when MySQL 8.0 and Spring Boot + Orekit are running)
- `PORT=3000`
- `JWT_SECRET` (HMAC-SHA256 signing secret — required in `LIVE`/production)
- `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE=neuraspace_sda`, `MYSQL_USER`, `MYSQL_PASSWORD` (required in `LIVE` mode)
- `JAVA_COMPUTE_URL=http://localhost:8081` & `JAVA_SERVER_PORT=8081` (required in `LIVE` mode)
- `CELESTRAK_BASE_URL=https://celestrak.org/NORAD/elements/gp.php`
- `SPACETRACK_IDENTITY`, `SPACETRACK_PASSWORD` (optional external credentials — kept strictly server-side)

### 3. Run the Node.js + React + Three.js Application
```powershell
npm install
npm run dev
```
Open **http://localhost:3000** in your browser.

### 4. Setup & Seed MySQL 8.0 Database (Optional External RDBMS)
```powershell
mysql -u root -p < database\mysql_schema.sql
mysql -u root -p < database\seed_demo.sql
```
> **Note**: Inside the Node.js runtime, NeuraSpace automatically maintains `data/orbital_db.json` (`schemaVersion: 2`) and mirrors all **22 relational tables** into the built-in SQL Query Console (`/api/db/query`) so all DBMS demos, joins, and DDL inspection run immediately without extra infrastructure.

### 5. Run the Java 21 + Spring Boot + Orekit Microservice (Optional External Compute)
```powershell
cd java
mvn test
mvn spring-boot:run
```
This launches the Java service on **http://localhost:8081** exposing:
- `GET /api/java/health`
- `POST /api/java/propagate`
- `POST /api/java/screen`
- `POST /api/java/maneuver`

Set `JAVA_COMPUTE_URL=http://localhost:8081` in `.env` so `/api/health` reports live connectivity to Spring Boot + Orekit.

---

## Demo Operator Accounts (RBAC)

| Role | Email | Access Key | Permissions |
| :--- | :--- | :--- | :--- |
| **Flight Dynamics Engineer** | `operator@neuraspace.io` | `neuraspace2026` | Catalog CRUD, CelesTrak/TLE sync, Screening, Maneuver Lab |
| **Conjunction Analyst** | `analyst@neuraspace.io` | `analyst2026` | Triage, Screening runs, Alerts, Reports |
| **Mission Commander** | `commander@neuraspace.io` | `commander2026` | Screening, Maneuver approval, System config |
| **System Administrator** | `admin@neuraspace.io` | `admin2026` | Full RBAC user management, Scheduler & Threshold config |

---

## Verification & Automated Tests
```powershell
# TypeScript / Math / 22-Table SQL Runner Unit Tests
npx --yes tsx --test src/lib/orbitalMath.test.ts server/sqlRunner.test.ts

# TypeScript Check & Production Build
npm run lint
npm run build

# Java 21 + Orekit JUnit 5 Tests (when JDK 21 & Maven are installed)
cd java && mvn test
```

---

## Health Checks & API Surface
- `GET /api/health` — Unified status for Node.js, database (22 tables), Java compute service, and external data providers.
- `GET /api/events` — Real-time Server-Sent Events stream for ingestion, screening, maneuver, and alert updates.
- `POST /api/auth/login` & `POST /api/auth/register` — `scrypt` password verification and JWT issuance.
- `POST /api/ingestion/celestrak` & `POST /api/ingestion/import` — Live CelesTrak GP JSON fetch and TLE/OMM CSV/GP JSON importer with duplicate-epoch skipping & element history preservation.
- `POST /api/screening/run` — Configurable time-window proximity screening engine.
- `POST /api/maneuvers/simulate` — Hypothetical avoidance burn simulation (always flagged `SIMULATED`).
- `POST /api/db/query` — Safe read-only SQL executor across all 22 tables.
