import * as THREE from 'three';
import type { PBRTextureSet } from '../scene/pbrTextures';

const BLUEPRINT_GLSL = /* glsl */ `
  vec3 srgb(float r, float g, float b) {
    return pow(max(vec3(r, g, b), vec3(0.0)), vec3(2.2));
  }

  vec3 applyBlueprintOverride(vec3 naturalCol, vec3 N, vec3 V, float bpMode, float health) {
    if (bpMode > 2.5) {
      float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.45);
      vec3 iceCore = srgb(0.40, 0.88, 1.0);
      vec3 iceRim = srgb(0.84, 0.99, 1.0);
      return mix(iceCore * 0.95, iceRim * 1.65, fres);
    } else if (bpMode > 1.5) {
      float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.75);
      float sharp = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.4);
      vec3 darkAmber = srgb(0.18, 0.08, 0.015);
      vec3 goldRim = srgb(1.0, 0.78, 0.20) * 1.65;
      vec3 hotGold = srgb(1.0, 0.96, 0.74) * 2.1;
      return darkAmber + goldRim * fres + hotGold * sharp;
    } else if (bpMode > 0.5) {
      float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.2);
      vec3 sil = srgb(0.020, 0.042, 0.095);
      vec3 lineCol = srgb(0.22, 0.58, 0.94);
      return sil + lineCol * (fres * 1.05 + 0.04);
    }
    return naturalCol;
  }
`;

export function createBasaltAnchorMaterial(glowHex: string, pbr: PBRTextureSet): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uBasaltMap: { value: pbr.basaltMap },
      uBasaltNormal: { value: pbr.basaltNormal },
      uMossMap: { value: pbr.mossMap },
      uGlowColor: { value: new THREE.Color(glowHex).convertSRGBToLinear() },
      uHealth: { value: 0.9 },
      uStress: { value: 0.0 },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uBasaltMap;
      uniform sampler2D uBasaltNormal;
      uniform sampler2D uMossMap;
      uniform vec3 uGlowColor;
      uniform float uHealth;
      uniform float uStress;
      uniform float uBlueprintMode;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 baseN = normalize(vNormalWorld);
        vec2 texUv = vWorldPos.xz * 0.28 + vec2(vLocalPos.y * 0.16, -vLocalPos.y * 0.12);
        vec3 basaltTex = texture2D(uBasaltMap, texUv).rgb;
        vec3 mossTex = texture2D(uMossMap, texUv * 1.15).rgb;
        vec3 nMap = texture2D(uBasaltNormal, texUv).xyz * 2.0 - 1.0;

        vec3 T = normalize(vec3(baseN.y, -baseN.x, 0.0) + vec3(0.001, 0.0, 0.0));
        vec3 B = normalize(cross(baseN, T));
        vec3 N = normalize(T * (nMap.x * 0.85) + B * (nMap.y * 0.85) + baseN * max(0.35, nMap.z));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 keyL = normalize(vec3(-0.44, 0.84, 0.34));
        vec3 warmL = normalize(vec3(0.60, 0.42, -0.68));
        vec3 H = normalize(keyL + V);

        float skyDiff = max(dot(N, keyL), 0.0);
        float warmDiff = max(dot(N, warmL), 0.0);
        float crownDiff = max(dot(N, vec3(0.0, 1.0, 0.0)), 0.05);
        float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.4);
        float mossCap = smoothstep(0.42, 0.80, baseN.y);
        float wetSpec = pow(max(dot(N, H), 0.0), 36.0) * 0.28 * (1.0 - mossCap * 0.7);

        vec3 rock = basaltTex * srgb(0.62, 0.74, 0.90) * (0.42 + 0.88 * skyDiff + 0.18 * warmDiff);
        rock += srgb(0.40, 0.72, 0.92) * wetSpec;
        vec3 moss = mossTex * srgb(0.76, 0.96, 0.82) * (0.48 + 0.76 * skyDiff);

        vec3 col = mix(rock, moss, mossCap * 0.76);
        col += srgb(0.18, 0.38, 0.62) * rim * 0.22 + srgb(1.0, 0.76, 0.32) * warmDiff * rim * 0.16;

        vec3 floraCol = mix(uGlowColor, srgb(0.82, 0.24, 0.62), smoothstep(0.25, 0.75, uStress));
        float hGain = 0.35 + 0.65 * smoothstep(0.15, 0.8, uHealth);
        col += floraCol * (crownDiff * 0.08 + rim * 0.10) * hGain;

        vec3 finalCol = applyBlueprintOverride(col, N, V, uBlueprintMode, uHealth);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
  });
}

