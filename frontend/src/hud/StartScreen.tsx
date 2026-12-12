import { useState } from 'react';
import { useUIStore } from '../store/uiStore';

interface StartScreenProps {
  onNewRun: (nextSeed: number, mode: 'progression' | 'sandbox') => Promise<void>;
}

const CAMPAIGN_STEPS: Array<{ title: string; badge: string; desc: string; accent: string }> = [
  {
    title: 'Grow Living Pipelines',
    badge: 'CHAPTER 1',
    desc: 'Plant Vents, Filter Corals, Tidal Pools, and Canopy Blooms to reach a Thriving Canopy.',
    accent: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200',
  },
  {
    title: 'Diagnose & Balance Flow',
    badge: 'CHAPTER 2',
    desc: 'Catch silent drift with 3D Keystone lenses, steer conduits, and unlock Symbiotic Weavers.',
    accent: 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200',
  },
  {
    title: 'Achieve Abyssal Sanctuary',
    badge: 'CHAPTER 3',
    desc: 'Crown a resilient Harmonic Lotus Sanctuary with clean vitality—or fork timelines to test futures.',
    accent: 'border-amber-400/30 bg-amber-500/10 text-amber-200',
  },
];

export function StartScreen({ onNewRun }: StartScreenProps) {
  const seed = useUIStore((s) => s.seed);
  const connected = useUIStore((s) => s.connected);
  const summary = useUIStore((s) => s.summary);
  const hasPlayedOnce = useUIStore((s) => s.hasPlayedOnce);
  const setAppPhase = useUIStore((s) => s.setAppPhase);
  const startTutorial = useUIStore((s) => s.startTutorial);
  const setToast = useUIStore((s) => s.setToast);

  const [busyMode, setBusyMode] = useState<'guided' | 'progression' | 'sandbox' | null>(null);

  const handleGuidedExpedition = async () => {
    setBusyMode('guided');
    try {
      await onNewRun(42, 'progression');
      startTutorial();
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to start guided expedition');
    } finally {
      setBusyMode(null);
    }
  };

  const handlePlayProgression = async () => {
    setBusyMode('progression');
    try {
      await onNewRun(42, 'progression');
      setAppPhase('playing');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to start campaign');
    } finally {
      setBusyMode(null);
    }
  };

  const handleFreeSandbox = async () => {
    setBusyMode('sandbox');
    try {
      await onNewRun(seed, 'sandbox');
      setAppPhase('playing');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Failed to launch sandbox');
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-start p-5 md:pl-10 bg-gradient-to-r from-[#040d1d]/80 via-[#061428]/32 to-transparent">
      <div className="w-full max-w-[432px] rounded-3xl border border-cyan-300/20 bg-slate-950/60 backdrop-blur-md shadow-[0_24px_90px_rgba(4,16,38,0.85)] p-6 text-slate-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-300 shadow-[0_0_16px_#5eead4]" />
            <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-cyan-300/90">
              Abyssal Data Ecology
            </span>
          </div>
          <span
            className={`text-[11px] font-mono px-2 py-0.5 rounded-full border ${
              connected
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
            }`}
          >
            {connected ? 'Live Reef Ready' : 'Awakening…'}
          </span>
        </div>

        <div className="space-y-2">
          <h1 className="text-4xl font-bold tracking-tight bg-gradient-to-r from-cyan-100 via-emerald-200 to-amber-200 bg-clip-text text-transparent">
            DATA WILDS
          </h1>
          <p className="text-xs md:text-sm text-slate-200/90 leading-relaxed">
            Cultivate a living bioluminescent reef where every organism is a data pipeline. Clean noisy streams, weather oceanic storms, and complete Chapters 1–3.
          </p>
        </div>

        <div className="space-y-2">
          {CAMPAIGN_STEPS.map((p) => (
            <div
              key={p.title}
              className="rounded-xl border border-slate-700/60 bg-slate-900/55 px-3 py-2 flex items-start gap-2.5"
            >
              <span className={`shrink-0 mt-0.5 text-[9px] font-mono px-1.5 py-0.5 rounded-full border ${p.accent}`}>
                {p.badge}
              </span>
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-100">{p.title}</div>
                <p className="text-[11px] text-slate-400 leading-snug">{p.desc}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={busyMode !== null}
            onClick={handleGuidedExpedition}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 shadow-[0_0_24px_rgba(45,212,191,0.4)] hover:brightness-110 transition-all disabled:opacity-60"
          >
            <span>{busyMode === 'guided' ? 'Starting Expedition…' : 'Start Guided Expedition'}</span>
            <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-950/20 text-slate-950">
              Recommended
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busyMode !== null}
              onClick={handlePlayProgression}
              className="px-3 py-2 rounded-xl text-xs font-medium border border-cyan-400/35 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/25 transition-colors disabled:opacity-60"
            >
              {busyMode === 'progression' ? 'Loading…' : 'Play Campaign'}
            </button>

            <button
              type="button"
              disabled={busyMode !== null}
              onClick={handleFreeSandbox}
              className="px-3 py-2 rounded-xl text-xs font-medium border border-amber-400/35 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25 transition-colors disabled:opacity-60"
            >
              {busyMode === 'sandbox' ? 'Launching…' : 'Free Sandbox'}
            </button>
          </div>

          {hasPlayedOnce && summary.tick > 1 && (
            <button
              type="button"
              onClick={() => setAppPhase('playing')}
              className="w-full px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-600/80 bg-slate-900/65 text-slate-300 hover:text-white hover:border-slate-400 transition-colors"
            >
              Resume Reef
            </button>
          )}
        </div>

        <div className="text-[10px] text-slate-400 font-mono border-t border-slate-800/80 pt-2.5 flex flex-wrap items-center justify-between gap-1">
          <span>Drag Orbit · Scroll Zoom</span>
          <span>H: Hide HUD · ? Guide</span>
        </div>
      </div>
    </div>
  );
}
