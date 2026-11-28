import {
  parseCelesTrakGpJson,
  parseOmmCsv,
  parseTleDataset,
  type ParsedExternalRecord,
} from '../src/lib/orbitalMath.ts';

export const CELESTRAK_GROUPS: { id: string; label: string; description: string }[] = [
  { id: 'stations', label: 'Space Stations', description: 'Crewed orbital habitats (Bharatiya Antariksh Station, Gaganyaan)' },
  { id: 'weather', label: 'Weather & Meteorology', description: 'INSAT-3DS, Oceansat-3, and meteorological spacecraft' },
  { id: 'gps-ops', label: 'Navigation (NavIC / GNSS)', description: 'Operational NavIC / IRNSS and global navigation constellations' },
  { id: 'resource', label: 'Earth Observation', description: 'Cartosat, RISAT, EOS, and environmental monitoring' },
  { id: 'starlink', label: 'Communications (LEO)', description: 'Low Earth orbit broadband constellation shells' },
  { id: 'cosmos-1408-debris', label: 'Tracked LEO Debris', description: 'Cataloged fragmentation debris clouds in 420-850 km LEO' },
  { id: 'active', label: 'Active Payloads', description: 'General active Earth-orbiting spacecraft' },
];

export const BUILTIN_HISTORICAL_TLE_SAMPLE = `BHARATIYA ANTARIKSH STATION
1 25544U 28001A   26316.51243056  .00016717  00000-0  29842-3 0  9001
2 25544  51.6416  42.1840 0006820 118.4200  25.1900 15.49815350481021
GAGANYAAN-H1 ORBITAL
1 48274U 26035A   26316.49812000  .00021400  00000-0  24100-3 0  9992
2 48274  41.4742 115.1020 0005100  74.2100 140.4200 15.58124010319044
ASTROSAT-1
1 20580U 15052A   26316.48100000  .00001850  00000-0  89120-4 0  9998
2 20580  28.4698 198.1200 0002840  12.4000 215.2000 15.12584012981204
OCEANSAT-3 (EOS-06)
1 43013U 22158A   26316.47200000  .00000112  00000-0  61200-4 0  9995
2 43013  98.7420  76.2100 0001900 210.1200  64.3000 14.19560120412011
CARTOSAT-2F
1 40697U 18004A   26316.46900000  .00000095  00000-0  49800-4 0  9991
2 40697  98.5680 240.1500 0001200  95.4000 310.2200 14.30818000581209
MICROSAT-R DEB
1 49863U 19006A   26316.45000000  .00032100  00000-0  18400-3 0  9993
2 49863  82.5610  43.0500 0042100 116.2000  28.1400 15.49200000194120
PSLV-C40 DEB
1 34454U 18004C   26316.44100000  .00004100  00000-0  41200-3 0  9994
2 34454  98.8910  77.0800 0140200 206.1000  62.1200 14.18800000841201`;

export function enrichMissionContext(name: string, noradId: string): string {
  const upper = name.toUpperCase();
  if (
    noradId === '25544' ||
    upper.includes('BHARATIYA') ||
    upper.includes('BAS-') ||
    upper.includes('GAGANYAAN') ||
    upper.includes('TESTBED STATION')
  ) {
    return 'ISRO crewed orbital space station module and human spaceflight platform coordinated via ISTRAC Bengaluru & HSFC.';
  }
  if (
    noradId === '20580' ||
    upper.includes('ASTROSAT') ||
    upper.includes('XPOSAT') ||
    upper.includes('ADITYA')
  ) {
    return 'ISRO space astronomy and heliophysics observatory monitored via ISTRAC ground telemetry stations.';
  }
  if (
    upper.includes('CARTOSAT') ||
    upper.includes('RISAT') ||
    upper.includes('RESOURCESAT') ||
    upper.includes('NISAR') ||
    upper.includes('TRISHNA') ||
    upper.includes('ANVESH') ||
    upper.includes('SCATSAT') ||
    upper.includes('EOS')
  ) {
    return 'ISRO Earth observation, SAR radar, and hyperspectral remote sensing spacecraft in sun-synchronous & LEO orbits.';
  }
  if (
    upper.includes('OCEANSAT') ||
    upper.includes('SARAL') ||
    upper.includes('MEGHA') ||
    upper.includes('INSAT')
  ) {
    return 'ISRO meteorological, climate, and oceanography spacecraft providing weather and sea-state telemetry.';
  }
  if (upper.includes('NAVIC') || upper.includes('IRNSS') || upper.includes('NVS-')) {
    return 'ISRO Navigation with Indian Constellation (NavIC) spacecraft providing regional PNT positioning signals.';
  }
  if (upper.includes('GSAT') || upper.includes('CMS-')) {
    return 'ISRO / NSIL geostationary broadband communications and strategic relay satellite over the Indian Ocean sector.';
  }
  if (upper.includes('PSLV') || upper.includes('GSLV') || upper.includes('LVM3') || upper.includes('SSLV')) {
    return 'Tracked Indian launch vehicle upper stage or mission-related adapter fragment monitored via ISTRAC NETRA.';
  }
  if (upper.includes('MICROSAT')) {
    return 'Cataloged LEO fragmentation debris tracked via ISTRAC optical and radar surveillance stations.';
  }
  return 'Cataloged Earth-orbiting object tracked via GP orbital elements and ISTRAC optical/radar surveillance networks.';
}

