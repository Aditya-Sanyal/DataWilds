import { ThreeEvent, useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sendIntervention, stepIfPaused } from '../api/client';
import { createSeabedMaterial, MAX_ORG_AO, MAX_REEF_LIGHTS } from '../shaders/seabedShader';
import { simFrameBuffer, WORLD_SPAN } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import { getPBRTextures } from './pbrTextures';

const SPECIES_LIGHT_LINEAR: Record<string, THREE.Color> = Object.fromEntries(
  Object.entries({
    crystal_vent: '#38f2ff',
    batch_geyser: '#ff5e14',
    filter_coral: '#2dd4bf',
    symbiotic_weaver: '#60a5fa',
    adaptive_polyp: '#e879f9',
    tidal_basin: '#3b82f6',
    archive_trench: '#6366f1',
    detritivore_sponge: '#34d399',
    canopy_bloom: '#ffe28a',
    harmonic_crown: '#fef08a',
  }).map(([k, hex]) => [k, new THREE.Color(hex).convertSRGBToLinear()])
);

const DEFAULT_LIGHT_LINEAR = new THREE.Color('#22d3ee').convertSRGBToLinear();
const DRIFT_LIGHT_LINEAR = new THREE.Color('#f43f5e').convertSRGBToLinear();
const BACKPRESSURE_LIGHT_LINEAR = new THREE.Color('#ff2810').convertSRGBToLinear();

const HOVER_COLORS: Record<string, THREE.Color> = {
  seed: new THREE.Color('#22d3ee'),
  nudge: new THREE.Color('#f59e0b'),
  snip: new THREE.Color('#ef4444'),
  uproot: new THREE.Color('#fb7185'),
  inspect: new THREE.Color('#60a5fa'),
};

