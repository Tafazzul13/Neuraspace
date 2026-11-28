import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { createStarGlowTexture } from './proceduralTextures';
import { createStudioRenderer, detectSoftwareWebGL, scheduleAfterDraw } from './softwareWebgl';

export function GalaxyLoginCanvas() {
  const mountRef = useRef<HTMLDivElement | null>(null);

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
    scene.background = new THREE.Color('#04060b');
    scene.fog = new THREE.FogExp2('#04060b', 0.012);
    scene.environment = pmremEnv;

    const camera = new THREE.PerspectiveCamera(
      52,
      (container.clientWidth || window.innerWidth) /
        (container.clientHeight || window.innerHeight),
      0.1,
      240,
    );
    camera.position.set(-3.5, 13.5, 25);
    camera.lookAt(0, 0, 0);

    const starTexture = createStarGlowTexture();

    // 1. Multi-arm Spiral Galaxy Point Cloud
    const galaxyCount = 5600;
    const galaxyGeo = new THREE.BufferGeometry();
    const galaxyPositions = new Float32Array(galaxyCount * 3);
    const galaxyColors = new Float32Array(galaxyCount * 3);

    const coreColor = new THREE.Color('#fde68a');
    const midColor = new THREE.Color('#38bdf8');
    const outerColor = new THREE.Color('#4f46e5');
    const tempColor = new THREE.Color();

    const branches = 3;
    const maxRadius = 23;
    const spinFactor = 0.44;

    for (let i = 0; i < galaxyCount; i++) {
      const i3 = i * 3;
      const r = Math.pow(Math.random(), 1.6) * maxRadius;
      const branchAngle = ((i % branches) / branches) * Math.PI * 2;
      const spinAngle = r * spinFactor;

      const scatterScale = 0.28 + r * 0.085;
      const randX = (Math.random() - 0.5) * scatterScale * 2.2;
      const randY = (Math.random() - 0.5) * (0.65 / (1 + r * 0.14)) * 2.1;
      const randZ = (Math.random() - 0.5) * scatterScale * 2.2;

      galaxyPositions[i3] = Math.cos(branchAngle + spinAngle) * r + randX;
      galaxyPositions[i3 + 1] = randY;
      galaxyPositions[i3 + 2] = Math.sin(branchAngle + spinAngle) * r + randZ;

      const t = r / maxRadius;
      if (t < 0.35) {
        tempColor.copy(coreColor).lerp(midColor, t / 0.35);
      } else {
        tempColor.copy(midColor).lerp(outerColor, (t - 0.35) / 0.65);
      }
      galaxyColors[i3] = tempColor.r;
      galaxyColors[i3 + 1] = tempColor.g;
      galaxyColors[i3 + 2] = tempColor.b;
    }

    galaxyGeo.setAttribute('position', new THREE.BufferAttribute(galaxyPositions, 3));
    galaxyGeo.setAttribute('color', new THREE.BufferAttribute(galaxyColors, 3));

    const galaxyMat = new THREE.PointsMaterial({
      size: 0.38,
      sizeAttenuation: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      map: starTexture,
      transparent: true,
      opacity: 0.92,
    });

    const galaxyGroup = new THREE.Group();
    const galaxyPoints = new THREE.Points(galaxyGeo, galaxyMat);
    galaxyGroup.add(galaxyPoints);
    galaxyGroup.rotation.x = 0.38;
    galaxyGroup.rotation.z = -0.25;
    scene.add(galaxyGroup);

    // 2. Deep-Field Parallax Starfield
    const bgCount = 1900;
    const bgGeo = new THREE.BufferGeometry();
    const bgPos = new Float32Array(bgCount * 3);
    for (let i = 0; i < bgCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const dist = 36 + Math.random() * 85;
      bgPos[i * 3] = dist * Math.sin(phi) * Math.cos(theta);
      bgPos[i * 3 + 1] = dist * Math.sin(phi) * Math.sin(theta);
      bgPos[i * 3 + 2] = dist * Math.cos(phi);
    }
    bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3));
    const bgMat = new THREE.PointsMaterial({
      size: 0.44,
      color: '#cbd5e1',
      map: starTexture,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const starField = new THREE.Points(bgGeo, bgMat);
    scene.add(starField);

    // 3. Soft Additive Galactic Core Glow Sprite (no harsh sphere circle)
    const coreGlowMat = new THREE.SpriteMaterial({
      map: starTexture,
      color: '#fde68a',
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreSprite = new THREE.Sprite(coreGlowMat);
    coreSprite.scale.set(6.5, 6.5, 1);
    galaxyGroup.add(coreSprite);

    // 4. Sweeping Orbital Trajectory Rings & Live Constellation Beacons
    const orbitalGroup = new THREE.Group();
    const orbitSpecs = [
      { radius: 11.5, incX: 0.58, incZ: -0.35, color: 0x22d3ee, speed: 0.42, opacity: 0.34 },
      { radius: 15.2, incX: -0.46, incZ: 0.48, color: 0x38bdf8, speed: -0.28, opacity: 0.24 },
      { radius: 19.0, incX: 0.24, incZ: 0.72, color: 0xf59e0b, speed: 0.19, opacity: 0.18 },
    ];
    const orbitDisposables: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
    const beacons: { mesh: THREE.Mesh; radius: number; phase: number; speed: number; incX: number; incZ: number }[] = [];
    const beaconGeo = new THREE.SphereGeometry(0.18, 10, 10);

    for (let idx = 0; idx < orbitSpecs.length; idx++) {
      const spec = orbitSpecs[idx];
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s < 96; s++) {
        const a = (s / 96) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * spec.radius, 0, Math.sin(a) * spec.radius));
      }
      const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const ringMat = new THREE.LineBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: spec.opacity,
      });
      const ring = new THREE.LineLoop(ringGeo, ringMat);
      ring.rotation.set(spec.incX, 0, spec.incZ);
      orbitalGroup.add(ring);
      orbitDisposables.push({ geo: ringGeo, mat: ringMat });

      const bMat = new THREE.MeshBasicMaterial({ color: spec.color });
      const bMesh = new THREE.Mesh(beaconGeo, bMat);
      orbitalGroup.add(bMesh);
      orbitDisposables.push({ geo: beaconGeo, mat: bMat });
      beacons.push({
        mesh: bMesh,
        radius: spec.radius,
        phase: idx * 2.1,
        speed: spec.speed,
        incX: spec.incX,
        incZ: spec.incZ,
      });
    }
    scene.add(orbitalGroup);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
      pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let disposed = false;
    let frameHandle = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    const _beaconEuler = new THREE.Euler();

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      galaxyPoints.rotation.y += dt * 0.085;
      starField.rotation.y += dt * 0.012;

      for (const b of beacons) {
        const ang = b.phase + elapsed * b.speed;
        _beaconEuler.set(b.incX, 0, b.incZ);
        b.mesh.position
          .set(Math.cos(ang) * b.radius, 0, Math.sin(ang) * b.radius)
          .applyEuler(_beaconEuler);
      }

      const targetX = pointerX * 2.2;
      const targetY = 14 - pointerY * 1.4;
      const dampFactor = 1 - Math.exp(-3.2 * dt);
      camera.position.x += (targetX - camera.position.x) * dampFactor;
      camera.position.y += (targetY - camera.position.y) * dampFactor;
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);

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
      cancelAnimationFrame(frameHandle);
      clearTimeout(frameHandle);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);
      galaxyGeo.dispose();
      galaxyMat.dispose();
      bgGeo.dispose();
      bgMat.dispose();
      coreGlowMat.dispose();
      for (const d of orbitDisposables) {
        d.geo.dispose();
        d.mat.dispose();
      }
      starTexture.dispose();
      pmremEnv.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="galaxy-login-canvas"
      className="fixed inset-0 z-0 overflow-hidden bg-[#04060b]"
    />
  );
}
