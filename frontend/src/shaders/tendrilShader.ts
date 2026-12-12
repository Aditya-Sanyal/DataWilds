import * as THREE from 'three';

export function createTendrilMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uBackpressure: { value: 0.0 },
      uVolumeNorm: { value: 0.5 },
      uCorruption: { value: 0.0 },
      uHoverSnip: { value: 0.0 },
      uLineageState: { value: 0.0 }, // 0 = normal, 1 = active upstream/keystone river, 2 = dimmed blueprint
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uBackpressure;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vBulge;

      void main() {
        vUv = uv;
        vec3 pos = position;

        // Concept 2 dramatic localized peristaltic crimson vascular aneurisms
        float bpGate = smoothstep(0.24, 0.78, uBackpressure);
        float wave = 0.5 + 0.5 * sin(uv.x * 16.0 - uTime * 2.9);
        float lump = pow(wave, 2.8);
        vBulge = lump * bpGate;
        pos += normal * (vBulge * 0.28);

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBackpressure;
      uniform float uVolumeNorm;
      uniform float uCorruption;
      uniform float uHoverSnip;
      uniform float uLineageState;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vBulge;

      vec3 srgb(float r, float g, float b) {
        return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
      }

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float viewDot = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - viewDot, 2.2);
        float innerCore = pow(viewDot, 5.0) * 0.25;

        vec3 healthyCyan = srgb(0.28, 0.92, 1.0);
        vec3 warmGold = srgb(1.0, 0.86, 0.42);
        vec3 corruptMagenta = srgb(0.95, 0.28, 0.88);

        vec3 glassCol = mix(healthyCyan, warmGold, smoothstep(0.25, 0.95, vUv.x));
        glassCol = mix(glassCol, corruptMagenta, smoothstep(0.06, 0.28, uCorruption));

        float bpMix = smoothstep(0.24, 0.78, uBackpressure);
        vec3 orangeCore = srgb(1.0, 0.62, 0.24);
        vec3 crimsonWall = srgb(1.0, 0.15, 0.12);
        vec3 stressCol = mix(crimsonWall, orangeCore * 1.85, clamp(vBulge * 1.55 + innerCore * 1.6, 0.0, 1.0));
        vec3 finalCol = mix(glassCol, stressCol, bpMix);

        // Soft bioluminescent pulse waves traveling along healthy conduits
        float pulseWave = pow(0.5 + 0.5 * sin(vUv.x * 16.0 - uTime * 3.4), 4.0) * (1.0 - bpMix * 0.7);
        float alpha = clamp(0.11 + fresnel * 0.62 + bpMix * 0.34 + vBulge * 0.36, 0.10, 0.88);
        finalCol *= (0.72 + 1.05 * fresnel + innerCore + pulseWave * 0.45);

        if (uHoverSnip > 0.5) {
          finalCol = srgb(1.0, 0.30, 0.30) * 1.85;
          alpha = 0.94;
        }

        if (uLineageState > 0.5 && uLineageState < 1.5) {
          float flow = 0.90 + 0.10 * sin(vUv.x * 14.0 - uTime * 4.0);
          finalCol = mix(srgb(0.24, 0.90, 1.0), srgb(0.92, 0.99, 1.0) * 1.85, fresnel + innerCore * 1.4) * flow;
          alpha = clamp(0.45 + fresnel * 0.52, 0.40, 0.95);
        } else if (uLineageState > 1.5) {
          finalCol = srgb(0.08, 0.22, 0.42);
          alpha = 0.14 + fresnel * 0.14;
        }

        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  });
}
