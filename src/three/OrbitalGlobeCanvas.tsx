import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { altitudeToSceneRadius, propagateKeplerianPosition } from '../lib/orbitalMath';
import type {
  ConjunctionEvent,
  ObjectCategory,
  OrbitalObject,
  OrbitRegime,
} from '../types/orbital';
import {
  AMBIENT_DEBRIS_COUNT,
  computeIndiaCameraPosition,
  computeSolarCameraPosition,
  ISRO_RADAR_SITES,
  latLonToSceneNormal,
  shouldShowDebrisCloud,
  type CameraPreset,
} from '../lib/globeMetadata';
import {
  computeEclipticOrbitPoints,
  computeSolarEphemeris,
  getEclipticCardinalMarkers,
  type SolarEphemeris,
} from '../lib/solarRevolution';
import {
  createEarthTextures,
  createMliFoilTexture,
  createRocketStageTexture,
  createSolarPanelTexture,
  createStarGlowTexture,
  createSunGlowTexture,
} from './proceduralTextures';
import {
  createStudioRenderer,
  detectSoftwareWebGL,
  scheduleAfterDraw,
} from './softwareWebgl';

export interface OrbitalGlobeProps {
  objects: OrbitalObject[];
  conjunctions: ConjunctionEvent[];
  selectedObjectId: number | null;
  selectedConjunctionId: number | null;
  timeScale: number;
  isPaused: boolean;
  regimeFilter: 'ALL' | OrbitRegime;
  visibleCategories: ObjectCategory[];
  showOrbits: boolean;
  showRadarSites: boolean;
  showLabels?: boolean;
  showEcliptic?: boolean;
  cameraPreset: CameraPreset;
  cameraNonce?: number;
  focusNonce?: number;
  simElapsedRef?: MutableRefObject<number>;
  onSelectObject: (objectId: number) => void;
  onSolarEphemerisUpdate?: (eph: SolarEphemeris) => void;
}

interface HoveredTargetInfo {
  object: OrbitalObject;
  x: number;
  y: number;
}

type SpacecraftArchetype = 'STATION' | 'TELESCOPE' | 'CONSTELLATION' | 'BUS';

const EARTH_RADIUS_SCENE = 10;

const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _vec3D = new THREE.Vector3();
const _vec3E = new THREE.Vector3();
const _basisRight = new THREE.Vector3();
const _basisForward = new THREE.Vector3();
const _basisNadir = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scaleVec = new THREE.Vector3(1, 1, 1);
const _euler = new THREE.Euler();
const _color = new THREE.Color();

function classifySpacecraftArchetype(obj: OrbitalObject): SpacecraftArchetype {
  const upper = obj.name.toUpperCase();
  if (/BHARATIYA|ANTARIKSH|BAS-|GAGANYAAN|TESTBED|ORBITAL|ISS|ZARYA|TIANHE|TIANGONG|\bCSS\b|STATION/.test(upper)) {
    return 'STATION';
  }
  if (/ASTROSAT|CARTOSAT|OCEANSAT|RESOURCESAT|RISAT|NISAR|XPOSAT|SARAL|MEGHA|TRISHNA|ANVESH|SCATSAT|ADITYA|HST|HUBBLE|SENTINEL|NOAA|TERRA|AQUA|LANDSAT|METOP|ENVISAT|SPOT|JASON/.test(upper)) {
    return 'TELESCOPE';
  }
  if (/EOS-|NAVIC|IRNSS|NVS-|INSAT|GSAT|CMS-|STARLINK|ONEWEB|IRIDIUM|KUIPER/.test(upper)) {
    return 'CONSTELLATION';
  }
  return 'BUS';
}

interface SatelliteSharedAssets {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  build: (archetype: SpacecraftArchetype) => THREE.Group;
}

function createSatelliteSharedAssets(
  solarTex: THREE.CanvasTexture,
  issSolarTex: THREE.CanvasTexture,
  mliMap: THREE.CanvasTexture,
  mliBump: THREE.CanvasTexture,
  envMap: THREE.Texture,
): SatelliteSharedAssets {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    if (m instanceof THREE.MeshStandardMaterial) {
      m.envMap = envMap;
      m.envMapIntensity = 0.95;
    }
    materials.push(m);
    return m;
  };

  // Shared Aerospace Materials
  const mliGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: mliMap,
      bumpMap: mliBump,
      bumpScale: 0.025,
      metalness: 0.88,
      roughness: 0.28,
    }),
  );

  const titaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbe4ee,
      metalness: 0.82,
      roughness: 0.24,
    }),
  );

  const whiteThermalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.12,
      roughness: 0.42,
    }),
  );

  const darkCarbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.62,
      roughness: 0.46,
    }),
  );

  const nozzleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.9,
      roughness: 0.34,
    }),
  );

  const lensMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f3b75,
      metalness: 0.15,
      roughness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    }),
  );

  const dishMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.42,
      roughness: 0.28,
      side: THREE.DoubleSide,
    }),
  );

  const blueWingMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: solarTex,
      metalness: 0.35,
      roughness: 0.18,
      clearcoat: 0.65,
      clearcoatRoughness: 0.12,
    }),
  );

  const issWingMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: issSolarTex,
      metalness: 0.38,
      roughness: 0.22,
      clearcoat: 0.5,
      clearcoatRoughness: 0.15,
    }),
  );

  const beaconCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    }),
  );

  const thrusterBlueMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.8,
      roughness: 0.15,
    }),
  );

  // --- Shared Geometries for BUS archetype ---
  const busGeo = trackGeo(new THREE.CylinderGeometry(0.2, 0.2, 0.4, 8));
  const collarGeo = trackGeo(new THREE.CylinderGeometry(0.17, 0.21, 0.09, 12));
  const radiatorGeo = trackGeo(new THREE.BoxGeometry(0.024, 0.24, 0.22));
  const baffleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.1, 0.16, 16));
  baffleGeo.rotateX(Math.PI / 2);
  const lensGeo = trackGeo(new THREE.CircleGeometry(0.068, 16));
  const dishGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.08, 0.015),
        new THREE.Vector2(0.14, 0.052),
        new THREE.Vector2(0.17, 0.095),
      ],
      20,
    ),
  );
  dishGeo.rotateX(-Math.PI / 2);
  const mastGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.015, 0.15, 8));
  mastGeo.rotateX(Math.PI / 2);
  const nozzleGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.032, 0.0),
        new THREE.Vector2(0.05, -0.045),
        new THREE.Vector2(0.1, -0.15),
        new THREE.Vector2(0.086, -0.15),
        new THREE.Vector2(0.032, -0.04),
      ],
      16,
    ),
  );
  const yokeGeo = trackGeo(new THREE.CylinderGeometry(0.016, 0.016, 1.72, 8));
  yokeGeo.rotateZ(Math.PI / 2);
  const wingGeo = trackGeo(new THREE.BoxGeometry(0.64, 0.016, 0.26));
  const wingFrameGeo = trackGeo(new THREE.BoxGeometry(0.66, 0.012, 0.275));
  const beaconGeo = trackGeo(new THREE.SphereGeometry(0.032, 8, 8));

  // --- Shared Geometries for STATION (ISS / Tianhe) archetype ---
  const issTrussGeo = trackGeo(new THREE.BoxGeometry(1.75, 0.045, 0.055));
  const issCoreGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.82, 14));
  const issCrossLabGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.075, 0.44, 12));
  issCrossLabGeo.rotateZ(Math.PI / 2);
  const issNodeGeo = trackGeo(new THREE.SphereGeometry(0.11, 12, 10));
  const issWingGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.012, 0.56));
  const issWingMastGeo = trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 1.18, 6));
  issWingMastGeo.rotateX(Math.PI / 2);
  const issRadGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.012, 0.34));

  // --- Shared Geometries for TELESCOPE (Hubble / Sentinel) archetype ---
  const scopeTubeGeo = trackGeo(new THREE.CylinderGeometry(0.165, 0.175, 0.64, 18));
  const scopeLipGeo = trackGeo(new THREE.CylinderGeometry(0.175, 0.175, 0.14, 18));
  const scopeAftGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.17, 0.22, 14));
  const scopeYokeGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 1.56, 8));
  scopeYokeGeo.rotateZ(Math.PI / 2);
  const scopeWingGeo = trackGeo(new THREE.BoxGeometry(0.56, 0.015, 0.24));

  // --- Shared Geometries for CONSTELLATION (Starlink / OneWeb) archetype ---
  const flatChassisGeo = trackGeo(new THREE.BoxGeometry(0.38, 0.44, 0.05));
  const flatArrayDeckGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.36, 0.025));
  const flatWingGeo = trackGeo(new THREE.BoxGeometry(0.78, 0.34, 0.014));
  const flatThrusterGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.025, 0.03));

  const build = (archetype: SpacecraftArchetype): THREE.Group => {
    const group = new THREE.Group();

    if (archetype === 'STATION') {
      // Integrated Truss Backbone along X
      group.add(new THREE.Mesh(issTrussGeo, titaniumMat));

      // Pressurized axial habitation & science core along Y (velocity vector)
      const core = new THREE.Mesh(issCoreGeo, whiteThermalMat);
      group.add(core);

      const fwdNode = new THREE.Mesh(issNodeGeo, mliGoldMat);
      fwdNode.position.set(0, 0.24, 0);
      group.add(fwdNode);

      const crossLabs = new THREE.Mesh(issCrossLabGeo, whiteThermalMat);
      crossLabs.position.set(0, 0.24, 0);
      group.add(crossLabs);

      const aftDock = new THREE.Mesh(collarGeo, mliGoldMat);
      aftDock.position.set(0, -0.42, 0);
      group.add(aftDock);

      // 8 ISS Copper-Amber Solar Array Wings (4 Port, 4 Starboard)
      const xOffsets = [-0.74, -0.52, 0.52, 0.74];
      for (const xo of xOffsets) {
        const mast = new THREE.Mesh(issWingMastGeo, darkCarbonMat);
        mast.position.set(xo, 0, 0);
        group.add(mast);

        const wingTop = new THREE.Mesh(issWingGeo, issWingMat);
        wingTop.position.set(xo, 0, -0.34);
        group.add(wingTop);

        const wingBot = new THREE.Mesh(issWingGeo, issWingMat);
        wingBot.position.set(xo, 0, 0.34);
        group.add(wingBot);
      }

      // White Thermal Radiators
      for (const xr of [-0.26, 0.26]) {
        const rad = new THREE.Mesh(issRadGeo, whiteThermalMat);
        rad.position.set(xr, -0.1, -0.2);
        group.add(rad);
      }

      const beacon = new THREE.Mesh(beaconGeo, beaconCyanMat);
      beacon.position.set(0, 0.44, 0.06);
      group.add(beacon);
      return group;
    }

    if (archetype === 'TELESCOPE') {
      const tube = new THREE.Mesh(scopeTubeGeo, titaniumMat);
      tube.position.y = 0.05;
      group.add(tube);

      const sunshade = new THREE.Mesh(scopeLipGeo, darkCarbonMat);
      sunshade.position.y = 0.42;
      sunshade.rotation.x = 0.22;
      group.add(sunshade);

      const primaryOptics = new THREE.Mesh(lensGeo, lensMat);
      primaryOptics.position.set(0, 0.38, 0);
      primaryOptics.rotation.x = -Math.PI / 2;
      group.add(primaryOptics);

      const aftBay = new THREE.Mesh(scopeAftGeo, mliGoldMat);
      aftBay.position.y = -0.34;
      group.add(aftBay);

      const nadirPayload = new THREE.Mesh(baffleGeo, darkCarbonMat);
      nadirPayload.position.set(0, -0.05, 0.16);
      group.add(nadirPayload);

      group.add(new THREE.Mesh(scopeYokeGeo, titaniumMat));
      const leftWing = new THREE.Mesh(scopeWingGeo, blueWingMat);
      leftWing.position.set(-0.54, 0, 0);
      leftWing.rotation.x = 0.35;
      group.add(leftWing);

      const rightWing = new THREE.Mesh(scopeWingGeo, blueWingMat);
      rightWing.position.set(0.54, 0, 0);
      rightWing.rotation.x = 0.35;
      group.add(rightWing);

      const dish = new THREE.Mesh(dishGeo, dishMat);
      dish.position.set(0, -0.22, -0.24);
      group.add(dish);

      const beacon = new THREE.Mesh(beaconGeo, beaconCyanMat);
      beacon.position.set(0, 0.35, -0.14);
      group.add(beacon);
      return group;
    }

    if (archetype === 'CONSTELLATION') {
      const chassis = new THREE.Mesh(flatChassisGeo, darkCarbonMat);
      group.add(chassis);

      // Nadir Ka/Ku phased-array deck (+Z facing Earth)
      const arrayDeck = new THREE.Mesh(flatArrayDeckGeo, titaniumMat);
      arrayDeck.position.set(0, 0, 0.032);
      group.add(arrayDeck);

      // Single cantilevered solar array wing
      const wing = new THREE.Mesh(flatWingGeo, blueWingMat);
      wing.position.set(0.54, 0.08, -0.02);
      wing.rotation.y = -0.18;
      group.add(wing);

      const hallThruster = new THREE.Mesh(flatThrusterGeo, thrusterBlueMat);
      hallThruster.position.set(0, -0.23, 0);
      group.add(hallThruster);

      const beacon = new THREE.Mesh(beaconGeo, beaconCyanMat);
      beacon.position.set(-0.14, 0.2, 0.04);
      group.add(beacon);
      return group;
    }

    // Default BUS archetype (Comm / Nav / Earth-Obs Bus)
    group.add(new THREE.Mesh(busGeo, mliGoldMat));

    const topCollar = new THREE.Mesh(collarGeo, darkCarbonMat);
    topCollar.position.y = 0.24;
    group.add(topCollar);

    const radL = new THREE.Mesh(radiatorGeo, titaniumMat);
    radL.position.set(-0.2, 0, 0);
    group.add(radL);
    const radR = new THREE.Mesh(radiatorGeo, titaniumMat);
    radR.position.set(0.2, 0, 0);
    group.add(radR);

    // Nadir optical baffle (+Z faces Earth)
    const baffle = new THREE.Mesh(baffleGeo, darkCarbonMat);
    baffle.position.set(0, 0.02, 0.24);
    group.add(baffle);
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.set(0, 0.02, 0.322);
    group.add(lens);

    // Zenith parabolic high-gain dish (-Z)
    const dish = new THREE.Mesh(dishGeo, dishMat);
    dish.position.set(0, 0.09, -0.22);
    group.add(dish);
    const feedMast = new THREE.Mesh(mastGeo, titaniumMat);
    feedMast.position.set(0, 0.09, -0.3);
    group.add(feedMast);

    // Apogee thruster nozzle (-Y)
    const nozzle = new THREE.Mesh(nozzleGeo, nozzleMat);
    nozzle.position.y = -0.2;
    group.add(nozzle);

    // Articulated solar wings
    group.add(new THREE.Mesh(yokeGeo, titaniumMat));
    const leftFrame = new THREE.Mesh(wingFrameGeo, darkCarbonMat);
    leftFrame.position.set(-0.58, 0, 0);
    group.add(leftFrame);
    const leftWing = new THREE.Mesh(wingGeo, blueWingMat);
    leftWing.position.set(-0.58, 0.005, 0);
    group.add(leftWing);

    const rightFrame = new THREE.Mesh(wingFrameGeo, darkCarbonMat);
    rightFrame.position.set(0.58, 0, 0);
    group.add(rightFrame);
    const rightWing = new THREE.Mesh(wingGeo, blueWingMat);
    rightWing.position.set(0.58, 0.005, 0);
    group.add(rightWing);

    const beacon = new THREE.Mesh(beaconGeo, beaconCyanMat);
    beacon.position.set(0, 0.3, 0.11);
    group.add(beacon);

    return group;
  };

  return { geometries, materials, build };
}

