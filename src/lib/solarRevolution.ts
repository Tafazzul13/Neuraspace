/**
 * High-precision Solar Ephemeris and Earth-Sun Revolution kinematics
 * synchronized with Indian Standard Time (IST, UTC+05:30).
 *
 * Implements astronomical algorithms based on IAU / Jean Meeus Astronomical Algorithms:
 * 1. Earth's annual revolution around the Sun along the ecliptic plane (obliquity 23.44°).
 * 2. Diurnal rotation of Earth on its polar axis (+Y) referenced to IST standard meridian (82.5°E).
 * 3. Exact Subsolar Point (Latitude = Solar Declination, Longitude = Indian Hour Angle).
 * 4. Day/Night terminator, Rayleigh twilight illumination, and ISRO ground station solar angles.
 */

export const J2000_EPOCH_MS = 946728000000; // 2000-01-01T12:00:00.000Z
export const MS_PER_DAY = 86400000;
export const DAYS_PER_TROPICAL_YEAR = 365.2422;
export const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30
export const INDIA_MERIDIAN_LON_DEG = 82.5; // IST standard meridian (Mirzapur/Prayagraj)
export const INDIA_REF_LAT_DEG = 20.5;
export const INDIA_REF_LON_DEG = 78.9;
export const OBLIQUITY_J2000_DEG = 23.4392911;

export interface SolarEphemeris {
  epochMs: number;
  istEpochMs: number;
  istIso: string;
  istHours: number; // 0.0 - 23.999
  istFormattedTime: string; // HH:MM:SS IST
  // Annual Revolution:
  daysSinceJ2000: number;
  dayOfYear: number; // 1 - 366
  annualRevolutionFraction: number; // 0.0 - 1.0 (percent of annual orbit)
  eclipticLongitudeDeg: number; // lambda_sun: 0° Vernal Eq, 90° Summer Solstice, 180° Autumn Eq, 270° Winter Solstice
  declinationDeg: number; // delta_sun: -23.44° to +23.44°
  rightAscensionDeg: number; // alpha_sun: 0° to 360°
  seasonName: 'SPRING' | 'SUMMER' | 'AUTUMN' | 'WINTER';
  seasonLabel: string;
  // Diurnal Rotation according to IST:
  subsolarLatDeg: number;
  subsolarLonDeg: number;
  equationOfTimeMin: number;
  // 3D Scene Vectors (ECI / Three.js coordinate system):
  sunDirectionNorm: { x: number; y: number; z: number };
  earthRotationYRad: number; // Y rotation angle for EarthGroup so subsolar point faces Sun
  // India Solar Observables (Lat 20.5°N, Lon 78.9°E):
  indiaSolarZenithDeg: number;
  indiaSolarElevationDeg: number;
  indiaDayNightPhase: 'DAY' | 'TWILIGHT' | 'NIGHT';
  indiaDayNightLabel: string;
}

export interface EclipticCardinalMarker {
  key: 'VERNAL_EQUINOX' | 'SUMMER_SOLSTICE' | 'AUTUMNAL_EQUINOX' | 'WINTER_SOLSTICE';
  name: string;
  dateLabel: string;
  lambdaDeg: number;
  declinationDeg: number;
  position: { x: number; y: number; z: number };
}

/**
 * Normalizes an angle into [0, 360) degrees.
 */
