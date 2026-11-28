export type OperatingMode = 'DEMO' | 'LIVE';

export interface LiveInfraSummary {
  operatingMode: OperatingMode;
  mysqlConfigured: boolean;
  javaConfigured: boolean;
  jwtConfigured: boolean;
  celestrakBaseUrl: string;
  spaceTrackConfigured: boolean;
}

export function getOperatingMode(env: NodeJS.ProcessEnv = process.env): OperatingMode {
  const raw = (env.NEURASPACE_MODE || 'DEMO').trim().toUpperCase();
  return raw === 'LIVE' ? 'LIVE' : 'DEMO';
}

export function isMySqlConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.MYSQL_HOST?.trim() &&
      env.MYSQL_USER?.trim() &&
      env.MYSQL_DATABASE?.trim(),
  );
}

export function isJavaComputeConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const url = env.JAVA_COMPUTE_URL?.trim();
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getLiveInfraSummary(env: NodeJS.ProcessEnv = process.env): LiveInfraSummary {
  return {
    operatingMode: getOperatingMode(env),
    mysqlConfigured: isMySqlConfigured(env),
    javaConfigured: isJavaComputeConfigured(env),
    jwtConfigured: Boolean(env.JWT_SECRET && env.JWT_SECRET.trim().length >= 16),
    celestrakBaseUrl:
      env.CELESTRAK_BASE_URL?.trim() || 'https://celestrak.org/NORAD/elements/gp.php',
    spaceTrackConfigured: Boolean(
      env.SPACETRACK_IDENTITY?.trim() && env.SPACETRACK_PASSWORD?.trim(),
    ),
  };
}