interface RocketBodySharedAssets {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  build: () => THREE.Group;
}

function createRocketBodySharedAssets(
  stageTex: THREE.CanvasTexture,
  envMap: THREE.Texture,
): RocketBodySharedAssets {
  const tankGeo = new THREE.CylinderGeometry(0.155, 0.16, 0.64, 18);
  const tankMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: stageTex,
    metalness: 0.42,
    roughness: 0.42,
    envMap,
    envMapIntensity: 0.9,
  });

  const adapterGeo = new THREE.CylinderGeometry(0.1, 0.155, 0.14, 16);
  const adapterMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.72,
    roughness: 0.36,
    envMap,
    envMapIntensity: 0.9,
  });

  const clampRingGeo = new THREE.TorusGeometry(0.156, 0.014, 8, 20);
  clampRingGeo.rotateX(Math.PI / 2);
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xb45309,
    metalness: 0.85,
    roughness: 0.28,
    envMap,
    envMapIntensity: 1.0,
  });

  const feedlineGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.56, 8);

  const bellPoints = [
    new THREE.Vector2(0.048, 0.0),
    new THREE.Vector2(0.038, -0.04),
    new THREE.Vector2(0.095, -0.14),
    new THREE.Vector2(0.128, -0.25),
    new THREE.Vector2(0.114, -0.25),
    new THREE.Vector2(0.04, -0.05),
  ];
  const bellGeo = new THREE.LatheGeometry(bellPoints, 18);
  const bellMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.9,
    roughness: 0.32,
    envMap,
    envMapIntensity: 0.95,
  });

  const turbopumpGeo = new THREE.CylinderGeometry(0.02, 0.028, 0.18, 10);

  const beaconGeo = new THREE.SphereGeometry(0.032, 8, 8);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.05,
    roughness: 0.25,
  });

  const build = () => {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(tankGeo, tankMat));

    const forwardAdapter = new THREE.Mesh(adapterGeo, adapterMat);
    forwardAdapter.position.y = 0.39;
    group.add(forwardAdapter);

    const clampRing = new THREE.Mesh(clampRingGeo, copperMat);
    clampRing.position.y = 0.32;
    group.add(clampRing);

    const feedline = new THREE.Mesh(feedlineGeo, copperMat);
    feedline.position.set(0.158, 0, 0);
    group.add(feedline);

    const bell = new THREE.Mesh(bellGeo, bellMat);
    bell.position.y = -0.32;
    group.add(bell);

    const turbo = new THREE.Mesh(turbopumpGeo, bellMat);
    turbo.position.set(-0.08, -0.39, 0);
    turbo.rotation.z = 0.14;
    group.add(turbo);

    const beacon = new THREE.Mesh(beaconGeo, beaconMat);
    beacon.position.set(0, 0.46, 0);
    group.add(beacon);
    return group;
  };

  return {
    geometries: [tankGeo, adapterGeo, clampRingGeo, feedlineGeo, bellGeo, turbopumpGeo, beaconGeo],
    materials: [tankMat, adapterMat, copperMat, bellMat, beaconMat],
    build,
  };
}

