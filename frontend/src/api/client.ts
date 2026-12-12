import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';
import type {
  CentralityResponseDto,
  CompareResponseDto,
  DriftRadarResponseDto,
  ForkResponseDto,
  KeyframeMessage,
  LineageResponseDto,
  OrganismTelemetryResponse,
  ReefSummaryDto,
  RunSummary,
  SpeciesInfo,
  TickDeltaMessage,
} from './types';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore parse fallback
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchSpecies(): Promise<SpeciesInfo[]> {
  const data = await jsonFetch<{ species: SpeciesInfo[] }>('/api/species');
  return data.species;
}

export async function createRun(params: {
  name?: string;
  mode?: 'progression' | 'sandbox';
  seed?: number;
  infinite_biomass?: boolean;
}): Promise<RunSummary> {
  return jsonFetch<RunSummary>('/api/runs', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name ?? 'Genesis Reef',
      mode: params.mode ?? 'progression',
      seed: params.seed ?? 42,
      infinite_biomass: params.infinite_biomass ?? false,
      bootstrap_starter_reef: true,
    }),
  });
}

export async function fetchKeyframe(runId: string): Promise<KeyframeMessage> {
  return jsonFetch<KeyframeMessage>(`/api/runs/${runId}/keyframe`);
}

export async function sendControl(
  runId: string,
  command: 'play' | 'pause' | 'step' | 'set_speed',
  speed?: 1 | 2 | 5
): Promise<{ status: 'active' | 'paused'; speed: 1 | 2 | 5; current_tick: number }> {
  return jsonFetch(`/api/runs/${runId}/control`, {
    method: 'POST',
    body: JSON.stringify({ command, speed }),
  });
}

