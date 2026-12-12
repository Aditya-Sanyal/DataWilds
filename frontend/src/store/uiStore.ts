import { create } from 'zustand';
import type {
  ActiveTool,
  AlertDto,
  CentralityResponseDto,
  FieldOverlay,
  LineageResponseDto,
  ReefSummaryDto,
  RunSummary,
  SpeciesInfo,
} from '../api/types';
import { simFrameBuffer } from './simFrameBuffer';

interface UIState {
  runId: string | null;
  runName: string;
  mode: 'progression' | 'sandbox';
  seed: number;
  parentRunId: string | null;
  forkTick: number | null;
  availableRuns: RunSummary[];
  status: 'paused' | 'active';
  speed: 1 | 2 | 5;
  connected: boolean;

  speciesList: SpeciesInfo[];
  summary: ReefSummaryDto;
  activeTool: ActiveTool;
  seedSpeciesId: string;
  selectedOrganismId: string | null;
  selectedEdgeId: string | null;
  fieldOverlay: FieldOverlay;

  terrainVersion: number;
  orgTopologyVersion: number;
  basinTopologyVersion: number;
  tendrilTopologyVersion: number;
  hudTickVersion: number;

  toastMessage: string | null;
  alerts: AlertDto[];
  analyticsLabOpen: boolean;
  analyticsTab: 'drift' | 'lineage' | 'keystone' | 'compare';
  activeLineage: LineageResponseDto | null;
  centralityData: CentralityResponseDto | null;
  hudHidden: boolean;
  perfStats: { fps: number; avgMs: number; p95Ms: number } | null;
  appPhase: 'intro' | 'playing';
  hasPlayedOnce: boolean;
  tutorialActive: boolean;
  tutorialStep: number;
  tutorialBaselineOrgs: number;
  tutorialBaselineTick: number;
  victoryAchieved: boolean;
  victoryDismissed: boolean;

  setRunMeta: (meta: {
    runId: string;
    runName: string;
    mode: 'progression' | 'sandbox';
    seed: number;
    parentRunId?: string | null;
    forkTick?: number | null;
  }) => void;
  setAvailableRuns: (runs: RunSummary[]) => void;
  setPlayback: (status: 'paused' | 'active', speed: 1 | 2 | 5) => void;
  setConnected: (connected: boolean) => void;
  setSpeciesList: (species: SpeciesInfo[]) => void;
  setSummary: (summary: ReefSummaryDto) => void;
  setActiveTool: (tool: ActiveTool) => void;
  setSeedSpeciesId: (speciesId: string) => void;
  selectOrganism: (organismId: string | null) => void;
  selectEdge: (edgeId: string | null) => void;
  setFieldOverlay: (overlay: FieldOverlay) => void;
  bumpTerrainVersion: () => void;
  bumpOrgTopology: () => void;
  bumpTendrilTopology: () => void;
  bumpHudTick: () => void;
  setToast: (msg: string | null) => void;
  pushAlerts: (alerts: AlertDto[]) => void;
  setAnalyticsLabOpen: (open: boolean) => void;
  setAnalyticsTab: (tab: 'drift' | 'lineage' | 'keystone' | 'compare') => void;
  setActiveLineage: (lineage: LineageResponseDto | null) => void;
  setCentralityData: (data: CentralityResponseDto | null) => void;
  toggleHudHidden: () => void;
  setPerfStats: (stats: { fps: number; avgMs: number; p95Ms: number }) => void;
  setAppPhase: (phase: 'intro' | 'playing') => void;
  startTutorial: () => void;
  setTutorialStep: (step: number) => void;
  advanceTutorial: () => void;
  prevTutorial: () => void;
  skipTutorial: () => void;
  completeTutorial: () => void;
  setVictoryAchieved: (achieved: boolean) => void;
  dismissVictory: () => void;
  resetCampaign: () => void;
  applyTickSync: (opts: {
    summary: ReefSummaryDto;
    orgChanged?: boolean;
    basinChanged?: boolean;
    tendrilChanged?: boolean;
    terrainChanged?: boolean;
    alerts?: AlertDto[];
    toast?: string | null;
    victoryAchieved?: boolean;
  }) => void;
}

const DEFAULT_SUMMARY: ReefSummaryDto = {
  tick: 0,
  maturity_stage: 0,
  apex_vitality: 0.88,
  total_biomass: 60.0,
  mean_toxicity: 0.0,
  active_organisms: 0,
  active_tendrils: 0,
  active_shock: '',
};

