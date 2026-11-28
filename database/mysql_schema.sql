-- ============================================================================
-- NEURASPACE: Orbital Intelligence, Debris Tracking & Conjunction DBMS
-- Dialect: MySQL 8.0+ (InnoDB, 3NF Normalized 22-Table Relational Schema)
-- ============================================================================

CREATE DATABASE IF NOT EXISTS neuraspace_sda
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE neuraspace_sda;

-- 1. Roles
CREATE TABLE roles (
  id SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_name VARCHAR(64) NOT NULL UNIQUE,
  permissions_json JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 2. Users
CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator_id VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 3. User Roles (M:N Junction)
CREATE TABLE user_roles (
  user_id BIGINT UNSIGNED NOT NULL,
  role_id SMALLINT UNSIGNED NOT NULL,
  assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, role_id),
  CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_ur_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 4. Object Categories Lookup
CREATE TABLE object_categories (
  id TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  description VARCHAR(160) NOT NULL
) ENGINE=InnoDB;

-- 5. Data Providers (CelesTrak, Space-Track, NeuraSpace Synthetic)
CREATE TABLE data_providers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_code VARCHAR(32) NOT NULL UNIQUE,
  provider_name VARCHAR(100) NOT NULL,
  base_url VARCHAR(255) NOT NULL,
  requires_auth BOOLEAN NOT NULL DEFAULT FALSE,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status ENUM('CONNECTED', 'DEGRADED', 'CREDENTIALS_REQUIRED', 'OFFLINE') NOT NULL DEFAULT 'CONNECTED',
  last_sync_utc DATETIME NULL,
  last_error TEXT NULL
) ENGINE=InnoDB;

-- 6. Datasets
CREATE TABLE datasets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  provider_id INT UNSIGNED NOT NULL,
  dataset_name VARCHAR(100) NOT NULL,
  source_format ENUM('GP_JSON', 'TLE', 'OMM_CSV', 'SEED') NOT NULL,
  provenance ENUM('SOURCE', 'DEMO', 'SIMULATED') NOT NULL,
  freshness_ttl_minutes INT NOT NULL DEFAULT 360,
  last_ingested_utc DATETIME NULL,
  CONSTRAINT fk_ds_provider FOREIGN KEY (provider_id) REFERENCES data_providers(id)
) ENGINE=InnoDB;

-- 7. Orbital Objects Catalog
CREATE TABLE orbital_objects (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  norad_id VARCHAR(16) NOT NULL UNIQUE,
  intl_designator VARCHAR(24) NOT NULL,
  object_name VARCHAR(120) NOT NULL,
  category_id TINYINT UNSIGNED NOT NULL,
  orbit_regime ENUM('LEO', 'MEO', 'GEO') NOT NULL,
  operator_name VARCHAR(120) NOT NULL,
  mission_context TEXT NULL,
  rcs_m2 DECIMAL(10,4) NOT NULL CHECK (rcs_m2 > 0),
  mass_kg DECIMAL(10,2) NOT NULL CHECK (mass_kg > 0),
  hard_body_radius_m DECIMAL(8,2) NOT NULL CHECK (hard_body_radius_m > 0),
  propellant_kg DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  maneuverable BOOLEAN NOT NULL DEFAULT FALSE,
  operational_status ENUM('ACTIVE', 'TUMBLING', 'DERELICT', 'MANEUVERING') NOT NULL,
  provenance ENUM('SOURCE', 'DEMO', 'SIMULATED') NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_obj_cat FOREIGN KEY (category_id) REFERENCES object_categories(id),
  INDEX idx_obj_regime_prov (orbit_regime, provenance)
) ENGINE=InnoDB;