export function createCrystalMaterial(coreHex: string, faceHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uCoreColor: { value: new THREE.Color(coreHex).convertSRGBToLinear() },
      uFaceColor: { value: new THREE.Color(faceHex).convertSRGBToLinear() },
      uHealth: { value: 0.9 },
      uStress: { value: 0.0 },
      uSelected: { value: 0.0 },
      uPulsePhase: { value: 0.0 },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uFaceColor;
      uniform float uHealth;
      uniform float uStress;
      uniform float uSelected;
      uniform float uPulsePhase;
      uniform float uBlueprintMode;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 N = normalize(cross(dFdx(-vViewPos), dFdy(-vViewPos)));
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(vec3(-0.38, 0.85, 0.42));

        float dirShade = 0.30 + 0.70 * max(dot(N, L), 0.0);
        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.0);
        float edgeBevel = clamp(length(fwidth(N)) * 2.2, 0.0, 1.0);
        float spec = pow(max(dot(N, normalize(L + V)), 0.0), 38.0);

        float stressMix = smoothstep(0.18, 0.68, uStress);
        float pulse = 0.92 + 0.08 * sin(uTime * 2.2 + uPulsePhase + vLocalPos.y * 1.4);

        vec3 core = mix(uCoreColor, srgb(1.0, 0.30, 0.82), stressMix);
        vec3 face = mix(uFaceColor, srgb(0.42, 0.12, 0.52), stressMix);

        float baseHeat = exp(-max(0.0, vLocalPos.y) * 0.45);
        vec3 col = mix(face * dirShade * 0.95, core * 1.55, clamp(baseHeat * 0.52 + fresnel * 0.62, 0.0, 1.0));
        col += srgb(0.84, 0.99, 1.0) * (edgeBevel * 0.52 + spec * 0.85);
        col *= pulse * (0.48 + 0.52 * smoothstep(0.15, 0.85, uHealth));

        if (uSelected > 0.5) {
          col += srgb(0.45, 0.96, 1.0) * (0.30 + fresnel * 0.75);
        }

        col = applyBlueprintOverride(col, N, V, uBlueprintMode, uHealth);
        float alpha = uBlueprintMode > 0.5 ? 0.95 : clamp(0.76 + fresnel * 0.22 + edgeBevel * 0.12, 0.74, 0.96);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function createMagmaRockMaterial(pbr: PBRTextureSet): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uMagmaMap: { value: pbr.magmaMap },
      uMagmaNormal: { value: pbr.magmaNormal },
      uMagmaEmissive: { value: pbr.magmaEmissive },
      uHealth: { value: 0.9 },
      uStress: { value: 0.0 },
      uSelected: { value: 0.0 },
      uPulsePhase: { value: 0.0 },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMagmaMap;
      uniform sampler2D uMagmaNormal;
      uniform sampler2D uMagmaEmissive;
      uniform float uHealth;
      uniform float uStress;
      uniform float uSelected;
      uniform float uPulsePhase;
      uniform float uBlueprintMode;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 baseN = normalize(vNormalView);
        // Seam-free mirrored cylindrical UVs for hand-painted volcanic crust & magma fissures
        float angU = abs(atan(vLocalPos.z, vLocalPos.x)) / 3.14159265;
        vec2 mUv = vec2(angU * 1.4, vLocalPos.y * 0.45 + 0.15);

        vec3 albedo = texture2D(uMagmaMap, mUv).rgb;
        vec3 emMap = texture2D(uMagmaEmissive, mUv).rgb;
        vec3 nTex = texture2D(uMagmaNormal, mUv).xyz * 2.0 - 1.0;

        vec3 N = normalize(baseN + vec3(nTex.x * 0.35, nTex.y * 0.35, 0.0));
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(vec3(-0.38, 0.85, 0.40));
        float diff = 0.34 + 0.72 * max(dot(N, L), 0.0);
        float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.4);

        float pulse = 0.84 + 0.16 * sin(uTime * 3.1 + uPulsePhase);
        float heightFade = smoothstep(-0.15, 0.45, vLocalPos.y);
        float craterGlow = smoothstep(1.32, 2.05, vLocalPos.y) * 1.15;

        vec3 crust = albedo * (0.42 + diff * 0.82) + srgb(0.14, 0.16, 0.28) * rim * 0.24;
        vec3 fissures = emMap * (1.85 + uStress * 0.8) * heightFade * pulse;
        vec3 throatPink = mix(srgb(1.0, 0.28, 0.08), srgb(1.0, 0.34, 0.88), craterGlow * 0.72) * craterGlow * 1.75 * pulse;

        vec3 col = crust + fissures + throatPink;
        if (uSelected > 0.5) {
          col += srgb(0.45, 0.94, 1.0) * 0.35;
        }
        col = applyBlueprintOverride(col, N, V, uBlueprintMode, uHealth);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function createMushroomCoralMaterial(
  innerHex: string,
  rimHex: string,
  pbr: PBRTextureSet,
  tierShade = 1.0
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uCoralMap: { value: pbr.coralMap },
      uCoralNormal: { value: pbr.coralNormal },
      uInnerColor: { value: new THREE.Color(innerHex).convertSRGBToLinear() },
      uRimColor: { value: new THREE.Color(rimHex).convertSRGBToLinear() },
      uTierShade: { value: tierShade },
      uHealth: { value: 0.9 },
      uStress: { value: 0.0 },
      uSelected: { value: 0.0 },
      uPulsePhase: { value: 0.0 },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulsePhase;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        pos.y += sin(uTime * 1.7 + pos.z * 2.6 + uPulsePhase) * 0.020 * uv.y;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uCoralMap;
      uniform sampler2D uCoralNormal;
      uniform vec3 uInnerColor;
      uniform vec3 uRimColor;
      uniform float uTierShade;
      uniform float uHealth;
      uniform float uStress;
      uniform float uSelected;
      uniform float uPulsePhase;
      uniform float uBlueprintMode;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 baseN = normalize(vNormalView);
        vec3 nTex = texture2D(uCoralNormal, vUv).xyz * 2.0 - 1.0;
        vec3 N = normalize(baseN + vec3(nTex.x * 0.34, nTex.y * 0.34, 0.0));
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(vec3(-0.35, 0.88, 0.35));
        vec3 warmL = normalize(vec3(0.55, 0.40, -0.70));

        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.1);
        float diffuse = 0.32 + 0.54 * max(abs(dot(N, L)), 0.0);
        float warmRim = pow(max(dot(N, warmL), 0.0), 2.4) * fresnel;
        vec3 H = normalize(L + V);
        float wetSpec = pow(max(dot(N, H), 0.0), 38.0) * 0.12;

        vec3 coralTex = texture2D(uCoralMap, vUv).rgb;
        float rimMask = smoothstep(0.82, 0.99, vUv.y);
        float hMix = smoothstep(0.15, 0.82, uHealth);
        float sMix = smoothstep(0.20, 0.70, uStress);

        vec3 healthyBody = coralTex * diffuse * (0.62 + 0.32 * uTierShade) + srgb(0.32, 0.86, 0.78) * wetSpec;
        vec3 bleachedBody = mix(uInnerColor * 0.4, srgb(0.42, 0.48, 0.56), 0.75) * diffuse;
        vec3 rimGlow = mix(srgb(0.42, 0.50, 0.58), uRimColor * 0.78, hMix);
        rimGlow = mix(rimGlow, srgb(0.96, 0.28, 0.74), sMix);

        float pulse = 0.94 + 0.06 * sin(uTime * 2.1 + uPulsePhase);
        vec3 body = mix(bleachedBody, healthyBody, hMix);
        body = mix(body, rimGlow, clamp(rimMask * 0.34 + fresnel * 0.16, 0.0, 0.62)) * pulse;
        body += srgb(1.0, 0.78, 0.32) * warmRim * 0.20 * hMix;

        if (uSelected > 0.5) {
          body += srgb(0.32, 0.92, 1.0) * pow(fresnel, 1.6) * 0.65;
        }
        body = applyBlueprintOverride(body, N, V, uBlueprintMode, uHealth);
        gl_FragColor = vec4(body, 1.0);
      }
    `,
  });
}

export function createLotusMaterial(
  coreHex: string,
  petalHex: string,
  pbr: PBRTextureSet
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uLotusMap: { value: pbr.lotusPetalMap },
      uLotusAlpha: { value: pbr.lotusPetalAlpha },
      uCoreColor: { value: new THREE.Color(coreHex).convertSRGBToLinear() },
      uPetalColor: { value: new THREE.Color(petalHex).convertSRGBToLinear() },
      uHealth: { value: 0.9 },
      uStress: { value: 0.0 },
      uSelected: { value: 0.0 },
      uPulsePhase: { value: 0.0 },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulsePhase;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        pos.y += sin(uTime * 1.8 + uPulsePhase) * 0.022 * uv.y;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uLotusMap;
      uniform sampler2D uLotusAlpha;
      uniform vec3 uCoreColor;
      uniform vec3 uPetalColor;
      uniform float uHealth;
      uniform float uStress;
      uniform float uSelected;
      uniform float uPulsePhase;
      uniform float uBlueprintMode;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.0);

        vec3 petalTex = texture2D(uLotusMap, vUv).rgb;
        float texAlpha = texture2D(uLotusAlpha, vUv).r;
        float baseHeat = exp(-vUv.y * 2.2);
        float edgeGlow = pow(abs(vUv.x * 2.0 - 1.0), 2.4) * 0.45 + smoothstep(0.74, 1.0, vUv.y) * 0.45;

        float hMix = smoothstep(0.12, 0.78, uHealth);
        float sMix = smoothstep(0.22, 0.70, uStress);

        vec3 core = mix(srgb(0.36, 0.42, 0.50), uCoreColor, hMix);
        vec3 petal = mix(srgb(0.28, 0.34, 0.42), uPetalColor, hMix);
        petal = mix(petal, srgb(0.94, 0.30, 0.74), sMix * 0.75);

        float pulse = 0.92 + 0.08 * sin(uTime * 2.2 + uPulsePhase);
        vec3 col = petalTex * mix(petal * 0.58, core * 1.42, baseHeat) + petal * (fresnel * 0.65 + edgeGlow * 0.52);
        col *= pulse;

        if (uSelected > 0.5) {
          col += srgb(0.40, 0.95, 1.0) * (0.28 + fresnel * 0.75);
        }
        col = applyBlueprintOverride(col, N, V, uBlueprintMode, uHealth);
        float alpha = uBlueprintMode > 2.5
          ? clamp((0.62 + baseHeat * 0.30 + fresnel * 0.30) * texAlpha, 0.35, 0.95)
          : uBlueprintMode > 0.5
            ? 0.92
            : clamp((0.46 + baseHeat * 0.40 + fresnel * 0.34) * (0.45 + 0.55 * texAlpha), 0.38, 0.90);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function createCenoteTerraceMaterial(deepHex: string, ledgeHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uDeepColor: { value: new THREE.Color(deepHex).convertSRGBToLinear() },
      uLedgeColor: { value: new THREE.Color(ledgeHex).convertSRGBToLinear() },
      uHealth: { value: 0.9 },
      uToxicity: { value: 0.0 },
      uSelected: { value: 0.0 },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uLedgeColor;
      uniform float uHealth;
      uniform float uToxicity;
      uniform float uSelected;
      uniform float uBlueprintMode;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec2 vUv;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 flatN = normalize(cross(dFdx(-vViewPos), dFdy(-vViewPos)));
        vec3 N = normalize(mix(normalize(vNormalView), flatN, 0.12));
        vec3 V = normalize(vViewPos);
        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.9);

        float tierPhase = abs(fract(vUv.y * 5.0) - 0.5) * 2.0;
        float tierLip = smoothstep(0.64, 0.99, tierPhase);
        float depthFade = mix(0.68, 1.25, vUv.y);
        float toxMix = smoothstep(0.05, 0.65, uToxicity);

        vec3 deep = mix(uDeepColor, srgb(0.18, 0.34, 0.05), toxMix);
        vec3 ledge = mix(uLedgeColor, srgb(0.76, 0.92, 0.16), toxMix);
        float pulse = 0.92 + 0.08 * sin(uTime * 2.0 - vUv.y * 12.0);
        vec3 col = mix(deep * 0.62, ledge * 1.28, clamp(tierLip * 0.88 + fresnel * 0.35, 0.0, 1.0)) * depthFade * pulse;

        if (uSelected > 0.5) {
          col += srgb(0.40, 0.95, 1.0) * 0.42;
        }
        col = applyBlueprintOverride(col, N, V, uBlueprintMode, uHealth);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export function createBioMaterial(
  baseHex: string,
  glowHex: string,
  options: { swayAmp?: number; emissiveBoost?: number; opacity?: number } = {}
): THREE.ShaderMaterial {
  const { swayAmp = 0.032, emissiveBoost = 1.24, opacity = 0.98 } = options;
  return new THREE.ShaderMaterial({
    transparent: opacity < 0.99,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(baseHex).convertSRGBToLinear() },
      uGlowColor: { value: new THREE.Color(glowHex).convertSRGBToLinear() },
      uHealth: { value: 0.9 },
      uStress: { value: 0.0 },
      uSelected: { value: 0.0 },
      uPulsePhase: { value: 0.0 },
      uSwayAmp: { value: swayAmp },
      uEmissiveBoost: { value: emissiveBoost },
      uOpacity: { value: opacity },
      uBlueprintMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPulsePhase;
      uniform float uSwayAmp;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vec3 pos = position;
        vLocalPos = pos;
        float w = max(0.0, pos.y);
        pos.x += sin(uTime * 1.6 + pos.y * 1.2 + uPulsePhase) * uSwayAmp * w;
        pos.z += cos(uTime * 1.3 + pos.y * 1.1 + uPulsePhase * 1.2) * uSwayAmp * 0.7 * w;
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform vec3 uGlowColor;
      uniform float uHealth;
      uniform float uStress;
      uniform float uSelected;
      uniform float uEmissiveBoost;
      uniform float uOpacity;
      uniform float uBlueprintMode;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      ${BLUEPRINT_GLSL}

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(vec3(-0.35, 0.85, 0.45));
        vec3 H = normalize(L + V);
        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.9);
        float diffuse = 0.40 + 0.65 * max(dot(N, L), 0.0);
        float wetSpec = pow(max(dot(N, H), 0.0), 38.0) * 0.35;

        vec3 boneBase = srgb(0.56, 0.65, 0.74) * diffuse;
        vec3 boneGlow = srgb(0.84, 0.92, 0.98);
        float vitality = smoothstep(0.28, 0.82, uHealth * (1.0 - clamp(uStress * 0.60, 0.0, 0.70)));

        vec3 baseCol = mix(boneBase, uBaseColor * diffuse, vitality);
        vec3 glowCol = mix(boneGlow, uGlowColor, vitality);
        float tip = smoothstep(0.25, 1.85, vLocalPos.y) * 0.40;
        vec3 col = mix(baseCol, glowCol * (0.85 + vitality * (uEmissiveBoost - 0.85)), clamp(fresnel * 0.88 + tip, 0.0, 1.0));
        col += srgb(0.60, 0.96, 1.0) * wetSpec;

        if (uSelected > 0.5) {
          col += srgb(0.40, 0.95, 1.0) * (0.28 + fresnel);
        }
        col = applyBlueprintOverride(col, N, V, uBlueprintMode, uHealth);
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}
