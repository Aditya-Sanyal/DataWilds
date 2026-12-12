import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing';
import { EdgeDetectionMode, SMAAPreset, ToneMappingMode } from 'postprocessing';
import { type ComponentRef, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { createSkyDomeMaterial, REEF_FOG_COLOR } from '../shaders/skyDomeShader';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import { AtmosphereLayer } from './AtmosphereLayer';
import { MicroFaunaLayer } from './MicroFaunaLayer';
import { OrganismLayer } from './OrganismLayer';
import { createReefEnvironmentTarget } from './pbrTextures';
import { ReefEnvironmentLayer } from './ReefEnvironmentLayer';
import { SeabedMesh } from './SeabedMesh';
import { TendrilLayer } from './TendrilLayer';

declare global {
  interface Window {
    __datawildsPerf?: {
      fps: number;
      avgMs: number;
      p95Ms: number;
      samples: number;
    };
  }
}

const HERO_CAMERA_POS = new THREE.Vector3(-0.6, 12.6, 27.6);
const HERO_CAMERA_TARGET = new THREE.Vector3(-0.4, 1.35, 1.4);
const INTRO_CAMERA_TARGET = new THREE.Vector3(-4.2, 1.4, 1.2);

function ReefIBL() {
  const { gl, scene } = useThree();

  useEffect(() => {
    const rt = createReefEnvironmentTarget(gl);
    scene.environment = rt.texture;
    return () => {
      scene.environment = null;
      rt.dispose();
    };
  }, [gl, scene]);

  return null;
}

function SkyDome() {
  const material = useMemo(() => createSkyDomeMaterial(), []);

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    const ov = useUIStore.getState().fieldOverlay;
    material.uniforms.uBlueprint.value = ov === 'lineage' || ov === 'keystone' ? 1.0 : 0.0;
  });

  return (
    <mesh material={material} frustumCulled={false}>
      <sphereGeometry args={[96, 32, 20]} />
    </mesh>
  );
}

function CameraRig({ controlsRef }: { controlsRef: React.RefObject<ComponentRef<typeof OrbitControls> | null> }) {
  const { camera } = useThree();
  const settlingRef = useRef(false);
  const lastPhaseRef = useRef<'intro' | 'playing'>(useUIStore.getState().appPhase);

  useFrame((state, delta) => {
    const phase = useUIStore.getState().appPhase;
    const controls = controlsRef.current;

    if (lastPhaseRef.current === 'intro' && phase === 'playing') {
      settlingRef.current = true;
    }
    lastPhaseRef.current = phase;

    if (phase === 'intro') {
      const ang = Math.sin(state.clock.elapsedTime * 0.22) * 0.36;
      const rad = 27.5;
      camera.position.set(
        Math.sin(ang) * rad - 4.2,
        11.4 + Math.sin(state.clock.elapsedTime * 0.28) * 0.55,
        Math.cos(ang) * rad
      );
      if (controls) {
        controls.enabled = false;
        controls.target.copy(INTRO_CAMERA_TARGET);
        controls.update();
      } else {
        camera.lookAt(INTRO_CAMERA_TARGET);
      }
      return;
    }

    if (settlingRef.current) {
      const alpha = 1 - Math.exp(-delta * 4.2);
      camera.position.lerp(HERO_CAMERA_POS, alpha);
      if (controls) {
        controls.target.lerp(HERO_CAMERA_TARGET, alpha);
        controls.update();
      }
      if (camera.position.distanceTo(HERO_CAMERA_POS) < 0.08) {
        camera.position.copy(HERO_CAMERA_POS);
        if (controls) {
          controls.target.copy(HERO_CAMERA_TARGET);
          controls.enabled = true;
          controls.update();
        }
        settlingRef.current = false;
      }
    } else if (controls && !controls.enabled) {
      controls.enabled = true;
    }
  });

  return null;
}

function PerfProbe() {
  const ringRef = useRef(new Float32Array(60));
  const sortedRef = useRef(new Float32Array(60));
  const writeIdxRef = useRef(0);
  const countRef = useRef(0);
  const tickRef = useRef(0);

  useFrame((_, delta) => {
    const ms = Math.min(250, Math.max(1, delta * 1000));
    const ring = ringRef.current;
    ring[writeIdxRef.current] = ms;
    writeIdxRef.current = (writeIdxRef.current + 1) % 60;
    if (countRef.current < 60) countRef.current++;

    tickRef.current++;
    const n = countRef.current;
    if (n >= 15 && tickRef.current % 45 === 0) {
      const sorted = sortedRef.current;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const v = ring[i];
        sorted[i] = v;
        sum += v;
      }
      sorted.subarray(0, n).sort();
      const avgMs = sum / n;
      const p95Ms = sorted[Math.min(n - 1, Math.floor(n * 0.95))];
      window.__datawildsPerf = {
        fps: Math.round(1000 / avgMs),
        avgMs: Math.round(avgMs * 10) / 10,
        p95Ms: Math.round(p95Ms * 10) / 10,
        samples: n,
      };
    }
  });

  return null;
}

export function ReefScene() {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);

  return (
    <div className="w-full h-full">
      <Canvas
        shadows
        camera={{ position: [-0.6, 12.6, 27.6], fov: 42, near: 0.5, far: 180 }}
        dpr={[1, 1.5]}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
        }}
      >
        <color attach="background" args={[REEF_FOG_COLOR]} />
        <fogExp2 attach="fog" args={[REEF_FOG_COLOR, 0.0046]} />

        <ReefIBL />
        <SkyDome />
        <PerfProbe />
        <CameraRig controlsRef={controlsRef} />

        <hemisphereLight args={['#62f0df', '#081226', 0.62]} />
        <directionalLight
          castShadow
          position={[-14, 24, 12]}
          intensity={1.15}
          color="#86e8ff"
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-21}
          shadow-camera-right={21}
          shadow-camera-top={21}
          shadow-camera-bottom={-21}
          shadow-camera-near={2}
          shadow-camera-far={65}
          shadow-bias={-0.0005}
          shadow-normalBias={0.04}
        />
        <directionalLight position={[18, 12, -14]} intensity={0.85} color="#ffd180" />

        <SeabedMesh />
        <ReefEnvironmentLayer />
        <OrganismLayer />
        <TendrilLayer />
        <MicroFaunaLayer />
        <AtmosphereLayer />

        <OrbitControls
          ref={controlsRef}
          makeDefault
          enableDamping
          dampingFactor={0.07}
          maxPolarAngle={Math.PI * 0.45}
          minDistance={10}
          maxDistance={48}
          target={[-0.4, 1.35, 1.4]}
          onStart={() => {
            simFrameBuffer.isOrbitDragging = true;
            simFrameBuffer.hoverActive = false;
          }}
          onEnd={() => {
            simFrameBuffer.isOrbitDragging = false;
            simFrameBuffer.onOrbitEnd?.();
          }}
        />

        <EffectComposer multisampling={0}>
          <Bloom
            luminanceThreshold={0.96}
            mipmapBlur
            intensity={0.78}
            radius={0.68}
          />
          <Vignette eskil={false} offset={0.26} darkness={0.34} />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
          <SMAA preset={SMAAPreset.HIGH} edgeDetectionMode={EdgeDetectionMode.COLOR} />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
