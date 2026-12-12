import * as THREE from 'three';

export const REEF_FOG_COLOR = '#091529';

export function createSkyDomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uBlueprint: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBlueprint;
      varying vec3 vWorldDir;

      vec3 srgb(float r, float g, float b) {
        return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -1.0, 1.0);
        float lr = clamp(dir.x * 0.55 + 0.5, 0.0, 1.0);

        // Twilight lagoon gradient: indigo-violet left -> cerulean center -> aquamarine-teal right
        vec3 fogBase = srgb(0.0353, 0.0824, 0.1608); // #091529
        vec3 leftIndigo = srgb(0.145, 0.165, 0.445);
        vec3 midCerulean = srgb(0.095, 0.285, 0.485);
        vec3 rightLagoon = srgb(0.085, 0.455, 0.490);
        vec3 horizonBand = mix(mix(leftIndigo, midCerulean, smoothstep(0.08, 0.52, lr)), rightLagoon, smoothstep(0.45, 0.92, lr));
        vec3 zenithDark = srgb(0.055, 0.120, 0.255);

        vec3 col = fogBase;
        if (h >= -0.24) {
          float hor = smoothstep(-0.24, 0.10, h);
          col = mix(fogBase, horizonBand, hor);
          col = mix(col, zenithDark, smoothstep(0.28, 0.86, h));

          // Warm golden-spirit twilight glow subtly anchoring right Canopy Bloom horizon
          float warmMask = smoothstep(0.32, 0.92, lr) * smoothstep(-0.10, 0.26, h) * (1.0 - smoothstep(0.26, 0.60, h));
          col += srgb(0.38, 0.28, 0.14) * warmMask * 0.34;

          // Shimmering overhead water surface dappled caustics (h > 0.26)
          float angle = atan(dir.z, dir.x);
          float rayA = pow(0.5 + 0.5 * sin(angle * 5.0 + uTime * 0.14 + dir.x * 2.2), 3.0);
          float rayB = pow(0.5 + 0.5 * cos(angle * 9.0 - uTime * 0.11 + dir.z * 2.5), 4.0);
          float canopyShimmer = smoothstep(0.18, 0.58, h);
          col += mix(srgb(0.12, 0.26, 0.48), srgb(0.18, 0.52, 0.56), lr) * (rayA * 0.55 + rayB * 0.45) * canopyShimmer * 0.42;
        }

        // Concept 3 pitch-midnight blueprint void
        vec3 bpCol = mix(srgb(0.016, 0.032, 0.072), srgb(0.008, 0.015, 0.036), clamp(h + 0.2, 0.0, 1.0));
        col = mix(col, bpCol, smoothstep(0.0, 1.0, uBlueprint));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
