import * as THREE from 'three';
import type { PBRTextureSet } from '../scene/pbrTextures';

export function createSoftRingMaterial(
  hexColor: string,
  innerR = 0.60,
  outerR = 1.05
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor).convertSRGBToLinear() },
      uOpacity: { value: 0.58 },
      uInnerR: { value: innerR },
      uOuterR: { value: outerR },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocalPos;
      void main() {
        vLocalPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uInnerR;
      uniform float uOuterR;
      uniform float uTime;

      varying vec2 vLocalPos;

      void main() {
        float r = length(vLocalPos);
        float mid = 0.5 * (uInnerR + uOuterR);
        float halfW = max(0.03, 0.5 * (uOuterR - uInnerR));
        float normDist = (r - mid) / halfW;

        float gauss = exp(-normDist * normDist * 4.4);
        float core = exp(-normDist * normDist * 18.0) * 0.55;
        float edgeMask = 1.0 - smoothstep(0.75, 1.0, abs(normDist));
        float angle = atan(vLocalPos.y, vLocalPos.x);
        float shimmer = 0.86 + 0.14 * sin(angle * 4.0 + uTime * 2.6);

        float alpha = (gauss * 0.65 + core) * edgeMask * uOpacity * shimmer;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor * (1.25 + core), alpha);
      }
    `,
  });
}

export function createGlowOrbMaterial(hexColor: string, intensity = 2.4): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(hexColor).convertSRGBToLinear() },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec2 vUv;

      void main() {
        float d = length((vUv - 0.5) * 2.0);
        if (d > 1.0) discard;
        float halo = exp(-d * d * 4.5);
        float hot = exp(-d * d * 18.0);
        vec3 col = mix(uColor, vec3(1.0, 0.99, 0.95), hot * 0.72) * uIntensity;
        float alpha = clamp(halo * 0.85 + hot * 0.45, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function createLaserBeaconMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uCoreColor: { value: new THREE.Color('#fff7d6').convertSRGBToLinear() },
      uOuterColor: { value: new THREE.Color('#ffaa28').convertSRGBToLinear() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCoreColor;
      uniform vec3 uOuterColor;
      varying vec2 vUv;

      void main() {
        float vFade = pow(max(0.0, 1.0 - vUv.y), 2.6);
        float horiz = sin(vUv.x * 3.14159265);
        vec3 col = mix(uOuterColor * 1.4, uCoreColor * 2.9, pow(vFade, 1.6)) * (0.45 + 0.55 * horiz);
        float alpha = vFade * (0.28 + 0.72 * horiz);
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

let sharedBeaconMat: THREE.ShaderMaterial | null = null;
export function getSharedLaserBeaconMaterial(): THREE.ShaderMaterial {
  if (!sharedBeaconMat) {
    sharedBeaconMat = createLaserBeaconMaterial();
  }
  return sharedBeaconMat;
}

export function createSwampWaterMaterial(
  pbr: PBRTextureSet,
  baseHue: 'sapphire' | 'violet' = 'sapphire'
): THREE.ShaderMaterial {
  const c1 = baseHue === 'violet' ? '#172554' : '#082454';
  const c2 = baseHue === 'violet' ? '#60a5fa' : '#40d5ff';

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uCausticMap: { value: pbr.causticMap },
      uToxicity: { value: 0 },
      uFill: { value: 0.3 },
      uCleanDeep: { value: new THREE.Color(c1).convertSRGBToLinear() },
      uCleanCrest: { value: new THREE.Color(c2).convertSRGBToLinear() },
      uBlueprint: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uFill;
      varying vec2 vLocalPos;
      void main() {
        vLocalPos = position.xy;
        vec3 pos = position;
        float r = length(vLocalPos);
        pos.z += sin(r * 6.5 - uTime * 2.2) * 0.016 * (0.4 + uFill);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uCausticMap;
      uniform float uToxicity;
      uniform float uFill;
      uniform vec3 uCleanDeep;
      uniform vec3 uCleanCrest;
      uniform float uBlueprint;

      varying vec2 vLocalPos;

      vec3 srgb(float r, float g, float b) {
        return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
      }

      void main() {
        float r = length(vLocalPos);
        if (r > 1.48) discard;

        vec2 uvA = vLocalPos * 0.38 + vec2(uTime * 0.04, -uTime * 0.03);
        vec2 uvB = vLocalPos * 0.52 + vec2(-uTime * 0.03, uTime * 0.045);
        float cA = texture2D(uCausticMap, uvA).r;
        float cB = texture2D(uCausticMap, uvB).r;
        float shimmer = clamp(cA * 0.65 + cB * 0.55, 0.0, 1.0);
        float ripple = 0.5 + 0.5 * sin(r * 10.0 - uTime * 2.0 + shimmer * 2.5);

        vec3 cleanCol = mix(uCleanDeep, uCleanCrest, clamp(ripple * 0.40 + shimmer * 0.72 + uFill * 0.16, 0.0, 1.0));
        vec3 swampMurk = srgb(0.20, 0.34, 0.05);
        vec3 swampCloud = srgb(0.70, 0.86, 0.16);
        vec3 swampCore = srgb(0.95, 0.52, 0.08);
        vec3 toxicCol = mix(swampMurk, swampCloud, smoothstep(0.18, 0.75, shimmer));
        toxicCol = mix(toxicCol, swampCore * 1.25, smoothstep(0.65, 0.95, cA * 0.6 + cB * 0.5));

        float toxMix = smoothstep(0.015, 0.26, uToxicity);
        vec3 col = mix(cleanCol, toxicCol, toxMix);
        if (uBlueprint > 0.5) {
          col = mix(srgb(0.025, 0.055, 0.12), srgb(0.98, 0.72, 0.20), ripple * 0.48);
        }

        float rimFade = 1.0 - smoothstep(1.05, 1.48, r);
        float baseAlpha = mix(0.36 + uFill * 0.14, 0.92, toxMix);
        float alpha = baseAlpha * rimFade;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function createSteamPuffMaterial(hexColor = '#99bd24'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.0 },
      uColor: { value: new THREE.Color(hexColor).convertSRGBToLinear() },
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
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec2 vUv;

      float hash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
          mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        vec2 centered = (vUv - 0.5) * 2.0;
        float r2 = dot(centered, centered);
        if (r2 > 1.0) discard;
        float n = noise2(vUv * 3.5 + vec2(0.0, -uTime * 0.35));
        float edge = exp(-r2 * 4.2) * (0.35 + 0.65 * n) * (1.0 - smoothstep(0.65, 1.0, r2));
        float alpha = edge * uOpacity;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}
