import { useCallback, useEffect, useRef } from 'react';
import {
  createRun,
  fetchRuns,
  fetchSpecies,
  ReefSocketClient,
  sendControl,
} from './api/client';
import type { RunSummary } from './api/types';
import { AnalyticsLabModal } from './hud/AnalyticsLabModal';
import { ObjectiveTracker, VictoryModal } from './hud/ObjectiveTracker';
import { OrganismInspector } from './hud/OrganismInspector';
import { StartScreen } from './hud/StartScreen';
import { ToolDock } from './hud/ToolDock';
import { TopBar } from './hud/TopBar';
import { TutorialOverlay } from './hud/TutorialOverlay';
import { ReefScene } from './scene/ReefScene';
import { useUIStore } from './store/uiStore';

export default function App() {
  const socketRef = useRef<ReefSocketClient | null>(null);
  const toastMessage = useUIStore((s) => s.toastMessage);
  const setToast = useUIStore((s) => s.setToast);
  const appPhase = useUIStore((s) => s.appPhase);
  const hudHidden = useUIStore((s) => s.hudHidden);
  const toggleHudHidden = useUIStore((s) => s.toggleHudHidden);

  const startRun = useCallback(async (seed: number, mode: 'progression' | 'sandbox') => {
    const store = useUIStore.getState();
    const prevRunId = store.runId;
    if (prevRunId) {
      sendControl(prevRunId, 'pause').catch(() => undefined);
    }
    store.selectOrganism(null);
    store.resetCampaign();

    if (!socketRef.current) {
      socketRef.current = new ReefSocketClient();
    }

    const run = await createRun({
      name: mode === 'sandbox' ? `Sandbox Reef #${seed}` : `Genesis Reef #${seed}`,
      seed,
      mode,
      infinite_biomass: mode === 'sandbox',
    });

    store.setRunMeta({
      runId: run.run_id,
      runName: run.name,
      mode: run.mode,
      seed: run.seed,
      parentRunId: run.parent_run_id,
      forkTick: run.fork_tick,
    });
    fetchRuns().then(store.setAvailableRuns).catch(() => undefined);

    await socketRef.current.connect(run.run_id);

    await sendControl(run.run_id, 'step');
    const playRes = await sendControl(run.run_id, 'play', 1);
    store.setPlayback(playRes.status, playRes.speed);
  }, []);

  const switchToRun = useCallback(async (run: RunSummary, keepParentPlaying = true) => {
    const store = useUIStore.getState();
    const prevRunId = store.runId;
    if (prevRunId && !keepParentPlaying) {
      sendControl(prevRunId, 'pause').catch(() => undefined);
    }
    store.selectOrganism(null);

    if (!socketRef.current) {
      socketRef.current = new ReefSocketClient();
    }

    store.setRunMeta({
      runId: run.run_id,
      runName: run.name,
      mode: run.mode,
      seed: run.seed,
      parentRunId: run.parent_run_id,
      forkTick: run.fork_tick,
    });
    fetchRuns().then(store.setAvailableRuns).catch(() => undefined);

    await socketRef.current.connect(run.run_id);
    const playRes = await sendControl(run.run_id, 'play', 1);
    store.setPlayback(playRes.status, playRes.speed);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const species = await fetchSpecies();
        if (!mounted) return;
        useUIStore.getState().setSpeciesList(species);
        await startRun(42, 'progression');
      } catch (err) {
        if (mounted) {
          useUIStore
            .getState()
            .setToast(err instanceof Error ? err.message : 'Failed to connect to backend');
        }
      }
    })();

    return () => {
      mounted = false;
      const activeId = useUIStore.getState().runId;
      if (activeId) {
        sendControl(activeId, 'pause').catch(() => undefined);
      }
      socketRef.current?.disconnect();
    };
  }, [startRun]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage, setToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useUIStore.getState().appPhase !== 'playing') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        toggleHudHidden();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleHudHidden]);

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#091529] select-none">
      {/* Full-Viewport 3D Bioluminescent Reef */}
      <ReefScene />

      {appPhase === 'intro' ? (
        <StartScreen onNewRun={startRun} />
      ) : !hudHidden ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3.5">
          <TopBar onNewRun={startRun} onSwitchRun={switchToRun} />

          <div className="flex-1 flex items-start justify-between gap-3 py-3 min-h-0">
            <div className="flex items-start gap-3">
              <AnalyticsLabModal onSwitchRun={switchToRun} />
              <TutorialOverlay />
            </div>
            <div className="ml-auto flex flex-col items-end gap-2.5 min-h-0 max-h-full overflow-y-auto">
              <ObjectiveTracker />
              <OrganismInspector />
            </div>
          </div>

          <div className="flex flex-col items-center gap-2">
            {toastMessage && (
              <div className="px-3 py-1.5 rounded-lg border border-cyan-400/35 bg-slate-950/75 text-xs text-cyan-100 shadow-lg backdrop-blur-md">
                {toastMessage}
              </div>
            )}
            <ToolDock />
          </div>

          <VictoryModal onNewRun={startRun} />
        </div>
      ) : (
        <button
          type="button"
          onClick={toggleHudHidden}
          className="absolute bottom-3.5 right-3.5 px-2.5 py-1.5 rounded-lg border border-cyan-400/25 bg-slate-950/60 backdrop-blur-md text-xs text-cyan-200 hover:bg-slate-900/80 transition-colors shadow-lg"
        >
          Show HUD (H)
        </button>
      )}
    </main>
  );
}
