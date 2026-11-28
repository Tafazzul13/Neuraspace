import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLiveInfraSummary,
  getOperatingMode,
  isJavaComputeConfigured,
  isMySqlConfigured,
} from './runtimeMode';

test('getOperatingMode defaults safely to DEMO and switches cleanly to LIVE', () => {
  assert.equal(getOperatingMode({}), 'DEMO');
  assert.equal(getOperatingMode({ NEURASPACE_MODE: 'demo' }), 'DEMO');
  assert.equal(getOperatingMode({ NEURASPACE_MODE: 'LIVE' }), 'LIVE');
  assert.equal(getOperatingMode({ NEURASPACE_MODE: 'live' }), 'LIVE');
});

test('isMySqlConfigured requires MYSQL_HOST, MYSQL_USER, and MYSQL_DATABASE', () => {
  assert.equal(isMySqlConfigured({}), false);
  assert.equal(isMySqlConfigured({ MYSQL_HOST: '127.0.0.1' }), false);
  assert.equal(
    isMySqlConfigured({
      MYSQL_HOST: '127.0.0.1',
      MYSQL_USER: 'neuraspace_app',
      MYSQL_DATABASE: 'neuraspace_sda',
    }),
    true,
  );
});

test('isJavaComputeConfigured validates HTTP/HTTPS URL format', () => {
  assert.equal(isJavaComputeConfigured({}), false);
  assert.equal(isJavaComputeConfigured({ JAVA_COMPUTE_URL: 'not-a-url' }), false);
  assert.equal(isJavaComputeConfigured({ JAVA_COMPUTE_URL: 'http://localhost:8081' }), true);
});

test('getLiveInfraSummary reports safe readiness flags without exposing secrets', () => {
  const summary = getLiveInfraSummary({
    NEURASPACE_MODE: 'LIVE',
    JWT_SECRET: 'super-secret-32-character-key-1234',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_USER: 'root',
    MYSQL_PASSWORD: 'secret-password',
    MYSQL_DATABASE: 'neuraspace_sda',
    JAVA_COMPUTE_URL: 'http://localhost:8081',
    SPACETRACK_IDENTITY: 'user@space.org',
    SPACETRACK_PASSWORD: 'secret-st-password',
  });
  assert.equal(summary.operatingMode, 'LIVE');
  assert.equal(summary.mysqlConfigured, true);
  assert.equal(summary.javaConfigured, true);
  assert.equal(summary.jwtConfigured, true);
  assert.equal(summary.spaceTrackConfigured, true);
  assert.equal(JSON.stringify(summary).includes('secret-password'), false);
  assert.equal(JSON.stringify(summary).includes('secret-st-password'), false);
});
