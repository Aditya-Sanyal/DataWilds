import * as THREE from 'three';
import type { PBRTextureSet } from '../scene/pbrTextures';

export const MAX_REEF_LIGHTS = 12;
export const MAX_ORG_AO = 12;

export function createSeabedMaterial(
  fieldTexture: THREE.DataTexture,
  pbr: PBRTextureSet
): THREE.ShaderMaterial {
  const lightPositions = Array.from({ length: MAX_REEF_LIGHTS }, () => new THREE.Vector3());
  const lightColors = Array.from({ length: MAX_REEF_LIGHTS }, () => new THREE.Color('#000000'));
  const orgPositions = Array.from({ length: MAX_ORG_AO }, () => new THREE.Vector3());

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFieldTex: { value: fieldTexture },
      uBasaltMap: { value: pbr.basaltMap },
      uBasaltNormal: { value: pbr.basaltNormal },
      uMossMap: { value: pbr.mossMap },
      uMossNormal: { value: pbr.mossNormal },
      uCausticMap: { value: pbr.causticMap },
      uOverlayMode: { value: 0 }, // 0 = natural, 1 = energy, 2 = toxicity, 3 = blueprint/keystone
      uHoverPos: { value: new THREE.Vector3(0, 0, 0) },
      uHoverActive: { value: 0 },
      uHoverColor: { value: new THREE.Color('#22d3ee') },
      uFocusPos: { value: new THREE.Vector3(0, 0, 0) },
      uFocusActive: { value: 0 },
      uBrownoutZone: { value: new THREE.Vector4(0, 0, 12, 0) },
      uLightCount: { value: 0 },
      uLightPos: { value: lightPositions },
      uLightCol: { value: lightColors },
      uOrgCount: { value: 0 },
      uOrgPos: { value: orgPositions },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalWorld;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      #define MAX_REEF_LIGHTS 12
      #define MAX_ORG_AO 12

      uniform float uTime;
      uniform sampler2D uFieldTex;
      uniform sampler2D uBasaltMap;
      uniform sampler2D uBasaltNormal;
      uniform sampler2D uMossMap;
      uniform sampler2D uMossNormal;
      uniform sampler2D uCausticMap;
      uniform float uOverlayMode;
      uniform vec3 uHoverPos;
      uniform float uHoverActive;
      uniform vec3 uHoverColor;
      uniform vec3 uFocusPos;
      uniform float uFocusActive;
      uniform vec4 uBrownoutZone;
      uniform int uLightCount;
      uniform vec3 uLightPos[MAX_REEF_LIGHTS];
      uniform vec3 uLightCol[MAX_REEF_LIGHTS];
      uniform int uOrgCount;
      uniform vec3 uOrgPos[MAX_ORG_AO];

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalWorld;

      vec3 srgb(float r, float g, float b) {
        return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
      }

      float hash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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
        vec3 smoothN = normalize(vNormalWorld);
        float macroNoise = noise2(vWorldPos.xz * 0.24) * 0.65 + noise2(vWorldPos.xz * 0.68) * 0.35;

        vec2 basaltUv = vWorldPos.xz * 0.135;
        vec2 mossUv = vWorldPos.xz * 0.165;

        // WebGL2 SRGBColorSpace maps decode sRGB -> linear automatically; do NOT double-gamma
        vec3 basaltTex = texture2D(uBasaltMap, basaltUv).rgb;
        vec3 mossTex = texture2D(uMossMap, mossUv).rgb;

        vec3 basaltNTex = texture2D(uBasaltNormal, basaltUv).xyz * 2.0 - 1.0;
        vec3 mossNTex = texture2D(uMossNormal, mossUv).xyz * 2.0 - 1.0;

        float elev = clamp(vWorldPos.y / 6.0, 0.0, 1.0);
        float mossPatch = noise2(vWorldPos.xz * 0.28 + vec2(3.1, 7.4)) * 0.65 + noise2(vWorldPos.xz * 0.62) * 0.35;
        float mossMask = smoothstep(0.80, 0.94, smoothN.y)
          * smoothstep(0.50, 0.72, mossPatch)
          * smoothstep(0.18, 0.48, elev);

        vec3 tangent = normalize(vec3(smoothN.y, -smoothN.x, 0.0) + vec3(0.0001, 0.0, 0.0));
        vec3 bitangent = normalize(cross(smoothN, tangent));
        vec3 nm = mix(basaltNTex, mossNTex, mossMask);
        float bumpStrength = mix(1.05, 0.55, mossMask);
        vec3 N = normalize(
          tangent * (nm.x * bumpStrength) +
          bitangent * (nm.y * bumpStrength) +
          smoothN * max(0.35, nm.z)
        );

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 keyL = normalize(vec3(-0.46, 0.82, 0.34));
        vec3 warmRimL = normalize(vec3(0.66, 0.42, -0.62));

        float diff = max(dot(N, keyL), 0.0);
        float warmRim = max(dot(N, warmRimL), 0.0);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.5);
        vec3 H = normalize(keyL + V);
        float wetSpec = pow(max(dot(N, H), 0.0), 40.0) * 0.34 * (1.0 - mossMask * 0.78);

        // Contact AO under reef organisms
        float ao = 1.0;
        for (int i = 0; i < MAX_ORG_AO; i++) {
          if (i >= uOrgCount) break;
          vec2 delta = vWorldPos.xz - uOrgPos[i].xz;
          float d2 = dot(delta, delta);
          ao *= (1.0 - 0.52 * exp(-d2 * 0.40));
        }

        // Wet carved slate-basalt vs damp velvet forest-emerald moss pockets
        vec3 rockTint = mix(srgb(0.48, 0.60, 0.76), srgb(0.86, 0.94, 1.0), elev);
        vec3 rockCol = basaltTex * rockTint * (0.46 + 0.95 * diff + 0.22 * warmRim);
        rockCol += srgb(0.45, 0.78, 0.95) * wetSpec;
        rockCol += srgb(0.14, 0.34, 0.52) * fresnel * 0.16;

        vec3 smoothMossTex = min(mossTex, vec3(0.42));
        vec3 mossCol = smoothMossTex * srgb(0.60, 0.82, 0.62) * (0.48 + 0.74 * diff);
        mossCol += srgb(0.28, 0.78, 0.58) * pow(fresnel, 2.0) * 0.12;
        mossCol += srgb(1.0, 0.78, 0.34) * pow(warmRim, 2.2) * 0.08;

        vec3 baseGround = mix(rockCol, mossCol, mossMask) * ao;

        // Crisp underwater water caustics concentrated on wet stone terraces & shallows
        vec2 cUvA = vWorldPos.xz * 0.13 + vec2(uTime * 0.024, -uTime * 0.018);
        float caust = texture2D(uCausticMap, cUvA).r;
        float causticFade = smoothstep(16.8, 3.8, length(vWorldPos.xz)) * (1.0 - mossMask * 0.88) * (0.45 + 0.55 * diff);
        baseGround += srgb(0.24, 0.90, 0.98) * caust * 0.38 * causticFade;

        // Capped localized organism + crimson backpressure light pools
        vec3 bioBounce = vec3(0.0);
        for (int i = 0; i < MAX_REEF_LIGHTS; i++) {
          if (i >= uLightCount) break;
          vec3 toLight = uLightPos[i] - vWorldPos;
          float d2 = dot(toLight, toLight);
          float atten = 1.0 / (1.0 + d2 * 0.46 + d2 * d2 * 0.032);
          vec3 L = normalize(toLight);
          float nDot = pow(max(dot(N, L), 0.14), 1.3);
          bioBounce += uLightCol[i] * nDot * atten * 0.64;
        }
        baseGround += bioBounce;

        vec4 fields = texture2D(uFieldTex, vec2(vUv.x, 1.0 - vUv.y));
        float energy = fields.r;
        float tox = fields.b;
        float seam = fields.a;

        float veinPulse = 0.82 + 0.18 * sin(uTime * 1.8 + vWorldPos.x * 0.45 - vWorldPos.z * 0.30);
        float seamNatural = smoothstep(0.92, 0.995, seam) * energy * 0.075;
        float energyStrength = (uOverlayMode > 0.5 && uOverlayMode < 1.5) ? energy * 1.25 : seamNatural;
        vec3 energyGlow = srgb(0.20, 0.88, 1.0) * energyStrength * veinPulse;

        float toxPulse = 0.84 + 0.16 * sin(uTime * 2.4 + vWorldPos.x * 0.75 + vWorldPos.z * 0.65);
        float toxThresh = (uOverlayMode > 1.5 && uOverlayMode < 2.5)
          ? smoothstep(0.01, 0.36, tox) * 1.35
          : smoothstep(0.05, 0.45, tox) * 0.92;
        vec3 toxColor = mix(srgb(0.45, 0.88, 0.16), srgb(0.98, 0.65, 0.10), smoothstep(0.26, 0.75, tox));
        vec3 toxGlow = toxColor * toxThresh * toxPulse;

        if (uBrownoutZone.w > 0.5) {
          float bd = length(vWorldPos.xz - uBrownoutZone.xy);
          float inZone = 1.0 - smoothstep(uBrownoutZone.z * 0.85, uBrownoutZone.z, bd);
          float bRing = smoothstep(0.35, 0.0, abs(bd - uBrownoutZone.z));
          baseGround *= (1.0 - inZone * 0.55);
          energyGlow *= (1.0 - inZone * 0.78);
          baseGround += srgb(0.65, 0.30, 0.96) * bRing * 0.68;
        }

        float rockScale = (uOverlayMode > 0.5 && uOverlayMode < 2.5) ? 0.52 : 1.0;
        vec3 col = baseGround * rockScale + energyGlow + toxGlow;

        // Blueprint Contour Grid & 5 Golden Sonar Rings for Lineage / Keystone Lenses
        if (uOverlayMode > 2.5) {
          float yCoord = vWorldPos.y * 1.9;
          float cDist = abs(fract(yCoord) - 0.5) / max(0.0001, fwidth(yCoord));
          float contourLine = 1.0 - smoothstep(0.0, 1.35, cDist);

          vec3 bpFloor = srgb(0.015, 0.030, 0.072) * (0.58 + 0.55 * max(dot(smoothN, keyL), 0.0));
          bpFloor += srgb(0.11, 0.38, 0.68) * contourLine * 0.56;

          if (uFocusActive > 0.5) {
            float d = length(vWorldPos.xz - uFocusPos.xz);
            float coreGlow = exp(-d * 0.45) * 0.85;
            float ringSum = 0.0;
            float fw = max(0.001, fwidth(d));
            for (int r = 0; r < 5; r++) {
              float targetR = 1.55 + float(r) * 1.25;
              float pxDist = abs(d - targetR) / fw;
              float ring = 1.0 - smoothstep(0.0, 2.0, pxDist);
              float halo = exp(-abs(d - targetR) * 4.5) * 0.48;
              float fade = 1.0 - float(r) * 0.12;
              ringSum += (ring * 1.25 + halo) * fade;
            }
            float pulse = 0.92 + 0.08 * sin(uTime * 2.5 - d * 1.3);
            vec3 gold = srgb(1.0, 0.78, 0.24) * 1.35;
            bpFloor += gold * (coreGlow + ringSum) * pulse;
          }
          col = bpFloor;
        }

        if (uHoverActive > 0.5) {
          float d = length(vWorldPos.xz - uHoverPos.xz);
          float ring = smoothstep(0.14, 0.0, abs(d - 1.15));
          float inner = smoothstep(1.15, 0.0, d) * 0.18;
          col += pow(uHoverColor, vec3(2.2)) * (ring * 1.25 + inner);
        }

        float radDist = length(vWorldPos.xz);
        float boxDist = max(abs(vWorldPos.x), abs(vWorldPos.z));
        float edgeFade = max(smoothstep(14.0, 18.8, boxDist), smoothstep(14.5, 19.6, radDist));
        vec3 outerAbyss = (uOverlayMode > 2.5) ? srgb(0.016, 0.032, 0.072) : srgb(0.0353, 0.0824, 0.1608);
        col = mix(col, outerAbyss, edgeFade);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
