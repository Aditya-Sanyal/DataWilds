import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { simFrameBuffer } from '../store/simFrameBuffer';

const MAX_SPORES = 200;
const MAX_MOTES = 120;
const MAX_MITES = 220;

const SPORE_GOLD = new THREE.Color('#fde047').convertSRGBToLinear().multiplyScalar(1.85);
const SPORE_CYAN = new THREE.Color('#67e8f9').convertSRGBToLinear().multiplyScalar(1.85);
const MOTE_GREEN = new THREE.Color('#34d399').convertSRGBToLinear().multiplyScalar(1.75);
const MITE_PINK = new THREE.Color('#e879f9').convertSRGBToLinear().multiplyScalar(1.95);
const MITE_ROSE = new THREE.Color('#f43f5e').convertSRGBToLinear().multiplyScalar(1.95);

export function MicroFaunaLayer() {
  const sporesRef = useRef<THREE.InstancedMesh>(null);
  const motesRef = useRef<THREE.InstancedMesh>(null);
  const mitesRef = useRef<THREE.InstancedMesh>(null);

  const scratch = useMemo(
    () => ({
      obj: new THREE.Object3D(),
    }),
    []
  );

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const anchors = simFrameBuffer.faunaAnchors;

    const spores = sporesRef.current;
    const motes = motesRef.current;
    const mites = mitesRef.current;
    if (!spores || !motes || !mites) return;

    let sIdx = 0;
    let mIdx = 0;
    let dIdx = 0;

    for (let a = 0; a < anchors.length; a++) {
      const anchor = anchors[a];
      if (anchor.fauna_type === 'signal_spores') {
        const n = Math.min(anchor.count, MAX_SPORES - sIdx);
        for (let i = 0; i < n; i++) {
          const phase = i * 1.37 + a * 2.1;
          const angle = t * 0.55 + phase;
          const rad = 1.10 + (i % 3) * 0.55;
          const x = anchor.x + Math.cos(angle) * rad;
          const z = anchor.z + Math.sin(angle * 0.9) * rad;
          const y = simFrameBuffer.sampleBasaltBaseHeight(x, z) + 1.45 + 0.65 * Math.sin(t * 1.3 + phase);

          scratch.obj.position.set(x, y, z);
          scratch.obj.rotation.set(0, 0, 0);
          scratch.obj.scale.setScalar(0.028 + 0.012 * Math.sin(t * 3.0 + phase));
          scratch.obj.updateMatrix();
          spores.setMatrixAt(sIdx, scratch.obj.matrix);
          spores.setColorAt(sIdx, i % 3 === 0 ? SPORE_GOLD : SPORE_CYAN);
          sIdx++;
        }
      } else if (anchor.fauna_type === 'scavenger_motes') {
        const n = Math.min(anchor.count, MAX_MOTES - mIdx);
        for (let i = 0; i < n; i++) {
          const phase = i * 0.95 + a * 1.7;
          const u = 0.5 + 0.5 * Math.sin(t * 0.75 + phase);
          const x = anchor.x + (anchor.target_x - anchor.x) * u + Math.cos(t * 2.2 + phase) * 0.65;
          const z = anchor.z + (anchor.target_z - anchor.z) * u + Math.sin(t * 2.0 + phase) * 0.65;
          const y = simFrameBuffer.sampleBasaltBaseHeight(x, z) + 0.65 + 0.30 * Math.abs(Math.sin(t * 2.5 + phase));

          scratch.obj.position.set(x, y, z);
          scratch.obj.rotation.set(0, 0, 0);
          scratch.obj.scale.setScalar(0.038);
          scratch.obj.updateMatrix();
          motes.setMatrixAt(mIdx, scratch.obj.matrix);
          motes.setColorAt(mIdx, MOTE_GREEN);
          mIdx++;
        }
      } else if (anchor.fauna_type === 'drift_mites') {
        const n = Math.min(anchor.count + 4, MAX_MITES - dIdx);
        const anchorBaseY = simFrameBuffer.sampleBasaltBaseHeight(anchor.x, anchor.z);
        for (let i = 0; i < n; i++) {
          const phase = i * 1.83 + a * 2.9;
          const plume = (t * 0.85 + (i % 7) * 0.15 + a * 0.2) % 1.0;
          const swirl = t * 3.1 + phase;
          const rad = 0.45 + Math.sin(plume * Math.PI) * 0.75 + (i % 3) * 0.18;
          const x = anchor.x + Math.cos(swirl) * rad;
          const z = anchor.z + Math.sin(swirl * 1.2) * rad;
          const y = anchorBaseY + 1.15 + plume * 2.85;

          scratch.obj.position.set(x, y, z);
          scratch.obj.rotation.set(t * 4.2 + i, t * 3.1, phase);
          scratch.obj.scale.setScalar(0.036 + 0.014 * Math.sin(plume * Math.PI));
          scratch.obj.updateMatrix();
          mites.setMatrixAt(dIdx, scratch.obj.matrix);
          mites.setColorAt(dIdx, i % 2 === 0 ? MITE_PINK : MITE_ROSE);
          dIdx++;
        }
      }
    }

    spores.count = sIdx;
    spores.instanceMatrix.needsUpdate = true;
    if (spores.instanceColor) spores.instanceColor.needsUpdate = true;

    motes.count = mIdx;
    motes.instanceMatrix.needsUpdate = true;
    if (motes.instanceColor) motes.instanceColor.needsUpdate = true;

    mites.count = dIdx;
    mites.instanceMatrix.needsUpdate = true;
    if (mites.instanceColor) mites.instanceColor.needsUpdate = true;
  });

  return (
    <group>
      <instancedMesh ref={sporesRef} args={[undefined, undefined, MAX_SPORES]} frustumCulled={false}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial toneMapped={false} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </instancedMesh>
      <instancedMesh ref={motesRef} args={[undefined, undefined, MAX_MOTES]} frustumCulled={false}>
        <octahedronGeometry args={[1, 0]} />
        <meshBasicMaterial toneMapped={false} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </instancedMesh>
      <instancedMesh ref={mitesRef} args={[undefined, undefined, MAX_MITES]} frustumCulled={false}>
        <tetrahedronGeometry args={[1, 0]} />
        <meshBasicMaterial toneMapped={false} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </instancedMesh>
    </group>
  );
}