-- 8. Versioned Orbital Elements (Historical Preservation — Never Overwrite)
CREATE TABLE orbital_elements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  object_id BIGINT UNSIGNED NOT NULL,
  dataset_id BIGINT UNSIGNED NULL,
  epoch_utc DATETIME NOT NULL,
  altitude_km DECIMAL(10,3) NOT NULL CHECK (altitude_km >= 120),
  semi_major_axis_km DECIMAL(10,3) NOT NULL,
  inclination_deg DECIMAL(8,4) NOT NULL CHECK (inclination_deg BETWEEN 0 AND 180),
  eccentricity DECIMAL(9,7) NOT NULL CHECK (eccentricity >= 0 AND eccentricity < 1),
  raan_deg DECIMAL(8,4) NOT NULL,
  arg_perigee_deg DECIMAL(8,4) NOT NULL,
  mean_anomaly_deg DECIMAL(8,4) NOT NULL,
  mean_motion_rev_day DECIMAL(10,6) NOT NULL,
  bstar_drag DOUBLE NOT NULL DEFAULT 0,
  tle_line1 VARCHAR(80) NULL,
  tle_line2 VARCHAR(80) NULL,
  source_format ENUM('GP_JSON', 'TLE', 'OMM_CSV', 'MANUAL', 'SEED') NOT NULL,
  provenance ENUM('SOURCE', 'DEMO', 'SIMULATED') NOT NULL,
  data_quality ENUM('HIGH', 'NOMINAL', 'DEGRADED') NOT NULL DEFAULT 'NOMINAL',
  retrieved_at_utc DATETIME NOT NULL,
  CONSTRAINT fk_oe_object FOREIGN KEY (object_id) REFERENCES orbital_objects(id) ON DELETE CASCADE,
  CONSTRAINT fk_oe_dataset FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE SET NULL,
  INDEX idx_oe_obj_epoch (object_id, epoch_utc DESC)
) ENGINE=InnoDB;

-- 9. Ingestion Runs
CREATE TABLE ingestion_runs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_code VARCHAR(40) NOT NULL UNIQUE,
  provider_id INT UNSIGNED NOT NULL,
  group_name VARCHAR(64) NOT NULL,
  source_format ENUM('GP_JSON', 'TLE', 'OMM_CSV') NOT NULL,
  started_at_utc DATETIME NOT NULL,
  completed_at_utc DATETIME NULL,
  status ENUM('RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED') NOT NULL,
  records_fetched INT NOT NULL DEFAULT 0,
  objects_created INT NOT NULL DEFAULT 0,
  objects_updated INT NOT NULL DEFAULT 0,
  duplicates_skipped INT NOT NULL DEFAULT 0,
  validation_errors INT NOT NULL DEFAULT 0,
  error_summary TEXT NULL,
  triggered_by VARCHAR(120) NOT NULL,
  CONSTRAINT fk_ir_provider FOREIGN KEY (provider_id) REFERENCES data_providers(id),
  INDEX idx_ir_started (started_at_utc DESC)
) ENGINE=InnoDB;

-- 10. Ingestion Records (Line-Level Provenance & Validation Audit)
CREATE TABLE ingestion_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ingestion_run_id BIGINT UNSIGNED NOT NULL,
  norad_id VARCHAR(16) NULL,
  processing_status ENUM('CREATED', 'UPDATED', 'DUPLICATE_SKIPPED', 'VALIDATION_ERROR') NOT NULL,
  detail_message VARCHAR(255) NOT NULL,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_irec_run FOREIGN KEY (ingestion_run_id) REFERENCES ingestion_runs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 11. Propagated Position Samples
CREATE TABLE position_samples (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  object_id BIGINT UNSIGNED NOT NULL,
  element_version_id BIGINT UNSIGNED NOT NULL,
  sample_utc DATETIME NOT NULL,
  eci_x_km DOUBLE NOT NULL,
  eci_y_km DOUBLE NOT NULL,
  eci_z_km DOUBLE NOT NULL,
  vel_x_kms DOUBLE NOT NULL,
  vel_y_kms DOUBLE NOT NULL,
  vel_z_kms DOUBLE NOT NULL,
  latitude_deg DECIMAL(8,4) NOT NULL,
  longitude_deg DECIMAL(8,4) NOT NULL,
  altitude_km DECIMAL(10,3) NOT NULL,
  provenance ENUM('PROPAGATED') NOT NULL DEFAULT 'PROPAGATED',
  CONSTRAINT fk_ps_obj FOREIGN KEY (object_id) REFERENCES orbital_objects(id) ON DELETE CASCADE,
  CONSTRAINT fk_ps_el FOREIGN KEY (element_version_id) REFERENCES orbital_elements(id) ON DELETE CASCADE,
  INDEX idx_ps_obj_time (object_id, sample_utc)
) ENGINE=InnoDB;

