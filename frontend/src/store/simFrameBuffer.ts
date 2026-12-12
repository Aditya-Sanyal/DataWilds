import * as THREE from 'three';
import type {
  FaunaAnchorDto,
  KeyframeMessage,
  NudgeDto,
  OrganismDto,
  TendrilDto,
  TickDeltaMessage,
} from '../api/types';

export const GRID_SIZE = 64;
export const WORLD_SPAN = 40.0;
export const HEIGHT_SCALE = 6.5;
const BINARY_MAGIC = 0x4457;
const BINARY_VERSION = 1;
const EXPECTED_BINARY_BYTES = 8 + GRID_SIZE * GRID_SIZE * 4;

/**
 * Non-React mutable frame cache driving 60 FPS Three.js useFrame loops
 * without triggering React reconciliation on every logical tick.
 */
class SimFrameBuffer {
  runId = '';
  tickId = 0;
  gridSize = GRID_SIZE;
  worldSpan = WORLD_SPAN;

  terrainHeight = new Float32Array(GRID_SIZE * GRID_SIZE);
  fieldRgba = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
  fieldTexture: THREE.DataTexture;
  fieldTextureDirty = false;

  organisms = new Map<string, OrganismDto>();
  tendrils = new Map<string, TendrilDto>();
  nudges: NudgeDto[] = [];
  faunaAnchors: FaunaAnchorDto[] = [];

  hoverWorldPos = new THREE.Vector3(0, 0, 0);
  hoverActive = false;
  isOrbitDragging = false;
  onOrbitEnd: (() => void) | null = null;
  storageBasins: Array<[number, number]> = [];

  // Progressive 3-chapter campaign counters derived live from WebSocket frames
  campaignProgress = {
    stage1Streak: 0,
    stage2Streak: 0,
    stage3Streak: 0,
    healthyCanopies: 0,
    weaverActive: false,
    healthyCrowns: 0,
    survivedShock: false,
    everSawActiveShock: false,
  };

  // Lineage, keystone, and disturbance state updated outside React
  lineageOrgIds = new Set<string>();
  lineageEdgeIds = new Set<string>();
  rootCauseOrgId: string | null = null;
  keystoneId: string | null = null;
  keystoneOrgIds = new Set<string>();
  keystoneEdgeIds = new Set<string>();
  focusWorldPos = new THREE.Vector3(0, 0, 0);
  focusActive = false;
  disturbancePhase: 'calm' | 'precursor' | 'active' = 'calm';
  disturbanceEvent = '';
  disturbanceIntensity = 0;
  brownoutZone: [number, number, number] | null = null;

