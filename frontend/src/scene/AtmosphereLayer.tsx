import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useUIStore } from '../store/uiStore';

const GOD_RAY_CONFIGS: Array<{
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
  warmMix: number;
  phase: number;
}> = [
  { pos: [-9.5, 11.0, -9.0], rot: [0.16, 0.18, -0.34], scale: [7.5, 22.0, 1], warmMix: 0.08, phase: 0.0 },
  { pos: [-2.2, 11.4, -10.5], rot: [0.14, 0.06, -0.31], scale: [8.5, 23.0, 1], warmMix: 0.25, phase: 1.8 },
  { pos: [4.8, 11.0, -9.5], rot: [0.16, -0.10, -0.29], scale: [8.0, 22.0, 1], warmMix: 0.62, phase: 3.6 },
];

const SPORE_COUNT = 110;

function randDet(i: number, salt: number): number {
  const s = Math.sin(i * 19.37 + salt * 73.19) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Underwater light rays and ambient floating spore particles.
 */
export function AtmosphereLayer() {
  const groupRef = useRef<THREE.Group>(null);

  const godRayGeo = useMemo(() => new THREE.PlaneGeometry(1, 1, 1, 1), []);
  const godRayMats = useMemo(
    () =>
      GOD_RAY_CONFIGS.map(
        (cfg) =>
          new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            uniforms: {
              uTime: { value: 0 },
              uWarmMix: { value: cfg.warmMix },
              uPhase: { value: cfg.phase },
            },
            vertexShader: /* glsl */ `
              varying vec2 vUv;
              void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              }
            `,
            fragmentShader: /* glsl */ `
              uniform float uTime;
              uniform float uWarmMix;
              uniform float uPhase;
              varying vec2 vUv;

              vec3 srgb(float r, float g, float b) {
                return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
              }

              void main() {
                float edgeX = sin(vUv.x * 3.14159265);
                float envX = pow(edgeX, 2.4);
                float topFade = 1.0 - smoothstep(0.68, 1.0, vUv.y);
                float botFade = smoothstep(0.05, 0.56, vUv.y);
                float streak = 0.58 + 0.42 * sin(vUv.x * 10.0 + uTime * 0.30 + uPhase);

                vec3 aquaCol = srgb(0.24, 0.85, 0.92);
                vec3 warmCol = srgb(1.0, 0.84, 0.44);
                vec3 col = mix(aquaCol, warmCol, uWarmMix);

                float alpha = envX * topFade * botFade * streak * 0.055;
                if (alpha < 0.002) discard;
                gl_FragColor = vec4(col * 1.25, alpha);
              }
            `,
          })
      ),
    []
  );

  const { sporeGeo, sporeMat } = useMemo(() => {
    const pos = new Float32Array(SPORE_COUNT * 3);
    const col = new Float32Array(SPORE_COUNT * 3);
    const meta = new Float32Array(SPORE_COUNT * 3);

    const cyan = new THREE.Color('#5efce8').convertSRGBToLinear();
    const mint = new THREE.Color('#34d399').convertSRGBToLinear();
    const gold = new THREE.Color('#ffd470').convertSRGBToLinear();

    for (let i = 0; i < SPORE_COUNT; i++) {
      const ang = randDet(i, 1) * Math.PI * 2;
      const rad = 1.8 + Math.pow(randDet(i, 2), 0.72) * 16.5;
      pos[i * 3] = Math.cos(ang) * rad;
      pos[i * 3 + 1] = 0.9 + randDet(i, 3) * 10.5;
      pos[i * 3 + 2] = Math.sin(ang) * rad;

      const pick = randDet(i, 4);
      const chosen = pick < 0.46 ? cyan : pick < 0.74 ? mint : gold;
      col[i * 3] = chosen.r;
      col[i * 3 + 1] = chosen.g;
      col[i * 3 + 2] = chosen.b;

      meta[i * 3] = 12.0 + randDet(i, 5) * 26.0;
      meta[i * 3 + 1] = 0.25 + randDet(i, 6) * 0.65;
      meta[i * 3 + 2] = randDet(i, 7) * 6.2831;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aMeta', new THREE.BufferAttribute(meta, 3));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        attribute vec3 aColor;
        attribute vec3 aMeta;
        varying vec3 vColor;
        varying float vTwinkle;

        void main() {
          vColor = aColor;
          float speed = aMeta.y;
          float phase = aMeta.z;
          vec3 p = position;
          p.x += sin(uTime * speed * 0.45 + phase) * 0.65;
          p.y += sin(uTime * speed * 0.70 + phase * 1.3) * 0.55;
          p.z += cos(uTime * speed * 0.40 + phase * 0.8) * 0.65;

          vTwinkle = 0.55 + 0.45 * sin(uTime * (1.2 + speed) + phase);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = aMeta.x * (16.0 / max(4.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTwinkle;

        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float r2 = dot(d, d) * 4.0;
          if (r2 > 1.0) discard;
          float softHalo = exp(-r2 * 4.4);
          float core = exp(-r2 * 16.0);
          vec3 col = mix(vColor * 1.4, vec3(1.0, 0.98, 0.92) * 1.85, core * 0.62);
          float alpha = (softHalo * 0.68 + core * 0.52) * vTwinkle;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    return { sporeGeo: geo, sporeMat: mat };
  }, []);

  useEffect(() => {
    return () => {
      godRayGeo.dispose();
      godRayMats.forEach((m) => m.dispose());
      sporeGeo.dispose();
      sporeMat.dispose();
    };
  }, [godRayGeo, godRayMats, sporeGeo, sporeMat]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const ov = useUIStore.getState().fieldOverlay;
    const isBlueprint = ov === 'lineage' || ov === 'keystone';
    if (groupRef.current) {
      groupRef.current.visible = !isBlueprint;
    }
    if (isBlueprint) return;

    for (const m of godRayMats) {
      m.uniforms.uTime.value = t;
    }
    sporeMat.uniforms.uTime.value = t;
  });

  return (
    <group ref={groupRef}>
      {GOD_RAY_CONFIGS.map((cfg, idx) => (
        <mesh
          key={`ray-${idx}`}
          geometry={godRayGeo}
          material={godRayMats[idx]}
          position={cfg.pos}
          rotation={cfg.rot}
          scale={cfg.scale}
        />
      ))}

      <points geometry={sporeGeo} material={sporeMat} frustumCulled={false} />
    </group>
  );
}