// 3 Realistic Space Debris Fragment Morphologies
function createDebrisHullPlateGeometry(): THREE.BufferGeometry {
  // Curved sheared aluminum fairing skin fragment
  const geo = new THREE.CylinderGeometry(0.11, 0.11, 0.14, 6, 2, true, 0, Math.PI * 0.65);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = Math.sin(x * 37.1 + y * 53.3 + z * 19.7) * 43758.54;
    const n = h - Math.floor(h);
    pos.setXYZ(i, x * (0.8 + n * 0.45), y * (0.75 + n * 0.6), z * (0.85 + n * 0.4));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createDebrisFoilShredGeometry(): THREE.BufferGeometry {
  // Crumpled Kapton thermal blanket shard
  const geo = new THREE.IcosahedronGeometry(0.082, 0);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = Math.sin(x * 41.3 + y * 29.7 + z * 53.1) * 43758.54;
    const n = h - Math.floor(h);
    const warp = 0.65 + n * 0.85;
    pos.setXYZ(i, x * warp * 1.55, y * warp * 0.34, z * warp * 1.25);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createDebrisStrutGeometry(): THREE.BufferGeometry {
  // Broken twisted structural truss / solar-array spar
  const geo = new THREE.BoxGeometry(0.18, 0.026, 0.052, 3, 1, 1);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bend = x * x * 1.4;
    const h = Math.sin(x * 61.7 + y * 17.3 + z * 43.9) * 19283.41;
    const n = (h - Math.floor(h)) * 0.35;
    pos.setXYZ(i, x, y + bend * 0.25 + n * 0.015, z * (0.8 + n));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildOrbitLoopGeometry(obj: OrbitalObject, segments = 96): THREE.BufferGeometry {
  const periodSec = Math.max(60, obj.periodMin * 60);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * periodSec;
    const p = propagateKeplerianPosition(obj, t, EARTH_RADIUS_SCENE);
    pts.push(new THREE.Vector3(p.x, p.y, p.z));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

function buildBeltRingGeometry(radius: number, segments = 128): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

interface AmbientDebrisSeed {
  altitudeKm: number;
  inclinationDeg: number;
  eccentricity: number;
  raanDeg: number;
  argPerigeeDeg: number;
  meanAnomalyDeg: number;
  scale: number;
  tumbleSpeed: number;
  kind: 0 | 1 | 2;
}

function createAmbientDebrisSeeds(count: number): AmbientDebrisSeed[] {
  const seeds: AmbientDebrisSeed[] = [];
  const GOLDEN_ANGLE_DEG = 137.50776405;
  const SILVER_ANGLE_DEG = 222.49223595;

  for (let i = 0; i < count; i++) {
    // Low-discrepancy stratified + golden-angle coverage so orbits crowd uniformly over the full sphere
    const frac = (i + 0.5) / count;
    const h1 = Math.sin(i * 12.9898 + 0.5) * 43758.5453;
    const r1 = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 78.233 + 1.7) * 24634.6345;
    const r2 = h2 - Math.floor(h2);
    const h3 = Math.sin(i * 39.425 + 4.1) * 19532.1234;
    const r3 = h3 - Math.floor(h3);

    const band = i % 20;
    let altitudeKm: number;
    let inclinationDeg: number;

    if (band < 14) {
      // 70% LEO shell distributed uniformly across equatorial, mid-inclination, and polar/SSO shells
      altitudeKm = 385 + ((frac * 17 + r1 * 0.15) % 1) * 895;
      const shellMode = i % 3;
      if (shellMode === 0) {
        inclinationDeg = 8 + r2 * 26;
      } else if (shellMode === 1) {
        inclinationDeg = 38 + r2 * 24;
      } else {
        inclinationDeg = 76 + r2 * 23;
      }
    } else if (band < 17) {
      // 15% MEO NavIC/GNSS shell
      altitudeKm = 18600 + r1 * 3400;
      inclinationDeg = 22 + r2 * 38;
    } else {
      // 15% GEO belt
      altitudeKm = 35640 + r1 * 290;
      inclinationDeg = r2 * 9.5;
    }

    seeds.push({
      altitudeKm,
      inclinationDeg,
      eccentricity: r3 * 0.012,
      raanDeg: (i * GOLDEN_ANGLE_DEG) % 360,
      argPerigeeDeg: (i * 83.17) % 360,
      meanAnomalyDeg: (i * SILVER_ANGLE_DEG + r1 * 19) % 360,
      scale: 0.62 + r1 * 0.64,
      tumbleSpeed: 0.6 + r2 * 1.6,
      kind: (i % 3) as 0 | 1 | 2,
    });
  }
  return seeds;
}

export function OrbitalGlobeCanvas(props: OrbitalGlobeProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const [hovered, setHovered] = useState<HoveredTargetInfo | null>(null);

  const camTransitionRef = useRef<{
    active: boolean;
    desiredPos: THREE.Vector3;
    desiredTarget: THREE.Vector3;
  }>({
    active: false,
    desiredPos: new THREE.Vector3(24, 14, 27),
    desiredTarget: new THREE.Vector3(0, 0, 0),
  });

  const prevPresetRef = useRef(props.cameraPreset);
  const prevCamNonceRef = useRef(props.cameraNonce);
  const prevConjRef = useRef(props.selectedConjunctionId);
  const prevObjRef = useRef(props.selectedObjectId);
  const prevFocusRef = useRef(props.focusNonce);
  const localSimElapsedRef = useRef(0);
  const activeSimRef = props.simElapsedRef ?? localSimElapsedRef;
  const solarEphemerisRef = useRef<SolarEphemeris>(
    computeSolarEphemeris(Date.now()),
  );
  const syncCatalogRef = useRef<(() => void) | null>(null);
  const earthGroupRef = useRef<THREE.Group | null>(null);
  const radarLabelElsRef = useRef<(HTMLDivElement | null)[]>([]);
  const tcaLabelElRef = useRef<HTMLDivElement | null>(null);
  const selectedLabelElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    syncCatalogRef.current?.();
  }, [
    props.objects,
    props.conjunctions,
    props.selectedObjectId,
    props.selectedConjunctionId,
    props.regimeFilter,
    props.visibleCategories,
    props.showOrbits,
    props.showRadarSites,
  ]);

  useEffect(() => {
    const camState = camTransitionRef.current;
    const focusTriggered = props.focusNonce !== prevFocusRef.current;
    const presetChanged =
      props.cameraPreset !== prevPresetRef.current ||
      props.cameraNonce !== prevCamNonceRef.current;
    const conjChanged = props.selectedConjunctionId !== prevConjRef.current;
    const objChanged = props.selectedObjectId !== prevObjRef.current;

    prevFocusRef.current = props.focusNonce;
    prevPresetRef.current = props.cameraPreset;
    prevCamNonceRef.current = props.cameraNonce;
    prevConjRef.current = props.selectedConjunctionId;
    prevObjRef.current = props.selectedObjectId;

    if (presetChanged && props.cameraPreset !== 'CONJUNCTION') {
      if (props.cameraPreset === 'GLOBAL') {
        camState.desiredPos.set(24, 14, 27);
        camState.desiredTarget.set(0, 0, 0);
        camState.active = true;
      } else if (props.cameraPreset === 'INDIA') {
        const indiaPos = computeIndiaCameraPosition(
          earthGroupRef.current?.rotation.y ?? 0,
          33.5,
        );
        camState.desiredPos.set(indiaPos.x, indiaPos.y, indiaPos.z);
        camState.desiredTarget.set(0, 0, 0);
        camState.active = true;
      } else if (props.cameraPreset === 'SOLAR') {
        const solarPos = computeSolarCameraPosition(
          solarEphemerisRef.current.sunDirectionNorm,
          38.0,
        );
        camState.desiredPos.set(solarPos.x, solarPos.y, solarPos.z);
        camState.desiredTarget.set(0, 0, 0);
        camState.active = true;
      } else if (props.cameraPreset === 'LEO') {
        camState.desiredPos.set(15, 7, 16.5);
        camState.desiredTarget.set(0, 0, 0);
        camState.active = true;
      } else if (props.cameraPreset === 'POLAR') {
        camState.desiredPos.set(2, 31, 8);
        camState.desiredTarget.set(0, 0, 0);
        camState.active = true;
      } else if (props.cameraPreset === 'EQUATORIAL') {
        camState.desiredPos.set(0, 2.5, 39);
        camState.desiredTarget.set(0, 0, 0);
        camState.active = true;
      }
    }

    if (
      (conjChanged || (presetChanged && props.cameraPreset === 'CONJUNCTION')) &&
      props.selectedConjunctionId !== null
    ) {
      const conj = props.conjunctions.find(
        (c) => c.id === props.selectedConjunctionId,
      );
      if (conj) {
        const primary = props.objects.find((o) => o.id === conj.primaryId);
        if (primary) {
          const p = propagateKeplerianPosition(
            primary,
            activeSimRef.current,
            EARTH_RADIUS_SCENE,
          );
          _vec3A.set(p.x, p.y, p.z);
          _vec3B.copy(_vec3A).normalize();
          camState.desiredTarget.copy(_vec3A).multiplyScalar(0.58);
          camState.desiredPos
            .copy(_vec3A)
            .addScaledVector(_vec3B, 7.2)
            .add(_vec3C.set(3.0, 2.4, 3.0));
          camState.active = true;
        }
      }
    } else if ((objChanged || focusTriggered) && props.selectedObjectId !== null) {
      const obj = props.objects.find((o) => o.id === props.selectedObjectId);
      if (obj) {
        const p = propagateKeplerianPosition(
          obj,
          activeSimRef.current,
          EARTH_RADIUS_SCENE,
        );
        _vec3A.set(p.x, p.y, p.z);
        _vec3B.copy(_vec3A).normalize();
        camState.desiredTarget.copy(_vec3A).multiplyScalar(0.5);
        camState.desiredPos
          .copy(_vec3A)
          .addScaledVector(_vec3B, 7.6)
          .add(_vec3C.set(2.8, 2.0, 2.8));
        camState.active = true;
      }
    }
  }, [
    props.cameraPreset,
    props.cameraNonce,
    props.selectedConjunctionId,
    props.selectedObjectId,
    props.focusNonce,
    props.conjunctions,
    props.objects,
    activeSimRef,
  ]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const { renderer, pmremEnv } = createStudioRenderer(container, isSoftwareGl);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#02040a');
    scene.fog = new THREE.FogExp2('#02040a', 0.002);

    const camera = new THREE.PerspectiveCamera(
      45,
      (container.clientWidth || 1000) / (container.clientHeight || 700),
      0.1,
      460,
    );
    camera.position.set(24, 14, 27);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 12.6;
    controls.maxDistance = 85;
    controls.enablePan = true;

    controls.addEventListener('start', () => {
      camTransitionRef.current.active = false;
    });

    // Dramatic side-lit ~85° orbital solar illumination for crisp day/night terminator
    const hemiLight = new THREE.HemisphereLight(0x60a5fa, 0x020617, 0.025);
    scene.add(hemiLight);

    const initialEpochMs = Date.now() + activeSimRef.current * 1000;
    const initialSolar = computeSolarEphemeris(initialEpochMs);
    solarEphemerisRef.current = initialSolar;

    const sunDirVector = new THREE.Vector3(
      initialSolar.sunDirectionNorm.x,
      initialSolar.sunDirectionNorm.y,
      initialSolar.sunDirectionNorm.z,
    );
    const sunDirUniform = { value: sunDirVector };

    const sunKey = new THREE.DirectionalLight(0xfff5e4, 2.75);
    sunKey.position.copy(sunDirVector).multiplyScalar(175);
    if (!isSoftwareGl) {
      sunKey.castShadow = true;
      sunKey.shadow.mapSize.set(1024, 1024);
      sunKey.shadow.camera.left = -25;
      sunKey.shadow.camera.right = 25;
      sunKey.shadow.camera.top = 25;
      sunKey.shadow.camera.bottom = -25;
      sunKey.shadow.bias = -0.0005;
    }
    scene.add(sunKey);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const {
      albedoMap,
      roughnessMap,
      bumpMap,
      nightLightsMap,
      cloudMap,
    } = createEarthTextures(maxAnisotropy);
    const mliFoil = createMliFoilTexture(maxAnisotropy);
    const solarTex = createSolarPanelTexture(maxAnisotropy, 'BLUE_GAAS');
    const issSolarTex = createSolarPanelTexture(maxAnisotropy, 'ISS_COPPER');
    const stageTex = createRocketStageTexture(maxAnisotropy);
    const starTex = createStarGlowTexture();
    const sunGlowTex = createSunGlowTexture();

    // Distant physical Sun corona aligned with live sunDirVector
    const sunMat = new THREE.SpriteMaterial({
      map: sunGlowTex,
      color: 0xfff8eb,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const sunSprite = new THREE.Sprite(sunMat);
    sunSprite.position.copy(sunDirVector).multiplyScalar(175);
    sunSprite.scale.set(28, 28, 1);
    scene.add(sunSprite);

    // Multi-spectral deep-space starfield + inclined Milky Way galactic dust band
    const starCount = 2800;
    const starGeo = new THREE.BufferGeometry();
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    const galacticEuler = new THREE.Euler(0.46, 0.25, -0.35);

    for (let i = 0; i < starCount; i++) {
      const h1 = Math.sin(i * 12.9898 + 0.5) * 43758.54;
      const r1 = h1 - Math.floor(h1);
      const h2 = Math.sin(i * 78.233 + 1.9) * 29183.12;
      const r2 = h2 - Math.floor(h2);
      const h3 = Math.sin(i * 45.164 + 3.1) * 19283.47;
      const r3 = h3 - Math.floor(h3);

      const isMilkyWay = i % 3 === 0;
      const theta = r1 * Math.PI * 2;
      const phi = isMilkyWay
        ? Math.PI / 2 + (r2 - 0.5) * 0.34
        : Math.acos(2 * r2 - 1);
      const r = 135 + r3 * 120;

      _vec3A.set(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi),
        r * Math.sin(phi) * Math.sin(theta),
      );
      if (isMilkyWay) _vec3A.applyEuler(galacticEuler);

      starPos[i * 3] = _vec3A.x;
      starPos[i * 3 + 1] = _vec3A.y;
      starPos[i * 3 + 2] = _vec3A.z;

      const bright = 0.52 + r3 * 0.48;
      if (r1 < 0.22) {
        _color.setRGB(0.76 * bright, 0.88 * bright, 1.0 * bright);
      } else if (r1 < 0.68) {
        _color.setRGB(0.95 * bright, 0.97 * bright, 1.0 * bright);
      } else if (r1 < 0.88) {
        _color.setRGB(1.0 * bright, 0.93 * bright, 0.8 * bright);
      } else {
        _color.setRGB(1.0 * bright, 0.82 * bright, 0.65 * bright);
      }
      starCol[i * 3] = _color.r;
      starCol[i * 3 + 1] = _color.g;
      starCol[i * 3 + 2] = _color.b;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    const starMat = new THREE.PointsMaterial({
      size: 1.15,
      map: starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    // Photorealistic Earth Globe (Blue Marble albedo + ocean specular glint + terrain bump + Black Marble night lights + Rayleigh rim)
    const earthGroup = new THREE.Group();
    earthGroupRef.current = earthGroup;
    const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS_SCENE, 80, 60);
    const earthMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: albedoMap,
      roughnessMap,
      roughness: 1.0,
      bumpMap,
      bumpScale: 0.34,
      metalness: 0.03,
      envMapIntensity: 0.0,
      emissive: 0xffb347,
      emissiveMap: nightLightsMap,
      emissiveIntensity: 1.85,
    });

    earthMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDir = sunDirUniform;
      shader.vertexShader =
        'varying vec3 vEarthWorldNormal;\nvarying vec3 vEarthWorldPos;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          vEarthWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          vEarthWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          `,
        );

      shader.fragmentShader =
        'uniform vec3 uSunDir;\nvarying vec3 vEarthWorldNormal;\nvarying vec3 vEarthWorldPos;\n' +
        shader.fragmentShader
          .replace(
            '#include <emissivemap_fragment>',
            `
            #include <emissivemap_fragment>
            float earthSunDot = dot(normalize(vEarthWorldNormal), normalize(uSunDir));
            float earthNightMask = smoothstep(-0.02, -0.26, earthSunDot);
            totalEmissiveRadiance *= earthNightMask;
            `,
          )
          .replace(
            '#include <opaque_fragment>',
            `
            vec3 earthViewDir = normalize(cameraPosition - vEarthWorldPos);
            vec3 earthWNorm = normalize(vEarthWorldNormal);
            float earthFresnel = pow(1.0 - max(0.0, dot(earthWNorm, earthViewDir)), 3.8);
            float earthSunLit = smoothstep(-0.14, 0.38, earthSunDot);
            float earthTwilight = exp(-pow((earthSunDot + 0.01) / 0.12, 2.0));
            outgoingLight += vec3(0.22, 0.54, 0.96) * earthFresnel * earthSunLit * 0.58;
            outgoingLight += vec3(0.95, 0.42, 0.14) * earthFresnel * earthTwilight * 0.24;
            outgoingLight += vec3(0.06, 0.28, 0.24) * pow(earthFresnel, 1.4) * (1.0 - earthSunLit) * 0.14;
            #include <opaque_fragment>
            `,
          );
    };

    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    earthMesh.receiveShadow = !isSoftwareGl;
    earthGroup.add(earthMesh);

    // Synoptic Cloud Layer with warm amber twilight scatter along terminator
    const cloudGeo = new THREE.SphereGeometry(EARTH_RADIUS_SCENE * 1.01, 64, 48);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudMap,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
    cloudMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDir = sunDirUniform;
      shader.vertexShader =
        'varying vec3 vCloudWorldNormal;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          vCloudWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          `,
        );
      shader.fragmentShader =
        'uniform vec3 uSunDir;\nvarying vec3 vCloudWorldNormal;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
          float cloudSunDot = dot(normalize(vCloudWorldNormal), normalize(uSunDir));
          float cloudTwilight = exp(-pow((cloudSunDot + 0.01) / 0.11, 2.0));
          outgoingLight += vec3(0.92, 0.44, 0.16) * cloudTwilight * 0.18 * diffuseColor.a;
          #include <opaque_fragment>
          `,
        );
    };
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    earthGroup.add(cloudMesh);

    // Sun-aware Rayleigh atmospheric limb scattering shell
    const atmoGeo = new THREE.SphereGeometry(EARTH_RADIUS_SCENE * 1.036, 56, 42);
    const atmoMat = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: sunDirUniform,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying vec3 vWorldNorm;
        void main() {
          vNormalView = normalize(normalMatrix * normal);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewDir = normalize(-mvPos.xyz);
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying vec3 vWorldNorm;
        void main() {
          float rim = pow(clamp(0.71 - dot(vNormalView, vViewDir), 0.0, 1.0), 3.6);
          float sunDot = dot(normalize(vWorldNorm), normalize(uSunDir));
          float daySide = smoothstep(-0.32, 0.52, sunDot);
          float twilight = exp(-pow((sunDot + 0.02) / 0.16, 2.0));
          vec3 rayleighBlue = vec3(0.22, 0.6, 1.0);
          vec3 sunsetAmber = vec3(0.95, 0.44, 0.18);
          vec3 glow = mix(rayleighBlue, sunsetAmber, twilight * 0.38) * rim * (0.08 + 0.92 * daySide);
          float alpha = clamp(rim * (0.1 + 0.72 * daySide), 0.0, 0.74);
          gl_FragColor = vec4(glow, alpha);
        }
      `,
    });
    earthGroup.add(new THREE.Mesh(atmoGeo, atmoMat));

    // Ecliptic Revolution Orbit (Earth annual revolution orbit around Sun, 23.44° tilt)
    const eclipticGroup = new THREE.Group();
    const eclipticRadius = 58;
    const eclipticPts = computeEclipticOrbitPoints(eclipticRadius, 128);
    const eclipticGeo = new THREE.BufferGeometry();
    eclipticGeo.setAttribute('position', new THREE.BufferAttribute(eclipticPts, 3));
    const eclipticMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.36,
    });
    const eclipticLine = new THREE.Line(eclipticGeo, eclipticMat);
    eclipticGroup.add(eclipticLine);

    // Cardinal Seasonal Nodes along 23.44° Ecliptic revolution path
    const cardinalMarkers = getEclipticCardinalMarkers(eclipticRadius);
    const cardinalGeo = new THREE.SphereGeometry(0.42, 10, 8);
    const cardinalColors: Record<string, number> = {
      VERNAL_EQUINOX: 0x10b981, // Spring Green (Mar 21)
      SUMMER_SOLSTICE: 0xf59e0b, // Summer Gold (Jun 21)
      AUTUMNAL_EQUINOX: 0xf97316, // Autumn Copper (Sep 23)
      WINTER_SOLSTICE: 0x38bdf8, // Winter Ice Cyan (Dec 22)
    };
    const cardinalMats: THREE.MeshBasicMaterial[] = [];
    for (const cm of cardinalMarkers) {
      const cMat = new THREE.MeshBasicMaterial({
        color: cardinalColors[cm.key] ?? 0xf59e0b,
      });
      cardinalMats.push(cMat);
      const cMesh = new THREE.Mesh(cardinalGeo, cMat);
      cMesh.position.set(cm.position.x, cm.position.y, cm.position.z);
      eclipticGroup.add(cMesh);
    }

    // Glowing Progress Indicator along the annual revolution orbit
    const annualNodeGeo = new THREE.SphereGeometry(0.68, 12, 10);
    const annualNodeMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
    });
    const annualProgressNode = new THREE.Mesh(annualNodeGeo, annualNodeMat);
    annualProgressNode.position.set(
      sunDirVector.x * eclipticRadius,
      sunDirVector.y * eclipticRadius,
      sunDirVector.z * eclipticRadius,
    );
    eclipticGroup.add(annualProgressNode);
    scene.add(eclipticGroup);

    // Subsolar Point indicator on Earth surface (exact zenith point where Sun is overhead in IST)
    const subsolarRingGeo = new THREE.RingGeometry(0.18, 0.36, 24);
    const subsolarRingMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
    });
    const subsolarRing = new THREE.Mesh(subsolarRingGeo, subsolarRingMat);
    earthGroup.add(subsolarRing);

    // Solar ray beam connecting Sun to Subsolar Point on Earth
    const solarRayGeo = new THREE.BufferGeometry();
    solarRayGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(6), 3),
    );
    const solarRayMat = new THREE.LineBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.22,
    });
    const solarRayLine = new THREE.Line(solarRayGeo, solarRayMat);
    scene.add(solarRayLine);

    // Reference Orbital Regime Belts (LEO 550km, LEO 1200km, MEO 20180km NavIC, GEO 35786km INSAT)
    const beltsGroup = new THREE.Group();
    const beltSpecs = [
      { radius: altitudeToSceneRadius(550, EARTH_RADIUS_SCENE), color: 0x06b6d4, opacity: 0.22 },
      { radius: altitudeToSceneRadius(1200, EARTH_RADIUS_SCENE), color: 0x0e7490, opacity: 0.16 },
      { radius: altitudeToSceneRadius(20180, EARTH_RADIUS_SCENE), color: 0x6366f1, opacity: 0.14 },
      { radius: altitudeToSceneRadius(35786, EARTH_RADIUS_SCENE), color: 0xd97706, opacity: 0.16 },
    ];
    const beltGeos: THREE.BufferGeometry[] = [];
    const beltMats: THREE.LineBasicMaterial[] = [];
    for (const b of beltSpecs) {
      const bGeo = buildBeltRingGeometry(b.radius, 128);
      const bMat = new THREE.LineBasicMaterial({
        color: b.color,
        transparent: true,
        opacity: b.opacity,
      });
      beltsGroup.add(new THREE.LineLoop(bGeo, bMat));
      beltGeos.push(bGeo);
      beltMats.push(bMat);
    }
    scene.add(beltsGroup);

    // ISRO ISTRAC Phased-Array Radar Ground Stations (compact grounded pads + subtle RF cones)
    const radarGroup = new THREE.Group();
    const radarPadGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.04, 8);
    const radarPadMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.72,
      roughness: 0.36,
    });
    const radomeGeo = new THREE.SphereGeometry(0.075, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const radomeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.1,
      roughness: 0.45,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.22,
    });
    const arrayFaceGeo = new THREE.BoxGeometry(0.15, 0.03, 0.11);
    const arrayFaceMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.5,
      roughness: 0.3,
      emissive: 0x22d3ee,
      emissiveIntensity: 0.4,
    });

    const radarConeGeo = new THREE.ConeGeometry(0.85, 2.2, 22, 1, true);
    radarConeGeo.translate(0, 1.1, 0);
    radarConeGeo.rotateX(Math.PI);
    const radarConeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          float fade = pow(clamp(vUv.y, 0.0, 1.0), 1.8);
          gl_FragColor = vec4(0.08, 0.78, 0.94, fade * 0.14);
        }
      `,
    });

    const pulseRingGeo = new THREE.TorusGeometry(0.26, 0.012, 8, 28);
    pulseRingGeo.rotateX(Math.PI / 2);

    const upVec = new THREE.Vector3(0, 1, 0);
    const radarPulseStates: {
      localNormal: THREE.Vector3;
      localPos: THREE.Vector3;
      ring: THREE.Mesh;
      ringMat: THREE.MeshBasicMaterial;
      phase: number;
    }[] = [];

    const radarTrackingLines: {
      line: THREE.Line;
      geo: THREE.BufferGeometry;
    }[] = [];
    const radarTrackMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
    });

    for (let rIdx = 0; rIdx < ISRO_RADAR_SITES.length; rIdx++) {
      const site = ISRO_RADAR_SITES[rIdx];
      const norm = latLonToSceneNormal(site.lat, site.lon);
      const localNormal = new THREE.Vector3(norm.x, norm.y, norm.z).normalize();
      const stationPos = localNormal.clone().multiplyScalar(EARTH_RADIUS_SCENE + 0.025);

      const stationGroup = new THREE.Group();
      stationGroup.position.copy(stationPos);
      stationGroup.quaternion.setFromUnitVectors(upVec, localNormal);

      stationGroup.add(new THREE.Mesh(radarPadGeo, radarPadMat));
      const dome = new THREE.Mesh(radomeGeo, radomeMat);
      dome.position.set(0.04, 0.02, 0.03);
      stationGroup.add(dome);
      const arrayFace = new THREE.Mesh(arrayFaceGeo, arrayFaceMat);
      arrayFace.position.set(-0.03, 0.05, -0.02);
      arrayFace.rotation.x = -0.35;
      stationGroup.add(arrayFace);
      radarGroup.add(stationGroup);

      const cone = new THREE.Mesh(radarConeGeo, radarConeMat);
      cone.position.copy(stationPos);
      cone.quaternion.setFromUnitVectors(upVec, localNormal);
      radarGroup.add(cone);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(pulseRingGeo, ringMat);
      ring.position.copy(stationPos);
      ring.quaternion.setFromUnitVectors(upVec, localNormal);
      radarGroup.add(ring);

      radarPulseStates.push({
        localNormal,
        localPos: stationPos,
        ring,
        ringMat,
        phase: rIdx * 0.2,
      });

      const trackGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const trackLine = new THREE.Line(trackGeo, radarTrackMat);
      trackLine.visible = false;
      scene.add(trackLine);
      radarTrackingLines.push({ line: trackLine, geo: trackGeo });
    }
    earthGroup.add(radarGroup);
    scene.add(earthGroup);

    const orbitsGroup = new THREE.Group();
    scene.add(orbitsGroup);

    // Pooled realistic class-specific Satellites & Rocket Upper Stages
    const satAssets = createSatelliteSharedAssets(
      solarTex,
      issSolarTex,
      mliFoil.map,
      mliFoil.bumpMap,
      pmremEnv,
    );
    const rocketAssets = createRocketBodySharedAssets(stageTex, pmremEnv);
    const heroSatPool = new Map<number, { group: THREE.Group; archetype: SpacecraftArchetype }>();
    const heroRocketPool = new Map<number, THREE.Group>();
    const clickableProxies: THREE.Mesh[] = [];
    const proxyGeo = new THREE.SphereGeometry(0.68, 10, 10);
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    const heroSatGroup = new THREE.Group();
    scene.add(heroSatGroup);

    // Sleek Aerospace HUD Selection Reticle + Nadir Ground Swath Footprint
    const focusGroup = new THREE.Group();
    const focusOuterGeo = new THREE.TorusGeometry(0.76, 0.016, 8, 48);
    const focusInnerGeo = new THREE.TorusGeometry(0.58, 0.012, 8, 48);
    const focusMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const focusOuterRing = new THREE.Mesh(focusOuterGeo, focusMat);
    const focusInnerRing = new THREE.Mesh(focusInnerGeo, focusMat);
    const focusTickGeo = new THREE.BoxGeometry(0.14, 0.02, 0.01);
    for (let t = 0; t < 4; t++) {
      const ang = (t * Math.PI) / 2 + Math.PI / 4;
      const tick = new THREE.Mesh(focusTickGeo, focusMat);
      tick.position.set(Math.cos(ang) * 0.8, Math.sin(ang) * 0.8, 0);
      tick.rotation.z = ang;
      focusGroup.add(tick);
    }
    focusGroup.add(focusOuterRing, focusInnerRing);
    focusGroup.visible = false;
    scene.add(focusGroup);

    const nadirLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const nadirLineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.48,
    });
    const nadirLine = new THREE.Line(nadirLineGeo, nadirLineMat);
    nadirLine.visible = false;
    scene.add(nadirLine);

    const nadirFootGeo = new THREE.RingGeometry(0.24, 0.3, 32);
    const nadirFootMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const nadirFootprint = new THREE.Mesh(nadirFootGeo, nadirFootMat);
    nadirFootprint.visible = false;
    scene.add(nadirFootprint);

    // 3 Multi-Morphology Debris Geometries (Hull Plate, Crumpled Kapton Foil, Twisted Strut)
    const hullDebrisGeo = createDebrisHullPlateGeometry();
    const foilDebrisGeo = createDebrisFoilShredGeometry();
    const strutDebrisGeo = createDebrisStrutGeometry();

    const hullDebrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.82,
      side: THREE.DoubleSide,
      envMap: pmremEnv,
      envMapIntensity: 0.9,
    });
    const foilDebrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.9,
      envMap: pmremEnv,
      envMapIntensity: 1.0,
    });
    const strutDebrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.5,
      metalness: 0.68,
      envMap: pmremEnv,
      envMapIntensity: 0.85,
    });

    const AMBIENT_POOL_CAP = Math.ceil(AMBIENT_DEBRIS_COUNT / 3) + 12;
    const ambientSeeds = createAmbientDebrisSeeds(AMBIENT_DEBRIS_COUNT);
    const ambientHullMesh = new THREE.InstancedMesh(hullDebrisGeo, hullDebrisMat, AMBIENT_POOL_CAP);
    const ambientFoilMesh = new THREE.InstancedMesh(foilDebrisGeo, foilDebrisMat, AMBIENT_POOL_CAP);
    const ambientStrutMesh = new THREE.InstancedMesh(strutDebrisGeo, strutDebrisMat, AMBIENT_POOL_CAP);
    ambientHullMesh.frustumCulled = false;
    ambientFoilMesh.frustumCulled = false;
    ambientStrutMesh.frustumCulled = false;
    for (let i = 0; i < AMBIENT_POOL_CAP; i++) {
      _color.setHex(i % 2 === 0 ? 0x94a3b8 : 0x64748b);
      ambientHullMesh.setColorAt(i, _color);
      _color.setHex(i % 2 === 0 ? 0xd97706 : 0xf59e0b);
      ambientFoilMesh.setColorAt(i, _color);
      _color.setHex(i % 2 === 0 ? 0x475569 : 0x94a3b8);
      ambientStrutMesh.setColorAt(i, _color);
    }
    if (ambientHullMesh.instanceColor) ambientHullMesh.instanceColor.needsUpdate = true;
    if (ambientFoilMesh.instanceColor) ambientFoilMesh.instanceColor.needsUpdate = true;
    if (ambientStrutMesh.instanceColor) ambientStrutMesh.instanceColor.needsUpdate = true;
    scene.add(ambientHullMesh, ambientFoilMesh, ambientStrutMesh);

    // Tracked catalog debris fragments (split across 3 realistic morphologies)
    const MAX_CAT_PER_KIND = 64;
    const catHullGeo = createDebrisHullPlateGeometry();
    catHullGeo.scale(1.45, 1.45, 1.45);
    const catFoilGeo = createDebrisFoilShredGeometry();
    catFoilGeo.scale(1.45, 1.45, 1.45);
    const catStrutGeo = createDebrisStrutGeometry();
    catStrutGeo.scale(1.45, 1.45, 1.45);

    const catHullInst = new THREE.InstancedMesh(catHullGeo, hullDebrisMat, MAX_CAT_PER_KIND);
    const catFoilInst = new THREE.InstancedMesh(catFoilGeo, foilDebrisMat, MAX_CAT_PER_KIND);
    const catStrutInst = new THREE.InstancedMesh(catStrutGeo, strutDebrisMat, MAX_CAT_PER_KIND);
    catHullInst.frustumCulled = false;
    catFoilInst.frustumCulled = false;
    catStrutInst.frustumCulled = false;
    scene.add(catHullInst, catFoilInst, catStrutInst);

    // Sleek Fresnel 3D Uncertainty Covariance Ellipsoid + Precision TCA Marker
    const tcaMarkerGroup = new THREE.Group();
    const covEllipsoidGeo = new THREE.SphereGeometry(0.76, 28, 20);
    const covEllipsoidMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xef4444) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vNormalView = normalize(normalMatrix * normal);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying vec2 vUv;
        void main() {
          float fresnel = pow(1.0 - abs(dot(normalize(vNormalView), normalize(vViewDir))), 2.2);
          float latGrid = smoothstep(0.94, 0.99, abs(sin(vUv.y * 31.4159)));
          float lonGrid = smoothstep(0.95, 0.995, abs(sin(vUv.x * 37.699)));
          float grid = max(latGrid, lonGrid) * 0.42;
          float alpha = clamp(fresnel * 0.48 + grid * 0.38 + 0.05, 0.0, 0.72);
          gl_FragColor = vec4(uColor * (0.9 + grid * 0.8), alpha);
        }
      `,
    });
    const covShell = new THREE.Mesh(covEllipsoidGeo, covEllipsoidMat);
    covShell.scale.set(1.3, 0.72, 0.92);

    const tcaRingGeo = new THREE.TorusGeometry(0.46, 0.014, 8, 36);
    const tcaRingMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const tcaRing = new THREE.Mesh(tcaRingGeo, tcaRingMat);
    tcaMarkerGroup.add(covShell, tcaRing);
    tcaMarkerGroup.visible = false;
    scene.add(tcaMarkerGroup);

    const tcaLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const tcaLineMat = new THREE.LineBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.9,
    });
    const tcaConnectorLine = new THREE.Line(tcaLineGeo, tcaLineMat);
    tcaConnectorLine.visible = false;
    scene.add(tcaConnectorLine);

    const orbitLines = new Map<number, { line: THREE.LineLoop; signature: string }>();
    let filteredObjectsCache: OrbitalObject[] = [];
    let hullIdMap: number[] = [];
    let foilIdMap: number[] = [];
    let strutIdMap: number[] = [];

    function syncCatalogVisuals() {
      const {
        objects,
        conjunctions,
        selectedObjectId,
        selectedConjunctionId,
        regimeFilter,
        visibleCategories,
        showOrbits,
        showRadarSites,
      } = propsRef.current;

      radarGroup.visible = showRadarSites;
      beltsGroup.visible = showOrbits;

      const activeConj = conjunctions.find((c) => c.id === selectedConjunctionId);
      filteredObjectsCache = objects.filter((o) => {
        if (regimeFilter !== 'ALL' && o.regime !== regimeFilter) return false;
        if (!visibleCategories.includes(o.category)) {
          if (activeConj && (activeConj.primaryId === o.id || activeConj.secondaryId === o.id)) {
            return true;
          }
          return false;
        }
        return true;
      });
      const visibleIds = new Set(filteredObjectsCache.map((o) => o.id));

      for (const [id, entry] of orbitLines.entries()) {
        if (!visibleIds.has(id)) {
          orbitsGroup.remove(entry.line);
          entry.line.geometry.dispose();
          (entry.line.material as THREE.Material).dispose();
          orbitLines.delete(id);
        }
      }

      orbitsGroup.visible = showOrbits;

      for (const obj of filteredObjectsCache) {
        const sig = `${obj.altitudeKm}-${obj.inclinationDeg}-${obj.raanDeg}-${obj.eccentricity}`;
        let entry = orbitLines.get(obj.id);
        if (!entry || entry.signature !== sig) {
          if (entry) {
            orbitsGroup.remove(entry.line);
            entry.line.geometry.dispose();
            (entry.line.material as THREE.Material).dispose();
          }
          const geo = buildOrbitLoopGeometry(obj, 96);
          const mat = new THREE.LineBasicMaterial({
            color: 0x1e293b,
            transparent: true,
            opacity: 0.22,
          });
          const line = new THREE.LineLoop(geo, mat);
          orbitsGroup.add(line);
          entry = { line, signature: sig };
          orbitLines.set(obj.id, entry);
        }

        const mat = entry.line.material as THREE.LineBasicMaterial;
        const isPrimaryConj = activeConj?.primaryId === obj.id;
        const isSecondaryConj = activeConj?.secondaryId === obj.id;
        const isSelected = selectedObjectId === obj.id;

        if (isSecondaryConj) {
          mat.color.setHex(0xef4444);
          mat.opacity = 0.94;
        } else if (isPrimaryConj || isSelected) {
          mat.color.setHex(0x22d3ee);
          mat.opacity = 0.94;
        } else if (obj.category === 'DEBRIS') {
          mat.color.setHex(0x991b1b);
          mat.opacity = 0.12;
        } else if (obj.category === 'ROCKET_BODY') {
          mat.color.setHex(0xb45309);
          mat.opacity = 0.15;
        } else {
          mat.color.setHex(0x0e7490);
          mat.opacity = 0.16;
        }
      }

      for (const obj of objects) {
        if (obj.category === 'SATELLITE' && !heroSatPool.has(obj.id)) {
          const archetype = classifySpacecraftArchetype(obj);
          const satGroup = satAssets.build(archetype);
          satGroup.userData.objectId = obj.id;
          const proxy = new THREE.Mesh(proxyGeo, proxyMat);
          proxy.userData.objectId = obj.id;
          proxy.layers.set(1);
          satGroup.add(proxy);
          clickableProxies.push(proxy);
          heroSatPool.set(obj.id, { group: satGroup, archetype });
          heroSatGroup.add(satGroup);
        } else if (obj.category === 'ROCKET_BODY' && !heroRocketPool.has(obj.id)) {
          const rocketGroup = rocketAssets.build();
          rocketGroup.userData.objectId = obj.id;
          const proxy = new THREE.Mesh(proxyGeo, proxyMat);
          proxy.userData.objectId = obj.id;
          proxy.layers.set(1);
          rocketGroup.add(proxy);
          clickableProxies.push(proxy);
          heroRocketPool.set(obj.id, rocketGroup);
          heroSatGroup.add(rocketGroup);
        }
      }

      for (const [id, entry] of heroSatPool.entries()) {
        entry.group.visible = visibleIds.has(id);
      }
      for (const [id, group] of heroRocketPool.entries()) {
        group.visible = visibleIds.has(id);
      }
    }

    syncCatalogRef.current = syncCatalogVisuals;
    syncCatalogVisuals();

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const instRay = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheckMs = 0;

    const pickObjectAtPointer = (clientX: number, clientY: number): number | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(clickableProxies, false);
      if (hits.length > 0) {
        const oid = hits[0].object.userData.objectId as number | undefined;
        if (oid) return oid;
      }

      instRay.setFromCamera(pointerNdc, camera);
      const hullHits = instRay.intersectObject(catHullInst, false);
      if (hullHits.length > 0 && hullHits[0].instanceId !== undefined) {
        return hullIdMap[hullHits[0].instanceId] ?? null;
      }
      const foilHits = instRay.intersectObject(catFoilInst, false);
      if (foilHits.length > 0 && foilHits[0].instanceId !== undefined) {
        return foilIdMap[foilHits[0].instanceId] ?? null;
      }
      const strutHits = instRay.intersectObject(catStrutInst, false);
      if (strutHits.length > 0 && strutHits[0].instanceId !== undefined) {
        return strutIdMap[strutHits[0].instanceId] ?? null;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheckMs < 60) return;
      lastHoverCheckMs = now;
      const oid = pickObjectAtPointer(e.clientX, e.clientY);
      if (!oid) {
        setHovered((prev) => (prev ? null : prev));
        return;
      }
      const obj = propsRef.current.objects.find((o) => o.id === oid);
      if (!obj) return;
      const rect = renderer.domElement.getBoundingClientRect();
      setHovered({
        object: obj,
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    };

    const onPointerLeave = () => setHovered(null);

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y,
      );
      if (moved > 6) return;
      const oid = pickObjectAtPointer(e.clientX, e.clientY);
      if (oid) propsRef.current.onSelectObject(oid);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true });
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 1000;
      const h = container.clientHeight || 700;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.render(scene, camera);
    };
    window.addEventListener('resize', onResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => onResize()) : null;
    resizeObserver?.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let disposed = false;
    let frameHandle = 0;
    let lastNow = performance.now();
    let wallSec = 0;
    let lastSolarNotifySec = -1;
    const objectWorldPositions: { id: number; x: number; y: number; z: number }[] = [];

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastNow) / 1000);
      lastNow = now;
      wallSec += dt;

      const {
        objects,
        conjunctions,
        selectedObjectId,
        selectedConjunctionId,
        timeScale,
        isPaused,
        regimeFilter,
        visibleCategories,
        showRadarSites,
        showLabels = true,
      } = propsRef.current;

      const showDebrisCloud = shouldShowDebrisCloud(visibleCategories);

      if (!isPaused) {
        activeSimRef.current += dt * timeScale;
      }

      const simEpochMs = Date.now() + activeSimRef.current * 1000;
      const solarEph = computeSolarEphemeris(simEpochMs);
      solarEphemerisRef.current = solarEph;

      if (wallSec - lastSolarNotifySec > 0.25) {
        lastSolarNotifySec = wallSec;
        propsRef.current.onSolarEphemerisUpdate?.(solarEph);
      }

      // 1. Live Sun Direction in 3D scene (ECI frame)
      sunDirVector.set(
        solarEph.sunDirectionNorm.x,
        solarEph.sunDirectionNorm.y,
        solarEph.sunDirectionNorm.z,
      );
      sunKey.position.copy(sunDirVector).multiplyScalar(175);
      sunSprite.position.copy(sunDirVector).multiplyScalar(175);

      // 2. Earth rotation strictly synchronized to IST!
      earthGroup.rotation.y = solarEph.earthRotationYRad;
      cloudMesh.rotation.y =
        solarEph.earthRotationYRad + ((wallSec * 0.002) % (Math.PI * 2));

      // 3. Subsolar Ring on Earth's surface (where Sun is at zenith in IST)
      const subsolarLocal = latLonToSceneNormal(
        solarEph.subsolarLatDeg,
        solarEph.subsolarLonDeg,
      );
      _vec3D
        .set(subsolarLocal.x, subsolarLocal.y, subsolarLocal.z)
        .multiplyScalar(EARTH_RADIUS_SCENE + 0.025);
      subsolarRing.position.copy(_vec3D);
      subsolarRing.lookAt(_vec3D.x * 2, _vec3D.y * 2, _vec3D.z * 2);

      // 4. Solar ray line from Sun down to Earth Subsolar Point
      const rayAttr = solarRayGeo.getAttribute('position') as THREE.BufferAttribute;
      _vec3E.copy(_vec3D).applyEuler(earthGroup.rotation);
      rayAttr.setXYZ(0, _vec3E.x, _vec3E.y, _vec3E.z);
      rayAttr.setXYZ(
        1,
        sunDirVector.x * 85,
        sunDirVector.y * 85,
        sunDirVector.z * 85,
      );
      rayAttr.needsUpdate = true;

      // 5. Position annual revolution indicator along the 58-radius ecliptic orbit
      annualProgressNode.position.set(
        sunDirVector.x * 58,
        sunDirVector.y * 58,
        sunDirVector.z * 58,
      );

      const showEcliptic = propsRef.current.showEcliptic ?? true;
      eclipticGroup.visible = showEcliptic;
      solarRayLine.visible = showEcliptic;

      const simT = activeSimRef.current;
      const activeConj = conjunctions.find((c) => c.id === selectedConjunctionId);

      let hullIdx = 0;
      let foilIdx = 0;
      let strutIdx = 0;
      hullIdMap = [];
      foilIdMap = [];
      strutIdMap = [];
      objectWorldPositions.length = 0;
      let foundSelectedPos = false;

      for (const obj of filteredObjectsCache) {
        const p = propagateKeplerianPosition(obj, simT, EARTH_RADIUS_SCENE);
        objectWorldPositions.push({ id: obj.id, x: p.x, y: p.y, z: p.z });

        if (obj.id === selectedObjectId) {
          focusGroup.visible = true;
          focusGroup.position.set(p.x, p.y, p.z);
          focusGroup.lookAt(camera.position);
          focusOuterRing.rotation.z = wallSec * 0.55;
          focusInnerRing.rotation.z = -wallSec * 0.85;

          _vec3D.set(p.x, p.y, p.z).normalize();
          _vec3E.copy(_vec3D).multiplyScalar(EARTH_RADIUS_SCENE + 0.035);
          const nadirAttr = nadirLineGeo.getAttribute('position') as THREE.BufferAttribute;
          nadirAttr.setXYZ(0, p.x, p.y, p.z);
          nadirAttr.setXYZ(1, _vec3E.x, _vec3E.y, _vec3E.z);
          nadirAttr.needsUpdate = true;
          nadirLine.visible = true;

          nadirFootprint.visible = true;
          nadirFootprint.position.copy(_vec3E);
          nadirFootprint.lookAt(_vec3E.x * 2, _vec3E.y * 2, _vec3E.z * 2);
          foundSelectedPos = true;
        }

        if (obj.category === 'SATELLITE') {
          const satEntry = heroSatPool.get(obj.id);
          if (satEntry) {
            const satGroup = satEntry.group;
            satGroup.position.set(p.x, p.y, p.z);

            // Authentic LVLH Attitude Frame: +Z points Nadir (Earth), +Y points along orbital velocity tangent
            const pNext = propagateKeplerianPosition(obj, simT + 1.5, EARTH_RADIUS_SCENE);
            _basisNadir.set(-p.x, -p.y, -p.z).normalize();
            _basisForward.set(pNext.x - p.x, pNext.y - p.y, pNext.z - p.z);
            if (_basisForward.lengthSq() > 1e-8) {
              _basisForward.normalize();
              _basisRight.crossVectors(_basisForward, _basisNadir).normalize();
              if (_basisRight.lengthSq() > 1e-8) {
                _basisForward.crossVectors(_basisNadir, _basisRight).normalize();
                _mat4.makeBasis(_basisRight, _basisForward, _basisNadir);
                satGroup.quaternion.setFromRotationMatrix(_mat4);
              } else {
                satGroup.lookAt(0, 0, 0);
              }
            } else {
              satGroup.lookAt(0, 0, 0);
            }

            const baseScale = satEntry.archetype === 'STATION' ? 1.28 : 1.02;
            const scale = selectedObjectId === obj.id ? baseScale * 1.35 : baseScale;
            satGroup.scale.setScalar(scale);
          }
        } else if (obj.category === 'ROCKET_BODY') {
          const rocketGroup = heroRocketPool.get(obj.id);
          if (rocketGroup) {
            rocketGroup.position.set(p.x, p.y, p.z);
            rocketGroup.rotation.set(
              simT * 0.016 + obj.id * 0.6,
              simT * 0.022 + obj.id,
              simT * 0.011,
            );
            const scale = selectedObjectId === obj.id ? 1.48 : 1.1;
            rocketGroup.scale.setScalar(scale);
          }
        } else {
          _vec3A.set(p.x, p.y, p.z);
          _euler.set(simT * 0.022 + obj.id, simT * 0.03, obj.id * 0.5);
          _quat.setFromEuler(_euler);
          const s = 1.0 * (selectedObjectId === obj.id ? 1.55 : 1.0);
          _scaleVec.set(s, s, s);
          _mat4.compose(_vec3A, _quat, _scaleVec);

          const kind = obj.id % 3;
          if (kind === 0 && hullIdx < MAX_CAT_PER_KIND) {
            catHullInst.setMatrixAt(hullIdx, _mat4);
            _color.setHex(selectedObjectId === obj.id ? 0x22d3ee : 0xcbd5e1);
            catHullInst.setColorAt(hullIdx, _color);
            hullIdMap[hullIdx] = obj.id;
            hullIdx++;
          } else if (kind === 1 && foilIdx < MAX_CAT_PER_KIND) {
            catFoilInst.setMatrixAt(foilIdx, _mat4);
            _color.setHex(selectedObjectId === obj.id ? 0x22d3ee : 0xf59e0b);
            catFoilInst.setColorAt(foilIdx, _color);
            foilIdMap[foilIdx] = obj.id;
            foilIdx++;
          } else if (strutIdx < MAX_CAT_PER_KIND) {
            catStrutInst.setMatrixAt(strutIdx, _mat4);
            _color.setHex(selectedObjectId === obj.id ? 0x22d3ee : 0xef4444);
            catStrutInst.setColorAt(strutIdx, _color);
            strutIdMap[strutIdx] = obj.id;
            strutIdx++;
          }
        }
      }

      if (!foundSelectedPos) {
        focusGroup.visible = false;
        nadirLine.visible = false;
        nadirFootprint.visible = false;
      }

      catHullInst.count = hullIdx;
      catHullInst.instanceMatrix.needsUpdate = true;
      if (catHullInst.instanceColor) catHullInst.instanceColor.needsUpdate = true;

      catFoilInst.count = foilIdx;
      catFoilInst.instanceMatrix.needsUpdate = true;
      if (catFoilInst.instanceColor) catFoilInst.instanceColor.needsUpdate = true;

      catStrutInst.count = strutIdx;
      catStrutInst.instanceMatrix.needsUpdate = true;
      if (catStrutInst.instanceColor) catStrutInst.instanceColor.needsUpdate = true;

      // Animate LeoLabs Radar Sweep Pulses & Overhead Tracking Laser Beams
      for (let rIdx = 0; rIdx < radarPulseStates.length; rIdx++) {
        const st = radarPulseStates[rIdx];
        const trackEntry = radarTrackingLines[rIdx];
        if (!showRadarSites) {
          trackEntry.line.visible = false;
          continue;
        }

        const cycle = (wallSec * 0.52 + st.phase) % 1;
        const ringScale = 0.5 + cycle * 1.45;
        st.ring.scale.setScalar(ringScale);
        st.ring.position
          .copy(st.localNormal)
          .multiplyScalar(EARTH_RADIUS_SCENE + 0.04 + cycle * 0.45);
        st.ringMat.opacity = (1 - cycle) * 0.36;

        _vec3D.copy(st.localPos).applyEuler(earthGroup.rotation);
        _vec3E.copy(st.localNormal).applyEuler(earthGroup.rotation).normalize();

        let bestDist = 14.5;
        let bestPos: { x: number; y: number; z: number } | null = null;
        for (let k = 0; k < objectWorldPositions.length; k++) {
          const op = objectWorldPositions[k];
          _vec3B.set(op.x - _vec3D.x, op.y - _vec3D.y, op.z - _vec3D.z);
          const d = _vec3B.length();
          if (d < bestDist && _vec3B.dot(_vec3E) / Math.max(0.01, d) > 0.35) {
            bestDist = d;
            bestPos = op;
          }
        }

        if (bestPos) {
          const tAttr = trackEntry.geo.getAttribute('position') as THREE.BufferAttribute;
          tAttr.setXYZ(0, _vec3D.x, _vec3D.y, _vec3D.z);
          tAttr.setXYZ(1, bestPos.x, bestPos.y, bestPos.z);
          tAttr.needsUpdate = true;
          trackEntry.line.visible = true;
        } else {
          trackEntry.line.visible = false;
        }
      }

      ambientHullMesh.visible = showDebrisCloud;
      ambientFoilMesh.visible = showDebrisCloud;
      ambientStrutMesh.visible = showDebrisCloud;
      if (showDebrisCloud) {
        let hIdx = 0;
        let fIdx = 0;
        let sIdx = 0;
        for (let i = 0; i < AMBIENT_DEBRIS_COUNT; i++) {
          const seed = ambientSeeds[i];
          if (regimeFilter !== 'ALL') {
            const reg =
              seed.altitudeKm < 2000
                ? 'LEO'
                : seed.altitudeKm < 30000
                  ? 'MEO'
                  : 'GEO';
            if (reg !== regimeFilter) continue;
          }
          const p = propagateKeplerianPosition(seed, simT, EARTH_RADIUS_SCENE);
          _vec3A.set(p.x, p.y, p.z);
          _euler.set(
            simT * 0.02 * seed.tumbleSpeed,
            i * 0.7 + simT * 0.015,
            i * 0.3,
          );
          _quat.setFromEuler(_euler);
          _scaleVec.setScalar(seed.scale);
          _mat4.compose(_vec3A, _quat, _scaleVec);
          if (seed.kind === 0 && hIdx < AMBIENT_POOL_CAP) {
            ambientHullMesh.setMatrixAt(hIdx++, _mat4);
          } else if (seed.kind === 1 && fIdx < AMBIENT_POOL_CAP) {
            ambientFoilMesh.setMatrixAt(fIdx++, _mat4);
          } else if (sIdx < AMBIENT_POOL_CAP) {
            ambientStrutMesh.setMatrixAt(sIdx++, _mat4);
          }
        }
        ambientHullMesh.count = hIdx;
        ambientFoilMesh.count = fIdx;
        ambientStrutMesh.count = sIdx;
        ambientHullMesh.instanceMatrix.needsUpdate = true;
        ambientFoilMesh.instanceMatrix.needsUpdate = true;
        ambientStrutMesh.instanceMatrix.needsUpdate = true;
      }

      if (activeConj) {
        const primary = objects.find((o) => o.id === activeConj.primaryId);
        const secondary = objects.find((o) => o.id === activeConj.secondaryId);
        if (primary && secondary) {
          const p1 = propagateKeplerianPosition(primary, simT, EARTH_RADIUS_SCENE);
          const p2 = propagateKeplerianPosition(secondary, simT, EARTH_RADIUS_SCENE);
          _vec3B.set(p1.x, p1.y, p1.z);
          _vec3C.set(p2.x, p2.y, p2.z);

          tcaMarkerGroup.visible = true;
          tcaMarkerGroup.position.copy(_vec3B).lerp(_vec3C, 0.5);
          tcaRing.lookAt(camera.position);
          covShell.rotation.y += dt * 0.45;

          const riskHex =
            activeConj.riskLevel === 'CRITICAL'
              ? 0xef4444
              : activeConj.riskLevel === 'HIGH' || activeConj.riskLevel === 'MODERATE'
                ? 0xf59e0b
                : 0x10b981;
          tcaRingMat.color.setHex(riskHex);
          covEllipsoidMat.uniforms.uColor.value.setHex(riskHex);

          const posAttr = tcaLineGeo.getAttribute('position') as THREE.BufferAttribute;
          posAttr.setXYZ(0, _vec3B.x, _vec3B.y, _vec3B.z);
          posAttr.setXYZ(1, _vec3C.x, _vec3C.y, _vec3C.z);
          posAttr.needsUpdate = true;
          tcaConnectorLine.visible = true;
        }
      } else {
        tcaMarkerGroup.visible = false;
        tcaConnectorLine.visible = false;
      }

      const camTrans = camTransitionRef.current;
      if (camTrans.active) {
        if (propsRef.current.cameraPreset === 'INDIA') {
          const indiaPos = computeIndiaCameraPosition(earthGroup.rotation.y, 33.5);
          camTrans.desiredPos.set(indiaPos.x, indiaPos.y, indiaPos.z);
        } else if (propsRef.current.cameraPreset === 'SOLAR') {
          const solarPos = computeSolarCameraPosition(solarEph.sunDirectionNorm, 38.0);
          camTrans.desiredPos.set(solarPos.x, solarPos.y, solarPos.z);
        }
        const alpha = 1 - Math.exp(-5.0 * dt);
        camera.position.lerp(camTrans.desiredPos, alpha);
        controls.target.lerp(camTrans.desiredTarget, alpha);
        if (
          camera.position.distanceTo(camTrans.desiredPos) < 0.12 &&
          controls.target.distanceTo(camTrans.desiredTarget) < 0.12
        ) {
          camTrans.active = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // Direct-DOM projection for crisp ISRO Radar Labels, Active TCA Callout & Selected Object Tag (0 React re-renders)
      const viewW = container.clientWidth || 1000;
      const viewH = container.clientHeight || 700;
      const projectOverlay = (
        el: HTMLDivElement | null,
        worldPos: THREE.Vector3,
        visible: boolean,
        frontCheckNormal?: THREE.Vector3,
      ) => {
        if (!el) return;
        if (!visible) {
          el.style.display = 'none';
          return;
        }
        if (frontCheckNormal) {
          _vec3B.copy(camera.position).sub(worldPos).normalize();
          if (frontCheckNormal.dot(_vec3B) < 0.24) {
            el.style.display = 'none';
            return;
          }
        }
        _vec3C.copy(worldPos).project(camera);
        if (_vec3C.z > 1 || _vec3C.z < -1) {
          el.style.display = 'none';
          return;
        }
        const sx = (_vec3C.x * 0.5 + 0.5) * viewW;
        const sy = (-_vec3C.y * 0.5 + 0.5) * viewH;
        if (sx < 16 || sx > viewW - 80 || sy < 16 || sy > viewH - 24) {
          el.style.display = 'none';
          return;
        }
        el.style.display = 'flex';
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
      };

      for (let rIdx = 0; rIdx < radarPulseStates.length; rIdx++) {
        const el = radarLabelElsRef.current[rIdx] ?? null;
        const st = radarPulseStates[rIdx];
        _vec3D.copy(st.localPos).applyEuler(earthGroup.rotation);
        _vec3E.copy(st.localNormal).applyEuler(earthGroup.rotation).normalize();
        projectOverlay(el, _vec3D, showRadarSites && showLabels, _vec3E);
      }

      const tcaEl = tcaLabelElRef.current;
      if (tcaEl && activeConj && tcaMarkerGroup.visible && showLabels) {
        tcaEl.textContent = `${activeConj.cdmCode} · ${activeConj.missDistanceM.toFixed(0)}m`;
        projectOverlay(tcaEl, tcaMarkerGroup.position, true);
      } else if (tcaEl) {
        tcaEl.style.display = 'none';
      }

      const selEl = selectedLabelElRef.current;
      const selObj = selectedObjectId
        ? objects.find((o) => o.id === selectedObjectId) ?? null
        : null;
      if (selEl && selObj && focusGroup.visible && showLabels) {
        selEl.textContent = `${selObj.name} · ${selObj.altitudeKm.toFixed(0)} km`;
        projectOverlay(selEl, focusGroup.position, true);
      } else if (selEl) {
        selEl.style.display = 'none';
      }

      if (isSoftwareGl) {
        scheduleAfterDraw(renderer, tick, (id) => {
          frameHandle = id;
        });
      } else {
        frameHandle = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      syncCatalogRef.current = null;
      cancelAnimationFrame(frameHandle);
      clearTimeout(frameHandle);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();

      controls.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      for (const g of beltGeos) g.dispose();
      for (const m of beltMats) m.dispose();
      for (const entry of orbitLines.values()) {
        entry.line.geometry.dispose();
        (entry.line.material as THREE.Material).dispose();
      }
      orbitLines.clear();
      heroSatPool.clear();
      heroRocketPool.clear();
      for (const g of satAssets.geometries) g.dispose();
      for (const m of satAssets.materials) m.dispose();
      for (const g of rocketAssets.geometries) g.dispose();
      for (const m of rocketAssets.materials) m.dispose();
      for (const st of radarPulseStates) st.ringMat.dispose();
      for (const tl of radarTrackingLines) tl.geo.dispose();
      radarTrackMat.dispose();
      pulseRingGeo.dispose();
      starGeo.dispose();
      starMat.dispose();
      sunMat.dispose();
      eclipticGeo.dispose();
      eclipticMat.dispose();
      cardinalGeo.dispose();
      for (const m of cardinalMats) m.dispose();
      annualNodeGeo.dispose();
      annualNodeMat.dispose();
      subsolarRingGeo.dispose();
      subsolarRingMat.dispose();
      solarRayGeo.dispose();
      solarRayMat.dispose();
      hullDebrisGeo.dispose();
      foilDebrisGeo.dispose();
      strutDebrisGeo.dispose();
      hullDebrisMat.dispose();
      foilDebrisMat.dispose();
      strutDebrisMat.dispose();
      catHullGeo.dispose();
      catFoilGeo.dispose();
      catStrutGeo.dispose();
      proxyGeo.dispose();
      proxyMat.dispose();
      focusOuterGeo.dispose();
      focusInnerGeo.dispose();
      focusTickGeo.dispose();
      focusMat.dispose();
      nadirLineGeo.dispose();
      nadirLineMat.dispose();
      nadirFootGeo.dispose();
      nadirFootMat.dispose();
      covEllipsoidGeo.dispose();
      covEllipsoidMat.dispose();
      tcaRingGeo.dispose();
      tcaRingMat.dispose();
      tcaLineGeo.dispose();
      tcaLineMat.dispose();
      radarPadGeo.dispose();
      radarPadMat.dispose();
      radomeGeo.dispose();
      radomeMat.dispose();
      arrayFaceGeo.dispose();
      arrayFaceMat.dispose();
      radarConeGeo.dispose();
      radarConeMat.dispose();
      albedoMap.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
      nightLightsMap.dispose();
      cloudMap.dispose();
      mliFoil.map.dispose();
      mliFoil.bumpMap.dispose();
      solarTex.dispose();
      issSolarTex.dispose();
      stageTex.dispose();
      starTex.dispose();
      sunGlowTex.dispose();
      pmremEnv.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      earthGroupRef.current = null;
    };
  }, [activeSimRef]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#02040a]">
      <div
        ref={mountRef}
        data-testid="orbital-globe-canvas"
        className="h-full w-full cursor-grab active:cursor-grabbing"
      />
      {/* Projected 3D Callout Layer (ISRO Radar Stations, Active TCA & Target Tag) */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {ISRO_RADAR_SITES.map((site, idx) => (
          <div
            key={site.code}
            ref={(el) => {
              radarLabelElsRef.current[idx] = el;
            }}
            style={{ display: 'none' }}
            className="absolute left-0 top-0 -translate-x-1/2 -translate-y-full items-center gap-1 rounded border border-cyan-500/45 bg-[#060A13]/85 px-1.5 py-0.5 font-mono text-[9px] font-medium text-cyan-200 shadow-sm whitespace-nowrap"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
            <span>{site.code}</span>
          </div>
        ))}
        <div
          ref={tcaLabelElRef}
          style={{ display: 'none' }}
          className="absolute left-0 top-0 translate-x-3 -translate-y-3 items-center rounded border border-rose-500/70 bg-rose-950/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-100 shadow-md whitespace-nowrap"
        />
        <div
          ref={selectedLabelElRef}
          style={{ display: 'none' }}
          className="absolute left-0 top-0 translate-x-3 translate-y-2 items-center rounded border border-cyan-400/70 bg-[#070B14]/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-100 shadow-md whitespace-nowrap"
        />
      </div>
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 rounded-md border border-cyan-500/50 px-2.5 py-1.5 font-mono text-[11px] shadow-lg"
          style={{
            backgroundColor: 'rgba(6, 9, 17, 0.94)',
            left: Math.min(hovered.x + 14, (mountRef.current?.clientWidth || 600) - 210),
            top: Math.max(8, hovered.y - 44),
          }}
        >
          <div className="font-semibold text-white">{hovered.object.name}</div>
          <div className="text-[10px] text-cyan-300 tabular-nums">
            NORAD {hovered.object.noradId} · {hovered.object.altitudeKm.toFixed(0)} km · {hovered.object.velocityKmS.toFixed(2)} km/s
          </div>
        </div>
      )}
    </div>
  );
}
