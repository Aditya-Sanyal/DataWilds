import * as THREE from 'three';

export interface PBRTextureSet {
  basaltMap: THREE.Texture;
  basaltNormal: THREE.CanvasTexture;
  mossMap: THREE.Texture;
  mossNormal: THREE.CanvasTexture;
  coralMap: THREE.Texture;
  coralNormal: THREE.CanvasTexture;
  magmaMap: THREE.Texture;
  magmaNormal: THREE.CanvasTexture;
  magmaEmissive: THREE.CanvasTexture;
  lotusPetalMap: THREE.CanvasTexture;
  lotusPetalAlpha: THREE.CanvasTexture;
  kelpLeafMap: THREE.CanvasTexture;
  kelpLeafAlpha: THREE.CanvasTexture;
  causticMap: THREE.CanvasTexture;
}

const NORMAL_SIZE = 512;

function createFlatNormalTexture(wrap: THREE.Wrapping): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, 4, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.anisotropy = 4;
  return tex;
}

function createSolidBlackTexture(wrap: THREE.Wrapping): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgb(0,0,0)';
    ctx.fillRect(0, 0, 4, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  return tex;
}

function populateSobelNormalFromImage(
  img: HTMLImageElement,
  normalTex: THREE.CanvasTexture,
  strength: number,
  emissiveTex?: THREE.CanvasTexture
): void {
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = NORMAL_SIZE;
  srcCanvas.height = NORMAL_SIZE;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return;

  srcCtx.drawImage(img, 0, 0, NORMAL_SIZE, NORMAL_SIZE);
  const srcData = srcCtx.getImageData(0, 0, NORMAL_SIZE, NORMAL_SIZE).data;

  const lum = new Float32Array(NORMAL_SIZE * NORMAL_SIZE);
  for (let i = 0; i < lum.length; i++) {
    const o = i * 4;
    lum[i] = (0.299 * srcData[o] + 0.587 * srcData[o + 1] + 0.114 * srcData[o + 2]) / 255;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = NORMAL_SIZE;
  outCanvas.height = NORMAL_SIZE;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return;

  const outImg = outCtx.createImageData(NORMAL_SIZE, NORMAL_SIZE);
  const outData = outImg.data;
  const mask = NORMAL_SIZE - 1;

  for (let y = 0; y < NORMAL_SIZE; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    for (let x = 0; x < NORMAL_SIZE; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const tl = lum[ym * NORMAL_SIZE + xm];
      const t = lum[ym * NORMAL_SIZE + x];
      const tr = lum[ym * NORMAL_SIZE + xp];
      const l = lum[y * NORMAL_SIZE + xm];
      const r = lum[y * NORMAL_SIZE + xp];
      const bl = lum[yp * NORMAL_SIZE + xm];
      const b = lum[yp * NORMAL_SIZE + x];
      const br = lum[yp * NORMAL_SIZE + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      const nx = -dx;
      const ny = dy;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);

      const idx = (y * NORMAL_SIZE + x) * 4;
      outData[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      outData[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      outData[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      outData[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  normalTex.image = outCanvas;
  normalTex.needsUpdate = true;

  if (emissiveTex) {
    const emCanvas = document.createElement('canvas');
    emCanvas.width = NORMAL_SIZE;
    emCanvas.height = NORMAL_SIZE;
    const emCtx = emCanvas.getContext('2d');
    if (emCtx) {
      const emImg = emCtx.createImageData(NORMAL_SIZE, NORMAL_SIZE);
      const emData = emImg.data;
      for (let i = 0; i < srcData.length; i += 4) {
        const r = srcData[i];
        const g = srcData[i + 1];
        const b = srcData[i + 2];
        const heat = Math.max(0, Math.min(1, (r - 125) / 110)) * Math.max(0, Math.min(1, (r - b - 35) / 90));
        emData[i] = Math.round(r * heat);
        emData[i + 1] = Math.round(g * heat * 0.92);
        emData[i + 2] = Math.round(b * heat * 0.65);
        emData[i + 3] = 255;
      }
      emCtx.putImageData(emImg, 0, 0);
      emissiveTex.image = emCanvas;
      emissiveTex.needsUpdate = true;
    }
  }
}

function loadAlbedoWithSobel(
  url: string,
  wrap: THREE.Wrapping,
  normalTex: THREE.CanvasTexture,
  strength: number,
  emissiveTex?: THREE.CanvasTexture
): THREE.Texture {
  const tex = new THREE.TextureLoader().load(url, (loaded) => {
    const img = loaded.image as HTMLImageElement | undefined;
    if (img) {
      populateSobelNormalFromImage(img, normalTex, strength, emissiveTex);
    }
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function createLotusTextures(): {
  map: THREE.CanvasTexture;
  alpha: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = size;
  alphaCanvas.height = size;
  const aCtx = alphaCanvas.getContext('2d')!;

  // Base silk petal gradient (warm creamy heart -> luminous translucent margin)
  const bg = cCtx.createLinearGradient(0, size, 0, 0);
  bg.addColorStop(0.0, '#fff9db');
  bg.addColorStop(0.35, '#ffefc2');
  bg.addColorStop(0.82, '#dff8ff');
  bg.addColorStop(1.0, '#ffffff');
  cCtx.fillStyle = bg;
  cCtx.fillRect(0, 0, size, size);

  // Subtle longitudinal vascular veins
  cCtx.lineWidth = 2.0;
  for (let i = -5; i <= 5; i++) {
    const t = i / 5;
    cCtx.strokeStyle = i === 0 ? 'rgba(255,250,235,0.82)' : 'rgba(220,245,255,0.42)';
    cCtx.beginPath();
    cCtx.moveTo(size * 0.5 + t * 18, size);
    cCtx.bezierCurveTo(
      size * 0.5 + t * 52,
      size * 0.66,
      size * 0.5 + t * 62,
      size * 0.30,
      size * 0.5 + t * 10,
      6
    );
    cCtx.stroke();
  }

  // Smooth botanical alpha silhouette
  aCtx.fillStyle = '#000000';
  aCtx.fillRect(0, 0, size, size);
  const aGrad = aCtx.createRadialGradient(size * 0.5, size * 0.55, 8, size * 0.5, size * 0.55, size * 0.5);
  aGrad.addColorStop(0.0, '#ffffff');
  aGrad.addColorStop(0.68, '#d4d4d4');
  aGrad.addColorStop(1.0, '#787878');
  aCtx.fillStyle = aGrad;
  aCtx.beginPath();
  aCtx.moveTo(size * 0.5, 4);
  aCtx.bezierCurveTo(size * 0.94, size * 0.28, size * 0.88, size * 0.82, size * 0.54, size);
  aCtx.lineTo(size * 0.46, size);
  aCtx.bezierCurveTo(size * 0.12, size * 0.82, size * 0.06, size * 0.28, size * 0.5, 4);
  aCtx.closePath();
  aCtx.fill();

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const alpha = new THREE.CanvasTexture(alphaCanvas);
  alpha.colorSpace = THREE.NoColorSpace;
  alpha.anisotropy = 4;

  return { map, alpha };
}

function createKelpTextures(): {
  map: THREE.CanvasTexture;
  alpha: THREE.CanvasTexture;
} {
  const size = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = size;
  alphaCanvas.height = size;
  const aCtx = alphaCanvas.getContext('2d')!;

  cCtx.fillStyle = '#0b292c';
  cCtx.fillRect(0, 0, size, size);
  aCtx.fillStyle = '#000000';
  aCtx.fillRect(0, 0, size, size);

  const blades = [
    { baseX: 0.48, tipX: 0.16, tipY: 0.14, ctrl1X: 0.34, ctrl2X: 0.28, w: 22 },
    { baseX: 0.50, tipX: 0.52, tipY: 0.05, ctrl1X: 0.42, ctrl2X: 0.62, w: 25 },
    { baseX: 0.52, tipX: 0.86, tipY: 0.20, ctrl1X: 0.68, ctrl2X: 0.72, w: 20 },
  ];

  for (const b of blades) {
    const grad = cCtx.createLinearGradient(0, size, 0, size * b.tipY);
    grad.addColorStop(0.0, '#0c2a2c');
    grad.addColorStop(0.55, '#195f56');
    grad.addColorStop(0.88, '#2cb096');
    grad.addColorStop(1.0, '#62f2cf');

    const drawBladePath = (ctx: CanvasRenderingContext2D, halfW: number) => {
      const bx = b.baseX * size;
      const by = size;
      const tx = b.tipX * size;
      const ty = b.tipY * size;
      const c1x = b.ctrl1X * size;
      const c2x = b.ctrl2X * size;
      ctx.beginPath();
      ctx.moveTo(bx - halfW * 0.45, by);
      ctx.bezierCurveTo(c1x - halfW, size * 0.66, c2x - halfW * 0.7, size * 0.34, tx, ty);
      ctx.bezierCurveTo(c2x + halfW * 0.7, size * 0.34, c1x + halfW, size * 0.66, bx + halfW * 0.45, by);
      ctx.closePath();
    };

    cCtx.fillStyle = grad;
    drawBladePath(cCtx, b.w);
    cCtx.fill();

    // Subtle midrib spine
    cCtx.strokeStyle = 'rgba(130, 255, 225, 0.35)';
    cCtx.lineWidth = 1.6;
    cCtx.beginPath();
    cCtx.moveTo(b.baseX * size, size);
    cCtx.bezierCurveTo(b.ctrl1X * size, size * 0.66, b.ctrl2X * size, size * 0.34, b.tipX * size, b.tipY * size + 6);
    cCtx.stroke();

    aCtx.filter = 'blur(1.5px)';
    aCtx.fillStyle = '#ffffff';
    drawBladePath(aCtx, b.w);
    aCtx.fill();
    aCtx.filter = 'none';
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const alpha = new THREE.CanvasTexture(alphaCanvas);
  alpha.colorSpace = THREE.NoColorSpace;
  alpha.anisotropy = 4;

  return { map, alpha };
}

function createTileableCausticTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // 26 deterministic toroidal Voronoi seeds for crisp seamless underwater caustic ribs
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 26; i++) {
    const sx = Math.sin(i * 12.9898 + 1.37) * 43758.5453;
    const sy = Math.sin(i * 78.233 + 9.41) * 43758.5453;
    pts.push([sx - Math.floor(sx), sy - Math.floor(sy)]);
  }

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      let d1 = 999;
      let d2 = 999;
      for (let i = 0; i < pts.length; i++) {
        let dx = Math.abs(u - pts[i][0]);
        let dy = Math.abs(v - pts[i][1]);
        if (dx > 0.5) dx = 1.0 - dx;
        if (dy > 0.5) dy = 1.0 - dy;
        const dist = Math.hypot(dx, dy);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
        } else if (dist < d2) {
          d2 = dist;
        }
      }
      const edge = d2 - d1;
      const web = Math.exp(-edge * 42.0);
      const val = Math.round(Math.min(255, Math.pow(web, 1.35) * 255));
      const idx = (py * size + px) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

let cachedSet: PBRTextureSet | null = null;

export function getPBRTextures(): PBRTextureSet {
  if (cachedSet) return cachedSet;

  const basaltNormal = createFlatNormalTexture(THREE.MirroredRepeatWrapping);
  const mossNormal = createFlatNormalTexture(THREE.MirroredRepeatWrapping);
  const coralNormal = createFlatNormalTexture(THREE.ClampToEdgeWrapping);
  const magmaNormal = createFlatNormalTexture(THREE.MirroredRepeatWrapping);
  const magmaEmissive = createSolidBlackTexture(THREE.MirroredRepeatWrapping);

  const basaltMap = loadAlbedoWithSobel('/textures/basalt_albedo.jpg', THREE.MirroredRepeatWrapping, basaltNormal, 2.8);
  const mossMap = loadAlbedoWithSobel('/textures/moss_albedo.jpg', THREE.MirroredRepeatWrapping, mossNormal, 2.0);
  const coralMap = loadAlbedoWithSobel('/textures/coral_albedo.jpg', THREE.ClampToEdgeWrapping, coralNormal, 2.9);
  const magmaMap = loadAlbedoWithSobel('/textures/magma_albedo.jpg', THREE.MirroredRepeatWrapping, magmaNormal, 2.7, magmaEmissive);

  const lotus = createLotusTextures();
  const kelp = createKelpTextures();
  const causticMap = createTileableCausticTexture();

  cachedSet = {
    basaltMap,
    basaltNormal,
    mossMap,
    mossNormal,
    coralMap,
    coralNormal,
    magmaMap,
    magmaNormal,
    magmaEmissive,
    lotusPetalMap: lotus.map,
    lotusPetalAlpha: lotus.alpha,
    kelpLeafMap: kelp.map,
    kelpLeafAlpha: kelp.alpha,
    causticMap,
  };
  return cachedSet;
}

/**
 * Lightweight procedural twilight underwater IBL room for realistic glossy wet basalt,
 * quartz crystal speculars, and clear-glass tendril reflections.
 */
export function createReefEnvironmentTarget(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(gl);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#091b34');

  const boxGeo = new THREE.PlaneGeometry(1, 1);
  const skyPanelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#42d9f5').multiplyScalar(2.4), side: THREE.DoubleSide });
  const warmPanelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffcb70').multiplyScalar(2.1), side: THREE.DoubleSide });
  const floorPanelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#0c4152').multiplyScalar(1.3), side: THREE.DoubleSide });

  const skyPanel = new THREE.Mesh(boxGeo, skyPanelMat);
  skyPanel.position.set(-8, 12, 6);
  skyPanel.scale.set(16, 16, 1);
  skyPanel.lookAt(0, 0, 0);
  envScene.add(skyPanel);

  const warmPanel = new THREE.Mesh(boxGeo, warmPanelMat);
  warmPanel.position.set(12, 7, -6);
  warmPanel.scale.set(14, 10, 1);
  warmPanel.lookAt(0, 0, 0);
  envScene.add(warmPanel);

  const floorPanel = new THREE.Mesh(boxGeo, floorPanelMat);
  floorPanel.position.set(0, -10, 0);
  floorPanel.rotation.x = -Math.PI / 2;
  floorPanel.scale.set(24, 24, 1);
  envScene.add(floorPanel);

  const rt = pmrem.fromScene(envScene, 0.04);

  boxGeo.dispose();
  skyPanelMat.dispose();
  warmPanelMat.dispose();
  floorPanelMat.dispose();
  pmrem.dispose();

  return rt;
}
