import { ThreeEvent, useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { sendIntervention, stepIfPaused } from '../api/client';
import { createTendrilMaterial } from '../shaders/tendrilShader';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import { getSharedOrganismGeometries } from './geometries';

interface TendrilVisual {
  edgeId: string;
  curve: THREE.CatmullRomCurve3;
  geometry: THREE.TubeGeometry;
  spurA: THREE.TubeGeometry;
  spurB: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  srcMatrix: THREE.Matrix4;
  dstMatrix: THREE.Matrix4;
}

const MAX_FLOW_PARTICLES = 900;
const MAX_COLLARS = 256;
const UP_Z = new THREE.Vector3(0, 0, 1);

// Pre-computed linear colors to prevent per-frame hex parsing / gamma math inside useFrame
const COL_RIVER = new THREE.Color('#d2fbff').convertSRGBToLinear().multiplyScalar(2.6);
const COL_BP = new THREE.Color('#ff6b4a').convertSRGBToLinear().multiplyScalar(2.0);
const COL_CORRUPT = new THREE.Color('#f472b6').convertSRGBToLinear().multiplyScalar(1.9);
const COL_AMBER_START = new THREE.Color('#ffc240').convertSRGBToLinear().multiplyScalar(2.0);
const COL_AMBER_END = new THREE.Color('#ff9e40').convertSRGBToLinear().multiplyScalar(2.0);
const COL_CYAN_START = new THREE.Color('#47f0ff').convertSRGBToLinear().multiplyScalar(2.0);
const COL_CYAN_END = new THREE.Color('#ffe061').convertSRGBToLinear().multiplyScalar(2.0);

function pRand(i: number, salt: number): number {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function buildTerrainCurve(
  sx: number,
  sz: number,
  dx: number,
  dz: number,
  arcOffset: number,
  seedSign: number,
  isSrcStorage: boolean,
  isDstStorage: boolean
): THREE.CatmullRomCurve3 {
  const vx = dx - sx;
  const vz = dz - sz;
  const len = Math.hypot(vx, vz) || 1;
  const nx = -vz / len;
  const nz = vx / len;

  const points: THREE.Vector3[] = [];
  const samples = 36;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const env = Math.sin(t * Math.PI);
    const meander = Math.sin(t * Math.PI * 2.0) * 0.44 * seedSign * env;
    const px = sx + vx * t + nx * (arcOffset * env + meander);
    const pz = sz + vz * t + nz * (arcOffset * env + meander);
    let py = simFrameBuffer.sampleDisplayHeight(px, pz) + 0.16 + env * 0.08;
    if (isSrcStorage) {
      py += Math.exp(-Math.pow((t - 0.15) / 0.10, 2.0)) * 0.85;
    }
    if (isDstStorage) {
      py += Math.exp(-Math.pow((t - 0.85) / 0.10, 2.0)) * 0.85;
    }
    points.push(new THREE.Vector3(px, py, pz));
  }
  return new THREE.CatmullRomCurve3(points);
}

function buildRootletSpur(
  curve: THREE.CatmullRomCurve3,
  uPos: number,
  sideSign: number,
  radius: number,
  reach = 0.82
): THREE.TubeGeometry {
  const anchor = curve.getPointAt(uPos);
  const tan = curve.getTangentAt(uPos);
  const perp = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

  const p1 = anchor.clone().addScaledVector(perp, 0.40 * sideSign).addScaledVector(tan, 0.28);
  p1.y = simFrameBuffer.sampleDisplayHeight(p1.x, p1.z) + 0.05;

  const p2 = anchor.clone().addScaledVector(perp, reach * sideSign).addScaledVector(tan, 0.60);
  p2.y = simFrameBuffer.sampleDisplayHeight(p2.x, p2.z) + 0.01;

  const spurCurve = new THREE.CatmullRomCurve3([anchor, p1, p2]);
  return new THREE.TubeGeometry(spurCurve, 10, radius * 0.38, 8, false);
}

function computeCollarMatrix(
  curve: THREE.CatmullRomCurve3,
  uPos: number,
  scaleVal: number
): THREE.Matrix4 {
  const pos = curve.getPointAt(uPos);
  const tan = curve.getTangentAt(uPos).normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(UP_Z, tan);
  return new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(scaleVal, scaleVal, scaleVal));
}

