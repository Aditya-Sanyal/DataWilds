import { useState } from 'react';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';

const EVENT_HINTS: Record<string, { title: string; counter: string }> = {
  silent_drift: {
    title: 'Signal Drift Storm',
    counter: 'Distribution shifted upstream — open Analytics Drift Radar or plant an Adaptive Polyp.',
  },
  noise_storm: {
    title: 'Data Noise Surge',
    counter: 'Extra Filter Corals scrub defects before they poison your Canopy Blooms.',
  },
  geothermal_brownout: {
    title: 'Energy Brownout',
    counter: 'Local power dropped — check Energy view and Cut Link on starved detours.',
  },
  burst_sync: {
    title: 'Synchronized Traffic Spike',
    counter: 'Buffer surge incoming — plant a Tidal Pool Basin or Archive Trench to absorb overflow.',
  },
  drift_mite_bloom: {
    title: 'Toxic Mite Bloom',
    counter: 'Toxicity rising downhill — plant Detritivore Sponges to recycle toxin into Biomass.',
  },
};

function GoalRow({ ok, label, metric }: { ok: boolean; label: string; metric: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className={`font-mono ${ok ? 'text-emerald-300' : 'text-slate-400'}`}>
          {ok ? '✓' : '○'}
        </span>
        <span className={`truncate ${ok ? 'text-emerald-100' : 'text-slate-200'}`}>{label}</span>
      </div>
      <span className={`shrink-0 font-mono ${ok ? 'text-emerald-300' : 'text-slate-400'}`}>
        {metric}
      </span>
    </div>
  );
}

function StreakBar({ label, value, max = 20 }: { label: string; value: number; max?: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="space-y-1 pt-0.5">
      <div className="flex justify-between text-[10px] font-mono text-slate-300">
        <span>{label}</span>
        <span>{value}/{max}t</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all duration-200"
          style={{ width: `${Math.max(4, pct)}%` }}
        />
      </div>
    </div>
  );
}

