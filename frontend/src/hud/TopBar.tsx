import { useEffect, useRef, useState } from 'react';
import { forkRun, saveSnapshot, sendControl, sendIntervention } from '../api/client';
import type { RunSummary } from '../api/types';
import { useUIStore } from '../store/uiStore';

const SHOCKS: Array<{ id: string; label: string }> = [
  { id: '', label: 'Calm' },
  { id: 'silent_drift', label: 'Silent Drift' },
  { id: 'noise_storm', label: 'Noise Storm' },
  { id: 'geothermal_brownout', label: 'Brownout' },
  { id: 'burst_sync', label: 'Burst Sync' },
  { id: 'drift_mite_bloom', label: 'Mite Bloom' },
];

interface TopBarProps {
  onNewRun: (nextSeed: number, mode: 'progression' | 'sandbox') => Promise<void>;
  onSwitchRun: (run: RunSummary, keepParentPlaying?: boolean) => Promise<void>;
}

export function TopBar({ onNewRun, onSwitchRun }: TopBarProps) {
  const runId = useUIStore((s) => s.runId);
  const seed = useUIStore((s) => s.seed);
  const mode = useUIStore((s) => s.mode);
  const status = useUIStore((s) => s.status);
  const speed = useUIStore((s) => s.speed);
  const connected = useUIStore((s) => s.connected);
  const summary = useUIStore((s) => s.summary);
  const analyticsLabOpen = useUIStore((s) => s.analyticsLabOpen);
  const setAnalyticsLabOpen = useUIStore((s) => s.setAnalyticsLabOpen);
  const setPlayback = useUIStore((s) => s.setPlayback);
  const setToast = useUIStore((s) => s.setToast);
  const toggleHudHidden = useUIStore((s) => s.toggleHudHidden);
  const setAppPhase = useUIStore((s) => s.setAppPhase);
  const tutorialActive = useUIStore((s) => s.tutorialActive);
  const tutorialStep = useUIStore((s) => s.tutorialStep);
  const startTutorial = useUIStore((s) => s.startTutorial);

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPerf, setMenuPerf] = useState(() => window.__datawildsPerf);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    setMenuPerf(window.__datawildsPerf);
    const timer = window.setInterval(() => {
      setMenuPerf(window.__datawildsPerf);
    }, 450);
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('mousedown', handleOutside);
    };
  }, [menuOpen]);

  const handleControl = async (
    command: 'play' | 'pause' | 'step' | 'set_speed',
    nextSpeed?: 1 | 2 | 5
  ) => {
    if (!runId) return;
    try {
      const res = await sendControl(runId, command, nextSpeed);
      setPlayback(res.status, res.speed);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Control command failed');
    }
  };

  const handleSnapshot = async () => {
    if (!runId) return;
    try {
      const snap = await saveSnapshot(runId);
      setToast(`Saved snapshot @ Tick ${snap.tick}`);
      setMenuOpen(false);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Snapshot failed');
    }
  };

  const handleFork = async () => {
    if (!runId) return;
    try {
      const res = await forkRun(runId, `Branch B @ t${summary.tick}`);
      await onSwitchRun(res.run, true);
      setToast(`Forked Parallel Branch @ Tick ${res.run.fork_tick ?? summary.tick}`);
      setMenuOpen(false);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Fork failed');
    }
  };

  const handleInjectShock = async (shock: string, label: string) => {
    if (!runId) return;
    try {
      await sendIntervention(runId, { action_type: 'inject_shock', params: { shock } });
      setToast(shock ? `Injected ${label} disturbance` : 'Cleared reef disturbance');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Shock injection failed');
    }
  };

  const vitPct = Math.round(summary.apex_vitality * 100);
  const toxPct = Math.round(summary.mean_toxicity * 100);
  const chapterNum = Math.min(3, summary.maturity_stage + 1);

  return (
    <header className="pointer-events-auto relative z-40 flex items-center justify-between gap-3 px-4 py-2 rounded-2xl border border-cyan-400/20 bg-slate-950/70 backdrop-blur-md shadow-2xl">
      {/* Left: Brand Emblem + 3 Core Player Meters + Compact Stage Badge */}
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => setAppPhase('intro')}
          title="Return to Main Menu"
          className="flex items-center gap-2 hover:opacity-85 transition-opacity"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_10px_#22d3ee]" />
          <span className="text-sm font-semibold tracking-wider text-cyan-100">DATA WILDS</span>
        </button>

        <div className="flex items-center gap-3.5 text-xs font-mono tabular-nums">
          <div className="flex items-center gap-1.5" title="Health of your Canopy Blooms & Crowns">
            <span className="text-slate-400 font-sans">Vitality</span>
            <span className={vitPct >= 65 ? 'text-amber-300 font-semibold' : 'text-rose-300 font-semibold'}>
              {vitPct}%
            </span>
          </div>
          <div className="flex items-center gap-1.5" title="Energy currency used to plant new organisms">
            <span className="text-slate-400 font-sans">Biomass</span>
            <span className="text-emerald-300 font-semibold">{Math.floor(summary.total_biomass)}</span>
          </div>
          <div className="flex items-center gap-1.5" title="Harmful waste runoff in seabed soil">
            <span className="text-slate-400 font-sans">Toxicity</span>
            <span
              className={
                summary.mean_toxicity >= 0.15
                  ? 'text-lime-300 font-semibold'
                  : summary.mean_toxicity >= 0.05
                    ? 'text-amber-200 font-semibold'
                    : 'text-slate-400'
              }
            >
              {toxPct}%
            </span>
          </div>
        </div>

        <span
          className={`hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
            mode === 'sandbox'
              ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
              : 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
          }`}
        >
          {mode === 'sandbox' ? 'Sandbox' : `Chapter ${chapterNum}/3`}
        </span>
      </div>

      {/* Right: Playback Controls, Analytics, Guide & Clean Settings Menu */}
      <div className="flex items-center gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => handleControl(status === 'active' ? 'pause' : 'play')}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors border ${
            status === 'active'
              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              : 'border-cyan-400/40 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30'
          }`}
        >
          {status === 'active' ? 'Pause' : 'Play'}
        </button>

        <div
          className={`flex items-center rounded-lg border border-slate-700 bg-slate-900/80 p-0.5 ${
            tutorialActive && tutorialStep === 1 ? 'ring-2 ring-amber-400/85 animate-pulse' : ''
          }`}
        >
          {([1, 2, 5] as const).map((spd) => (
            <button
              key={spd}
              type="button"
              title={`Speed ${spd}×`}
              onClick={() => handleControl('set_speed', spd)}
              className={`px-2 py-1 rounded-md font-mono transition-colors ${
                speed === spd
                  ? 'bg-cyan-500/25 text-cyan-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {spd}×
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setAnalyticsLabOpen(!analyticsLabOpen)}
          title="Open Drift Radar, Lineage & A/B Fork Comparison"
          className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
            analyticsLabOpen
              ? 'border-amber-400 bg-amber-500/25 text-amber-100'
              : 'border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
          } ${tutorialActive && tutorialStep === 4 ? 'ring-2 ring-amber-400/85 animate-pulse' : ''}`}
        >
          Analytics
        </button>

        <button
          type="button"
          onClick={startTutorial}
          title="Interactive Guide"
          className="px-2.5 py-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 transition-colors font-medium"
        >
          ? Guide
        </button>

        {/* Secondary / Technical Controls Popover */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Game Menu"
            className={`px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900/90 text-slate-200 hover:border-cyan-400/50 transition-colors flex items-center gap-1 ${
              tutorialActive && tutorialStep === 5 && !menuOpen ? 'ring-2 ring-amber-400/85 animate-pulse' : ''
            }`}
          >
            <span>⚙ Menu</span>
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full mt-2 w-72 rounded-2xl border border-cyan-400/35 bg-[#060f20] shadow-[0_24px_60px_rgba(2,6,23,0.98)] p-3 space-y-3 z-50 text-xs">
              {/* System Telemetry Summary */}
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                  <span>Seed #{seed} · t{summary.tick}</span>
                </div>
                {menuPerf && (
                  <span className={menuPerf.fps >= 50 ? 'text-cyan-300' : 'text-amber-300'}>
                    {menuPerf.fps} FPS
                  </span>
                )}
              </div>

              {/* Game Mode Toggle */}
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400 font-medium">Game Mode</div>
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-700 bg-slate-900 p-0.5">
                  {(['progression', 'sandbox'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        onNewRun(seed, m);
                        setMenuOpen(false);
                      }}
                      className={`py-1 rounded-md capitalize transition-colors ${
                        mode === m
                          ? 'bg-cyan-500/25 text-cyan-200 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {/* Timeline & Simulation Tools */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-400 font-medium">Timeline & Reef</div>
                <button
                  type="button"
                  onClick={handleFork}
                  className={`w-full px-2.5 py-1.5 rounded-lg border border-violet-400/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 text-left font-medium transition-colors ${
                    tutorialActive && tutorialStep === 5 ? 'ring-2 ring-amber-400/85 animate-pulse' : ''
                  }`}
                >
                  Fork Parallel Branch (A/B Test)
                </button>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={handleSnapshot}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-400/40 transition-colors"
                  >
                    Save Snapshot
                  </button>
                  <button
                    type="button"
                    onClick={() => handleControl('step')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400/40 transition-colors"
                  >
                    +1 Step Tick
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onNewRun(seed + 1, mode);
                      setMenuOpen(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400/40 transition-colors"
                  >
                    New Seed
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleHudHidden();
                      setMenuOpen(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-400/40 transition-colors"
                  >
                    Hide HUD (H)
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAppPhase('intro');
                    setMenuOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-slate-900/70 text-slate-300 hover:text-white hover:border-slate-500 transition-colors"
                >
                  Return to Start Screen
                </button>
              </div>

              {/* Sandbox Disturbance Injector */}
              {mode === 'sandbox' && (
                <div className="space-y-1.5 border-t border-slate-800 pt-2">
                  <div className="text-[11px] text-rose-300 font-medium">Sandbox Shock Injector</div>
                  <div className="grid grid-cols-2 gap-1">
                    {SHOCKS.map((sh) => {
                      const active = summary.active_shock === sh.id;
                      return (
                        <button
                          key={sh.label}
                          type="button"
                          onClick={() => handleInjectShock(sh.id, sh.label)}
                          className={`px-2 py-1 rounded-md text-[11px] border transition-colors ${
                            active
                              ? sh.id
                                ? 'border-rose-400/60 bg-rose-500/25 text-rose-100'
                                : 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                              : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {sh.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
