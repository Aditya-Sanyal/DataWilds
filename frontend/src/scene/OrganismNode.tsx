import { ThreeEvent, useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sendIntervention, stepIfPaused } from '../api/client';
import {
  createBasaltAnchorMaterial,
  createBioMaterial,
  createCenoteTerraceMaterial,
  createCrystalMaterial,
  createLotusMaterial,
  createMagmaRockMaterial,
  createMushroomCoralMaterial,
} from '../shaders/organismShaders';
import {
  createGlowOrbMaterial,
  createSoftRingMaterial,
  createSteamPuffMaterial,
  createSwampWaterMaterial,
  getSharedLaserBeaconMaterial,
} from '../shaders/swampShader';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import {
  BLOOM_CLUSTERS,
  CRYSTAL_LAYOUT,
  getSharedOrganismGeometries,
} from './geometries';
import { getPBRTextures } from './pbrTextures';

interface OrganismNodeProps {
  organismId: string;
}

const CORAL_FRONDS = Array.from({ length: 14 }, (_, idx) => {
  const tier = Math.min(3, Math.floor(idx / 3.5));
  const angle = idx * 2.39996;
  const radial = 0.34 - tier * 0.05;
  const y = 0.44 + tier * 0.36 + (idx % 2) * 0.06;
  const scale = 1.18 - tier * 0.14;
  return { tier, matIdx: tier < 2 ? 0 : 1, angle, radial, y, scale, tilt: -0.14 + tier * 0.04 };
});

const VENT_RINGS: Array<{ ox: number; oz: number; scaleMult: number; yStart: number; span: number; offset: number }> = [
  { ox: 0.0, oz: 0.0, scaleMult: 1.0, yStart: 1.05, span: 1.80, offset: 0.0 },
  { ox: 0.0, oz: 0.0, scaleMult: 1.22, yStart: 1.35, span: 1.95, offset: 0.45 },
  { ox: 0.50, oz: 0.12, scaleMult: 0.68, yStart: 0.95, span: 1.15, offset: 0.22 },
];

const SWAMP_BUBBLE_SEEDS = Array.from({ length: 12 }, (_, i) => ({
  angle: (i / 12) * Math.PI * 2,
  rad: 0.24 + (i % 4) * 0.23,
  speed: 0.55 + (i % 3) * 0.24,
  phase: i * 0.52,
}));

const GEYSER_PLUME_COUNT = 28;

function plumeRand(i: number, salt: number): number {
  const s = Math.sin(i * 19.31 + salt * 73.17) * 43758.5453;
  return s - Math.floor(s);
}