export function SeabedMesh() {
  const terrainVersion = useUIStore((s) => s.terrainVersion);
  const basinTopologyVersion = useUIStore((s) => s.basinTopologyVersion);
  const needsHover = useUIStore((s) => s.activeTool === 'seed' || s.activeTool === 'nudge');
  const shadowRef = useRef<THREE.Mesh>(null);
  const lastLightTickRef = useRef<number>(-1);

  const visualGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, 88, 88);
    geom.rotateX(-Math.PI / 2);
    return geom;
  }, []);

  // Dedicated 20x20 low-poly picking collider prevents mouse-move CPU stalls while orbiting
  const colliderGeometry = useMemo(() => {
    const geom = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, 20, 20);
    geom.rotateX(-Math.PI / 2);
    return geom;
  }, []);

  const material = useMemo(() => createSeabedMaterial(simFrameBuffer.fieldTexture, getPBRTextures()), []);

  useEffect(() => {
    return () => {
      visualGeometry.dispose();
      colliderGeometry.dispose();
      material.dispose();
    };
  }, [visualGeometry, colliderGeometry, material]);

  useEffect(() => {
    const pos = visualGeometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, simFrameBuffer.sampleDisplayHeight(pos.getX(i), pos.getZ(i)));
    }
    pos.needsUpdate = true;
    visualGeometry.computeVertexNormals();

    const cPos = colliderGeometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < cPos.count; i++) {
      cPos.setY(i, simFrameBuffer.sampleDisplayHeight(cPos.getX(i), cPos.getZ(i)));
    }
    cPos.needsUpdate = true;
    colliderGeometry.computeBoundingSphere();
    lastLightTickRef.current = -1;
  }, [terrainVersion, basinTopologyVersion, visualGeometry, colliderGeometry]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    if (simFrameBuffer.fieldTextureDirty) {
      simFrameBuffer.fieldTexture.needsUpdate = true;
      simFrameBuffer.fieldTextureDirty = false;
    }

    const { activeTool, fieldOverlay } = useUIStore.getState();
    const isBlueprint = fieldOverlay === 'lineage' || fieldOverlay === 'keystone';
    if (shadowRef.current) {
      shadowRef.current.visible = !isBlueprint;
    }

    material.uniforms.uOverlayMode.value =
      fieldOverlay === 'energy'
        ? 1.0
        : fieldOverlay === 'toxicity'
          ? 2.0
          : isBlueprint
            ? 3.0
            : 0.0;

    material.uniforms.uHoverPos.value.copy(simFrameBuffer.hoverWorldPos);
    material.uniforms.uHoverActive.value =
      !simFrameBuffer.isOrbitDragging &&
      simFrameBuffer.hoverActive &&
      (activeTool === 'seed' || activeTool === 'nudge')
        ? 1.0
        : 0.0;
    (material.uniforms.uHoverColor.value as THREE.Color).copy(
      HOVER_COLORS[activeTool] ?? HOVER_COLORS.seed
    );

    material.uniforms.uFocusPos.value.copy(simFrameBuffer.focusWorldPos);
    material.uniforms.uFocusActive.value = simFrameBuffer.focusActive ? 1.0 : 0.0;

    const bz = simFrameBuffer.brownoutZone;
    if (bz) {
      material.uniforms.uBrownoutZone.value.set(bz[0], bz[1], bz[2], 1.0);
    } else {
      material.uniforms.uBrownoutZone.value.set(0, 0, 12, 0.0);
    }

    if (lastLightTickRef.current === simFrameBuffer.tickId) {
      return;
    }
    lastLightTickRef.current = simFrameBuffer.tickId;

    const lightPosArr = material.uniforms.uLightPos.value as THREE.Vector3[];
    const lightColArr = material.uniforms.uLightCol.value as THREE.Color[];
    const orgPosArr = material.uniforms.uOrgPos.value as THREE.Vector3[];
    let lightCount = 0;
    let orgCount = 0;

    for (const org of simFrameBuffer.organisms.values()) {
      const y = simFrameBuffer.sampleDisplayHeight(org.x, org.z);
      if (orgCount < MAX_ORG_AO) {
        orgPosArr[orgCount++].set(org.x, y, org.z);
      }
      if (lightCount < MAX_REEF_LIGHTS) {
        lightPosArr[lightCount].set(org.x, y + 1.15, org.z);
        const col = lightColArr[lightCount];
        const baseLin =
          org.psi_score > 0.45
            ? DRIFT_LIGHT_LINEAR
            : (SPECIES_LIGHT_LINEAR[org.species_id] ?? DEFAULT_LIGHT_LINEAR);
        const spScale = org.species_id === 'detritivore_sponge' ? 0.30 : 1.0;
        col.copy(baseLin).multiplyScalar((0.55 + org.health * 0.90) * spScale);
        lightCount++;
      }
    }

    for (const t of simFrameBuffer.tendrils.values()) {
      if (lightCount >= MAX_REEF_LIGHTS) break;
      if (t.backpressure > 0.54) {
        const src = simFrameBuffer.organisms.get(t.src_id);
        const dst = simFrameBuffer.organisms.get(t.dst_id);
        if (src && dst) {
          const mx = (src.x + dst.x) * 0.5;
          const mz = (src.z + dst.z) * 0.5;
          const my = simFrameBuffer.sampleDisplayHeight(mx, mz) + 0.55;
          lightPosArr[lightCount].set(mx, my, mz);
          lightColArr[lightCount]
            .copy(BACKPRESSURE_LIGHT_LINEAR)
            .multiplyScalar(0.85 + t.backpressure * 1.35);
          lightCount++;
        }
      }
    }

    material.uniforms.uOrgCount.value = orgCount;
    material.uniforms.uLightCount.value = lightCount;
  });

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (simFrameBuffer.isOrbitDragging) return;
    simFrameBuffer.hoverWorldPos.copy(e.point);
    simFrameBuffer.hoverActive = true;
  };

  const handlePointerOut = () => {
    simFrameBuffer.hoverActive = false;
  };

  const handleClick = async (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    const { runId, activeTool, seedSpeciesId, setToast } = useUIStore.getState();
    if (!runId) return;

    const x = Math.max(-19.5, Math.min(19.5, e.point.x));
    const z = Math.max(-19.5, Math.min(19.5, e.point.z));

    try {
      if (activeTool === 'seed') {
        await sendIntervention(runId, {
          action_type: 'seed_organism',
          species_id: seedSpeciesId,
          x,
          z,
        });
        await stepIfPaused(runId);
        setToast(`Planted ${seedSpeciesId.replace('_', ' ')}`);
      } else if (activeTool === 'nudge') {
        await sendIntervention(runId, {
          action_type: 'place_nudge',
          x,
          z,
        });
        await stepIfPaused(runId);
        setToast('Placed tendril guide beacon');
      } else if (activeTool === 'inspect') {
        useUIStore.getState().selectOrganism(null);
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Action rejected');
    }
  };

  return (
    <group>
      <mesh geometry={visualGeometry} material={material} />
      <mesh ref={shadowRef} geometry={visualGeometry} receiveShadow position={[0, 0.015, 0]}>
        <shadowMaterial transparent opacity={0.40} color="#020612" depthWrite={false} />
      </mesh>
      <mesh
        geometry={colliderGeometry}
        position={[0, 0.02, 0]}
        onPointerMove={needsHover ? handlePointerMove : undefined}
        onPointerOut={needsHover ? handlePointerOut : undefined}
        onClick={handleClick}
      >
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>
    </group>
  );
}
