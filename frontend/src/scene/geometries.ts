import * as THREE from 'three';

function hash(x: number, y: number, seed: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function mergeNonIndexedGeometries(
  parts: THREE.BufferGeometry[],
  recomputeFlatNormals = false
): THREE.BufferGeometry {
  const converted = parts.map((p) => {
    if (!p.attributes.normal) {
      p.computeVertexNormals();
    }
    const ni = p.index ? p.toNonIndexed() : p;
    if (!ni.attributes.uv) {
      const count = ni.attributes.position.count;
      ni.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!ni.attributes.normal) {
      ni.computeVertexNormals();
    }
    if (ni !== p) p.dispose();
    return ni;
  });

  const totalVerts = converted.reduce((acc, g) => acc + g.attributes.position.count, 0);
  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);

  let offset3 = 0;
  let offset2 = 0;
  for (const g of converted) {
    const p = g.attributes.position.array as Float32Array;
    const n = g.attributes.normal.array as Float32Array;
    const u = g.attributes.uv.array as Float32Array;
    posArr.set(p, offset3);
    normArr.set(n, offset3);
    uvArr.set(u, offset2);
    offset3 += p.length;
    offset2 += u.length;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  if (recomputeFlatNormals) {
    out.computeVertexNormals();
  }
  return out;
}

function createSmoothOrganicBoulder(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;
    const disp =
      1.0 +
      0.13 * Math.sin(nx * 3.1 + nz * 2.4 + seed) +
      0.08 * Math.cos(ny * 3.7 - nx * 2.2 + seed * 1.3);
    pos.setXYZ(i, x * disp, y * disp, z * disp);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export const CRYSTAL_LAYOUT: Array<[number, number, number, number, number, number, number, number]> = [
  [0.0, 0.0, 0.28, 2.75, 0.02, 0.2, 0.04, 0.16],
  [-0.38, 0.18, 0.19, 1.72, 0.18, 0.5, 0.26, 0.15],
  [0.36, -0.14, 0.20, 1.82, -0.16, -0.4, -0.22, 0.15],
  [0.16, 0.38, 0.16, 1.32, 0.30, 0.1, -0.14, 0.14],
  [-0.26, -0.34, 0.15, 1.24, -0.26, 0.8, 0.22, 0.14],
  [-0.58, -0.12, 0.12, 0.98, 0.14, 0.3, 0.42, 0.12],
  [0.54, 0.24, 0.13, 1.05, 0.28, -0.2, -0.36, 0.12],
  [-0.14, 0.54, 0.11, 0.80, 0.44, 0.6, 0.08, 0.10],
  [0.38, -0.48, 0.12, 0.88, -0.40, 0.2, -0.28, 0.10],
  [-0.50, 0.40, 0.10, 0.72, 0.36, 0.9, 0.34, 0.08],
  [0.08, -0.50, 0.11, 0.76, -0.42, -0.3, 0.12, 0.10],
];

export const BLOOM_CLUSTERS: Array<{ x: number; h: number; z: number; scale: number; isCyan: boolean }> = [
  { x: 0.04, h: 2.95, z: -0.05, scale: 1.22, isCyan: false },
  { x: -0.64, h: 2.22, z: 0.34, scale: 0.96, isCyan: false },
  { x: 0.62, h: 1.88, z: 0.24, scale: 0.88, isCyan: true },
];

export function createRockClusterGeometry(
  radius = 1.0,
  height = 0.45,
  seed = 1.0
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const count = 7;

  const core = createSmoothOrganicBoulder(radius * 0.78, seed);
  core.scale(1.08, height * 0.92, 1.0);
  core.translate(0, height * 0.05, 0);
  core.computeVertexNormals();
  parts.push(core);

  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + hash(i, 1, seed) * 0.45;
    const dist = radius * (0.48 + hash(i, 2, seed) * 0.42);
    const r = radius * (0.28 + hash(i, 3, seed) * 0.22);
    const rock = createSmoothOrganicBoulder(r, seed + i * 1.7);
    rock.scale(
      0.85 + hash(i, 4, seed) * 0.55,
      0.65 + hash(i, 5, seed) * 0.65,
      0.85 + hash(i, 6, seed) * 0.50
    );
    rock.rotateX(hash(i, 7, seed) * Math.PI);
    rock.rotateY(hash(i, 8, seed) * Math.PI);
    rock.translate(
      Math.cos(ang) * dist,
      height * (0.04 + hash(i, 9, seed) * 0.24) - 0.16,
      Math.sin(ang) * dist
    );
    rock.computeVertexNormals();
    parts.push(rock);
  }
  return mergeNonIndexedGeometries(parts, false);
}

export function createHexCrystalPrismGeometry(
  radius = 0.20,
  height = 1.65,
  seed = 1.0
): THREE.BufferGeometry {
  const shaftH = height * 0.78;
  const tipH = height * 0.26;
  const topRad = radius * (0.80 + hash(1, 2, seed) * 0.10);

  const shaft = new THREE.CylinderGeometry(topRad, radius, shaftH, 6, 1, false);
  shaft.translate(0, shaftH * 0.5, 0);

  const tip = new THREE.ConeGeometry(topRad, tipH, 6, 1, false);
  tip.translate(0, shaftH + tipH * 0.5, 0);

  return mergeNonIndexedGeometries([shaft, tip], true);
}

export function createVolcanicConeGeometry(
  radius = 1.25,
  height = 1.60,
  seed = 1.0
): THREE.BufferGeometry {
  const radialSegs = 36;
  const profile: Array<[number, number]> = [
    [radius * 1.28, -0.38],
    [radius * 0.78, height * 0.34],
    [radius * 0.48, height * 0.68],
    [radius * 0.30, height * 1.0],
    [radius * 0.15, height * 0.74],
  ];

  const ringCount = profile.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= radialSegs; s++) {
    const theta = (s / radialSegs) * Math.PI * 2;
    const ridge = 1.0 + 0.15 * Math.sin(theta * 5.0 + seed) + 0.08 * Math.cos(theta * 8.0 - seed);
    const rimTooth = 1.0 + 0.13 * Math.sin(theta * 6.0 + seed * 1.4);

    for (let p = 0; p < ringCount; p++) {
      const [pr, py] = profile[p];
      const r = pr * (p === 0 ? 1.08 : ridge);
      const y = p >= 3 ? py * rimTooth : py;
      positions.push(Math.cos(theta) * r, y, Math.sin(theta) * r);
      uvs.push(s / radialSegs, p / (ringCount - 1));
    }
  }

  for (let s = 0; s < radialSegs; s++) {
    for (let p = 0; p < ringCount - 1; p++) {
      const a = s * ringCount + p;
      const b = (s + 1) * ringCount + p;
      const c = (s + 1) * ringCount + (p + 1);
      const d = s * ringCount + (p + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const cone = new THREE.BufferGeometry();
  cone.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  cone.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  cone.setIndex(indices);
  cone.computeVertexNormals();
  return cone;
}

export function createMushroomCoralFrondGeometry(
  radius = 0.78,
  seed = 1.0
): THREE.BufferGeometry {
  const segU = 28;
  const segV = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const arcSpan = Math.PI * 1.24;
  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const theta = (u - 0.5) * arcSpan;
      const scallop = 1.0 + 0.08 * Math.sin(theta * 6.0 + seed) * v;
      const r = (0.09 + v * radius) * scallop;
      const x = Math.sin(theta) * r;
      const z = Math.cos(theta) * r;
      const ruffle = Math.sin(theta * 7.0 + seed * 1.7) * 0.036 * (v * v);
      const roll = Math.sin(v * Math.PI) * 0.085 - (v > 0.85 ? (v - 0.85) * 0.20 : 0);
      const y = roll + ruffle;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createTerracedCenoteGeometry(
  outerR = 1.32,
  depth = 0.85,
  tiers = 5,
  seed = 1.0
): THREE.BufferGeometry {
  const radialSegs = 48;
  const profile: Array<[number, number]> = [];
  for (let t = 0; t < tiers; t++) {
    const frac = t / tiers;
    const nextFrac = (t + 1) / tiers;
    const rOuter = outerR * (1.0 - frac * 0.62);
    const rInner = outerR * (1.0 - nextFrac * 0.62);
    const yTop = 0.22 - frac * depth;
    const yDrop = 0.22 - nextFrac * depth;
    profile.push([rOuter, yTop]);
    profile.push([rInner, yTop - 0.015]);
    if (t === tiers - 1) {
      profile.push([rInner * 0.18, yDrop - 0.04]);
    }
  }

  const ringCount = profile.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= radialSegs; s++) {
    const theta = (s / radialSegs) * Math.PI * 2;
    const organicWave =
      1.0 +
      0.08 * Math.sin(theta * 4.0 + seed) +
      0.04 * Math.cos(theta * 7.0 - seed * 1.3);

    for (let p = 0; p < ringCount; p++) {
      const [pr, py] = profile[p];
      const r = pr * organicWave;
      positions.push(Math.cos(theta) * r, py, Math.sin(theta) * r);
      uvs.push(s / radialSegs, p / (ringCount - 1));
    }
  }

  for (let s = 0; s < radialSegs; s++) {
    for (let p = 0; p < ringCount - 1; p++) {
      const a = s * ringCount + p;
      const b = (s + 1) * ringCount + p;
      const c = (s + 1) * ringCount + (p + 1);
      const d = s * ringCount + (p + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createCraterCollarGeometry(
  innerR = 1.24,
  outerR = 1.72,
  seed = 1.0
): THREE.BufferGeometry {
  const radialSegs = 48;
  const profile: Array<[number, number]> = [
    [outerR * 1.15, -0.45],
    [outerR * 0.94, 0.10],
    [(outerR + innerR) * 0.5, 0.36],
    [innerR * 1.02, 0.22],
    [innerR * 0.90, -0.25],
  ];

  const ringCount = profile.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= radialSegs; s++) {
    const theta = (s / radialSegs) * Math.PI * 2;
    const radWave =
      1.0 +
      0.09 * Math.sin(theta * 4.0 + seed) +
      0.05 * Math.cos(theta * 7.0 - seed * 1.3);
    const crestLift =
      1.0 +
      0.26 * Math.sin(theta * 3.0 + seed * 1.1) +
      0.14 * Math.cos(theta * 5.0 - seed);

    for (let p = 0; p < ringCount; p++) {
      const [pr, py] = profile[p];
      const r = pr * radWave;
      const y = py > 0.05 ? py * crestLift : py;
      positions.push(Math.cos(theta) * r, y, Math.sin(theta) * r);
      uvs.push(s / radialSegs, p / (ringCount - 1));
    }
  }

  for (let s = 0; s < radialSegs; s++) {
    for (let p = 0; p < ringCount - 1; p++) {
      const a = s * ringCount + p;
      const b = (s + 1) * ringCount + p;
      const c = (s + 1) * ringCount + (p + 1);
      const d = s * ringCount + (p + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const collar = new THREE.BufferGeometry();
  collar.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  collar.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  collar.setIndex(indices);
  collar.computeVertexNormals();

  const parts: THREE.BufferGeometry[] = [collar];
  for (let i = 0; i < 5; i++) {
    const ang = hash(i, 1, seed) * Math.PI * 2;
    const r = outerR * (0.94 + hash(i, 2, seed) * 0.20);
    const b = createSmoothOrganicBoulder(0.20 + hash(i, 3, seed) * 0.14, seed + i * 2.1);
    b.scale(1.15, 0.72, 1.0);
    b.rotateY(ang);
    b.translate(Math.cos(ang) * r, 0.12 - hash(i, 4, seed) * 0.10, Math.sin(ang) * r);
    b.computeVertexNormals();
    parts.push(b);
  }
  return mergeNonIndexedGeometries(parts, false);
}

export function createCuppedLotusPetalGeometry(
  length = 0.88,
  width = 0.38
): THREE.BufferGeometry {
  const segU = 12;
  const segV = 18;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const envelope = Math.sin(Math.pow(v, 0.56) * Math.PI) * (1.0 - 0.08 * v);
    const z = Math.sin(v * Math.PI * 0.62) * (length * 0.44) + v * (length * 0.18);
    const yBase = v * length * 0.84;

    for (let iu = 0; iu <= segU; iu++) {
      const u = (iu / segU) * 2.0 - 1.0;
      const x = u * (width * 0.5) * Math.max(0.05, envelope);
      const cupPullZ = -(1.0 - u * u) * 0.07 * envelope;
      positions.push(x, yBase, z + cupPullZ);
      uvs.push(iu / segU, v);
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createBranchingCoralTreeGeometry(height = 2.0, seed = 1.0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  function addLimb(
    start: THREE.Vector3,
    dir: THREE.Vector3,
    len: number,
    rad: number,
    depth: number
  ) {
    const end = start.clone().addScaledVector(dir, len);
    const seg = new THREE.CylinderGeometry(rad * 0.68, rad, len, 12, 1);
    const mid = start.clone().add(end).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir.clone().normalize());
    const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    seg.applyMatrix4(mat);
    parts.push(seg);

    if (depth >= 3) {
      const tip = new THREE.SphereGeometry(rad * 0.82, 10, 8);
      tip.translate(end.x, end.y, end.z);
      parts.push(tip);
      return;
    }

    const branches = depth === 0 ? 4 : 2;
    for (let i = 0; i < branches; i++) {
      const spread = 0.56 + hash(depth * 13 + i, 1, seed) * 0.28;
      const yaw = (i / branches) * Math.PI * 2 + depth * 1.18 + hash(depth, i, seed) * 0.85;
      const nextDir = dir
        .clone()
        .add(new THREE.Vector3(Math.cos(yaw) * spread, 0.34, Math.sin(yaw) * spread))
        .normalize();
      addLimb(end, nextDir, len * 0.68, rad * 0.68, depth + 1);
    }
  }

  addLimb(new THREE.Vector3(0, 0.04, 0), new THREE.Vector3(0, 1, 0), height * 0.26, 0.125, 0);
  return mergeNonIndexedGeometries(parts, false);
}

/**
 * Crossed curved botanical cards with clean [0..1] UVs for painted anti-aliased kelp fronds.
 */
export function createKelpClusterGeometry(width = 1.1, height = 1.6): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let p = 0; p < 2; p++) {
    const card = new THREE.PlaneGeometry(width, height, 4, 8);
    const pos = card.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const yNorm = (pos.getY(i) + height * 0.5) / height;
      const bow = Math.sin(yNorm * Math.PI * 0.8) * 0.14;
      pos.setY(i, yNorm * height);
      pos.setZ(i, pos.getZ(i) + bow);
    }
    pos.needsUpdate = true;
    card.rotateY(p * (Math.PI * 0.48));
    card.computeVertexNormals();
    parts.push(card);
  }
  return mergeNonIndexedGeometries(parts, false);
}

/**
 * Metallic-obsidian conduit socket collar rotated so forward tangent maps along +Z.
 */
export function createConduitCollarGeometry(): THREE.BufferGeometry {
  const outer = new THREE.CylinderGeometry(0.18, 0.21, 0.16, 20);
  outer.rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.185, 0.028, 10, 20);
  rim.translate(0, 0, 0.06);
  return mergeNonIndexedGeometries([outer, rim], false);
}

export interface SharedOrganismGeometries {
  rockCluster: THREE.BufferGeometry;
  crystals: THREE.BufferGeometry[];
  volcanicCone: THREE.BufferGeometry;
  coralFrond: THREE.BufferGeometry;
  coralPedestal: THREE.BufferGeometry;
  terracedCenote: THREE.BufferGeometry;
  craterCollar: THREE.BufferGeometry;
  lotusStems: THREE.BufferGeometry[];
  lotusPetal: THREE.BufferGeometry;
  coralTree: THREE.BufferGeometry;
  helixA: THREE.BufferGeometry;
  helixB: THREE.BufferGeometry;
  conduitCollar: THREE.BufferGeometry;
  unitPlane: THREE.BufferGeometry;
  unitSphereLow: THREE.BufferGeometry;
  unitOctahedron: THREE.BufferGeometry;
  weaverGem: THREE.BufferGeometry;
  ventRingGeos: THREE.BufferGeometry[];
  cenoteWaterCircle: THREE.BufferGeometry;
  beaconInnerCyl: THREE.BufferGeometry;
  beaconOuterCyl: THREE.BufferGeometry;
  crownTorus: THREE.BufferGeometry;
}

let cachedOrganismGeos: SharedOrganismGeometries | null = null;

function createLotusBloomCurve(offsetX: number, height: number, offsetZ: number): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.05, 0),
    new THREE.Vector3(offsetX * 0.38, height * 0.54, offsetZ * 0.38),
    new THREE.Vector3(offsetX, height, offsetZ),
  ]);
}

function createHelixCurve(phaseOffset: number, height: number, radius: number): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * Math.PI * 3.0 + phaseOffset;
    const taper = Math.sin(t * Math.PI * 0.85) * 0.72 + 0.28;
    pts.push(new THREE.Vector3(Math.cos(ang) * radius * taper, t * height, Math.sin(ang) * radius * taper));
  }
  return new THREE.CatmullRomCurve3(pts);
}