-- 12. Screening Runs
CREATE TABLE screening_runs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_code VARCHAR(40) NOT NULL UNIQUE,
  started_at_utc DATETIME NOT NULL,
  completed_at_utc DATETIME NULL,
  status ENUM('RUNNING', 'COMPLETED', 'FAILED') NOT NULL,
  objects_evaluated INT NOT NULL DEFAULT 0,
  candidates_found INT NOT NULL DEFAULT 0,
  failures_count INT NOT NULL DEFAULT 0,
  engine_version VARCHAR(64) NOT NULL,
  triggered_by VARCHAR(120) NOT NULL,
  provenance ENUM('COMPUTED') NOT NULL DEFAULT 'COMPUTED'
) ENGINE=InnoDB;

-- 13. Screening Parameters (1:1 per Screening Run)
CREATE TABLE screening_parameters (
  screening_run_id BIGINT UNSIGNED PRIMARY KEY,
  window_start_utc DATETIME NOT NULL,
  window_end_utc DATETIME NOT NULL,
  step_seconds INT NOT NULL,
  threshold_km DECIMAL(8,3) NOT NULL,
  categories_csv VARCHAR(100) NOT NULL,
  data_mode ENUM('DEMO', 'SOURCE', 'MIXED') NOT NULL,
  CONSTRAINT fk_sp_run FOREIGN KEY (screening_run_id) REFERENCES screening_runs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 14. Conjunction Candidates
CREATE TABLE conjunction_candidates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cdm_code VARCHAR(40) NOT NULL UNIQUE,
  screening_run_id BIGINT UNSIGNED NOT NULL,
  primary_object_id BIGINT UNSIGNED NOT NULL,
  secondary_object_id BIGINT UNSIGNED NOT NULL,
  tca_utc DATETIME NOT NULL,
  miss_distance_m DECIMAL(12,2) NOT NULL CHECK (miss_distance_m >= 0),
  relative_velocity_kms DECIMAL(8,3) NOT NULL,
  rel_pos_x_km DOUBLE NOT NULL,
  rel_pos_y_km DOUBLE NOT NULL,
  rel_pos_z_km DOUBLE NOT NULL,
  screening_score DECIMAL(5,2) NOT NULL,
  covariance_available BOOLEAN NOT NULL DEFAULT FALSE,
  collision_probability DOUBLE NULL,
  risk_level ENUM('CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'INFORMATIONAL') NOT NULL,
  primary_epoch_utc DATETIME NOT NULL,
  secondary_epoch_utc DATETIME NOT NULL,
  algorithm_version VARCHAR(64) NOT NULL,
  provenance ENUM('DEMO', 'COMPUTED', 'SOURCE') NOT NULL,
  is_mitigated BOOLEAN NOT NULL DEFAULT FALSE,
  computed_at_utc DATETIME NOT NULL,
  CONSTRAINT fk_cc_run FOREIGN KEY (screening_run_id) REFERENCES screening_runs(id) ON DELETE CASCADE,
  CONSTRAINT fk_cc_prim FOREIGN KEY (primary_object_id) REFERENCES orbital_objects(id),
  CONSTRAINT fk_cc_sec FOREIGN KEY (secondary_object_id) REFERENCES orbital_objects(id),
  CONSTRAINT chk_cc_distinct CHECK (primary_object_id <> secondary_object_id),
  INDEX idx_cc_risk_tca (risk_level, tca_utc)
) ENGINE=InnoDB;

-- 15. Screening Failures
CREATE TABLE screening_failures (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  screening_run_id BIGINT UNSIGNED NOT NULL,
  object_pair VARCHAR(64) NOT NULL,
  failure_reason VARCHAR(255) NOT NULL,
  occurred_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sf_run FOREIGN KEY (screening_run_id) REFERENCES screening_runs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 16. Maneuver Scenarios (Simulated Hypothetical Burns)
CREATE TABLE maneuver_scenarios (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  conjunction_id BIGINT UNSIGNED NOT NULL,
  target_object_id BIGINT UNSIGNED NOT NULL,
  burn_direction ENUM('PROGRADE', 'RETROGRADE', 'RADIAL_OUT', 'CROSS_TRACK') NOT NULL,
  delta_v_mps DECIMAL(8,3) NOT NULL CHECK (delta_v_mps > 0),
  lead_time_hours DECIMAL(6,2) NOT NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT TRUE,
  provenance ENUM('SIMULATED') NOT NULL DEFAULT 'SIMULATED',
  created_by VARCHAR(120) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ms_conj FOREIGN KEY (conjunction_id) REFERENCES conjunction_candidates(id) ON DELETE CASCADE,
  CONSTRAINT fk_ms_obj FOREIGN KEY (target_object_id) REFERENCES orbital_objects(id)
) ENGINE=InnoDB;

-- 17. Maneuver Results
CREATE TABLE maneuver_results (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scenario_id BIGINT UNSIGNED NOT NULL UNIQUE,
  previous_miss_m DECIMAL(12,2) NOT NULL,
  projected_miss_m DECIMAL(12,2) NOT NULL,
  previous_rel_vel_kms DECIMAL(8,3) NOT NULL,
  projected_rel_vel_kms DECIMAL(8,3) NOT NULL,
  delta_altitude_km DECIMAL(8,3) NOT NULL,
  fuel_consumed_kg DECIMAL(8,3) NOT NULL,
  previous_pc DOUBLE NULL,
  projected_pc DOUBLE NULL,
  new_risk_level ENUM('CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'INFORMATIONAL') NOT NULL,
  evaluated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mr_scen FOREIGN KEY (scenario_id) REFERENCES maneuver_scenarios(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 18. Alerts
CREATE TABLE alerts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  conjunction_id BIGINT UNSIGNED NOT NULL,
  screening_run_id BIGINT UNSIGNED NOT NULL,
  severity ENUM('CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'INFORMATIONAL') NOT NULL,
  message VARCHAR(255) NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  status ENUM('OPEN', 'ACKNOWLEDGED', 'RESOLVED') NOT NULL DEFAULT 'OPEN',
  created_at_utc DATETIME NOT NULL,
  CONSTRAINT fk_al_conj FOREIGN KEY (conjunction_id) REFERENCES conjunction_candidates(id) ON DELETE CASCADE,
  CONSTRAINT fk_al_run FOREIGN KEY (screening_run_id) REFERENCES screening_runs(id) ON DELETE CASCADE,
  INDEX idx_alerts_status (status, severity)
) ENGINE=InnoDB;

-- 19. Alert Acknowledgements
CREATE TABLE alert_acknowledgements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_id BIGINT UNSIGNED NOT NULL,
  acknowledged_by VARCHAR(120) NOT NULL,
  action_taken ENUM('ACKNOWLEDGED', 'RESOLVED') NOT NULL,
  note VARCHAR(255) NULL,
  acted_at_utc DATETIME NOT NULL,
  CONSTRAINT fk_aa_alert FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 20. Reports
CREATE TABLE reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  report_code VARCHAR(40) NOT NULL UNIQUE,
  report_type ENUM('SCREENING_SUMMARY', 'OBJECT_DOSSIER', 'MANEUVER_BRIEF') NOT NULL,
  format ENUM('CSV', 'PDF', 'MARKDOWN', 'JSON') NOT NULL,
  generated_by VARCHAR(120) NOT NULL,
  generated_at_utc DATETIME NOT NULL,
  record_count INT NOT NULL
) ENGINE=InnoDB;

-- 21. Audit Logs
CREATE TABLE audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  timestamp_utc DATETIME NOT NULL,
  actor VARCHAR(120) NOT NULL,
  actor_role VARCHAR(64) NOT NULL,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  details TEXT NOT NULL,
  INDEX idx_audit_ts (timestamp_utc DESC)
) ENGINE=InnoDB;

-- 22. System Configuration
CREATE TABLE system_configuration (
  config_key VARCHAR(64) PRIMARY KEY,
  config_value VARCHAR(255) NOT NULL,
  updated_by VARCHAR(120) NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Analytical View: Latest Orbital Element Version + Object Telemetry
CREATE OR REPLACE VIEW v_latest_orbital_catalog AS
SELECT
  o.norad_id,
  o.object_name,
  c.code AS category,
  o.orbit_regime,
  o.provenance,
  e.altitude_km,
  e.inclination_deg,
  e.eccentricity,
  e.epoch_utc,
  e.source_format
FROM orbital_objects o
INNER JOIN object_categories c ON o.category_id = c.id
INNER JOIN orbital_elements e ON e.id = (
  SELECT e2.id FROM orbital_elements e2
  WHERE e2.object_id = o.id
  ORDER BY e2.epoch_utc DESC, e2.id DESC
  LIMIT 1
);