export function OrganismNode({ organismId }: OrganismNodeProps) {
  const initialOrg = simFrameBuffer.organisms.get(organismId);
  const speciesId = initialOrg?.species_id ?? 'crystal_vent';
  const posX = initialOrg?.x ?? 0;
  const posZ = initialOrg?.z ?? 0;
  const isStorage = speciesId === 'tidal_basin' || speciesId === 'archive_trench';
  const baseY = isStorage
    ? simFrameBuffer.sampleBasaltBaseHeight(posX, posZ)
    : simFrameBuffer.sampleDisplayHeight(posX, posZ);
  const geoYaw = ((posX * 1.73 + posZ * 2.17) % (Math.PI * 2));

  const geos = getSharedOrganismGeometries();
  const beaconMat = getSharedLaserBeaconMaterial();

  const ringRefs = useRef<Array<THREE.Mesh | null>>([null, null, null]);
  const crystalRefs = useRef<Array<THREE.Mesh | null>>([]);
  const stemRefs = useRef<Array<THREE.Mesh | null>>([]);
  const crownStemRef = useRef<THREE.Mesh>(null);
  const prevBlueprintRef = useRef(false);

  const swampRef = useRef<THREE.Mesh>(null);
  const bubbleRefs = useRef<Array<THREE.Mesh | null>>([]);
  const steamRefs = useRef<Array<THREE.Mesh | null>>([null, null, null]);
  const crownHaloRef = useRef<THREE.Mesh>(null);
  const beaconGroupRef = useRef<THREE.Group>(null);
  const geyserPlumeRef = useRef<THREE.InstancedMesh>(null);
  const geyserThroatRef = useRef<THREE.Mesh>(null);
  const lotusOrbRefs = useRef<Array<THREE.Mesh | null>>([null, null, null]);

  const scratch = useMemo(
    () => ({
      obj: new THREE.Object3D(),
      color: new THREE.Color(),
      colA: new THREE.Color('#5ef2ff'),
      colB: new THREE.Color('#f472b6'),
    }),
    []
  );

  // Allocate only the materials needed for this species to avoid shader compile stalls
  const bundle = useMemo(() => {
    const pbr = getPBRTextures();
    const glowHex =
      speciesId === 'crystal_vent'
        ? '#38f2ff'
        : speciesId === 'batch_geyser'
          ? '#ff5e14'
          : speciesId === 'filter_coral'
            ? '#5efce8'
            : speciesId === 'symbiotic_weaver'
              ? '#60a5fa'
              : speciesId === 'adaptive_polyp'
                ? '#e879f9'
                : isStorage
                  ? '#3b82f6'
                  : speciesId === 'detritivore_sponge'
                    ? '#34d399'
                    : '#ffe28a';

    const baseRock = createBasaltAnchorMaterial(glowHex, pbr);
    const shaderMats: THREE.ShaderMaterial[] = [];
    const disposables: THREE.Material[] = [baseRock];

    const reg = <T extends THREE.Material>(m: T): T => {
      disposables.push(m);
      if (m instanceof THREE.ShaderMaterial && m.uniforms?.uBlueprintMode) {
        shaderMats.push(m);
      }
      return m;
    };

    scratch.colA.set('#0891b2');
    if (speciesId === 'crystal_vent') {
      const crystalPbr = reg(
        new THREE.MeshPhysicalMaterial({
          color: '#22d3ee',
          emissive: '#067391',
          emissiveIntensity: 0.46,
          roughness: 0.12,
          metalness: 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          transparent: true,
          opacity: 0.84,
          envMapIntensity: 1.4,
        })
      );
      const crystalBp = reg(createCrystalMaterial('#a5fdff', '#0b7bc2'));
      const ringMat = reg(createSoftRingMaterial('#46f5ff', 0.58, 1.05));
      return {
        kind: 'crystal_vent' as const,
        baseRock,
        shaderMats,
        disposables,
        crystalPbr,
        crystalBp,
        ringMat,
      };
    }

    if (speciesId === 'batch_geyser') {
      const magmaRock = reg(createMagmaRockMaterial(pbr));
      const geyserCoreOrbMat = reg(createGlowOrbMaterial('#ff4fd8', 2.8));
      const plumeMat = reg(
        new THREE.MeshBasicMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      return {
        kind: 'batch_geyser' as const,
        baseRock,
        shaderMats,
        disposables,
        magmaRock,
        geyserCoreOrbMat,
        plumeMat,
      };
    }

    if (speciesId === 'filter_coral') {
      const coralTierMats = [
        reg(createMushroomCoralMaterial('#063846', '#72ffda', pbr, 0.68)),
        reg(createMushroomCoralMaterial('#063846', '#72ffda', pbr, 1.0)),
      ];
      return {
        kind: 'filter_coral' as const,
        baseRock,
        shaderMats,
        disposables,
        coralTierMats,
      };
    }

    if (isStorage) {
      const cenoteMat = createCenoteTerraceMaterial(
        speciesId === 'archive_trench' ? '#1e1b6b' : '#0d3ca3',
        speciesId === 'archive_trench' ? '#9fa8ff' : '#6ae4ff'
      );
      disposables.push(cenoteMat);
      const swampMat = reg(
        createSwampWaterMaterial(pbr, speciesId === 'archive_trench' ? 'violet' : 'sapphire')
      );
      const steamMat = reg(createSteamPuffMaterial('#99bd24'));
      const bubbleMat = reg(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color('#d9f99d').convertSRGBToLinear().multiplyScalar(1.45),
          transparent: true,
          opacity: 0.90,
        })
      );
      return {
        kind: 'storage' as const,
        baseRock,
        shaderMats,
        disposables,
        cenoteMat,
        swampMat,
        steamMat,
        bubbleMat,
      };
    }

    if (speciesId === 'canopy_bloom' || speciesId === 'harmonic_crown') {
      const stemPbr = reg(
        new THREE.MeshPhysicalMaterial({
          color: '#3e8faf',
          emissive: '#0e4a61',
          emissiveIntensity: 0.55,
          roughness: 0.16,
          metalness: 0.05,
          clearcoat: 0.85,
          transparent: true,
          opacity: 0.86,
          envMapIntensity: 1.35,
        })
      );
      const stemBp = reg(createCrystalMaterial('#38bdf8', '#0c4a6e'));
      const lotusGold = reg(createLotusMaterial('#fff6cc', '#ffd166', pbr));
      const lotusCyan = reg(createLotusMaterial('#e0ffff', '#7beeff', pbr));
      const stamenGoldOrbMat = reg(createGlowOrbMaterial('#fff5c0', 2.6));
      const stamenCyanOrbMat = reg(createGlowOrbMaterial('#cffafe', 2.3));
      return {
        kind: speciesId as 'canopy_bloom' | 'harmonic_crown',
        baseRock,
        shaderMats,
        disposables,
        stemPbr,
        stemBp,
        lotusGold,
        lotusCyan,
        stamenGoldOrbMat,
        stamenCyanOrbMat,
      };
    }

    if (speciesId === 'symbiotic_weaver') {
      const helixCyan = reg(createCrystalMaterial('#a5fdff', '#0b7bc2'));
      const helixGold = reg(createBioMaterial('#613d0f', '#fde047', { swayAmp: 0.03, emissiveBoost: 1.4 }));
      const gemMat = reg(createLotusMaterial('#e0ffff', '#7beeff', pbr));
      return {
        kind: 'symbiotic_weaver' as const,
        baseRock,
        shaderMats,
        disposables,
        helixCyan,
        helixGold,
        gemMat,
      };
    }

    // detritivore_sponge | adaptive_polyp
    const treeMat = reg(
      createBioMaterial(
        speciesId === 'adaptive_polyp' ? '#4c1d95' : '#086e56',
        speciesId === 'adaptive_polyp' ? '#e879f9' : '#34eab8',
        { swayAmp: 0.022, emissiveBoost: 1.25 }
      )
    );
    return {
      kind: 'coral_tree' as const,
      baseRock,
      shaderMats,
      disposables,
      treeMat,
    };
  }, [speciesId, isStorage]);

  useEffect(() => {
    return () => {
      for (const m of bundle.disposables) {
        m.dispose();
      }
    };
  }, [bundle]);

  useFrame((state) => {
    const org = simFrameBuffer.organisms.get(organismId);
    if (!org) return;

    const t = state.clock.elapsedTime;
    const { selectedOrganismId, fieldOverlay } = useUIStore.getState();
    const selected = selectedOrganismId === organismId ? 1.0 : 0.0;
    const isBlueprint = fieldOverlay === 'lineage' || fieldOverlay === 'keystone';

    let bpMode = 0.0;
    if (isBlueprint) {
      const heroId =
        fieldOverlay === 'keystone'
          ? simFrameBuffer.keystoneId
          : simFrameBuffer.rootCauseOrgId ?? selectedOrganismId;
      if (heroId === organismId) {
        bpMode = 2.0;
      } else if (
        (speciesId === 'canopy_bloom' || speciesId === 'harmonic_crown') &&
        (fieldOverlay === 'keystone'
          ? simFrameBuffer.keystoneOrgIds.has(organismId)
          : simFrameBuffer.lineageOrgIds.has(organismId))
      ) {
        bpMode = 3.0;
      } else {
        bpMode = 1.0;
      }
    }

    const stress = Math.max(org.psi_score * 1.4, org.local_toxicity * 0.7);
    const phase = (posX * 0.37 + posZ * 0.53) % 6.28;

    bundle.baseRock.uniforms.uHealth.value = org.health;
    bundle.baseRock.uniforms.uStress.value = stress;
    bundle.baseRock.uniforms.uBlueprintMode.value = bpMode > 2.5 ? 1.0 : bpMode;

    for (const mat of bundle.shaderMats) {
      mat.uniforms.uTime.value = t;
      mat.uniforms.uHealth.value = org.health;
      mat.uniforms.uStress.value = stress;
      mat.uniforms.uSelected.value = selected;
      mat.uniforms.uPulsePhase.value = phase;
      mat.uniforms.uBlueprintMode.value = bpMode;
    }

    const bpChanged = prevBlueprintRef.current !== isBlueprint;
    prevBlueprintRef.current = isBlueprint;

    if (bundle.kind === 'crystal_vent') {
      if (bpChanged) {
        const activeMat = isBlueprint ? bundle.crystalBp : bundle.crystalPbr;
        for (const cm of crystalRefs.current) {
          if (cm) cm.material = activeMat;
        }
      }
      if (!isBlueprint) {
        const sMix = Math.min(1, Math.max(0, (stress - 0.18) * 2.0));
        bundle.crystalPbr.emissive.copy(scratch.colA).lerp(scratch.colB, sMix);
        bundle.crystalPbr.emissiveIntensity =
          (0.32 + 0.30 * org.health) * (0.9 + 0.1 * Math.sin(t * 2.2 + phase)) + (selected > 0.5 ? 0.35 : 0);
      }
      for (let rIdx = 0; rIdx < ringRefs.current.length; rIdx++) {
        const mesh = ringRefs.current[rIdx];
        const cfg = VENT_RINGS[rIdx];
        if (!mesh || !cfg) continue;
        const prog = (t * 0.28 + phase + cfg.offset) % 1.0;
        mesh.position.set(cfg.ox, cfg.yStart + prog * cfg.span, cfg.oz);
        mesh.scale.setScalar((0.88 + prog * 0.65) * cfg.scaleMult);
        mesh.visible = !isBlueprint || bpMode > 1.5;
      }
      bundle.ringMat.uniforms.uTime.value = t;
      bundle.ringMat.uniforms.uOpacity.value = Math.max(0.28, org.efficiency) * 0.58;
    } else if (bundle.kind === 'batch_geyser') {
      if (geyserThroatRef.current) {
        geyserThroatRef.current.visible = !isBlueprint;
        geyserThroatRef.current.quaternion.copy(state.camera.quaternion);
      }
      if (geyserPlumeRef.current) {
        geyserPlumeRef.current.visible = !isBlueprint;
        if (!isBlueprint) {
          const pm = geyserPlumeRef.current;
          for (let i = 0; i < GEYSER_PLUME_COUNT; i++) {
            const rPhase = plumeRand(i, 1);
            const rSpeed = 0.55 + plumeRand(i, 2) * 0.65;
            const p = (t * rSpeed + rPhase) % 1.0;
            const ang = plumeRand(i, 3) * Math.PI * 2 + Math.sin(t * 2.5 + i) * 0.25;
            const rad = (0.06 + plumeRand(i, 4) * 0.22) * (0.35 + p * 2.0);
            scratch.obj.position.set(
              Math.cos(ang) * rad,
              1.92 + p * (2.4 + plumeRand(i, 5) * 1.6),
              Math.sin(ang) * rad
            );
            scratch.obj.rotation.set(0, ang, (plumeRand(i, 6) - 0.5) * 0.28);
            const fade = Math.sin(p * Math.PI);
            const w = (0.018 + plumeRand(i, 7) * 0.020) * fade;
            scratch.obj.scale.set(w, w * 4.0, w);
            scratch.obj.updateMatrix();
            pm.setMatrixAt(i, scratch.obj.matrix);

            if (p < 0.32) {
              scratch.color.set('#ff6ee6').convertSRGBToLinear().multiplyScalar(2.4);
            } else if (p < 0.70) {
              scratch.color.set('#f97316').convertSRGBToLinear().multiplyScalar(2.2);
            } else {
              scratch.color.set('#c026d3').convertSRGBToLinear().multiplyScalar(1.65);
            }
            pm.setColorAt(i, scratch.color);
          }
          pm.instanceMatrix.needsUpdate = true;
          if (pm.instanceColor) pm.instanceColor.needsUpdate = true;
        }
      }
    } else if (bundle.kind === 'storage') {
      bundle.cenoteMat.uniforms.uTime.value = t;
      bundle.cenoteMat.uniforms.uHealth.value = org.health;
      bundle.cenoteMat.uniforms.uToxicity.value = org.local_toxicity;
      bundle.cenoteMat.uniforms.uSelected.value = selected;
      bundle.cenoteMat.uniforms.uBlueprintMode.value = bpMode;

      if (swampRef.current) {
        const tox = Math.min(1.0, org.local_toxicity * 2.0);
        bundle.swampMat.uniforms.uTime.value = t;
        bundle.swampMat.uniforms.uToxicity.value = tox;
        bundle.swampMat.uniforms.uFill.value = org.buffer_fill;
        bundle.swampMat.uniforms.uBlueprint.value = isBlueprint ? 1.0 : 0.0;

        const showSwamp = tox > 0.025 && !isBlueprint;
        bundle.steamMat.uniforms.uTime.value = t;
        bundle.steamMat.uniforms.uOpacity.value = showSwamp ? Math.min(0.46, tox * 0.62) : 0.0;

        for (let s = 0; s < 3; s++) {
          const sm = steamRefs.current[s];
          if (!sm) continue;
          sm.visible = showSwamp;
          if (showSwamp) {
            const drift = (t * 0.22 + s * 0.33) % 1.0;
            sm.position.set(Math.sin(t * 0.6 + s * 2.0) * 0.30, 0.28 + drift * 0.95, Math.cos(t * 0.5 + s) * 0.30);
            sm.scale.setScalar(1.55 + drift * 0.85);
          }
        }

        for (let b = 0; b < SWAMP_BUBBLE_SEEDS.length; b++) {
          const bm = bubbleRefs.current[b];
          if (!bm) continue;
          bm.visible = showSwamp;
          if (showSwamp) {
            const cfg = SWAMP_BUBBLE_SEEDS[b];
            const p = (t * cfg.speed + cfg.phase) % 1.0;
            const x = Math.cos(cfg.angle + t * 0.3) * cfg.rad;
            const z = Math.sin(cfg.angle + t * 0.3) * cfg.rad;
            bm.position.set(x, -0.04 + p * 0.92, z);
            bm.scale.setScalar((0.036 + (b % 3) * 0.015) * Math.sin(p * Math.PI));
          }
        }
      }
    } else if (bundle.kind === 'canopy_bloom' || bundle.kind === 'harmonic_crown') {
      if (bpChanged) {
        const activeStemMat = isBlueprint ? bundle.stemBp : bundle.stemPbr;
        for (const sm of stemRefs.current) {
          if (sm) sm.material = activeStemMat;
        }
        if (crownStemRef.current) crownStemRef.current.material = activeStemMat;
      }
      for (let o = 0; o < lotusOrbRefs.current.length; o++) {
        const orb = lotusOrbRefs.current[o];
        if (!orb) continue;
        orb.visible = !isBlueprint || bpMode > 2.5;
        orb.quaternion.copy(state.camera.quaternion);
      }
      if (crownHaloRef.current) {
        crownHaloRef.current.rotation.z = t * 0.45 + phase;
        crownHaloRef.current.position.y = 3.45 + Math.sin(t * 1.6 + phase) * 0.08;
      }
    }

    if (beaconGroupRef.current) {
      beaconGroupRef.current.visible = bpMode > 1.5 && bpMode < 2.5;
    }
  });

  const handleClick = async (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    e.stopPropagation();
    const { runId, activeTool, selectOrganism, setToast } = useUIStore.getState();

    if (activeTool === 'uproot' && runId) {
      try {
        await sendIntervention(runId, { action_type: 'uproot', target_id: organismId });
        await stepIfPaused(runId);
        selectOrganism(null);
        setToast(`Removed ${organismId} (+50% Biomass reclaimed)`);
      } catch (err) {
        setToast(err instanceof Error ? err.message : 'Remove failed');
      }
      return;
    }

    selectOrganism(organismId);
  };

  const renderLotusBlossom = (
    bloomScale: number,
    mat: THREE.ShaderMaterial,
    orbMat: THREE.ShaderMaterial,
    orbIdx: number,
    tierCount = 3
  ) => (
    <group scale={bloomScale}>
      <mesh
        ref={(el) => {
          lotusOrbRefs.current[orbIdx] = el;
        }}
        position={[0, 0.24, 0]}
        scale={[0.92, 0.92, 1]}
        geometry={geos.unitPlane}
        material={orbMat}
      />
      {Array.from({ length: tierCount }, (_, tier) => {
        const count = 6;
        const pitch = 0.26 + tier * 0.27;
        const s = 1.06 - tier * 0.16;
        const rotOffset = tier * 0.52;
        return Array.from({ length: count }, (__, pIdx) => {
          const ang = (pIdx / count) * Math.PI * 2 + rotOffset;
          return (
            <group key={`${tier}-${pIdx}`} rotation={[0, ang, 0]}>
              <mesh
                geometry={geos.lotusPetal}
                rotation={[pitch, 0, 0]}
                scale={[s, s, s]}
                material={mat}
              />
            </group>
          );
        });
      })}
    </group>
  );

  return (
    <group position={[posX, baseY, posZ]} scale={1.42} onClick={handleClick}>
      {/* Golden Keystone Needle (visible only in Keystone Lens for the bridge node) */}
      <group ref={beaconGroupRef} visible={false}>
        <mesh position={[0, 3.9, 0]} geometry={geos.beaconInnerCyl} material={beaconMat} />
        <mesh position={[0, 3.9, 0]} geometry={geos.beaconOuterCyl} material={beaconMat} />
      </group>

      <group rotation={[0, isStorage ? 0 : geoYaw, 0]}>
        {bundle.kind === 'crystal_vent' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.baseRock} castShadow />
            {CRYSTAL_LAYOUT.map(([cx, cz, , , rx, ry, rz, by], idx) => (
              <mesh
                key={idx}
                ref={(el) => {
                  crystalRefs.current[idx] = el;
                }}
                geometry={geos.crystals[idx]}
                position={[cx, by, cz]}
                rotation={[rx, ry, rz]}
                material={bundle.crystalPbr}
                castShadow
              />
            ))}
            {VENT_RINGS.map((_, rIdx) => (
              <mesh
                key={rIdx}
                ref={(el) => {
                  ringRefs.current[rIdx] = el;
                }}
                rotation={[-Math.PI / 2, 0, 0]}
                geometry={geos.ventRingGeos[rIdx % 3]}
                material={bundle.ringMat}
              />
            ))}
          </group>
        )}

        {bundle.kind === 'batch_geyser' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.magmaRock} castShadow />
            <mesh geometry={geos.volcanicCone} material={bundle.magmaRock} castShadow />
            <mesh
              ref={geyserThroatRef}
              position={[0, 2.02, 0]}
              scale={[1.40, 1.40, 1]}
              geometry={geos.unitPlane}
              material={bundle.geyserCoreOrbMat}
            />
            <instancedMesh
              ref={geyserPlumeRef}
              args={[geos.unitOctahedron, bundle.plumeMat, GEYSER_PLUME_COUNT]}
              frustumCulled={false}
            />
          </group>
        )}

        {bundle.kind === 'filter_coral' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.baseRock} castShadow />
            <mesh
              position={[0, 0.58, 0]}
              geometry={geos.coralPedestal}
              material={bundle.baseRock}
              castShadow
            />
            {CORAL_FRONDS.map((fr, idx) => (
              <group
                key={idx}
                position={[Math.sin(fr.angle) * fr.radial, fr.y, Math.cos(fr.angle) * fr.radial]}
                rotation={[fr.tilt, fr.angle, 0]}
                scale={fr.scale}
              >
                <mesh
                  geometry={geos.coralFrond}
                  material={bundle.coralTierMats[fr.matIdx]}
                  castShadow
                />
              </group>
            ))}
          </group>
        )}

        {bundle.kind === 'storage' && (
          <group scale={speciesId === 'archive_trench' ? [1.18, 1.06, 0.94] : [1.0, 1.0, 1.0]}>
            <mesh geometry={geos.craterCollar} material={bundle.baseRock} castShadow />
            <mesh geometry={geos.terracedCenote} material={bundle.cenoteMat} />
            <mesh
              ref={swampRef}
              position={[0, 0.08, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              geometry={geos.cenoteWaterCircle}
              material={bundle.swampMat}
            />
            {[0, 1, 2].map((sIdx) => (
              <mesh
                key={sIdx}
                ref={(el) => {
                  steamRefs.current[sIdx] = el;
                }}
                rotation={[-Math.PI * 0.35, 0, sIdx * 0.8]}
                geometry={geos.unitPlane}
                scale={[1.45, 1.45, 1]}
                material={bundle.steamMat}
                visible={false}
              />
            ))}
            {SWAMP_BUBBLE_SEEDS.map((_, bIdx) => (
              <mesh
                key={bIdx}
                ref={(el) => {
                  bubbleRefs.current[bIdx] = el;
                }}
                geometry={geos.unitSphereLow}
                material={bundle.bubbleMat}
                visible={false}
              />
            ))}
          </group>
        )}

        {bundle.kind === 'canopy_bloom' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.baseRock} castShadow />
            {BLOOM_CLUSTERS.map((b, idx) => (
              <group key={idx}>
                <mesh
                  ref={(el) => {
                    stemRefs.current[idx] = el;
                  }}
                  geometry={geos.lotusStems[idx]}
                  material={bundle.stemPbr}
                  castShadow
                />
                <group position={[b.x, b.h, b.z]}>
                  {renderLotusBlossom(
                    b.scale,
                    b.isCyan ? bundle.lotusCyan : bundle.lotusGold,
                    b.isCyan ? bundle.stamenCyanOrbMat : bundle.stamenGoldOrbMat,
                    idx,
                    3
                  )}
                </group>
              </group>
            ))}
          </group>
        )}

        {bundle.kind === 'harmonic_crown' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.baseRock} castShadow />
            <mesh
              ref={crownStemRef}
              geometry={geos.lotusStems[0]}
              material={bundle.stemPbr}
              castShadow
            />
            <group position={[0.04, 2.95, -0.05]}>
              {renderLotusBlossom(1.34, bundle.lotusGold, bundle.stamenGoldOrbMat, 0, 4)}
            </group>
            <mesh
              ref={crownHaloRef}
              position={[0.04, 3.45, -0.05]}
              rotation={[Math.PI * 0.42, 0.25, 0]}
              geometry={geos.crownTorus}
              material={bundle.lotusCyan}
            />
          </group>
        )}

        {bundle.kind === 'coral_tree' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.baseRock} castShadow />
            <mesh geometry={geos.coralTree} position={[0, 0.14, 0]} material={bundle.treeMat} castShadow />
          </group>
        )}

        {bundle.kind === 'symbiotic_weaver' && (
          <group>
            <mesh geometry={geos.rockCluster} material={bundle.baseRock} castShadow />
            <mesh geometry={geos.helixA} material={bundle.helixCyan} castShadow />
            <mesh geometry={geos.helixB} material={bundle.helixGold} castShadow />
            <mesh
              position={[0, 1.30, 0]}
              rotation={[0.4, 0.5, 0.4]}
              geometry={geos.weaverGem}
              material={bundle.gemMat}
            />
          </group>
        )}
      </group>
    </group>
  );
}
