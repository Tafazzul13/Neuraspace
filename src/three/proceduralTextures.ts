import * as THREE from 'three';

// Fast deterministic 3D Perlin gradient noise (zero trig per pixel, zero polar/seam artifacts)
const PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let seed = 1337;
  for (let i = 255; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
})();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad3(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

function perlin3(x: number, y: number, z: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const Z = Math.floor(z) & 255;

  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const zf = z - Math.floor(z);

  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);

  const A = PERM[X] + Y;
  const AA = PERM[A] + Z;
  const AB = PERM[A + 1] + Z;
  const B = PERM[X + 1] + Y;
  const BA = PERM[B] + Z;
  const BB = PERM[B + 1] + Z;

  const x1 = grad3(PERM[AA], xf, yf, zf);
  const x2 = grad3(PERM[BA], xf - 1, yf, zf);
  const y1 = x1 + u * (x2 - x1);

  const x3 = grad3(PERM[AB], xf, yf - 1, zf);
  const x4 = grad3(PERM[BB], xf - 1, yf - 1, zf);
  const y2 = x3 + u * (x4 - x3);

  const z1 = y1 + v * (y2 - y1);

  const x5 = grad3(PERM[AA + 1], xf, yf, zf - 1);
  const x6 = grad3(PERM[BA + 1], xf - 1, yf, zf - 1);
  const y3 = x5 + u * (x6 - x5);

  const x7 = grad3(PERM[AB + 1], xf, yf - 1, zf - 1);
  const x8 = grad3(PERM[BB + 1], xf - 1, yf - 1, zf - 1);
  const y4 = x7 + u * (x8 - x7);

  const z2 = y3 + v * (y4 - y3);

  return 0.5 + 0.5 * (z1 + w * (z2 - z1));
}