export async function sendIntervention(
  runId: string,
  payload: {
    action_type: 'seed_organism' | 'uproot' | 'snip_tendril' | 'place_nudge' | 'inject_shock';
    species_id?: string;
    target_id?: string;
    x?: number;
    z?: number;
    params?: Record<string, unknown>;
  }
): Promise<{ queued_for_tick: number }> {
  return jsonFetch(`/api/runs/${runId}/interventions`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * When the simulation is paused, step one tick immediately so queued edits appear right away.
 */
export async function stepIfPaused(runId: string): Promise<void> {
  if (useUIStore.getState().status === 'paused') {
    await sendControl(runId, 'step');
  }
}

export async function saveSnapshot(runId: string): Promise<{ snapshot_id: string; tick: number }> {
  return jsonFetch(`/api/runs/${runId}/snapshots`, {
    method: 'POST',
    body: JSON.stringify({ kind: 'manual' }),
  });
}

export async function fetchOrganismTelemetry(
  runId: string,
  organismId: string,
  window = 80
): Promise<OrganismTelemetryResponse> {
  return jsonFetch<OrganismTelemetryResponse>(
    `/api/runs/${runId}/analytics/organism/${organismId}?window=${window}`
  );
}

export async function fetchOrganismLineage(
  runId: string,
  organismId: string
): Promise<LineageResponseDto> {
  return jsonFetch<LineageResponseDto>(
    `/api/runs/${runId}/analytics/lineage/${organismId}`
  );
}

export async function fetchDriftRadar(
  runId: string,
  threshold = 0.10
): Promise<DriftRadarResponseDto> {
  return jsonFetch<DriftRadarResponseDto>(
    `/api/runs/${runId}/analytics/drift?threshold=${threshold}`
  );
}

export async function fetchRuns(): Promise<RunSummary[]> {
  return jsonFetch<RunSummary[]>('/api/runs');
}

export async function forkRun(
  runId: string,
  name = 'Branch B: Intervention',
  snapshotId?: string
): Promise<ForkResponseDto> {
  return jsonFetch<ForkResponseDto>(`/api/runs/${runId}/fork`, {
    method: 'POST',
    body: JSON.stringify({ name, ...(snapshotId ? { snapshot_id: snapshotId } : {}) }),
  });
}

export async function fetchCentrality(runId: string): Promise<CentralityResponseDto> {
  return jsonFetch<CentralityResponseDto>(`/api/runs/${runId}/analytics/centrality`);
}

export async function fetchCompareRuns(
  baseRunId: string,
  forkRunId: string
): Promise<CompareResponseDto> {
  return jsonFetch<CompareResponseDto>(
    `/api/analytics/compare?base_run_id=${encodeURIComponent(baseRunId)}&fork_run_id=${encodeURIComponent(forkRunId)}`
  );
}

export class ReefSocketClient {
  private ws: WebSocket | null = null;
  private resyncing = false;
  private closedByUser = false;
  private lastHudPushMs = 0;
  private pendingSummary: ReefSummaryDto | null = null;

  flushPendingHud(): void {
    if (!this.pendingSummary) return;
    const summary = this.pendingSummary;
    this.pendingSummary = null;
    this.lastHudPushMs = performance.now();
    useUIStore.getState().applyTickSync({ summary });
  }

  connect(runId: string): Promise<void> {
    this.disconnect();
    this.closedByUser = false;
    this.pendingSummary = null;
    simFrameBuffer.onOrbitEnd = () => this.flushPendingHud();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/runs/${runId}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      ws.onopen = () => {
        useUIStore.getState().setConnected(true);
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket connection error'));
        }
      };

      ws.onclose = () => {
        useUIStore.getState().setConnected(false);
        if (!this.closedByUser && this.ws === ws) {
          this.ws = null;
        }
      };

      ws.onmessage = async (event) => {
        if (event.data instanceof ArrayBuffer) {
          simFrameBuffer.applyBinaryGrid(event.data);
          return;
        }
        if (typeof event.data !== 'string') return;
        const msg = JSON.parse(event.data) as KeyframeMessage | TickDeltaMessage | { type: string };

        const store = useUIStore.getState();
        if (msg.type === 'keyframe') {
          const kf = msg as KeyframeMessage;
          simFrameBuffer.applyKeyframe(kf);
          this.pendingSummary = null;
          this.lastHudPushMs = performance.now();
          store.applyTickSync({
            summary: kf.summary,
            terrainChanged: true,
            orgChanged: true,
            basinChanged: true,
            tendrilChanged: true,
          });
        } else if (msg.type === 'tick_delta') {
          const delta = msg as TickDeltaMessage;
          if (delta.prev_tick_id !== simFrameBuffer.tickId && !this.resyncing) {
            this.resyncing = true;
            try {
              const kf = await fetchKeyframe(runId);
              simFrameBuffer.applyKeyframe(kf);
              this.pendingSummary = null;
              this.lastHudPushMs = performance.now();
              store.applyTickSync({
                summary: kf.summary,
                terrainChanged: true,
                orgChanged: true,
                basinChanged: true,
                tendrilChanged: true,
              });
            } finally {
              this.resyncing = false;
            }
            return;
          }

          const { orgTopologyChanged, basinTopologyChanged, tendrilTopologyChanged } =
            simFrameBuffer.applyTickDelta(delta);
          const stage3Won =
            store.mode === 'progression' &&
            simFrameBuffer.campaignProgress.stage3Streak >= 20 &&
            !store.victoryAchieved;

          const hasCriticalEvent =
            orgTopologyChanged ||
            basinTopologyChanged ||
            tendrilTopologyChanged ||
            delta.alerts.length > 0 ||
            delta.milestones.length > 0 ||
            stage3Won;

          if (simFrameBuffer.isOrbitDragging && !hasCriticalEvent) {
            this.pendingSummary = delta.summary;
            return;
          }

          const now = performance.now();
          if (!hasCriticalEvent && now - this.lastHudPushMs < 320) {
            return;
          }

          let toast: string | undefined;
          if (delta.milestones.length > 0) {
            const ms = delta.milestones[0];
            if (ms.stage === 1) {
              toast = 'Chapter 1 Complete! Unlocked Batch Geyser, Symbiotic Weaver & Archive Trench';
            } else if (ms.stage === 2) {
              toast = 'Chapter 2 Complete! Unlocked Adaptive Polyp & Harmonic Lotus Crown';
            } else {
              toast = `Chapter ${ms.stage} Complete: ${ms.name}!`;
            }
          } else if (stage3Won) {
            toast = 'Abyssal Sanctuary Achieved!';
          }

          this.pendingSummary = null;
          this.lastHudPushMs = now;
          store.applyTickSync({
            summary: delta.summary,
            orgChanged: orgTopologyChanged,
            basinChanged: basinTopologyChanged,
            tendrilChanged: tendrilTopologyChanged,
            alerts: delta.alerts,
            toast,
            victoryAchieved: stage3Won ? true : undefined,
          });
        }
      };
    });
  }

  disconnect(): void {
    this.closedByUser = true;
    this.pendingSummary = null;
    simFrameBuffer.onOrbitEnd = null;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    useUIStore.getState().setConnected(false);
  }
}