  constructor() {
    this.fieldTexture = new THREE.DataTexture(
      this.fieldRgba,
      GRID_SIZE,
      GRID_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.fieldTexture.flipY = false;
    this.fieldTexture.magFilter = THREE.LinearFilter;
    this.fieldTexture.minFilter = THREE.LinearFilter;
    this.fieldTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.fieldTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.fieldTexture.needsUpdate = true;
  }

  sampleHeight(x: number, z: number): number {
    const half = this.worldSpan * 0.5;
    const fx = Math.max(0, Math.min(this.gridSize - 1, ((x + half) / this.worldSpan) * (this.gridSize - 1)));
    const fz = Math.max(0, Math.min(this.gridSize - 1, ((z + half) / this.worldSpan) * (this.gridSize - 1)));
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(x0 + 1, this.gridSize - 1);
    const z1 = Math.min(z0 + 1, this.gridSize - 1);
    const tx = fx - x0;
    const tz = fz - z0;
    const g = this.gridSize;
    const h00 = this.terrainHeight[z0 * g + x0];
    const h10 = this.terrainHeight[z0 * g + x1];
    const h01 = this.terrainHeight[z1 * g + x0];
    const h11 = this.terrainHeight[z1 * g + x1];
    const h = (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
    return h * HEIGHT_SCALE;
  }

  /**
   * Sculpted volcanic reef island terrain with stepped plateau terraces and carved cenote basins.
   */
  sampleDisplayHeight(x: number, z: number): number {
    const raw = this.sampleHeight(x, z);
    let h = raw * 1.10 + Math.sin(raw * 2.2) * 0.08;
    const rad = Math.hypot(x, z);
    if (rad > 14.2) {
      const t = Math.min(1.0, (rad - 14.2) / 5.4);
      h -= t * t * 4.8;
    }
    const basins = this.storageBasins;
    for (let i = 0; i < basins.length; i++) {
      const bx = basins[i][0];
      const bz = basins[i][1];
      const d2 = (x - bx) * (x - bx) + (z - bz) * (z - bz);
      if (d2 < 6.8) {
        h -= 0.72 * Math.exp(-d2 * 0.42);
      }
    }
    return h;
  }

  /**
   * Raw un-carved basalt surface height (used at cenote rim positioning so outer collar seats cleanly).
   */
  sampleBasaltBaseHeight(x: number, z: number): number {
    const raw = this.sampleHeight(x, z);
    let h = raw * 1.10 + Math.sin(raw * 2.2) * 0.08;
    const rad = Math.hypot(x, z);
    if (rad > 14.2) {
      const t = Math.min(1.0, (rad - 14.2) / 5.4);
      h -= t * t * 4.8;
    }
    return h;
  }

  setLineageHighlight(
    orgIds: string[],
    edgeIds: string[],
    rootCauseId: string | null,
    focusOrgId: string | null
  ): void {
    this.lineageOrgIds.clear();
    for (const id of orgIds) this.lineageOrgIds.add(id);
    this.lineageEdgeIds.clear();
    for (const id of edgeIds) this.lineageEdgeIds.add(id);
    this.rootCauseOrgId = rootCauseId;

    const targetId = rootCauseId ?? focusOrgId;
    const focusOrg = targetId ? this.organisms.get(targetId) : undefined;
    if (focusOrg) {
      this.focusWorldPos.set(
        focusOrg.x,
        this.sampleBasaltBaseHeight(focusOrg.x, focusOrg.z),
        focusOrg.z
      );
      this.focusActive = true;
    } else if (!this.keystoneId) {
      this.focusActive = false;
    }
  }

  setKeystoneHighlight(
    keystoneId: string | null,
    orgIds: string[],
    edgeIds: string[]
  ): void {
    this.keystoneId = keystoneId;
    this.keystoneOrgIds.clear();
    for (const id of orgIds) this.keystoneOrgIds.add(id);
    this.keystoneEdgeIds.clear();
    for (const id of edgeIds) this.keystoneEdgeIds.add(id);

    const kOrg = keystoneId ? this.organisms.get(keystoneId) : undefined;
    if (kOrg) {
      this.focusWorldPos.set(
        kOrg.x,
        this.sampleBasaltBaseHeight(kOrg.x, kOrg.z),
        kOrg.z
      );
      this.focusActive = true;
    } else if (!this.rootCauseOrgId) {
      this.focusActive = false;
    }
  }

  private refreshOrganismProgress(): void {
    let healthyCanopies = 0;
    let weaverActive = false;
    let healthyCrowns = 0;
    const nextBasins: Array<[number, number]> = [];
    for (const org of this.organisms.values()) {
      if (org.species_id === 'tidal_basin' || org.species_id === 'archive_trench') {
        nextBasins.push([org.x, org.z]);
      }
      if (org.role === 'consumer' && org.health >= 0.70) {
        healthyCanopies++;
      }
      if (org.species_id === 'symbiotic_weaver' && org.health >= 0.60 && org.efficiency >= 0.45) {
        weaverActive = true;
      }
      if (org.species_id === 'harmonic_crown' && org.health >= 0.75) {
        healthyCrowns++;
      }
    }
    this.storageBasins = nextBasins;
    this.campaignProgress.healthyCanopies = healthyCanopies;
    this.campaignProgress.weaverActive = weaverActive;
    this.campaignProgress.healthyCrowns = healthyCrowns;
  }

  applyKeyframe(kf: KeyframeMessage): void {
    this.runId = kf.run_id;
    this.tickId = kf.tick_id;
    this.gridSize = kf.grid_size;
    this.worldSpan = kf.world_span;
    this.disturbancePhase = kf.summary.disturbance_phase ?? 'calm';
    this.disturbanceEvent = kf.summary.disturbance_event ?? '';
    this.disturbanceIntensity = kf.summary.disturbance_intensity ?? 0;
    this.brownoutZone = kf.summary.brownout_zone ?? null;

    if (kf.tick_id <= 1) {
      this.campaignProgress.stage1Streak = 0;
      this.campaignProgress.stage2Streak = 0;
      this.campaignProgress.stage3Streak = 0;
      this.campaignProgress.survivedShock = false;
      this.campaignProgress.everSawActiveShock = false;
    }

    const len = Math.min(this.terrainHeight.length, kf.terrain_height.length);
    for (let i = 0; i < len; i++) {
      this.terrainHeight[i] = kf.terrain_height[i];
    }

    this.organisms.clear();
    for (const org of kf.organisms) {
      this.organisms.set(org.organism_id, org);
    }

    this.tendrils.clear();
    for (const t of kf.tendrils) {
      this.tendrils.set(t.edge_id, t);
    }

    this.nudges = kf.nudges;
    this.faunaAnchors = kf.fauna_anchors;
    this.refreshOrganismProgress();
    const cp = this.campaignProgress;
    if (kf.summary.stage1_streak !== undefined) cp.stage1Streak = kf.summary.stage1_streak;
    if (kf.summary.stage2_streak !== undefined) cp.stage2Streak = kf.summary.stage2_streak;
    if (kf.summary.stage3_streak !== undefined) cp.stage3Streak = kf.summary.stage3_streak;
    if (kf.summary.healthy_canopies !== undefined) cp.healthyCanopies = kf.summary.healthy_canopies;
    if (kf.summary.healthy_crowns !== undefined) cp.healthyCrowns = kf.summary.healthy_crowns;
    if (kf.summary.weaver_active !== undefined) cp.weaverActive = kf.summary.weaver_active;
  }

  applyTickDelta(delta: TickDeltaMessage): {
    orgTopologyChanged: boolean;
    basinTopologyChanged: boolean;
    tendrilTopologyChanged: boolean;
  } {
    this.tickId = delta.tick_id;

    let orgTopologyChanged = delta.organisms_removed.length > 0;
    let basinTopologyChanged = false;
    for (const id of delta.organisms_removed) {
      const removed = this.organisms.get(id);
      if (removed && (removed.species_id === 'tidal_basin' || removed.species_id === 'archive_trench')) {
        basinTopologyChanged = true;
      }
      this.organisms.delete(id);
    }
    for (const org of delta.organisms_upsert) {
      if (!this.organisms.has(org.organism_id)) {
        orgTopologyChanged = true;
        if (org.species_id === 'tidal_basin' || org.species_id === 'archive_trench') {
          basinTopologyChanged = true;
        }
      }
      this.organisms.set(org.organism_id, org);
    }

    let tendrilTopologyChanged = delta.tendrils_removed.length > 0;
    for (const id of delta.tendrils_removed) {
      this.tendrils.delete(id);
    }
    for (const t of delta.tendrils_upsert) {
      if (!this.tendrils.has(t.edge_id)) {
        tendrilTopologyChanged = true;
      }
      this.tendrils.set(t.edge_id, t);
    }

    this.nudges = delta.nudges;
    this.faunaAnchors = delta.fauna_anchors;
    this.disturbancePhase = delta.summary.disturbance_phase ?? 'calm';
    this.disturbanceEvent = delta.summary.disturbance_event ?? '';
    this.disturbanceIntensity = delta.summary.disturbance_intensity ?? 0;
    this.brownoutZone = delta.summary.brownout_zone ?? null;

    this.refreshOrganismProgress();
    const cp = this.campaignProgress;
    const {
      maturity_stage,
      mean_toxicity,
      apex_vitality,
      stage1_streak,
      stage2_streak,
      stage3_streak,
      healthy_canopies,
      healthy_crowns,
      weaver_active,
    } = delta.summary;

    if (healthy_canopies !== undefined) cp.healthyCanopies = healthy_canopies;
    if (healthy_crowns !== undefined) cp.healthyCrowns = healthy_crowns;
    if (weaver_active !== undefined) cp.weaverActive = weaver_active;

    if (stage1_streak !== undefined && stage2_streak !== undefined && stage3_streak !== undefined) {
      cp.stage1Streak = stage1_streak;
      cp.stage2Streak = stage2_streak;
      cp.stage3Streak = stage3_streak;
    } else if (maturity_stage === 0) {
      if (cp.healthyCanopies >= 2 && mean_toxicity < 0.15) {
        cp.stage1Streak = Math.min(20, cp.stage1Streak + 1);
      } else {
        cp.stage1Streak = Math.max(0, cp.stage1Streak - 1);
      }
    } else if (maturity_stage === 1) {
      cp.stage1Streak = 20;
      if (cp.weaverActive && cp.healthyCanopies >= 2 && mean_toxicity < 0.18) {
        cp.stage2Streak = Math.min(20, cp.stage2Streak + 1);
      } else {
        cp.stage2Streak = Math.max(0, cp.stage2Streak - 1);
      }
    } else if (maturity_stage >= 2) {
      cp.stage1Streak = 20;
      cp.stage2Streak = 20;
      if (cp.healthyCrowns >= 1 && apex_vitality >= 0.75 && mean_toxicity < 0.15) {
        cp.stage3Streak = Math.min(20, cp.stage3Streak + 1);
      } else {
        cp.stage3Streak = Math.max(0, cp.stage3Streak - 1);
      }
    }

    if (this.disturbancePhase === 'active') {
      cp.everSawActiveShock = true;
    } else if (cp.everSawActiveShock && this.disturbancePhase === 'calm' && apex_vitality >= 0.55) {
      cp.survivedShock = true;
    }

    return { orgTopologyChanged, basinTopologyChanged, tendrilTopologyChanged };
  }

  applyBinaryGrid(buf: ArrayBuffer): boolean {
    if (buf.byteLength !== EXPECTED_BINARY_BYTES) {
      return false;
    }
    const view = new DataView(buf);
    const magic = view.getUint16(0, true);
    const version = view.getUint8(2);
    if (magic !== BINARY_MAGIC || version !== BINARY_VERSION) {
      return false;
    }
    const payload = new Uint8Array(buf, 8);
    this.fieldRgba.set(payload);
    this.fieldTextureDirty = true;
    return true;
  }
}

export const simFrameBuffer = new SimFrameBuffer();