export function ObjectiveTracker() {
  const mode = useUIStore((s) => s.mode);
  const summary = useUIStore((s) => s.summary);
  const tutorialActive = useUIStore((s) => s.tutorialActive);
  const victoryAchieved = useUIStore((s) => s.victoryAchieved);
  useUIStore((s) => s.hudTickVersion);

  const [collapsed, setCollapsed] = useState(false);

  if (tutorialActive) return null;

  const cp = simFrameBuffer.campaignProgress;
  const stage = summary.maturity_stage;
  const healthyCanopies = summary.healthy_canopies ?? cp.healthyCanopies;
  const healthyCrowns = summary.healthy_crowns ?? cp.healthyCrowns;
  const weaverActive = summary.weaver_active ?? cp.weaverActive;
  const stage1Streak = summary.stage1_streak ?? cp.stage1Streak;
  const stage2Streak = summary.stage2_streak ?? cp.stage2Streak;
  const stage3Streak = summary.stage3_streak ?? cp.stage3Streak;

  let geyserCount = 0;
  for (const org of simFrameBuffer.organisms.values()) {
    if (org.species_id === 'batch_geyser') geyserCount++;
  }

  const toxPct = Math.round(summary.mean_toxicity * 100);
  const vitPct = Math.round(summary.apex_vitality * 100);
  const dPhase = summary.disturbance_phase ?? 'calm';
  const dEvent = summary.disturbance_event ?? '';
  const dEta = summary.disturbance_eta ?? 0;
  const dInfo = EVENT_HINTS[dEvent];

  return (
    <div className="pointer-events-auto w-[278px] space-y-2">
      {/* Chapter Progression / Sandbox Goal Card */}
      <div className="rounded-2xl border border-emerald-400/25 bg-slate-950/75 backdrop-blur-md shadow-xl p-3 text-xs space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            <span className="font-semibold text-emerald-100">
              {mode === 'sandbox'
                ? 'Sandbox Reef'
                : victoryAchieved
                  ? 'Sanctuary Complete'
                  : stage === 0
                    ? 'Chapter 1 · Thriving Canopy'
                    : stage === 1
                      ? 'Chapter 2 · Harmonic Biosphere'
                      : 'Chapter 3 · Abyssal Sanctuary'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="px-1.5 py-0.5 rounded text-slate-400 hover:text-slate-100 transition-colors font-mono"
            aria-label={collapsed ? 'Expand objective card' : 'Collapse objective card'}
          >
            {collapsed ? '▸' : '−'}
          </button>
        </div>

        {!collapsed && (
          <div className="space-y-2">
            {mode === 'sandbox' ? (
              <p className="text-[11px] text-slate-300 leading-snug">
                All 10 reef species are unlocked. Experiment freely, trigger disturbances in{' '}
                <span className="text-cyan-200 font-medium">⚙ Menu</span>, or compare futures in{' '}
                <span className="text-amber-200 font-medium">Analytics</span>.
              </p>
            ) : victoryAchieved ? (
              <div className="space-y-1.5">
                <div className="px-2 py-1.5 rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-100 text-[11px] font-medium">
                  ★ Abyssal Sanctuary Complete — Endless Play
                </div>
                <p className="text-[11px] text-slate-300 leading-snug">
                  All reef chapters mastered. Cultivate new designs, survive storms, or fork timelines in Analytics.
                </p>
              </div>
            ) : stage === 0 ? (
              <div className="space-y-1.5">
                <GoalRow
                  ok={healthyCanopies >= 2}
                  label="Healthy Canopy Blooms"
                  metric={`${healthyCanopies}/2`}
                />
                <GoalRow
                  ok={summary.mean_toxicity < 0.15}
                  label="Keep Toxicity < 15%"
                  metric={`${toxPct}%`}
                />
                <StreakBar label="Sustain Harmony" value={stage1Streak} />
                <div className="text-[10px] text-cyan-200/80 leading-snug pt-0.5">
                  Tip: Plant a 2nd Canopy Bloom near Filter Coral or Tidal Pool.
                </div>
                <div className="text-[10px] text-slate-400">
                  Unlocks: Batch Geyser, Symbiotic Weaver &amp; Archive Trench
                </div>
              </div>
            ) : stage === 1 ? (
              <div className="space-y-1.5">
                <GoalRow
                  ok={geyserCount >= 1}
                  label="Batch Geyser (Amber Source)"
                  metric={`${Math.min(1, geyserCount)}/1`}
                />
                <GoalRow
                  ok={weaverActive}
                  label="Active Symbiotic Weaver"
                  metric={`${weaverActive ? 1 : 0}/1`}
                />
                <GoalRow
                  ok={healthyCanopies >= 2}
                  label="Healthy Apex Blooms"
                  metric={`${healthyCanopies}/2`}
                />
                <StreakBar label="Sustain Harmony (<18% Tox)" value={stage2Streak} />
                <div className="text-[10px] text-cyan-200/80 leading-snug pt-0.5">
                  Tip: Plant Batch Geyser + Symbiotic Weaver near Filter Coral (add Archive Trench to smooth bursts).
                </div>
                <div className="text-[10px] text-slate-400">
                  Unlocks: Adaptive Polyp &amp; Harmonic Crown
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <GoalRow
                  ok={healthyCrowns >= 1}
                  label="Thriving Harmonic Crown"
                  metric={`${healthyCrowns}/1`}
                />
                <GoalRow
                  ok={vitPct >= 75 && summary.mean_toxicity < 0.15}
                  label="Vitality ≥ 75% & Tox < 15%"
                  metric={`${vitPct}%`}
                />
                <StreakBar label="Sustain Sanctuary" value={stage3Streak} />
                <div className="text-[10px] text-cyan-200/80 leading-snug pt-0.5">
                  Tip: Plant Harmonic Crown beside your Symbiotic Weaver fed by Archive Trench.
                </div>
                {cp.survivedShock && (
                  <div className="text-[10px] font-medium text-amber-300">
                    ★ Bonus: Storm Survivor
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Live Plain-English Disturbance Warning Card */}
      {(dPhase === 'precursor' || dPhase === 'active') && (
        <div
          className={`rounded-2xl border backdrop-blur-md shadow-xl p-2.5 text-[11px] space-y-1 ${
            dPhase === 'active'
              ? 'border-rose-400/45 bg-rose-950/75 text-rose-100'
              : 'border-amber-400/45 bg-amber-950/70 text-amber-100 animate-pulse'
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>{dInfo?.title ?? (dEvent || 'Reef Disturbance')}</span>
            <span className="font-mono text-[10px]">
              {dPhase === 'active' ? 'ACTIVE' : `IN ${dEta}t`}
            </span>
          </div>
          <p className="opacity-90 leading-snug">
            {dInfo?.counter ?? 'Check Vitality and Toxicity gauges or open Analytics Drift Radar.'}
          </p>
        </div>
      )}
    </div>
  );
}

interface VictoryModalProps {
  onNewRun: (nextSeed: number, mode: 'progression' | 'sandbox') => Promise<void>;
}

export function VictoryModal({ onNewRun }: VictoryModalProps) {
  const victoryAchieved = useUIStore((s) => s.victoryAchieved);
  const victoryDismissed = useUIStore((s) => s.victoryDismissed);
  const summary = useUIStore((s) => s.summary);
  const seed = useUIStore((s) => s.seed);
  const dismissVictory = useUIStore((s) => s.dismissVictory);
  const setAnalyticsLabOpen = useUIStore((s) => s.setAnalyticsLabOpen);
  const setAnalyticsTab = useUIStore((s) => s.setAnalyticsTab);

  if (!victoryAchieved || victoryDismissed) return null;

  const vitPct = Math.round(summary.apex_vitality * 100);

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-amber-300/35 bg-slate-950/90 backdrop-blur-xl shadow-[0_24px_80px_rgba(4,16,38,0.9)] p-6 text-slate-100 space-y-4 text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/40 bg-amber-500/15 text-amber-200 text-[11px] font-mono uppercase tracking-wider">
          ★ Abyssal Sanctuary Complete
        </div>

        <div className="space-y-1.5">
          <h2 className="text-2xl font-bold bg-gradient-to-r from-amber-200 via-emerald-200 to-cyan-200 bg-clip-text text-transparent">
            Your Reef Flourishes in Harmony
          </h2>
          <p className="text-xs text-slate-300 leading-relaxed">
            You cultivated a resilient biosphere anchored by a thriving Harmonic Crown with zero toxic collapse.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-800 bg-slate-900/75 p-3 font-mono text-xs">
          <div>
            <div className="text-[10px] text-slate-400 font-sans">Vitality</div>
            <div className="text-base font-semibold text-amber-300">{vitPct}%</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 font-sans">Organisms</div>
            <div className="text-base font-semibold text-emerald-300">{summary.active_organisms}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 font-sans">Ticks</div>
            <div className="text-base font-semibold text-cyan-300">{summary.tick}</div>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={dismissVictory}
            className="w-full py-2.5 rounded-xl font-semibold text-sm bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 shadow-[0_0_24px_rgba(45,212,191,0.35)] hover:brightness-110 transition-all"
          >
            Continue Endless Play
          </button>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setAnalyticsTab('compare');
                setAnalyticsLabOpen(true);
                dismissVictory();
              }}
              className="py-2 rounded-xl border border-violet-400/35 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 transition-colors font-medium"
            >
              Open A/B Fork Lab
            </button>
            <button
              type="button"
              onClick={() => onNewRun(seed + 1, 'progression')}
              className="py-2 rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 transition-colors font-medium"
            >
              Start New Seed
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