export interface ExternalFetchResult {
  ok: boolean;
  provider: string;
  groupName: string;
  format: 'GP_JSON' | 'TLE' | 'OMM_CSV';
  records: ParsedExternalRecord[];
  errors: string[];
  errorMessage?: string;
}

export async function fetchCelesTrakGroup(
  groupName: string,
  limit = 25,
): Promise<ExternalFetchResult> {
  const baseUrl = process.env.CELESTRAK_BASE_URL || 'https://celestrak.org/NORAD/elements/gp.php';
  const safeGroup = encodeURIComponent(groupName.trim() || 'stations');
  const url = `${baseUrl}?GROUP=${safeGroup}&FORMAT=json`;

  let lastErr = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'NeuraSpace-Orbital-Intelligence/2.0',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) {
        lastErr = `HTTP ${response.status} ${response.statusText} from CelesTrak`;
        continue;
      }
      const json = (await response.json()) as unknown[];
      const sliced = Array.isArray(json) ? json.slice(0, limit) : json;
      const parsed = parseCelesTrakGpJson(sliced, `CelesTrak (${groupName})`);
      return {
        ok: true,
        provider: 'CelesTrak GP API',
        groupName,
        format: 'GP_JSON',
        records: parsed.records,
        errors: parsed.errors,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Network timeout connecting to celestrak.org';
    }
  }

  return {
    ok: false,
    provider: 'CelesTrak GP API',
    groupName,
    format: 'GP_JSON',
    records: [],
    errors: [lastErr],
    errorMessage: `Live CelesTrak fetch failed (${lastErr}). Verify internet access or use TLE/OMM file import.`,
  };
}

export function isSpaceTrackConfigured(): boolean {
  return Boolean(process.env.SPACETRACK_IDENTITY && process.env.SPACETRACK_PASSWORD);
}

export async function fetchSpaceTrackGp(limit = 20): Promise<ExternalFetchResult> {
  const identity = process.env.SPACETRACK_IDENTITY;
  const password = process.env.SPACETRACK_PASSWORD;
  if (!identity || !password) {
    return {
      ok: false,
      provider: 'Space-Track.org',
      groupName: 'gp_latest',
      format: 'GP_JSON',
      records: [],
      errors: ['SPACETRACK_IDENTITY and SPACETRACK_PASSWORD environment variables are not configured.'],
      errorMessage: 'Credentials not configured on backend server (.env).',
    };
  }

  try {
    const authRes = await fetch('https://www.space-track.org/ajaxauth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        identity,
        password,
        query: `https://www.space-track.org/basicspacedata/query/class/gp/EPOCH/%3Enow-2/orderby/NORAD_CAT_ID%20asc/limit/${limit}/format/json`,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!authRes.ok) {
      return {
        ok: false,
        provider: 'Space-Track.org',
        groupName: 'gp_latest',
        format: 'GP_JSON',
        records: [],
        errors: [`Space-Track returned HTTP ${authRes.status}`],
        errorMessage: `Space-Track authentication or query failed (HTTP ${authRes.status}).`,
      };
    }

    const json = await authRes.json();
    const parsed = parseCelesTrakGpJson(json, 'Space-Track.org');
    return {
      ok: true,
      provider: 'Space-Track.org',
      groupName: 'gp_latest',
      format: 'GP_JSON',
      records: parsed.records,
      errors: parsed.errors,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Space-Track connection error';
    return {
      ok: false,
      provider: 'Space-Track.org',
      groupName: 'gp_latest',
      format: 'GP_JSON',
      records: [],
      errors: [msg],
      errorMessage: `Space-Track request failed (${msg}).`,
    };
  }
}

export function parseSubmittedOrbitalPayload(
  format: 'TLE' | 'GP_JSON' | 'OMM_CSV',
  payloadText: string,
): { records: ParsedExternalRecord[]; errors: string[] } {
  if (format === 'TLE') {
    return parseTleDataset(payloadText);
  }
  if (format === 'OMM_CSV') {
    return parseOmmCsv(payloadText);
  }
  try {
    const parsedJson = JSON.parse(payloadText);
    return parseCelesTrakGpJson(parsedJson, 'GP JSON Upload');
  } catch (err) {
    return {
      records: [],
      errors: [err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid GP JSON payload.'],
    };
  }
}