export function normalizeDeg360(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/**
 * Normalizes a longitude into [-180, 180] degrees.
 */
export function normalizeLon180(deg: number): number {
  let lon = (deg + 180) % 360;
  if (lon < 0) lon += 360;
  lon -= 180;
  return lon === -180 && deg > 0 ? 180 : lon;
}

/**
 * Computes high-precision astronomical solar ephemeris and Earth-Sun
 * kinematics for any timestamp in milliseconds.
 */
export function computeSolarEphemeris(epochMs: number): SolarEphemeris {
  const d = (epochMs - J2000_EPOCH_MS) / MS_PER_DAY;

  // Mean solar longitude (degrees)
  const L = normalizeDeg360(280.46 + 0.9856474 * d);

  // Mean anomaly of the Sun (degrees)
  const g = normalizeDeg360(357.528 + 0.9856003 * d);
  const gRad = (g * Math.PI) / 180;

  // True ecliptic longitude lambda (annual revolution position)
  const lambdaDeg = normalizeDeg360(
    L + 1.915 * Math.sin(gRad) + 0.02 * Math.sin(2 * gRad),
  );
  const lambdaRad = (lambdaDeg * Math.PI) / 180;

  // Obliquity of the ecliptic (axial tilt of Earth)
  const epsDeg = OBLIQUITY_J2000_DEG - 0.0000004 * d;
  const epsRad = (epsDeg * Math.PI) / 180;

  // Solar Declination delta (-23.44° to +23.44°)
  const sinDelta = Math.sin(epsRad) * Math.sin(lambdaRad);
  const deltaRad = Math.asin(Math.max(-1, Math.min(1, sinDelta)));
  const deltaDeg = (deltaRad * 180) / Math.PI;
  const cosDelta = Math.cos(deltaRad);

  // Solar Right Ascension alpha (0° to 360°)
  const cosLambda = Math.cos(lambdaRad);
  const sinLambda = Math.sin(lambdaRad);
  const cosEps = Math.cos(epsRad);
  const alphaRad = Math.atan2(cosEps * sinLambda, cosLambda);
  const alphaDeg = normalizeDeg360((alphaRad * 180) / Math.PI);

  // Equation of Time (EoT) in minutes
  const y = Math.tan(epsRad / 2) * Math.tan(epsRad / 2);
  const LRad = (L * Math.PI) / 180;
  const eotMin =
    4 *
    (((y * Math.sin(2 * LRad) -
      2 * 0.0167 * Math.sin(gRad) +
      4 * 0.0167 * y * Math.sin(gRad) * Math.cos(2 * LRad) -
      0.5 * y * y * Math.sin(4 * LRad) -
      1.25 * 0.0167 * 0.0167 * Math.sin(2 * gRad)) *
      180) /
      Math.PI);

  // UTC and IST time extraction
  const utcDate = new Date(epochMs);
  const utHours =
    utcDate.getUTCHours() +
    utcDate.getUTCMinutes() / 60 +
    utcDate.getUTCSeconds() / 3600 +
    utcDate.getUTCMilliseconds() / 3600000;

  const istEpochMs = epochMs + IST_OFFSET_MS;
  const istDate = new Date(istEpochMs);
  const istHours = (utHours + 5.5) % 24;

  const istH = String(istDate.getUTCHours()).padStart(2, '0');
  const istM = String(istDate.getUTCMinutes()).padStart(2, '0');
  const istS = String(istDate.getUTCSeconds()).padStart(2, '0');
  const istFormattedTime = `${istH}:${istM}:${istS} IST`;

  // Subsolar Point Longitude (where it is solar noon at this IST instant)
  // At 12:00 IST on standard meridian 82.5°E, Sun is overhead
  const subsolarLonDeg = normalizeLon180(
    INDIA_MERIDIAN_LON_DEG - 15 * (istHours - 12 + eotMin / 60),
  );
  const subsolarLatDeg = deltaDeg;

  // 3D Scene Unit Vector pointing from Earth center towards Sun
  // In our ECI frame: +Y is Celestial North Pole, X-Z is Celestial Equator
  const sunDirectionNorm = {
    x: cosDelta * Math.cos(alphaRad),
    y: Math.sin(deltaRad),
    z: -cosDelta * Math.sin(alphaRad),
  };

  // Earth rotation angle around +Y:
  // Derived so that normal(subsolarLat, subsolarLon) rotated by earthRotationY matches sunDirectionNorm!
  const earthRotationYRad = alphaRad - (subsolarLonDeg * Math.PI) / 180;

  // Day of year and annual revolution progress
  const startOfYearUtc = Date.UTC(utcDate.getUTCFullYear(), 0, 1);
  const dayOfYear =
    Math.floor((epochMs - startOfYearUtc) / MS_PER_DAY) + 1;
  const isLeap =
    (utcDate.getUTCFullYear() % 4 === 0 &&
      utcDate.getUTCFullYear() % 100 !== 0) ||
    utcDate.getUTCFullYear() % 400 === 0;
  const daysInYear = isLeap ? 366 : 365;
  const annualRevolutionFraction = Number(
    ((dayOfYear - 1 + utHours / 24) / daysInYear).toFixed(4),
  );

  // Season classification based on ecliptic longitude lambda
  let seasonName: SolarEphemeris['seasonName'];
  let seasonLabel: string;
  if (lambdaDeg >= 345 || lambdaDeg < 75) {
    seasonName = 'SPRING';
    seasonLabel = `Vernal Equinox / Spring (Dec ${deltaDeg >= 0 ? '+' : ''}${deltaDeg.toFixed(1)}°)`;
  } else if (lambdaDeg >= 75 && lambdaDeg < 165) {
    seasonName = 'SUMMER';
    seasonLabel = `Summer Solstice / Monsoon (Dec ${deltaDeg >= 0 ? '+' : ''}${deltaDeg.toFixed(1)}°)`;
  } else if (lambdaDeg >= 165 && lambdaDeg < 255) {
    seasonName = 'AUTUMN';
    seasonLabel = `Autumnal Equinox / Post-Monsoon (Dec ${deltaDeg >= 0 ? '+' : ''}${deltaDeg.toFixed(1)}°)`;
  } else {
    seasonName = 'WINTER';
    seasonLabel = `Winter Solstice / Clear Sky (Dec ${deltaDeg >= 0 ? '+' : ''}${deltaDeg.toFixed(1)}°)`;
  }

  // India center solar observables (Lat 20.5°N, Lon 78.9°E)
  const phiIndia = ((90 - INDIA_REF_LAT_DEG) * Math.PI) / 180;
  const thetaIndia = ((INDIA_REF_LON_DEG + 180) * Math.PI) / 180;
  const indiaLocalX = -Math.sin(phiIndia) * Math.cos(thetaIndia);
  const indiaLocalY = Math.cos(phiIndia);
  const indiaLocalZ = Math.sin(phiIndia) * Math.sin(thetaIndia);

  const cosY = Math.cos(earthRotationYRad);
  const sinY = Math.sin(earthRotationYRad);
  const indiaWorldX = indiaLocalX * cosY + indiaLocalZ * sinY;
  const indiaWorldY = indiaLocalY;
  const indiaWorldZ = -indiaLocalX * sinY + indiaLocalZ * cosY;

  const indiaSunDot =
    indiaWorldX * sunDirectionNorm.x +
    indiaWorldY * sunDirectionNorm.y +
    indiaWorldZ * sunDirectionNorm.z;
  const clampedDot = Math.max(-1, Math.min(1, indiaSunDot));
  const indiaSolarZenithDeg = Number(
    ((Math.acos(clampedDot) * 180) / Math.PI).toFixed(1),
  );
  const indiaSolarElevationDeg = Number(
    (90 - indiaSolarZenithDeg).toFixed(1),
  );

  let indiaDayNightPhase: SolarEphemeris['indiaDayNightPhase'];
  let indiaDayNightLabel: string;

  if (indiaSolarElevationDeg > 10) {
    indiaDayNightPhase = 'DAY';
    indiaDayNightLabel =
      indiaSolarElevationDeg > 45 ? 'Full Day (High Sun)' : 'Morning / Afternoon Sun';
  } else if (indiaSolarElevationDeg >= -12) {
    indiaDayNightPhase = 'TWILIGHT';
    indiaDayNightLabel =
      istHours >= 12 ? 'Dusk / Sunset (Terminator)' : 'Dawn / Sunrise (Terminator)';
  } else {
    indiaDayNightPhase = 'NIGHT';
    indiaDayNightLabel =
      istHours >= 22 || istHours <= 4
        ? 'Deep Night (City Lights On)'
        : 'Night (City Lights On)';
  }

  return {
    epochMs,
    istEpochMs,
    istIso: istDate.toISOString(),
    istHours,
    istFormattedTime,
    daysSinceJ2000: Number(d.toFixed(3)),
    dayOfYear,
    annualRevolutionFraction,
    eclipticLongitudeDeg: Number(lambdaDeg.toFixed(2)),
    declinationDeg: Number(deltaDeg.toFixed(2)),
    rightAscensionDeg: Number(alphaDeg.toFixed(2)),
    seasonName,
    seasonLabel,
    subsolarLatDeg: Number(subsolarLatDeg.toFixed(2)),
    subsolarLonDeg: Number(subsolarLonDeg.toFixed(2)),
    equationOfTimeMin: Number(eotMin.toFixed(2)),
    sunDirectionNorm,
    earthRotationYRad,
    indiaSolarZenithDeg,
    indiaSolarElevationDeg,
    indiaDayNightPhase,
    indiaDayNightLabel,
  };
}

/**
 * Computes 3D points along the Ecliptic Revolution Orbit ring (Earth's orbit around Sun
 * or Sun's apparent revolution around Earth), inclined at obliquity eps = 23.44°.
 */
export function computeEclipticOrbitPoints(
  radius = 65,
  segments = 128,
): Float32Array {
  const points = new Float32Array((segments + 1) * 3);
  const epsRad = (OBLIQUITY_J2000_DEG * Math.PI) / 180;
  const cosEps = Math.cos(epsRad);
  const sinEps = Math.sin(epsRad);

  for (let i = 0; i <= segments; i++) {
    const lambda = (i / segments) * Math.PI * 2;
    // Ecliptic coordinates tilted by eps around X axis:
    // x = r * cos(lambda)
    // y = r * sin(eps) * sin(lambda)
    // z = -r * cos(eps) * sin(lambda)
    points[i * 3 + 0] = radius * Math.cos(lambda);
    points[i * 3 + 1] = radius * sinEps * Math.sin(lambda);
    points[i * 3 + 2] = -radius * cosEps * Math.sin(lambda);
  }

  return points;
}

/**
 * Computes 3D positions for the four cardinal celestial markers
 * (Vernal Equinox, Summer Solstice, Autumnal Equinox, Winter Solstice) along the revolution orbit.
 */
export function getEclipticCardinalMarkers(
  radius = 65,
): EclipticCardinalMarker[] {
  const epsRad = (OBLIQUITY_J2000_DEG * Math.PI) / 180;
  const sinEps = Math.sin(epsRad);
  const cosEps = Math.cos(epsRad);

  const markers: Array<{
    key: EclipticCardinalMarker['key'];
    name: string;
    dateLabel: string;
    lambdaDeg: number;
    declinationDeg: number;
  }> = [
    {
      key: 'VERNAL_EQUINOX',
      name: 'Vernal Equinox (Mar 21)',
      dateLabel: 'Spring Start · 0° Ecliptic',
      lambdaDeg: 0,
      declinationDeg: 0,
    },
    {
      key: 'SUMMER_SOLSTICE',
      name: 'Summer Solstice (Jun 21)',
      dateLabel: 'Tropic of Cancer (+23.4°N)',
      lambdaDeg: 90,
      declinationDeg: OBLIQUITY_J2000_DEG,
    },
    {
      key: 'AUTUMNAL_EQUINOX',
      name: 'Autumnal Equinox (Sep 23)',
      dateLabel: 'Autumn Start · 180° Ecliptic',
      lambdaDeg: 180,
      declinationDeg: 0,
    },
    {
      key: 'WINTER_SOLSTICE',
      name: 'Winter Solstice (Dec 22)',
      dateLabel: 'Tropic of Capricorn (-23.4°S)',
      lambdaDeg: 270,
      declinationDeg: -OBLIQUITY_J2000_DEG,
    },
  ];

  return markers.map((m) => {
    const lamRad = (m.lambdaDeg * Math.PI) / 180;
    return {
      ...m,
      position: {
        x: radius * Math.cos(lamRad),
        y: radius * sinEps * Math.sin(lamRad),
        z: -radius * cosEps * Math.sin(lamRad),
      },
    };
  });
}
