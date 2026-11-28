# NEURASPACE — MySQL 8.0 Database Design & ER Diagram

NeuraSpace implements a **3NF normalized 22-table MySQL 8.0 schema** (`/database/mysql_schema.sql`) with strict foreign-key referential integrity, unique constraints, check constraints, composite indexes for time-series and screening lookups, and historical `orbital_elements` versioning.

## Entity Relationship Diagram (Mermaid)

```mermaid
erDiagram
    roles ||--o{ user_roles : grants
    users ||--o{ user_roles : assigned
    users ||--o{ screening_runs : triggers
    users ||--o{ maneuver_scenarios : simulates
    users ||--o{ alert_acknowledgements : performs
    users ||--o{ reports : generates
    users ||--o{ audit_logs : creates
    users ||--o{ system_configuration : updates

    object_categories ||--o{ orbital_objects : classifies
    data_providers ||--o{ datasets : supplies
    data_providers ||--o{ ingestion_runs : executes
    datasets ||--o{ orbital_elements : sources

    ingestion_runs ||--o{ ingestion_records : logs

    orbital_objects ||--o{ orbital_elements : versions
    orbital_objects ||--o{ position_samples : propagates
    orbital_objects ||--o{ conjunction_candidates : primary_or_secondary
    orbital_objects ||--o{ maneuver_scenarios : maneuvers

    screening_runs ||--|| screening_parameters : configured_by
    screening_runs ||--o{ conjunction_candidates : discovers
    screening_runs ||--o{ screening_failures : records
    screening_runs ||--o{ alerts : triggers
    screening_runs ||--o{ reports : summarizes

    conjunction_candidates ||--o{ maneuver_scenarios : mitigates
    conjunction_candidates ||--o{ alerts : raises

    maneuver_scenarios ||--|| maneuver_results : evaluates
    alerts ||--o{ alert_acknowledgements : tracked_by
```

---

## Normalized 22-Table Inventory

| # | Table | Domain | Key Integrity & Indexing Features |
| :-: | :--- | :--- | :--- |
| 1 | `roles` | Security & RBAC | Unique `role_name`, JSON permission matrix |
| 2 | `users` | Security & RBAC | Unique `operator_id` & `email`, `scrypt` salted `password_hash` |
| 3 | `user_roles` | Security & RBAC | Composite PK `(user_id, role_id)`, FK cascade/restrict |
| 4 | `object_categories` | Catalog Lookup | Unique `code` (`SATELLITE`, `DEBRIS`, `ROCKET_BODY`) |
| 5 | `data_providers` | Data Lineage | Unique `provider_code`, connectivity `status` enum |
| 6 | `datasets` | Data Lineage | `source_format`, `provenance` (`SOURCE`/`DEMO`), `freshness_ttl_minutes` |
| 7 | `orbital_objects` | Core Catalog | Unique `norad_id`, CHECK constraints (`rcs_m2 > 0`, `mass_kg > 0`), `idx_obj_regime_prov` |
| 8 | `orbital_elements` | Historical TLE/OMM | Append-only versioned elements, `idx_oe_obj_epoch(object_id, epoch_utc DESC)` |
| 9 | `ingestion_runs` | Ingestion Pipeline | Tracks fetched, created, updated, duplicate-skipped, failed counts |
| 10 | `ingestion_records` | Ingestion Pipeline | Line-level outcome (`CREATED`/`UPDATED`/`DUPLICATE_SKIPPED`/`FAILED`) |
| 11 | `position_samples` | Propagation Cache | ECI `(x,y,z)`, velocity `(vx,vy,vz)`, geodetic `(lat,lon,alt)` with `idx_ps_obj_ts` |
| 12 | `screening_runs` | Screening Engine | Window start/end, algorithm version, `provenance` (`COMPUTED`), FK to `users` |
| 13 | `screening_parameters` | Screening Engine | 1:1 with `screening_runs`: step size, threshold km, categories JSON |
| 14 | `conjunction_candidates` | Screening Results | Unique `cdm_code`, primary/secondary FKs, TCA, miss distance, `screening_score` vs nullable `collision_probability` |
| 15 | `screening_failures` | Error Tracking | Records propagation/element failures per `screening_run` |
| 16 | `maneuver_scenarios` | Mitigation Lab | Always `is_simulated = TRUE`, burn direction, delta-V, lead time |
| 17 | `maneuver_results` | Mitigation Lab | Before/after miss distance, delta-altitude, propellant consumed |
| 18 | `alerts` | Alert Centre | Severity, read/open/acknowledged/resolved status, FKs to run & candidate |
| 19 | `alert_acknowledgements` | Alert Centre | Operator acknowledgement & resolution notes timeline |
| 20 | `reports` | Reporting | Report type (`SCREENING_SUMMARY`, `CONJUNCTION_BRIEF`, `INGESTION_AUDIT`), format, `provenance_summary` |
| 21 | `audit_logs` | Compliance | Immutable actor, role, action, entity, timestamp trail |
| 22 | `system_configuration` | Governance | Key-value runtime thresholds and background scheduler settings |

Plus view `v_latest_orbital_catalog` joining `orbital_objects`, `object_categories`, and the latest `orbital_elements` version per object.

---

## Sample Viva SQL Queries
You can run these directly inside the **MySQL & Java** module in the UI:
1. `SHOW TABLES;`
2. `DESCRIBE orbital_elements;`
3. `SELECT o.norad_id, o.object_name, o.provenance, c.code AS category, e.epoch_utc, e.altitude_km FROM orbital_objects o INNER JOIN object_categories c ON o.category_id = c.id INNER JOIN orbital_elements e ON o.id = e.object_id ORDER BY e.epoch_utc DESC LIMIT 15;`
4. `SELECT c.cdm_code, c.risk_level, c.miss_distance_m, c.screening_score, c.collision_probability, r.algorithm_version FROM conjunction_candidates c INNER JOIN screening_runs r ON c.screening_run_id = r.id ORDER BY c.miss_distance_m ASC;`