export function getSharedOrganismGeometries(): SharedOrganismGeometries {
  if (cachedOrganismGeos) return cachedOrganismGeos;

  const rockCluster = createRockClusterGeometry(1.06, 0.46, 3.7);
  const crystals = CRYSTAL_LAYOUT.map(([, , rad, h], idx) =>
    createHexCrystalPrismGeometry(rad, h, 2.1 + idx * 0.7)
  );
  const volcanicCone = createVolcanicConeGeometry(1.12, 2.05, 4.3);
  const coralFrond = createMushroomCoralFrondGeometry(0.76, 1.9);
  const coralPedestal = new THREE.CylinderGeometry(0.14, 0.26, 0.95, 16);
  const terracedCenote = createTerracedCenoteGeometry(1.60, 0.96, 5, 5.1);
  const craterCollar = createCraterCollarGeometry(1.52, 2.12, 5.1);
  const lotusStems = BLOOM_CLUSTERS.map((b) =>
    new THREE.TubeGeometry(createLotusBloomCurve(b.x, b.h, b.z), 18, 0.048, 12, false)
  );
  const lotusPetal = createCuppedLotusPetalGeometry(0.95, 0.42);
  const coralTree = createBranchingCoralTreeGeometry(2.05, 7.3);
  const helixA = new THREE.TubeGeometry(createHelixCurve(0, 2.05, 0.44), 32, 0.075, 12, false);
  const helixB = new THREE.TubeGeometry(createHelixCurve(Math.PI, 2.05, 0.44), 32, 0.075, 12, false);
  const conduitCollar = createConduitCollarGeometry();

  const unitPlane = new THREE.PlaneGeometry(1, 1);
  const unitSphereLow = new THREE.SphereGeometry(1, 10, 8);
  const unitOctahedron = new THREE.OctahedronGeometry(1, 0);
  const weaverGem = new THREE.OctahedronGeometry(0.36, 0);
  const ventRingGeos = [0, 1, 2].map(
    (idx) => new THREE.RingGeometry(0.62 + idx * 0.08, 1.08 + idx * 0.10, 48)
  );
  const cenoteWaterCircle = new THREE.CircleGeometry(1.50, 48);
  const beaconInnerCyl = new THREE.CylinderGeometry(0.012, 0.032, 7.8, 16, 1, true);
  const beaconOuterCyl = new THREE.CylinderGeometry(0.048, 0.115, 7.8, 16, 1, true);
  const crownTorus = new THREE.TorusGeometry(0.88, 0.045, 12, 40);

  cachedOrganismGeos = {
    rockCluster,
    crystals,
    volcanicCone,
    coralFrond,
    coralPedestal,
    terracedCenote,
    craterCollar,
    lotusStems,
    lotusPetal,
    coralTree,
    helixA,
    helixB,
    conduitCollar,
    unitPlane,
    unitSphereLow,
    unitOctahedron,
    weaverGem,
    ventRingGeos,
    cenoteWaterCircle,
    beaconInnerCyl,
    beaconOuterCyl,
    crownTorus,
  };
  return cachedOrganismGeos;
}
