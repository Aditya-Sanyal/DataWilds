import { useUIStore } from '../store/uiStore';

interface TutorialStepDef {
  title: string;
  body: string;
  goalLabel: string;
  targetHint: string;
}

const TUTORIAL_STEPS: TutorialStepDef[] = [
  {
    title: 'Meet Your Living Data Reef',
    body: 'Glowing Crystal Vents emit steady data streams. Filter Corals scrub defects, Tidal Pools absorb traffic spikes, Detritivore Sponges clean toxicity, and Canopy Blooms turn clean flow into Vitality.',
    goalLabel: 'Click any glowing organism on the reef to inspect it',
    targetHint: 'Click Crystal Vent, Filter Coral, or Canopy Bloom',
  },
  {
    title: 'Autonomous Conduits & Biomass',
    body: 'Glass tendrils grow automatically to link compatible organisms. Healthy flow earns Biomass (your currency to plant species) and sustains Vitality.',
    goalLabel: 'Speed up playback to 2× or 5× in the TopBar (or wait 8 ticks)',
    targetHint: 'TopBar → 2× or 5×',
  },
  {
    title: 'Expand Your Reef (Plant)',
    body: 'Select Plant in the bottom dock, pick a species card (such as Filter Coral or Canopy Bloom), and click open rocky/mossy ground near existing tendrils.',
    goalLabel: 'Select Plant below and click the seabed to place 1 organism',
    targetHint: 'Bottom Dock → Plant → Click seabed',
  },
  {
    title: 'Free Flow Control (Steer & Cut)',
    body: 'All triage tools are 100% Free: Cut Link quarantines a congested red tendril, Steer attracts nearby growth toward new species, and Remove reclaims 50% Biomass.',
    goalLabel: 'Select Steer or Cut Link in the bottom dock',
    targetHint: 'Bottom Dock → Steer or Cut Link',
  },
  {
    title: '3D Lenses & Analytics',
    body: 'Open View ▾ → Keystone Lens to reveal your reef’s most critical bridge node, or click Analytics above to check Drift Radar and upstream lineage.',
    goalLabel: 'Switch View ▾ to Keystone Lens or open Analytics above',
    targetHint: 'Bottom Dock → View ▾ → Keystone Lens',
  },
  {
    title: 'Your Goal: Complete Chapters 1–3!',
    body: 'Follow the Chapter Objective card (top-right) to grow 2 healthy Canopy Blooms (Chapter 1), add a Symbiotic Weaver (Chapter 2), and crown an Abyssal Sanctuary (Chapter 3). You can also test parallel timelines anytime via ⚙ Menu → Fork Parallel Branch.',
    goalLabel: 'Finish the guide to unlock your live Chapter 1 mission tracker!',
    targetHint: 'Optional: ⚙ Menu → Fork Parallel Branch',
  },
];

export function TutorialOverlay() {
  const tutorialActive = useUIStore((s) => s.tutorialActive);
  const step = useUIStore((s) => s.tutorialStep);
  const baselineOrgs = useUIStore((s) => s.tutorialBaselineOrgs);
  const baselineTick = useUIStore((s) => s.tutorialBaselineTick);
  const selectedOrganismId = useUIStore((s) => s.selectedOrganismId);
  const speed = useUIStore((s) => s.speed);
  const summary = useUIStore((s) => s.summary);
  const activeTool = useUIStore((s) => s.activeTool);
  const fieldOverlay = useUIStore((s) => s.fieldOverlay);
  const analyticsLabOpen = useUIStore((s) => s.analyticsLabOpen);
  const parentRunId = useUIStore((s) => s.parentRunId);

  const advanceTutorial = useUIStore((s) => s.advanceTutorial);
  const prevTutorial = useUIStore((s) => s.prevTutorial);
  const skipTutorial = useUIStore((s) => s.skipTutorial);
  const completeTutorial = useUIStore((s) => s.completeTutorial);

  if (!tutorialActive) return null;

  const current = TUTORIAL_STEPS[step] ?? TUTORIAL_STEPS[0];
  const isCompleted = (() => {
    switch (step) {
      case 0:
        return selectedOrganismId !== null;
      case 1:
        return speed > 1 || summary.tick >= baselineTick + 8;
      case 2:
        return summary.active_organisms > baselineOrgs;
      case 3:
        return activeTool === 'nudge' || activeTool === 'snip' || activeTool === 'uproot';
      case 4:
        return fieldOverlay === 'keystone' || analyticsLabOpen;
      case 5:
        return parentRunId !== null;
      default:
        return false;
    }
  })();

  return (
    <aside className="pointer-events-auto z-20 w-[330px] max-w-[90vw] shrink-0 rounded-2xl border border-emerald-400/30 bg-slate-950/80 backdrop-blur-lg shadow-[0_16px_50px_rgba(3,12,28,0.85)] p-4 text-xs text-slate-200 space-y-3 transition-all duration-200">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-mono text-[10px] font-semibold">
            GUIDE {step + 1} / {TUTORIAL_STEPS.length}
          </span>
          <div className="flex items-center gap-1">
            {TUTORIAL_STEPS.map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-all ${
                  idx === step
                    ? 'w-4 bg-emerald-300'
                    : idx < step
                      ? 'w-1.5 bg-cyan-400/70'
                      : 'w-1.5 bg-slate-700'
                }`}
              />
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={skipTutorial}
          className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors"
        >
          Skip
        </button>
      </div>

      <div className="space-y-1.5">
        <h3 className="text-sm font-semibold text-white">{current.title}</h3>
        <p className="text-slate-300 leading-relaxed">{current.body}</p>
      </div>

      <div
        className={`rounded-xl border p-2.5 flex items-start gap-2 transition-colors ${
          isCompleted
            ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
            : 'border-amber-400/35 bg-amber-500/10 text-amber-100'
        }`}
      >
        <span className="font-mono text-sm leading-none mt-0.5">
          {isCompleted ? '✓' : '○'}
        </span>
        <div className="space-y-0.5">
          <div className="font-medium leading-snug">
            {isCompleted ? 'Objective completed!' : current.goalLabel}
          </div>
          <div className="text-[10px] font-mono opacity-80">{current.targetHint}</div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-0.5">
        <button
          type="button"
          onClick={prevTutorial}
          disabled={step === 0}
          className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 disabled:opacity-40 transition-colors"
        >
          Back
        </button>

        {step < TUTORIAL_STEPS.length - 1 ? (
          <button
            type="button"
            onClick={advanceTutorial}
            className={`px-3.5 py-1.5 rounded-lg font-semibold transition-all ${
              isCompleted
                ? 'bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 shadow-[0_0_16px_rgba(45,212,191,0.4)] hover:brightness-110'
                : 'border border-cyan-400/40 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30'
            }`}
          >
            Next Step →
          </button>
        ) : (
          <button
            type="button"
            onClick={completeTutorial}
            className="px-4 py-1.5 rounded-lg font-semibold bg-gradient-to-r from-emerald-400 to-amber-300 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.35)] hover:brightness-110 transition-all"
          >
            Finish &amp; Play
          </button>
        )}
      </div>
    </aside>
  );
}