function fbm3(x: number, y: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += perlin3(x * freq, y * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}

function ridged3(x: number, y: number, z: number, octaves = 2): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(perlin3(x * freq, y * freq, z * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.15;
  }
  return sum / norm;
}

function fbm2(x: number, y: number, octaves = 3): number {
  return fbm3(x, y, 3.17, octaves);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function fillPolygon(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  coords: [number, number][],
) {
  ctx.beginPath();
  for (let i = 0; i < coords.length; i++) {
    const [lon, lat] = coords[i];
    const x = ((lon + 180) / 360) * w;
    const y = ((90 - lat) / 180) * h;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

export interface EarthTextureSet {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  nightLightsMap: THREE.CanvasTexture;
  cloudMap: THREE.CanvasTexture;
}

export function createEarthTextures(maxAnisotropy: number): EarthTextureSet {
  const w = 1536;
  const h = 768;

  // High-detail continental & island landmass rasterization
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w;
  maskCanvas.height = h;
  const mctx = maskCanvas.getContext('2d')!;
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, w, h);
  mctx.fillStyle = '#ffffff';

  const continents: [number, number][][] = [
    // North America & Central America
    [
      [-168, 65.6], [-164, 63], [-162, 59], [-158, 56.2], [-153, 59.5], [-149.5, 61],
      [-145, 60.4], [-138, 59], [-134, 56.5], [-130.5, 54.5], [-128, 51], [-125, 48.5],
      [-124.2, 43.5], [-124.4, 40.4], [-122.5, 37.8], [-120.6, 34.5], [-117.1, 32.5],
      [-114.5, 29.5], [-112.5, 26], [-110, 23], [-109.7, 24.1], [-112, 28], [-114.6, 31.6],
      [-111.5, 28], [-108.5, 24.5], [-105.5, 20.5], [-102, 18], [-97, 15.8], [-92.2, 14.5],
      [-87.8, 13.1], [-85.7, 10.9], [-83.5, 8.6], [-80.5, 7.6], [-78.1, 8.4], [-77.4, 9.5],
      [-80.2, 9.3], [-83.1, 10.6], [-83.6, 14.9], [-88.2, 15.8], [-88.1, 18.5], [-86.8, 21.3],
      [-90.4, 21.2], [-91.2, 18.8], [-94.5, 18.1], [-96.3, 19.4], [-97.8, 22.3], [-97.2, 26.0],
      [-95.0, 29.2], [-91.5, 29.5], [-89.0, 29.1], [-86.5, 30.3], [-84.0, 29.9], [-82.5, 27.6],
      [-81.1, 25.1], [-80.1, 26.8], [-81.2, 30.8], [-79.2, 33.2], [-75.5, 35.2], [-76.0, 37.0],
      [-75.0, 38.8], [-74.0, 40.6], [-70.1, 41.7], [-70.6, 43.0], [-67.0, 44.9], [-65.0, 43.5],
      [-61.0, 45.8], [-64.5, 48.0], [-66.0, 49.0], [-60.0, 50.3], [-55.8, 52.2], [-60.0, 56.2],
      [-64.5, 60.2], [-69.5, 58.8], [-75.0, 62.2], [-78.2, 62.5], [-79.0, 54.0], [-81.5, 51.5],
      [-85.5, 55.2], [-92.0, 57.2], [-94.8, 60.0], [-92.5, 63.0], [-88.0, 64.5], [-85.5, 68.0],
      [-94.0, 69.5], [-104.0, 68.5], [-115.0, 68.8], [-125.0, 70.0], [-135.0, 69.5],
      [-145.0, 70.2], [-156.5, 71.3], [-163.0, 69.5], [-166.5, 68.3],
    ],
    [[-128, 50.8], [-125.2, 50], [-123.3, 48.4], [-126, 49.3]],
    [[-84.9, 21.8], [-81.5, 23.1], [-77.2, 21.5], [-74.2, 20.1], [-77.5, 19.8], [-82.5, 22]],
    [[-74.4, 18.5], [-71.5, 19.9], [-68.4, 18.6], [-71.2, 17.6], [-73.5, 18.2]],
    [[-78.4, 18.3], [-76.2, 17.9], [-77.5, 17.7]],
    [[-59.2, 47.6], [-56.0, 51.6], [-52.7, 47.5], [-55.5, 46.8]],
    [[-84, 73], [-71, 71], [-62, 66], [-66, 62.5], [-78, 64.5], [-83, 69]],
    [[-124, 74], [-115, 73], [-104, 72], [-106, 69], [-118, 70]],
    [[-86, 82.2], [-63, 82.8], [-74, 77], [-88, 76.2]],
    [
      [-72, 78], [-58, 82], [-34, 83.2], [-18, 81.5], [-18, 75], [-21, 71], [-27, 68.5],
      [-37, 65.5], [-43.5, 60], [-48, 61.5], [-52, 65], [-54, 70], [-57, 74.5], [-68, 76.5],
    ],
    [[-24.2, 65.5], [-18.0, 66.5], [-13.6, 65.0], [-16.0, 63.8], [-22.6, 63.9]],
    // South America
    [
      [-78.0, 8.8], [-75.5, 10.6], [-71.8, 12.2], [-69.5, 11.5], [-66.5, 10.5], [-62.0, 10.6],
      [-58.0, 7.2], [-53.0, 4.5], [-49.8, 0.5], [-45.0, -1.8], [-40.0, -3.0], [-35.2, -5.5],
      [-34.8, -8.2], [-37.5, -11.5], [-38.8, -14.5], [-39.5, -18.5], [-41.0, -22.2],
      [-44.5, -23.1], [-48.4, -26.5], [-49.8, -30.0], [-53.4, -33.8], [-57.0, -35.8],
      [-58.2, -38.5], [-63.5, -40.8], [-65.2, -43.5], [-66.5, -46.5], [-67.8, -50.0],
      [-68.6, -52.6], [-66.8, -55.0], [-71.5, -54.8], [-74.8, -51.5], [-74.5, -46.0],
      [-73.5, -41.5], [-72.8, -37.0], [-71.6, -33.0], [-71.4, -27.0], [-70.4, -20.0],
      [-73.5, -16.2], [-77.2, -12.0], [-79.5, -8.0], [-81.3, -4.7], [-80.0, -2.2], [-78.0, 4.0],
    ],
    // UK & Ireland
    [[-5.6, 50.1], [-3.2, 51.4], [-4.8, 54.8], [-5.9, 58.5], [-2.1, 57.6], [-1.2, 54.5], [1.7, 52.6], [1.3, 51.1]],
    [[-10.3, 51.8], [-9.6, 54.3], [-6.1, 55.2], [-6.0, 52.1]],
    // Mainland Europe
    [
      [-9.4, 38.7], [-9.2, 43.0], [-1.8, 43.4], [-4.6, 48.3], [-1.6, 49.5], [2.1, 51.0],
      [4.9, 53.3], [8.5, 54.2], [8.2, 57.1], [10.6, 57.7], [12.1, 55.5], [14.8, 54.0],
      [18.8, 54.6], [21.0, 56.0], [23.8, 57.1], [24.5, 59.4], [28.4, 60.2], [21.4, 62.5],
      [24.2, 65.8], [19.2, 63.6], [17.5, 59.3], [15.5, 56.2], [12.8, 55.4], [10.7, 59.8],
      [5.5, 59.0], [5.1, 62.2], [9.8, 64.5], [14.8, 68.4], [23.5, 70.9], [30.2, 70.2],
      [39.8, 67.5], [43.5, 66.0], [52.0, 68.0], [60.0, 69.2], [60.0, 51.5], [46.0, 46.0],
      [38.5, 45.2], [33.5, 44.5], [29.1, 41.2], [26.2, 40.1], [23.9, 38.0], [22.4, 36.5],
      [20.2, 39.4], [18.4, 40.2], [16.1, 38.0], [15.6, 40.2], [13.5, 41.5], [12.3, 44.5],
      [13.8, 45.5], [10.0, 44.3], [7.5, 43.8], [4.6, 43.4], [3.2, 42.3], [0.0, 39.0],
      [-2.1, 36.8], [-5.6, 36.0], [-8.8, 37.0],
    ],
    [[12.4, 38.0], [15.6, 38.2], [15.1, 36.7], [12.8, 37.5]],
    [[8.2, 41.0], [9.8, 41.0], [9.6, 39.0], [8.4, 39.1]],
    // Africa
    [
      [-17.5, 14.7], [-16.5, 20.5], [-13.2, 27.5], [-6.0, 35.8], [2.2, 36.8], [10.8, 37.2],
      [11.0, 33.4], [15.2, 31.8], [20.1, 32.5], [25.2, 31.6], [32.5, 31.3], [34.6, 28.0],
      [38.2, 22.0], [43.4, 12.6], [49.0, 11.8], [51.3, 11.9], [48.2, 5.2], [41.5, -1.5],
      [40.5, -10.5], [35.2, -19.5], [35.4, -24.5], [32.8, -26.2], [28.2, -33.0],
      [20.0, -34.8], [18.3, -34.0], [15.0, -26.0], [12.0, -16.0], [12.2, -6.0],
      [9.4, 0.5], [9.2, 4.0], [4.0, 4.3], [1.0, 6.0], [-4.0, 5.2], [-8.0, 4.5],
      [-13.2, 8.2], [-16.2, 12.0],
    ],
    [[44.0, -25.3], [47.2, -25.0], [50.4, -15.3], [49.3, -12.0], [44.2, -17.0], [43.3, -22.0]],
    // Asia
    [
      [27.0, 41.0], [36.0, 36.8], [34.8, 31.5], [34.5, 28.5], [39.0, 21.5], [43.5, 12.7],
      [52.0, 16.0], [59.8, 22.5], [56.3, 26.2], [51.5, 25.0], [49.0, 29.8], [56.5, 27.0],
      [62.0, 25.2], [68.0, 23.8], [72.5, 20.0], [74.5, 14.5], [77.5, 8.1], [80.2, 13.0],
      [85.5, 20.0], [90.5, 22.5], [94.2, 16.5], [98.5, 14.0], [100.5, 13.5], [103.8, 1.3],
      [104.5, 4.0], [102.0, 8.5], [105.0, 8.7], [109.2, 13.0], [108.0, 17.0], [107.0, 21.0],
      [113.5, 22.2], [119.5, 25.5], [121.8, 31.0], [120.0, 35.0], [122.5, 37.2], [118.0, 39.0],
      [122.0, 40.0], [126.5, 37.5], [127.0, 34.8], [129.3, 35.5], [130.5, 42.5], [136.0, 45.0],
      [141.0, 53.0], [138.0, 56.0], [146.0, 59.0], [156.0, 61.0], [156.5, 51.2], [162.5, 55.5],
      [163.0, 60.0], [178.0, 65.8], [170.0, 69.2], [150.0, 71.0], [134.0, 71.5], [126.0, 73.5],
      [104.0, 77.5], [86.0, 74.0], [73.0, 72.5], [67.0, 69.0], [60.0, 69.0], [58.0, 52.0],
      [48.0, 46.0], [42.0, 42.0], [36.0, 41.8],
    ],
    [[79.8, 9.6], [81.8, 7.6], [80.5, 5.9], [79.6, 7.8]],
    [[130.5, 31.3], [132.5, 33.5], [136.5, 34.5], [140.8, 36.0], [141.5, 41.0], [145.5, 43.3], [142.5, 45.4], [139.8, 41.0], [137.0, 37.0], [132.0, 35.0], [129.6, 33.0]],
    [[120.1, 22.0], [121.9, 25.0], [121.0, 22.5]],
    [[120.0, 18.4], [122.5, 16.0], [124.0, 13.0], [126.5, 8.0], [122.0, 6.8], [120.5, 13.5]],
    [[95.3, 5.6], [99.5, 3.2], [104.5, -2.5], [105.8, -5.8], [102.0, -4.0], [97.5, 1.5]],
    [[105.5, -6.2], [114.4, -7.8], [114.0, -8.6], [106.0, -7.2]],
    [[109.0, 1.8], [115.5, 6.8], [118.8, 5.0], [117.5, -3.5], [110.5, -3.2]],
    [[119.0, -5.4], [122.0, -4.5], [125.0, 1.5], [120.5, 1.0], [119.0, -2.0]],
    [[131.0, -1.5], [141.0, -2.5], [150.5, -10.2], [143.0, -8.8], [137.5, -5.5], [132.5, -4.0]],
    // Australia & NZ
    [
      [114.0, -22.0], [119.0, -20.0], [123.5, -16.0], [130.5, -12.3], [136.5, -12.2],
      [136.0, -15.5], [140.5, -17.5], [142.5, -10.8], [145.5, -15.0], [150.5, -22.5],
      [153.5, -28.0], [151.2, -33.9], [149.8, -37.5], [144.8, -38.4], [138.5, -35.5],
      [135.5, -34.5], [129.0, -31.8], [122.0, -34.0], [115.2, -34.3], [115.5, -31.0],
      [113.5, -25.5],
    ],
    [[144.8, -40.8], [148.2, -41.2], [147.2, -43.5], [145.2, -42.5]],
    [[172.8, -34.5], [178.4, -37.7], [175.2, -41.5], [168.2, -46.6], [166.5, -45.8], [171.0, -42.5], [174.0, -39.0]],
    // Antarctica
    [
      [-180, -72], [-150, -76], [-120, -73.5], [-90, -72.5], [-60, -64.0], [-55, -75],
      [-20, -72], [20, -70], [60, -67.5], [100, -66.5], [140, -67], [170, -72], [180, -72],
      [180, -89.9], [-180, -89.9],
    ],
  ];

  continents.forEach((poly) => fillPolygon(mctx, w, h, poly));

  // Inland seas & Great Lakes
  mctx.fillStyle = '#000000';
  fillPolygon(mctx, w, h, [[47, 46], [53, 45], [54, 37], [49, 37], [48, 42]]);
  fillPolygon(mctx, w, h, [[28, 42], [33, 45.5], [41, 43], [40, 41], [31, 41]]);
  fillPolygon(mctx, w, h, [[-92, 47.5], [-84.5, 46.8], [-82, 43.2], [-87.5, 42.2], [-88, 46.2]]);
  fillPolygon(mctx, w, h, [[31.5, 0.5], [34.8, 0.2], [34.5, -2.5], [31.5, -2.2]]);
  fillPolygon(mctx, w, h, [[104, 51.8], [109.5, 55.2], [108.5, 54.0], [105.5, 51.5]]);

  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = w;
  blurCanvas.height = h;
  const sctx = blurCanvas.getContext('2d')!;
  sctx.filter = 'blur(3.5px)';
  sctx.drawImage(maskCanvas, 0, 0, w, h);
  sctx.filter = 'none';
  const shelfData = sctx.getImageData(0, 0, w, h).data;
  const rawMaskData = mctx.getImageData(0, 0, w, h).data;

  // Precompute climate & orogenic fields on fast 192x96 lookup table (20x faster than per-pixel Math.exp!)
  const gw = 192;
  const gh = 96;
  const mountainGrid = new Float32Array(gw * gh);
  const aridityGrid = new Float32Array(gw * gh);
  const tropicalShelfGrid = new Float32Array(gw * gh);
  const arcticWarmGrid = new Float32Array(gw * gh);
  const greenlandGrid = new Float32Array(gw * gh);
  const outbackGrid = new Float32Array(gw * gh);

  const gauss2 = (
    lon: number,
    lat: number,
    lon0: number,
    lat0: number,
    sigLon: number,
    sigLat: number,
  ) => Math.exp(-Math.pow((lon - lon0) / sigLon, 2) - Math.pow((lat - lat0) / sigLat, 2));

  for (let gy = 0; gy < gh; gy++) {
    const lat = 90 - ((gy + 0.5) / gh) * 180;
    for (let gx = 0; gx < gw; gx++) {
      const lon = ((gx + 0.5) / gw) * 360 - 180;
      const gIdx = gy * gw + gx;
      mountainGrid[gIdx] =
        gauss2(lon, lat, 85, 33, 18, 6.5) * 0.78 +
        gauss2(lon, lat, -69, -20, 4.8, 22) * 0.68 +
        gauss2(lon, lat, -112, 44, 9.5, 14) * 0.54 +
        gauss2(lon, lat, 12, 46.5, 13, 4.2) * 0.44 +
        gauss2(lon, lat, 49, 34, 9, 6) * 0.42 +
        gauss2(lon, lat, 38, 8, 6, 9) * 0.42;

      aridityGrid[gIdx] =
        gauss2(lon, lat, 16, 23, 33, 9.5) * 0.96 +
        gauss2(lon, lat, 66, 41, 25, 8.0) * 0.74 +
        gauss2(lon, lat, 132, -24, 15, 7.2) * 0.88 +
        gauss2(lon, lat, -110, 31, 9.5, 6.5) * 0.72 +
        gauss2(lon, lat, -69, -24, 4.2, 8.5) * 0.75 +
        gauss2(lon, lat, 18, -23, 6.0, 6.0) * 0.62;

      tropicalShelfGrid[gIdx] = clamp01(
        gauss2(lon, lat, -76, 22, 14, 9) * 0.8 +
          gauss2(lon, lat, 114, 2, 24, 14) * 0.7 +
          gauss2(lon, lat, 145, -16, 12, 10) * 0.7 +
          gauss2(lon, lat, 46, 20, 14, 12) * 0.65,
      );

      arcticWarmGrid[gIdx] = gauss2(lon, lat, 8, 76, 30, 9);
      greenlandGrid[gIdx] = gauss2(lon, lat, -41.5, 73.2, 11.5, 9.0);
      outbackGrid[gIdx] = gauss2(lon, lat, 132, -24, 16, 9);
    }
  }

  const sampleGrid = (grid: Float32Array, uNorm: number, vNorm: number): number => {
    const fx = uNorm * (gw - 1);
    const fy = vNorm * (gh - 1);
    const x0 = fx | 0;
    const y0 = fy | 0;
    const x1 = Math.min(gw - 1, x0 + 1);
    const y1 = Math.min(gh - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = grid[y0 * gw + x0];
    const b = grid[y0 * gw + x1];
    const c = grid[y1 * gw + x0];
    const d = grid[y1 * gw + x1];
    return a + (b - a) * tx + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
  };

  const cosLonArr = new Float32Array(w);
  const sinLonArr = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const lonRad = ((x / w) * 360 - 180) * (Math.PI / 180);
    cosLonArr[x] = Math.cos(lonRad);
    sinLonArr[x] = Math.sin(lonRad);
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const ctx = albedoCanvas.getContext('2d')!;
  const albedoImg = ctx.createImageData(w, h);
  const aPix = albedoImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rctx = roughCanvas.getContext('2d')!;
  const roughImg = rctx.createImageData(w, h);
  const rPix = roughImg.data;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext('2d')!;
  const bumpImg = bctx.createImageData(w, h);
  const bPix = bumpImg.data;

  for (let y = 0; y < h; y++) {
    const vNorm = y / h;
    const lat = 90 - vNorm * 180;
    const latRad = lat * (Math.PI / 180);
    const cosLat = Math.cos(latRad);
    const sinLat = Math.sin(latRad);
    const absLat = Math.abs(lat);

    const tropFactor = smoothstep(23, 4, absLat);
    const borealFactor = smoothstep(50, 68, absLat);
    const tundraFactor = smoothstep(64, 76, absLat);
    const snowLine = mix(0.88, 0.36, smoothstep(58, 78, absLat));

    for (let x = 0; x < w; x++) {
      const uNorm = x / w;
      const idx = (y * w + x) * 4;

      const cx = cosLat * cosLonArr[x];
      const cy = sinLat;
      const cz = cosLat * sinLonArr[x];

      const nMacro = fbm3(cx * 3.6, cy * 3.6, cz * 3.6, 2);
      const nMid = fbm3(cx * 15.0, cy * 15.0, cz * 15.0, 2);
      const nFine = perlin3(cx * 48.0, cy * 48.0, cz * 48.0);

      const shelfVal = shelfData[idx] / 255;
      const coastField = shelfVal + (nMid - 0.5) * 0.28 + (nFine - 0.5) * 0.12;
      const isLand = coastField > 0.5;

      let r = 0;
      let g = 0;
      let b = 0;
      let rough = 228;
      let bump = 28;

      if (!isLand) {
        const shelfBand = smoothstep(0.39, 0.5, coastField);
        const abyssalTrench = smoothstep(0.18, 0.78, nMacro);
        const shallowTropical = sampleGrid(tropicalShelfGrid, uNorm, vNorm);
        const shelfTint = shelfBand * (0.28 + 0.72 * shallowTropical);

        r = mix(3 + abyssalTrench * 3, 18, shelfTint) + (nMid - 0.5) * 4;
        g = mix(14 + abyssalTrench * 8, 72, shelfTint) + (nMid - 0.5) * 7;
        b = mix(38 + abyssalTrench * 16, 106, shelfTint) + (nMid - 0.5) * 10;

        // Fractured Arctic/Antarctic pack ice with deep open-water leads
        const arcticWarm = sampleGrid(arcticWarmGrid, uNorm, vNorm);
        const seaIceLat =
          lat > 0
            ? 80.0 + (nMacro - 0.5) * 9.5 + arcticWarm * 6.5
            : 69.0 + (nMacro - 0.5) * 6.5;

        if (absLat > seaIceLat) {
          const packCoverage = smoothstep(seaIceLat, seaIceLat + 4.5, absLat);
          const leads = ridged3(cx * 18.0, cy * 18.0, cz * 18.0, 2);
          const iceFloe = smoothstep(
            0.34,
            0.66,
            packCoverage * (0.52 + nMid * 0.54) - (1 - leads) * 0.34,
          );
          r = mix(r, 168 + nFine * 18, iceFloe);
          g = mix(g, 184 + nFine * 16, iceFloe);
          b = mix(b, 200 + nFine * 14, iceFloe);
          rough = mix(118, 214, iceFloe);
          bump = mix(14, 58, iceFloe);
        } else {
          // Balanced ocean specular roughness (0.46-0.53) for wide soft solar sheen without spotlight spots
          rough = Math.round(118 + nFine * 18 - shelfTint * 8);
          bump = Math.round(12 + nMacro * 12 + nFine * 6);
        }
      } else {
        const ridgeDetail = ridged3(cx * 20.0, cy * 20.0, cz * 20.0, 2);
        const coastInland = clamp01((coastField - 0.5) * 1.4);
        const mountainBelt = sampleGrid(mountainGrid, uNorm, vNorm);

        const totalElev = clamp01(
          coastInland * 0.22 +
            nMid * 0.25 +
            mountainBelt * (0.35 + ridgeDetail * 0.72) +
            (ridgeDetail - 0.35) * 0.22,
        );

        const aridity = clamp01(
          sampleGrid(aridityGrid, uNorm, vNorm) +
            (nMacro - 0.5) * 0.24 +
            (nMid - 0.5) * 0.14,
        );

        let vegR = mix(34, 15, tropFactor);
        let vegG = mix(64, 48, tropFactor);
        let vegB = mix(26, 18, tropFactor);

        vegR = mix(vegR, 28, borealFactor) + (nMid - 0.5) * 16;
        vegG = mix(vegG, 46, borealFactor) + (nMid - 0.5) * 18;
        vegB = mix(vegB, 28, borealFactor) + (nMid - 0.5) * 10;

        vegR = mix(vegR, 72, tundraFactor);
        vegG = mix(vegG, 72, tundraFactor);
        vegB = mix(vegB, 56, tundraFactor);

        const outbackIron = sampleGrid(outbackGrid, uNorm, vNorm);
        const desR = mix(156, 148, outbackIron) + (nMid - 0.5) * 26 + (nFine - 0.5) * 12;
        const desG = mix(124, 86, outbackIron) + (nMid - 0.5) * 20 + (nFine - 0.5) * 10;
        const desB = mix(80, 54, outbackIron) + (nMid - 0.5) * 14;

        const savannaBlend = smoothstep(0.18, 0.45, aridity);
        const desertBlend = smoothstep(0.45, 0.76, aridity);
        r = mix(vegR, 92, savannaBlend * 0.55);
        g = mix(vegG, 90, savannaBlend * 0.55);
        b = mix(vegB, 50, savannaBlend * 0.55);
        r = mix(r, desR, desertBlend);
        g = mix(g, desG, desertBlend);
        b = mix(b, desB, desertBlend);

        const rockBlend = smoothstep(0.52, 0.8, totalElev);
        const hillShade = 0.84 + ridgeDetail * 0.28 + (nFine - 0.5) * 0.08;
        r = mix(r, (86 + nFine * 24) * hillShade, rockBlend);
        g = mix(g, (80 + nFine * 22) * hillShade, rockBlend);
        b = mix(b, (74 + nFine * 20) * hillShade, rockBlend);

        const greenlandCore = smoothstep(
          0.44,
          0.74,
          sampleGrid(greenlandGrid, uNorm, vNorm) * coastInland * 1.08 + (nMid - 0.5) * 0.2,
        );
        const peakSnow = smoothstep(snowLine, snowLine + 0.1, totalElev);
        const antarcticaIce = lat < -65 ? smoothstep(0.16, 0.48, coastInland + 0.15) : 0;
        const snowBlend = clamp01(
          Math.max(antarcticaIce * 0.9, Math.max(greenlandCore * 0.9, peakSnow)),
        );

        // Soft glacial ice-blue/white albedo (avoids clipping to #ffffff under direct sun)
        r = mix(r, 174 + nFine * 18, snowBlend);
        g = mix(g, 186 + nFine * 16, snowBlend);
        b = mix(b, 200 + nFine * 14, snowBlend);

        rough = Math.round(mix(234, 192, snowBlend) + (nFine - 0.5) * 14);
        bump = Math.round(78 + totalElev * 176);
      }

      aPix[idx] = Math.max(0, Math.min(255, r | 0));
      aPix[idx + 1] = Math.max(0, Math.min(255, g | 0));
      aPix[idx + 2] = Math.max(0, Math.min(255, b | 0));
      aPix[idx + 3] = 255;

      const rClamp = Math.max(60, Math.min(250, rough));
      rPix[idx] = rClamp;
      rPix[idx + 1] = rClamp;
      rPix[idx + 2] = rClamp;
      rPix[idx + 3] = 255;

      const bClamp = Math.max(0, Math.min(255, bump));
      bPix[idx] = bClamp;
      bPix[idx + 1] = bClamp;
      bPix[idx + 2] = bClamp;
      bPix[idx + 3] = 255;
    }
  }

  ctx.putImageData(albedoImg, 0, 0);
  rctx.putImageData(roughImg, 0, 0);
  bctx.putImageData(bumpImg, 0, 0);

  // NASA Black Marble style Night-Side City Lights + Connecting Corridors
  const nightCanvas = document.createElement('canvas');
  nightCanvas.width = w;
  nightCanvas.height = h;
  const nctx = nightCanvas.getContext('2d')!;
  nctx.fillStyle = '#000000';
  nctx.fillRect(0, 0, w, h);

  const cityHubs: [number, number, number][] = [
    [-74.0, 40.7, 1.4], [-71.1, 42.3, 0.95], [-77.0, 38.9, 1.05], [-75.1, 39.9, 0.95],
    [-87.6, 41.8, 1.15], [-83.0, 42.3, 0.9], [-79.4, 43.6, 0.95], [-73.5, 45.5, 0.85],
    [-84.4, 33.7, 1.0], [-80.2, 25.8, 1.0], [-81.4, 28.5, 0.8], [-95.4, 29.7, 1.1],
    [-96.8, 32.8, 1.05], [-98.5, 29.4, 0.85], [-90.1, 29.9, 0.75], [-94.6, 39.1, 0.75],
    [-104.9, 39.7, 0.85], [-112.1, 33.4, 0.95], [-115.1, 36.2, 0.8], [-118.2, 34.0, 1.4],
    [-122.4, 37.7, 1.05], [-122.3, 47.6, 0.85], [-123.1, 49.3, 0.75], [-99.1, 19.4, 1.3],
    [-103.3, 20.7, 0.85], [-100.3, 25.7, 0.85], [-82.4, 23.1, 0.65],
    [-46.6, -23.5, 1.3], [-43.2, -22.9, 1.05], [-47.9, -15.8, 0.8], [-43.9, -19.9, 0.85],
    [-58.4, -34.6, 1.2], [-64.2, -31.4, 0.75], [-70.6, -33.4, 0.9], [-74.1, 4.7, 0.85],
    [-66.9, 10.5, 0.85], [-77.0, -12.0, 0.8], [-38.5, -12.9, 0.75], [-34.9, -8.0, 0.75],
    [-0.1, 51.5, 1.4], [-1.9, 52.5, 0.95], [-2.2, 53.5, 0.95], [-3.2, 55.9, 0.75],
    [2.3, 48.8, 1.3], [4.9, 52.3, 1.1], [4.4, 50.8, 1.05], [6.9, 50.9, 1.15],
    [10.0, 53.5, 0.9], [13.4, 52.5, 1.05], [11.6, 48.1, 0.95], [8.6, 50.1, 0.95],
    [9.2, 45.4, 1.1], [12.3, 45.4, 0.85], [12.5, 41.9, 1.0], [14.2, 40.8, 0.85],
    [-3.7, 40.4, 1.0], [2.2, 41.4, 0.85], [-9.1, 38.7, 0.8], [21.0, 52.2, 0.95],
    [14.4, 50.1, 0.85], [16.4, 48.2, 0.9], [19.0, 47.5, 0.85], [26.1, 44.4, 0.8],
    [37.6, 55.7, 1.3], [30.3, 59.9, 0.95], [30.5, 50.4, 0.85], [28.9, 41.0, 1.15],
    [32.8, 39.9, 0.85], [23.7, 37.9, 0.85], [31.2, 30.0, 1.35], [29.9, 31.2, 0.95],
    [31.0, 27.2, 0.85], [32.6, 25.7, 0.75], [3.0, 36.7, 0.8], [-7.6, 33.6, 0.8],
    [10.2, 36.8, 0.7], [34.8, 32.1, 0.9], [35.9, 31.9, 0.75], [44.4, 33.3, 0.9],
    [55.3, 25.2, 1.15], [51.5, 25.3, 0.85], [46.7, 24.7, 0.95], [39.2, 21.5, 0.85],
    [51.4, 35.7, 1.0],
    [72.8, 19.0, 1.35], [77.2, 28.6, 1.4], [88.3, 22.5, 1.15], [77.6, 12.9, 1.1],
    [80.2, 13.0, 1.0], [78.5, 17.4, 1.0], [73.8, 18.5, 0.95], [72.6, 23.0, 0.95],
    [67.0, 24.8, 1.0], [74.3, 31.5, 1.0], [90.4, 23.8, 0.95],
    [116.4, 39.9, 1.4], [117.2, 39.1, 1.05], [121.4, 31.2, 1.4], [114.1, 22.3, 1.4],
    [113.2, 23.1, 1.2], [104.0, 30.6, 1.05], [108.9, 34.3, 0.95], [114.3, 30.6, 1.1],
    [120.2, 30.2, 1.0], [118.8, 32.1, 1.0], [123.4, 41.8, 0.95], [126.9, 37.5, 1.3],
    [129.0, 35.1, 0.9], [139.7, 35.6, 1.5], [135.5, 34.7, 1.2], [136.9, 35.1, 1.0],
    [130.4, 33.6, 0.85], [121.5, 25.0, 1.0], [100.5, 13.7, 1.1], [106.7, 10.8, 0.9],
    [105.8, 21.0, 0.85], [103.8, 1.3, 1.1], [101.7, 3.1, 0.95], [106.8, -6.2, 1.2],
    [112.7, -7.2, 0.85], [121.0, 14.6, 1.0],
    [3.4, 6.5, 1.0], [-0.2, 5.6, 0.75], [36.8, -1.3, 0.8], [28.0, -26.2, 1.0],
    [18.4, -33.9, 0.75], [15.3, -4.3, 0.75], [38.7, 9.0, 0.75],
    [151.2, -33.8, 1.0], [144.9, -37.8, 1.0], [153.0, -27.4, 0.8], [115.8, -31.9, 0.7],
    [174.7, -36.8, 0.75],
  ];

  const corridors: [number, number, number, number][] = [
    [-77.0, 38.9, -71.1, 42.3],
    [-87.6, 41.8, -79.4, 43.6],
    [-122.4, 37.7, -118.2, 34.0],
    [0.0, 51.5, 9.2, 45.4],
    [8.5, 45.2, 12.5, 45.4],
    [31.2, 30.0, 32.6, 25.7],
    [77.2, 28.6, 88.3, 22.5],
    [116.4, 39.9, 121.4, 31.2],
    [135.5, 34.7, 139.7, 35.6],
  ];

  for (const [lon1, lat1, lon2, lat2] of corridors) {
    const steps = 14;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const lon = mix(lon1, lon2, t);
      const lat = mix(lat1, lat2, t);
      const px = Math.max(0, Math.min(w - 1, (((lon + 180) / 360) * w) | 0));
      const py = Math.max(0, Math.min(h - 1, (((90 - lat) / 180) * h) | 0));
      if (rawMaskData[(py * w + px) * 4] > 128) {
        const g = nctx.createRadialGradient(px, py, 0, px, py, 3.8);
        g.addColorStop(0, 'rgba(255, 200, 110, 0.36)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        nctx.fillStyle = g;
        nctx.beginPath();
        nctx.arc(px, py, 3.8, 0, Math.PI * 2);
        nctx.fill();
      }
    }
  }

  for (let i = 0; i < cityHubs.length; i++) {
    const [lon, lat, weight] = cityHubs[i];
    const cx = ((lon + 180) / 360) * w;
    const cy = ((90 - lat) / 180) * h;
    const rad = 8.5 * weight;

    const ng = nctx.createRadialGradient(cx, cy, 0.4, cx, cy, rad);
    ng.addColorStop(0, 'rgba(255, 236, 178, 0.98)');
    ng.addColorStop(0.32, 'rgba(255, 184, 77, 0.58)');
    ng.addColorStop(0.7, 'rgba(217, 119, 6, 0.16)');
    ng.addColorStop(1, 'rgba(0, 0, 0, 0)');
    nctx.fillStyle = ng;
    nctx.beginPath();
    nctx.arc(cx, cy, rad, 0, Math.PI * 2);
    nctx.fill();

    const subCount = Math.round(20 * weight);
    for (let j = 0; j < subCount; j++) {
      const s1 = Math.sin((i * 31 + j) * 19.73) * 43758.54;
      const r1 = s1 - Math.floor(s1);
      const s2 = Math.sin((i * 17 + j) * 73.19) * 29183.12;
      const r2 = s2 - Math.floor(s2);
      const ang = r1 * Math.PI * 2;
      const dist = (0.14 + r2 * 1.25) * rad * 1.4;
      const sx = cx + Math.cos(ang) * dist * 1.2;
      const sy = cy + Math.sin(ang) * dist * 0.85;
      const px = Math.max(0, Math.min(w - 1, sx | 0));
      const py = Math.max(0, Math.min(h - 1, sy | 0));
      if (rawMaskData[(py * w + px) * 4] > 128) {
        nctx.fillStyle = r1 > 0.45 ? 'rgba(255, 224, 150, 0.92)' : 'rgba(251, 191, 36, 0.72)';
        nctx.fillRect(px, py, 1.5, 1.5);
      }
    }
  }

  // Fast crisp synoptic cloud deck (1024x512)
  const cw = 1024;
  const ch = 512;
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = cw;
  cloudCanvas.height = ch;
  const cctx = cloudCanvas.getContext('2d')!;
  const cloudImg = cctx.createImageData(cw, ch);
  const cPix = cloudImg.data;

  const cosLonCloud = new Float32Array(cw);
  const sinLonCloud = new Float32Array(cw);
  for (let x = 0; x < cw; x++) {
    const lonRad = ((x / cw) * 360 - 180) * (Math.PI / 180);
    cosLonCloud[x] = Math.cos(lonRad);
    sinLonCloud[x] = Math.sin(lonRad);
  }

  for (let y = 0; y < ch; y++) {
    const lat = 90 - (y / ch) * 180;
    const latRad = lat * (Math.PI / 180);
    const cosLat = Math.cos(latRad);
    const sinLat = Math.sin(latRad);
    const absLat = Math.abs(lat);

    const itcz = Math.exp(-Math.pow((lat - 4) / 8.5, 2)) * 0.14;
    const stormBelt = Math.exp(-Math.pow((absLat - 50) / 13, 2)) * 0.19;
    const subTropDry = Math.exp(-Math.pow((absLat - 24) / 10, 2)) * 0.12;

    for (let x = 0; x < cw; x++) {
      const cx = cosLat * cosLonCloud[x];
      const cy = sinLat;
      const cz = cosLat * sinLonCloud[x];

      const advX = (perlin3(cx * 2.5 + 4.2, cy * 2.5, cz * 2.5) - 0.5) * 0.52;
      const advZ = (perlin3(cx * 2.5, cy * 2.5 + 7.9, cz * 2.5 + 3.1) - 0.5) * 0.52;

      const fronts = fbm3(cx * 3.8 + advX, cy * 5.8, cz * 3.8 + advZ, 3);
      const wisps = fbm3(cx * 11.5 + advZ * 0.6, cy * 15.0, cz * 11.5 - advX * 0.6, 2);

      const density = fronts * 0.62 + wisps * 0.38 + itcz + stormBelt - subTropDry;
      const alpha = smoothstep(0.54, 0.77, density);

      const idx = (y * cw + x) * 4;
      cPix[idx] = 246;
      cPix[idx + 1] = 250;
      cPix[idx + 2] = 255;
      cPix[idx + 3] = Math.round(alpha * 195);
    }
  }
  cctx.putImageData(cloudImg, 0, 0);

  const albedoMap = new THREE.CanvasTexture(albedoCanvas);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = maxAnisotropy;

  const nightLightsMap = new THREE.CanvasTexture(nightCanvas);
  nightLightsMap.colorSpace = THREE.SRGBColorSpace;
  nightLightsMap.anisotropy = maxAnisotropy;

  const cloudMap = new THREE.CanvasTexture(cloudCanvas);
  cloudMap.colorSpace = THREE.SRGBColorSpace;
  cloudMap.anisotropy = maxAnisotropy;

  return { albedoMap, roughnessMap, bumpMap, nightLightsMap, cloudMap };
}

export function createMliFoilTexture(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const albedo = document.createElement('canvas');
  albedo.width = size;
  albedo.height = size;
  const ctx = albedo.getContext('2d')!;
  const aImg = ctx.createImageData(size, size);

  const bump = document.createElement('canvas');
  bump.width = size;
  bump.height = size;
  const bctx = bump.getContext('2d')!;
  const bImg = bctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n1 = Math.abs(fbm2(x * 0.08, y * 0.08, 3) - 0.5) * 2.0;
      const n2 = Math.abs(fbm2(x * 0.22 + 19, y * 0.22 + 7, 2) - 0.5) * 2.0;
      const crinkle = clamp01(1.0 - (n1 * 0.65 + n2 * 0.35) * 1.45);
      const seamX = x % 64 < 2 ? 0.45 : 1.0;
      const seamY = y % 64 < 2 ? 0.45 : 1.0;
      const seam = Math.min(seamX, seamY);

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.round((204 + crinkle * 48) * seam);
      aImg.data[idx + 1] = Math.round((142 + crinkle * 44) * seam);
      aImg.data[idx + 2] = Math.round((28 + crinkle * 24) * seam);
      aImg.data[idx + 3] = 255;

      const bVal = Math.round(crinkle * 230 * seam);
      bImg.data[idx] = bVal;
      bImg.data[idx + 1] = bVal;
      bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(aImg, 0, 0);
  bctx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = maxAnisotropy;
  return { map, bumpMap };
}

export function createSolarPanelTexture(
  maxAnisotropy: number,
  variant: 'BLUE_GAAS' | 'ISS_COPPER' = 'BLUE_GAAS',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = variant === 'ISS_COPPER' ? '#1c1208' : '#061124';
  ctx.fillRect(0, 0, 512, 256);

  const cols = 12;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 256 / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + 3;
      const y = r * ch + 3;
      const wCell = cw - 6;
      const hCell = ch - 6;

      const grad = ctx.createLinearGradient(x, y, x + wCell, y + hCell);
      if (variant === 'ISS_COPPER') {
        grad.addColorStop(0, '#5e3410');
        grad.addColorStop(0.5, '#925218');
        grad.addColorStop(1, '#47250b');
      } else {
        grad.addColorStop(0, '#0f2854');
        grad.addColorStop(0.5, '#133772');
        grad.addColorStop(1, '#0b1e3f');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, wCell, hCell);

      ctx.strokeStyle =
        variant === 'ISS_COPPER' ? 'rgba(253, 224, 175, 0.28)' : 'rgba(186, 230, 253, 0.28)';
      ctx.lineWidth = 1;
      for (let f = 1; f < 4; f++) {
        const fy = y + (hCell * f) / 4;
        ctx.beginPath();
        ctx.moveTo(x, fy);
        ctx.lineTo(x + wCell, fy);
        ctx.stroke();
      }
      ctx.fillStyle =
        variant === 'ISS_COPPER' ? 'rgba(251, 191, 36, 0.48)' : 'rgba(226, 232, 240, 0.45)';
      ctx.fillRect(x + wCell * 0.48, y, 1.5, hCell);
    }
  }

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  for (let s = 1; s < 3; s++) {
    const sx = (512 * s) / 3;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, 256);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createRocketStageTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, '#cbd5e1');
  grad.addColorStop(0.5, '#e2e8f0');
  grad.addColorStop(1, '#b8c4d4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 256, 36);
  ctx.fillRect(0, 214, 256, 42);

  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#0f172a' : '#f1f5f9';
    ctx.fillRect(i * 32, 42, 32, 22);
  }

  ctx.fillStyle = 'rgba(248, 250, 252, 0.65)';
  ctx.fillRect(0, 82, 256, 56);
  ctx.fillStyle = '#64748b';
  ctx.fillRect(118, 36, 12, 178);

  ctx.strokeStyle = 'rgba(30, 41, 59, 0.36)';
  ctx.lineWidth = 1.5;
  for (let y = 74; y < 212; y += 34) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createStarGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.24, 'rgba(241, 245, 249, 0.8)');
  grad.addColorStop(0.6, 'rgba(186, 230, 253, 0.16)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSunGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 2, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255, 255, 250, 1)');
  grad.addColorStop(0.08, 'rgba(255, 245, 214, 0.96)');
  grad.addColorStop(0.22, 'rgba(253, 216, 148, 0.42)');
  grad.addColorStop(0.5, 'rgba(251, 146, 60, 0.12)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