export const useUIStore = create<UIState>((set) => ({
  runId: null,
  runName: 'Genesis Reef',
  mode: 'progression',
  seed: 42,
  parentRunId: null,
  forkTick: null,
  availableRuns: [],
  status: 'paused',
  speed: 1,
  connected: false,

  speciesList: [],
  summary: DEFAULT_SUMMARY,
  activeTool: 'inspect',
  seedSpeciesId: 'filter_coral',
  selectedOrganismId: null,
  selectedEdgeId: null,
  fieldOverlay: 'natural',

  terrainVersion: 0,
  orgTopologyVersion: 0,
  basinTopologyVersion: 0,
  tendrilTopologyVersion: 0,
  hudTickVersion: 0,

  toastMessage: null,
  alerts: [],
  analyticsLabOpen: false,
  analyticsTab: 'drift',
  activeLineage: null,
  centralityData: null,
  hudHidden: false,
  perfStats: null,
  appPhase: 'intro',
  hasPlayedOnce: false,
  tutorialActive: false,
  tutorialStep: 0,
  tutorialBaselineOrgs: 5,
  tutorialBaselineTick: 0,
  victoryAchieved: false,
  victoryDismissed: false,

  setRunMeta: (meta) =>
    set({
      ...meta,
      parentRunId: meta.parentRunId ?? null,
      forkTick: meta.forkTick ?? null,
    }),
  setAvailableRuns: (availableRuns) => set({ availableRuns }),
  setPlayback: (status, speed) => set({ status, speed }),
  setConnected: (connected) => set({ connected }),
  setSpeciesList: (speciesList) => set({ speciesList }),
  setSummary: (summary) => set({ summary }),
  setActiveTool: (activeTool) => set({ activeTool }),
  setSeedSpeciesId: (seedSpeciesId) => set({ seedSpeciesId }),
  selectOrganism: (selectedOrganismId) => {
    if (!selectedOrganismId) {
      simFrameBuffer.setLineageHighlight([], [], null, null);
      set({ selectedOrganismId: null, selectedEdgeId: null, activeLineage: null });
      return;
    }
    set({ selectedOrganismId, selectedEdgeId: null });
  },
  selectEdge: (selectedEdgeId) => set({ selectedEdgeId }),
  setFieldOverlay: (fieldOverlay) => set({ fieldOverlay }),
  bumpTerrainVersion: () => set((s) => ({ terrainVersion: s.terrainVersion + 1 })),
  bumpOrgTopology: () => set((s) => ({ orgTopologyVersion: s.orgTopologyVersion + 1 })),
  bumpTendrilTopology: () => set((s) => ({ tendrilTopologyVersion: s.tendrilTopologyVersion + 1 })),
  bumpHudTick: () => set((s) => ({ hudTickVersion: s.hudTickVersion + 1 })),
  setToast: (toastMessage) => set({ toastMessage }),
  pushAlerts: (alerts) =>
    set((s) => ({
      alerts: alerts.length > 0 ? [...alerts, ...s.alerts].slice(0, 6) : s.alerts,
    })),
  setAnalyticsLabOpen: (analyticsLabOpen) => set({ analyticsLabOpen }),
  setAnalyticsTab: (analyticsTab) => set({ analyticsTab }),
  setActiveLineage: (activeLineage) => set({ activeLineage }),
  setCentralityData: (centralityData) => set({ centralityData }),
  toggleHudHidden: () => set((s) => ({ hudHidden: !s.hudHidden })),
  setPerfStats: (perfStats) => set({ perfStats }),
  setAppPhase: (appPhase) =>
    set((s) => ({
      appPhase,
      hasPlayedOnce: s.hasPlayedOnce || appPhase === 'playing',
    })),
  startTutorial: () =>
    set((s) => ({
      appPhase: 'playing',
      hasPlayedOnce: true,
      hudHidden: false,
      tutorialActive: true,
      tutorialStep: 0,
      tutorialBaselineOrgs: s.summary.active_organisms || simFrameBuffer.organisms.size || 5,
      tutorialBaselineTick: s.summary.tick || 0,
    })),
  setTutorialStep: (tutorialStep) =>
    set((s) => ({
      tutorialStep: Math.max(0, Math.min(5, tutorialStep)),
      tutorialBaselineOrgs: s.summary.active_organisms || simFrameBuffer.organisms.size || 5,
      tutorialBaselineTick: s.summary.tick || 0,
    })),
  advanceTutorial: () =>
    set((s) => {
      if (s.tutorialStep >= 5) {
        return { tutorialActive: false, tutorialStep: 0 };
      }
      return {
        tutorialStep: s.tutorialStep + 1,
        tutorialBaselineOrgs: s.summary.active_organisms || simFrameBuffer.organisms.size || 5,
        tutorialBaselineTick: s.summary.tick || 0,
      };
    }),
  prevTutorial: () =>
    set((s) => ({
      tutorialStep: Math.max(0, s.tutorialStep - 1),
    })),
  skipTutorial: () => set({ tutorialActive: false }),
  completeTutorial: () => set({ tutorialActive: false, tutorialStep: 0 }),
  setVictoryAchieved: (victoryAchieved) => set({ victoryAchieved }),
  dismissVictory: () => set({ victoryDismissed: true }),
  resetCampaign: () =>
    set({
      victoryAchieved: false,
      victoryDismissed: false,
      seedSpeciesId: 'filter_coral',
      activeTool: 'inspect',
    }),
  applyTickSync: ({
    summary,
    orgChanged = false,
    basinChanged = false,
    tendrilChanged = false,
    terrainChanged = false,
    alerts,
    toast,
    victoryAchieved,
  }) =>
    set((s) => ({
      summary,
      hudTickVersion: s.hudTickVersion + 1,
      orgTopologyVersion: orgChanged ? s.orgTopologyVersion + 1 : s.orgTopologyVersion,
      basinTopologyVersion: basinChanged ? s.basinTopologyVersion + 1 : s.basinTopologyVersion,
      tendrilTopologyVersion: tendrilChanged ? s.tendrilTopologyVersion + 1 : s.tendrilTopologyVersion,
      terrainVersion: terrainChanged ? s.terrainVersion + 1 : s.terrainVersion,
      alerts: alerts && alerts.length > 0 ? [...alerts, ...s.alerts].slice(0, 6) : s.alerts,
      toastMessage: toast !== undefined ? toast : s.toastMessage,
      victoryAchieved: victoryAchieved !== undefined ? victoryAchieved : s.victoryAchieved,
    })),
}));
