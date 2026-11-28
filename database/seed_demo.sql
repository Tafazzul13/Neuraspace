-- ============================================================================
-- NEURASPACE SEED DATASET (Clearly labelled DEMO provenance)
-- ============================================================================
USE neuraspace_sda;

INSERT IGNORE INTO roles (id, role_name, permissions_json) VALUES
(1, 'Flight Dynamics Engineer', '["read:all","write:screening","write:maneuver","write:ingestion"]'),
(2, 'Conjunction Analyst', '["read:all","write:screening","write:alerts"]'),
(3, 'Mission Commander', '["read:all","write:screening","write:maneuver","write:alerts","write:admin"]'),
(4, 'System Administrator', '["read:all","write:all","admin:users","admin:providers"]');

INSERT IGNORE INTO object_categories (id, code, description) VALUES
(1, 'SATELLITE', 'Active or operational Earth-orbiting spacecraft'),
(2, 'DEBRIS', 'Fragmentation debris, ASAT remnants, or mission-related shards'),
(3, 'ROCKET_BODY', 'Spent upper stages and derelict launch vehicle adapters');

INSERT IGNORE INTO data_providers (id, provider_code, provider_name, base_url, requires_auth, is_enabled, status) VALUES
(1, 'CELESTRAK', 'CelesTrak GP (NORAD / OMM)', 'https://celestrak.org/NORAD/elements/gp.php', FALSE, TRUE, 'CONNECTED'),
(2, 'SPACETRACK', 'Space-Track.org (18 SDS)', 'https://www.space-track.org/basicspacedata/query', TRUE, FALSE, 'CREDENTIALS_REQUIRED'),
(3, 'NEURASPACE_DEMO', 'NeuraSpace Synthetic Seed', 'local://seed/demo', FALSE, TRUE, 'CONNECTED');

INSERT IGNORE INTO system_configuration (config_key, config_value, updated_by) VALUES
('scheduler_enabled', 'false', 'System Boot'),
('sync_interval_minutes', '360', 'System Boot'),
('active_celestrak_group', 'stations', 'System Boot'),
('default_threshold_km', '25', 'System Boot'),
('default_step_seconds', '120', 'System Boot'),
('critical_distance_m', '200', 'System Boot');