export function TendrilLayer() {
  const tendrilTopologyVersion = useUIStore((s) => s.tendrilTopologyVersion);
  const isSnipTool = useUIStore((s) => s.activeTool === 'snip');
  const hoveredEdgeRef = useRef<string | null>(null);
  const visualsMapRef = useRef<Map<string, TendrilVisual>>(new Map());
  const [visuals, setVisuals] = useState<TendrilVisual[]>([]);
  const particleMeshRef = useRef<THREE.InstancedMesh>(null);
  const collarMeshRef = useRef<THREE.InstancedMesh>(null);
  const geos = getSharedOrganismGeometries();

  const collarMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#2c3d4f',
        roughness: 0.34,
        metalness: 0.72,
        envMapIntensity: 1.2,
      }),
    []
  );

  useEffect(() => {
    void tendrilTopologyVersion;
    const map = visualsMapRef.current;
    let changed = false;

    for (const [edgeId, vis] of map.entries()) {
      if (!simFrameBuffer.tendrils.has(edgeId)) {
        vis.geometry.dispose();
        vis.spurA.dispose();
        vis.spurB.dispose();
        vis.material.dispose();
        map.delete(edgeId);
        changed = true;
      }
    }

    let idx = 0;
    for (const edgeId of Array.from(simFrameBuffer.tendrils.keys()).sort()) {
      idx++;
      if (map.has(edgeId)) continue;
      const t = simFrameBuffer.tendrils.get(edgeId);
      if (!t) continue;
      const src = simFrameBuffer.organisms.get(t.src_id);
      const dst = simFrameBuffer.organisms.get(t.dst_id);
      if (!src || !dst) continue;

      const sign = idx % 2 === 0 ? 1 : -1;
      const arc = (t.is_overflow ? 1.60 : 0.75) * sign;
      const isSrcStorage = src.species_id === 'tidal_basin' || src.species_id === 'archive_trench';
      const isDstStorage = dst.species_id === 'tidal_basin' || dst.species_id === 'archive_trench';
      const curve = buildTerrainCurve(src.x, src.z, dst.x, dst.z, arc, sign, isSrcStorage, isDstStorage);
      const radius = 0.095 + t.thickness * 0.062;
      const geometry = new THREE.TubeGeometry(curve, 48, radius, 14, false);
      const spurA = buildRootletSpur(curve, 0.14, sign, radius, 0.85);
      const spurB = buildRootletSpur(curve, 0.86, -sign, radius, 0.80);
      const material = createTendrilMaterial();
      const collarScale = Math.max(0.75, radius * 6.8);
      const srcMatrix = computeCollarMatrix(curve, 0.045, collarScale);
      const dstMatrix = computeCollarMatrix(curve, 0.955, collarScale);

      map.set(edgeId, {
        edgeId,
        curve,
        geometry,
        spurA,
        spurB,
        material,
        srcMatrix,
        dstMatrix,
      });
      changed = true;
    }

    if (changed) {
      setVisuals(Array.from(map.values()));
    }
  }, [tendrilTopologyVersion]);

  useEffect(() => {
    const cMesh = collarMeshRef.current;
    if (!cMesh) return;
    let cIdx = 0;
    for (const v of visuals) {
      if (cIdx + 1 >= MAX_COLLARS) break;
      cMesh.setMatrixAt(cIdx++, v.srcMatrix);
      cMesh.setMatrixAt(cIdx++, v.dstMatrix);
    }
    cMesh.count = cIdx;
    cMesh.instanceMatrix.needsUpdate = true;
  }, [visuals]);

  useEffect(() => {
    return () => {
      for (const vis of visualsMapRef.current.values()) {
        vis.geometry.dispose();
        vis.spurA.dispose();
        vis.spurB.dispose();
        vis.material.dispose();
      }
      visualsMapRef.current.clear();
      collarMaterial.dispose();
    };
  }, [collarMaterial]);

  const scratch = useMemo(
    () => ({
      obj: new THREE.Object3D(),
      pos: new THREE.Vector3(),
      color: new THREE.Color(),
    }),
    []
  );

  useFrame((state) => {
    const time = state.clock.elapsedTime;
    const { activeTool, fieldOverlay } = useUIStore.getState();
    const isLineage = fieldOverlay === 'lineage';
    const isKeystone = fieldOverlay === 'keystone';
    const isBlueprint = isLineage || isKeystone;
    const activeEdgeSet = isKeystone ? simFrameBuffer.keystoneEdgeIds : simFrameBuffer.lineageEdgeIds;
    const hasActiveSet = activeEdgeSet.size > 0;
    const hoveredId = hoveredEdgeRef.current;

    if (collarMeshRef.current) {
      collarMeshRef.current.visible = !isBlueprint;
    }

    for (const v of visuals) {
      const t = simFrameBuffer.tendrils.get(v.edgeId);
      v.material.uniforms.uTime.value = time;
      if (t) {
        v.material.uniforms.uBackpressure.value = t.backpressure;
        v.material.uniforms.uVolumeNorm.value = Math.min(1.0, t.last_volume / 24.0);
        v.material.uniforms.uCorruption.value = t.corruption_rate;
      }
      v.material.uniforms.uHoverSnip.value =
        activeTool === 'snip' && hoveredId === v.edgeId ? 1.0 : 0.0;

      if (isBlueprint && hasActiveSet) {
        v.material.uniforms.uLineageState.value = activeEdgeSet.has(v.edgeId) ? 1.0 : 2.0;
      } else {
        v.material.uniforms.uLineageState.value = isBlueprint ? 2.0 : 0.0;
      }
    }

    const imesh = particleMeshRef.current;
    if (!imesh) return;

    let instanceIdx = 0;
    const perEdge = visuals.length > 0 ? Math.min(32, Math.floor(MAX_FLOW_PARTICLES / visuals.length)) : 0;

    for (let eIdx = 0; eIdx < visuals.length; eIdx++) {
      const v = visuals[eIdx];
      const t = simFrameBuffer.tendrils.get(v.edgeId);
      const vol = t?.last_volume ?? 0;
      const bp = t?.backpressure ?? 0;
      const onRiver = isBlueprint && activeEdgeSet.has(v.edgeId);
      const dimmed = isBlueprint && hasActiveSet && !onRiver;
      const baseSpeed = (onRiver ? 0.34 : 0.20) + Math.min(0.42, vol * 0.014) * (1.0 - bp * 0.55);

      for (let p = 0; p < perEdge && instanceIdx < MAX_FLOW_PARTICLES; p++) {
        const rPhase = pRand(p, eIdx + 1);
        const rSpeed = baseSpeed * (0.85 + pRand(p, eIdx + 2) * 0.32);
        const u = (time * rSpeed + rPhase) % 1.0;
        v.curve.getPointAt(u, scratch.pos);
        const spiralAng = u * 16.0 + p * 2.7;
        const spread = onRiver ? 0.12 : 0.036;
        const radJitter = 0.012 + pRand(p, eIdx + 3) * spread;
        scratch.pos.x += Math.cos(spiralAng) * radJitter;
        scratch.pos.y += Math.sin(spiralAng) * radJitter * (onRiver ? 1.1 : 0.85);
        scratch.pos.z += Math.sin(spiralAng + 1.1) * radJitter;

        scratch.obj.position.copy(scratch.pos);
        const sizeRand = 0.013 + pRand(p, eIdx + 4) * 0.020;
        const s = (onRiver ? sizeRand * 1.45 : sizeRand) * (0.75 + 0.35 * Math.sin(u * Math.PI));
        scratch.obj.scale.setScalar(vol > 0.1 && !dimmed ? s : 0.0001);
        scratch.obj.updateMatrix();
        imesh.setMatrixAt(instanceIdx, scratch.obj.matrix);

        if (onRiver) {
          scratch.color.copy(COL_RIVER);
        } else if (bp > 0.60) {
          scratch.color.copy(COL_BP);
        } else if ((t?.corruption_rate ?? 0) > 0.14) {
          scratch.color.copy(COL_CORRUPT);
        } else if (t?.schema_signature.startsWith('S_AMBER')) {
          scratch.color.lerpColors(COL_AMBER_START, COL_AMBER_END, u);
        } else {
          scratch.color.lerpColors(COL_CYAN_START, COL_CYAN_END, u);
        }
        imesh.setColorAt(instanceIdx, scratch.color);
        instanceIdx++;
      }
    }

    imesh.count = instanceIdx;
    imesh.instanceMatrix.needsUpdate = true;
    if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
  });

  const handleTendrilClick = async (e: ThreeEvent<MouseEvent>, edgeId: string) => {
    if (e.delta > 6) return;
    e.stopPropagation();
    const { runId, activeTool, selectEdge, setToast } = useUIStore.getState();

    if (activeTool === 'snip' && runId) {
      try {
        await sendIntervention(runId, { action_type: 'snip_tendril', target_id: edgeId });
        await stepIfPaused(runId);
        setToast(`Cut link ${edgeId} for 30 ticks`);
      } catch (err) {
        setToast(err instanceof Error ? err.message : 'Cut link failed');
      }
      return;
    }

    selectEdge(edgeId);
  };

  return (
    <group>
      {visuals.map((v) => (
        <group key={v.edgeId}>
          <mesh
            geometry={v.geometry}
            material={v.material}
            onPointerOver={
              isSnipTool
                ? (e) => {
                    if (simFrameBuffer.isOrbitDragging) return;
                    e.stopPropagation();
                    hoveredEdgeRef.current = v.edgeId;
                  }
                : undefined
            }
            onPointerOut={
              isSnipTool
                ? () => {
                    if (hoveredEdgeRef.current === v.edgeId) hoveredEdgeRef.current = null;
                  }
                : undefined
            }
            onClick={(e) => handleTendrilClick(e, v.edgeId)}
          />
          <mesh geometry={v.spurA} material={v.material} />
          <mesh geometry={v.spurB} material={v.material} />
        </group>
      ))}

      <instancedMesh
        ref={collarMeshRef}
        args={[geos.conduitCollar, collarMaterial, MAX_COLLARS]}
        castShadow
        frustumCulled={false}
      />

      <instancedMesh
        ref={particleMeshRef}
        args={[geos.unitSphereLow, undefined, MAX_FLOW_PARTICLES]}
        frustumCulled={false}
      >
        <meshBasicMaterial
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </instancedMesh>
    </group>
  );
}
