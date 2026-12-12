import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import {
  createBranchingCoralTreeGeometry,
  createKelpClusterGeometry,
  createRockClusterGeometry,
} from './geometries';
import { getPBRTextures } from './pbrTextures';

const ROCK_COUNT = 14;
const KELP_COUNT = 44;
const CORAL_COUNT = 48;

function detRand(i: number, salt: number, seed: number): number {
  const s = Math.sin(i * 19.31 + salt * 73.17 + seed * 11.43) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Perimeter basalt shelves, swaying kelp fronds in outer crevices,
 * and wireframe coral silhouettes shown only in Blueprint/Keystone lenses.
 */
export function ReefEnvironmentLayer() {
  const terrainVersion = useUIStore((s) => s.terrainVersion);
  const orgTopologyVersion = useUIStore((s) => s.orgTopologyVersion);
  const seed = useUIStore((s) => s.seed);

  const rockRef = useRef<THREE.InstancedMesh>(null);
  const kelpRef = useRef<THREE.InstancedMesh>(null);
  const coralRef = useRef<THREE.InstancedMesh>(null);

  const pbr = getPBRTextures();
  const rockGeo = useMemo(() => createRockClusterGeometry(1.18, 0.54, seed + 5), [seed]);
  const kelpGeo = useMemo(() => createKelpClusterGeometry(1.05, 1.55), []);
  const coralGeo = useMemo(() => createBranchingCoralTreeGeometry(1.65, seed + 13), [seed]);

  const rockMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uBasaltMap: { value: pbr.basaltMap },
          uBasaltNormal: { value: pbr.basaltNormal },
          uMossMap: { value: pbr.mossMap },
          uBlueprint: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vNormalWorld;
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            vNormalWorld = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uBasaltMap;
          uniform sampler2D uBasaltNormal;
          uniform sampler2D uMossMap;
          uniform float uBlueprint;
          varying vec3 vNormalWorld;
          varying vec3 vWorldPos;

          vec3 srgb(float r, float g, float b) {
            return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
          }

          void main() {
            vec3 baseN = normalize(vNormalWorld);
            vec2 texUv = vWorldPos.xz * 0.24 + vec2(vWorldPos.y * 0.14);
            vec3 basaltTex = texture2D(uBasaltMap, texUv).rgb;
            vec3 mossTex = texture2D(uMossMap, texUv * 1.15).rgb;
            vec3 nMap = texture2D(uBasaltNormal, texUv).xyz * 2.0 - 1.0;

            vec3 T = normalize(vec3(baseN.y, -baseN.x, 0.0) + vec3(0.001, 0.0, 0.0));
            vec3 B = normalize(cross(baseN, T));
            vec3 N = normalize(T * (nMap.x * 0.8) + B * (nMap.y * 0.8) + baseN * max(0.35, nMap.z));

            vec3 V = normalize(cameraPosition - vWorldPos);
            vec3 L = normalize(vec3(-0.46, 0.82, 0.34));
            float diff = max(dot(N, L), 0.0);
            float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.4);
            float mossTop = smoothstep(0.45, 0.82, baseN.y);
            vec3 H = normalize(L + V);
            float wetSpec = pow(max(dot(N, H), 0.0), 36.0) * 0.28 * (1.0 - mossTop * 0.7);

            vec3 stoneCol = basaltTex * srgb(0.58, 0.70, 0.86) * (0.40 + 0.88 * diff) + srgb(0.40, 0.72, 0.92) * wetSpec + srgb(0.18, 0.34, 0.58) * rim * 0.22;
            vec3 mossCol = mossTex * srgb(0.74, 0.94, 0.80) * (0.48 + 0.72 * diff);
            vec3 natCol = mix(stoneCol, mossCol, mossTop * 0.78);
            vec3 bpCol = srgb(0.020, 0.042, 0.092) + srgb(0.18, 0.46, 0.80) * rim * 0.68;
            gl_FragColor = vec4(mix(natCol, bpCol, uBlueprint), 1.0);
          }
        `,
      }),
    [pbr]
  );

  const kelpMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uKelpMap: { value: pbr.kelpLeafMap },
          uKelpAlpha: { value: pbr.kelpLeafAlpha },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;
          void main() {
            vUv = uv;
            vec3 pos = position;
            vec4 baseWp = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            float sway = sin(uTime * 1.35 + baseWp.x * 0.55 + baseWp.z * 0.42) * 0.14 * uv.y * uv.y;
            pos.x += sway;
            pos.z += cos(uTime * 1.15 + baseWp.z * 0.5) * 0.09 * uv.y * uv.y;
            vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(pos, 1.0);
            vViewPos = -mv.xyz;
            vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uKelpMap;
          uniform sampler2D uKelpAlpha;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;

          void main() {
            float alpha = texture2D(uKelpAlpha, vUv).r;
            float fw = max(0.02, fwidth(alpha));
            float edge = smoothstep(0.42 - fw, 0.42 + fw, alpha);
            if (edge < 0.04) discard;
            vec3 texCol = texture2D(uKelpMap, vUv).rgb;
            vec3 N = normalize(vNormalView);
            vec3 V = normalize(vViewPos);
            float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.0);
            vec3 col = texCol * (0.48 + 0.42 * vUv.y) + vec3(0.14, 0.58, 0.52) * rim * 0.18;
            gl_FragColor = vec4(col, edge);
          }
        `,
      }),
    [pbr]
  );

  const coralMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        uniforms: {
          uBlueprint: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec3 vNormalView;
          varying vec3 vViewPos;
          void main() {
            vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            vViewPos = -mv.xyz;
            vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uBlueprint;
          varying vec3 vNormalView;
          varying vec3 vViewPos;

          vec3 srgb(float r, float g, float b) {
            return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
          }

          void main() {
            vec3 N = normalize(vNormalView);
            vec3 V = normalize(vViewPos);
            float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.0);
            vec3 col = srgb(0.018, 0.042, 0.095) + srgb(0.24, 0.66, 0.96) * fres * 0.95;
            gl_FragColor = vec4(col, 0.92 * uBlueprint);
          }
        `,
      }),
    []
  );

  useEffect(() => {
    return () => {
      rockGeo.dispose();
      kelpGeo.dispose();
      coralGeo.dispose();
      rockMat.dispose();
      kelpMat.dispose();
      coralMat.dispose();
    };
  }, [rockGeo, kelpGeo, coralGeo, rockMat, kelpMat, coralMat]);

  useEffect(() => {
    const rMesh = rockRef.current;
    const kMesh = kelpRef.current;
    const cMesh = coralRef.current;
    if (!rMesh || !kMesh || !cMesh) return;

    const orgList = Array.from(simFrameBuffer.organisms.values());
    const isClear = (x: number, z: number, minRad: number) =>
      orgList.every((o) => (x - o.x) * (x - o.x) + (z - o.z) * (z - o.z) >= minRad * minRad);
    const isClearCoral = (x: number, z: number) =>
      orgList.every((o) => {
        const req = o.species_id === 'tidal_basin' || o.species_id === 'archive_trench' ? 5.8 : 3.3;
        return (x - o.x) * (x - o.x) + (z - o.z) * (z - o.z) >= req * req;
      });

    const obj = new THREE.Object3D();

    // 1. 14 Wet Basalt & Velvet-Moss Perimeter Rock Shelves
    let rCount = 0;
    for (let i = 0; i < ROCK_COUNT * 4 && rCount < ROCK_COUNT; i++) {
      const ang = detRand(i, 1, seed) * Math.PI * 2;
      const rad = 8.4 + detRand(i, 2, seed) * 6.0;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      if (!isClear(x, z, 3.6)) continue;

      const y = simFrameBuffer.sampleDisplayHeight(x, z) - 0.16;
      obj.position.set(x, y, z);
      obj.rotation.set(detRand(i, 3, seed) * 0.2, detRand(i, 4, seed) * Math.PI * 2, detRand(i, 5, seed) * 0.2);
      obj.scale.set(
        0.95 + detRand(i, 6, seed) * 0.90,
        0.55 + detRand(i, 7, seed) * 0.55,
        0.95 + detRand(i, 8, seed) * 0.90
      );
      obj.updateMatrix();
      rMesh.setMatrixAt(rCount++, obj.matrix);
    }
    rMesh.count = rCount;
    rMesh.instanceMatrix.needsUpdate = true;

    // 2. Graceful Botanical Kelp Ribbons tucked organically along outer reef shelves & crevices
    let kCount = 0;
    for (let i = 0; i < KELP_COUNT * 6 && kCount < KELP_COUNT; i++) {
      const clump = Math.floor(i / 2);
      const baseAng = detRand(clump, 21, seed) * Math.PI * 2;
      const baseRad = 8.8 + detRand(clump, 22, seed) * 5.8;
      const x = Math.cos(baseAng) * baseRad + (detRand(i, 23, seed) - 0.5) * 1.4;
      const z = Math.sin(baseAng) * baseRad + (detRand(i, 24, seed) - 0.5) * 1.4;
      if (Math.hypot(x, z) > 15.0 || !isClear(x, z, 4.2)) continue;

      const y = simFrameBuffer.sampleDisplayHeight(x, z) - 0.12;
      obj.position.set(x, y, z);
      obj.rotation.set(
        (detRand(i, 25, seed) - 0.5) * 0.16,
        detRand(i, 26, seed) * Math.PI * 2,
        (detRand(i, 27, seed) - 0.5) * 0.16
      );
      const sc = 0.56 + detRand(i, 28, seed) * 0.42;
      obj.scale.set(sc, sc * (0.85 + detRand(i, 29, seed) * 0.35), sc);
      obj.updateMatrix();
      kMesh.setMatrixAt(kCount++, obj.matrix);
    }
    kMesh.count = kCount;
    kMesh.instanceMatrix.needsUpdate = true;

    // 3. 48 Perimeter Blueprint Coral Trees (Lineage / Keystone lenses ONLY)
    let cCount = 0;
    for (let i = 0; i < CORAL_COUNT * 4 && cCount < CORAL_COUNT; i++) {
      const cluster = Math.floor(i / 4);
      const baseAng = detRand(cluster, 11, seed) * Math.PI * 2;
      const ang = baseAng + (detRand(i + 100, 1, seed) - 0.5) * 0.36;
      const rad = 7.4 + detRand(i + 100, 2, seed) * 7.8;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      if (!isClearCoral(x, z)) continue;

      const y = simFrameBuffer.sampleDisplayHeight(x, z) - 0.05;
      obj.position.set(x, y, z);
      obj.rotation.set(
        (detRand(i, 3, seed) - 0.5) * 0.22,
        detRand(i, 4, seed) * Math.PI * 2,
        (detRand(i, 5, seed) - 0.5) * 0.22
      );
      obj.scale.setScalar(0.62 + detRand(i + 100, 6, seed) * 0.78);
      obj.updateMatrix();
      cMesh.setMatrixAt(cCount++, obj.matrix);
    }
    cMesh.count = cCount;
    cMesh.instanceMatrix.needsUpdate = true;
  }, [terrainVersion, orgTopologyVersion, seed]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const overlay = useUIStore.getState().fieldOverlay;
    const isBp = overlay === 'lineage' || overlay === 'keystone' ? 1.0 : 0.0;
    rockMat.uniforms.uBlueprint.value = isBp;
    kelpMat.uniforms.uTime.value = t;
    coralMat.uniforms.uBlueprint.value = isBp;

    const showNaturalFlora = isBp < 0.5;
    if (kelpRef.current) kelpRef.current.visible = showNaturalFlora;
    if (coralRef.current) coralRef.current.visible = !showNaturalFlora;
  });

  return (
    <group>
      <instancedMesh
        ref={rockRef}
        args={[rockGeo, rockMat, ROCK_COUNT]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh ref={kelpRef} args={[kelpGeo, kelpMat, KELP_COUNT]} frustumCulled={false} />
      <instancedMesh ref={coralRef} args={[coralGeo, coralMat, CORAL_COUNT]} frustumCulled={false} visible={false} />
    </group>
  );
}
