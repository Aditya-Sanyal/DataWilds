import { useEffect, useRef, useState } from 'react';
import { fetchCentrality } from '../api/client';
import type { ActiveTool, FieldOverlay, OrganismRole } from '../api/types';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';

const TOOLS: Array<{ id: ActiveTool; label: string; hint: string }> = [
  { id: 'inspect', label: 'Inspect', hint: 'Click any organism to view health & flow details' },
  { id: 'seed', label: 'Plant', hint: 'Choose a species above, then click the seabed to plant' },
  { id: 'snip', label: 'Cut Link', hint: 'Free: click any strained link to quarantine for 30 ticks' },
  { id: 'nudge', label: 'Steer', hint: 'Free: click open seabed to guide nearby tendril growth' },
  { id: 'uproot', label: 'Remove', hint: 'Free: remove an organism and reclaim 50% Biomass' },
];

const OVERLAYS: Array<{ id: FieldOverlay; label: string; short: string; tip: string }> = [
  { id: 'natural', label: 'Reef View', short: 'Reef', tip: 'Living ecosystem underwater view' },
  { id: 'energy', label: 'Bio-Energy', short: 'Energy', tip: 'Show geothermal power pockets on seabed' },
  { id: 'toxicity', label: 'Toxicity', short: 'Toxicity', tip: 'Highlight harmful toxic waste pools' },
  { id: 'lineage', label: 'Lineage Lens', short: 'Lineage', tip: 'Trace upstream ancestors of selected organism' },
  { id: 'keystone', label: 'Keystone Lens', short: 'Keystone', tip: 'Pinpoint your reef’s most critical bridge node' },
];

const ROLE_LABELS: Record<OrganismRole, string> = {
  producer: 'Source',
  transformer: 'Filter',
  storage: 'Buffer',
  decomposer: 'Cleaner',
  consumer: 'Apex',
};

const SPECIES_BLURBS: Record<string, string> = {
  crystal_vent: 'Emits steady data streams',
  batch_geyser: 'High-volume periodic bursts',
  filter_coral: 'Scrubs noise & null defects',
  symbiotic_weaver: 'Joins dual streams cleanly',
  adaptive_polyp: 'Re-aligns silent drift',
  tidal_basin: 'Buffers burst spikes safely',
  archive_trench: 'Deep overflow burst buffer',
  detritivore_sponge: 'Recycles toxicity into Biomass',
  canopy_bloom: 'Turns clean flow into Vitality',
  harmonic_crown: 'Apex Chapter 3 Harmony Crown',
};

export function ToolDock() {
  const runId = useUIStore((s) => s.runId);
  const activeTool = useUIStore((s) => s.activeTool);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const speciesList = useUIStore((s) => s.speciesList);
  const seedSpeciesId = useUIStore((s) => s.seedSpeciesId);
  const setSeedSpeciesId = useUIStore((s) => s.setSeedSpeciesId);
  const summary = useUIStore((s) => s.summary);
  const mode = useUIStore((s) => s.mode);
  const fieldOverlay = useUIStore((s) => s.fieldOverlay);
  const setFieldOverlay = useUIStore((s) => s.setFieldOverlay);
  const setCentralityData = useUIStore((s) => s.setCentralityData);
  const tutorialActive = useUIStore((s) => s.tutorialActive);
  const tutorialStep = useUIStore((s) => s.tutorialStep);

  const [viewOpen, setViewOpen] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!viewOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (viewRef.current && !viewRef.current.contains(e.target as Node)) {
        setViewOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [viewOpen]);

  const handleSelectOverlay = async (ovId: FieldOverlay) => {
    setFieldOverlay(ovId);
    setViewOpen(false);
    if (ovId === 'keystone' && runId) {
      try {
        const cen = await fetchCentrality(runId);
        setCentralityData(cen);
        simFrameBuffer.setKeystoneHighlight(
          cen.keystone_id,
          cen.keystone_org_ids,
          cen.keystone_edge_ids
        );
      } catch {
        // ignore transient errors
      }
    }
  };

  const unlockedSpecies = speciesList.filter(
    (sp) => mode === 'sandbox' || sp.unlock_stage <= summary.maturity_stage
  );
  const activeOv = OVERLAYS.find((o) => o.id === fieldOverlay) ?? OVERLAYS[0];

  return (
    <div className="pointer-events-auto flex flex-col items-center gap-2">
      {/* Species Selector Shelf when Plant tool active */}
      {activeTool === 'seed' && (
        <div className="max-w-4xl flex flex-wrap items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-400/25 bg-slate-950/90 backdrop-blur-md shadow-xl">
          {unlockedSpecies.map((sp) => {
            const active = sp.species_id === seedSpeciesId;
            const affordable = mode === 'sandbox' || summary.total_biomass >= sp.biomass_cost;
            return (
              <button
                key={sp.species_id}
                type="button"
                onClick={() => setSeedSpeciesId(sp.species_id)}
                className={`px-2.5 py-1.5 rounded-lg border text-left transition-all text-xs min-w-[156px] ${
                  active
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100'
                    : 'border-slate-700/80 bg-slate-900/75 text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span>{sp.name}</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                    {ROLE_LABELS[sp.role]}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 font-mono text-[11px] mt-0.5">
                  <span className={affordable ? 'text-emerald-300' : 'text-rose-400'}>
                    {mode === 'sandbox' ? 'Free' : `${sp.biomass_cost} Bio`}
                  </span>
                  <span className="text-[10px] text-slate-400 font-sans truncate">
                    {SPECIES_BLURBS[sp.species_id] ?? ''}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Sleek Bottom Action Bar */}
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-2xl border border-cyan-400/20 bg-slate-950/70 backdrop-blur-md shadow-2xl text-xs">
        <div className="flex items-center gap-1">
          {TOOLS.map((tool) => {
            const active = activeTool === tool.id;
            const pulsePlant = tutorialActive && tutorialStep === 2 && tool.id === 'seed';
            const pulseTriage =
              tutorialActive && tutorialStep === 3 && (tool.id === 'nudge' || tool.id === 'snip');
            return (
              <button
                key={tool.id}
                type="button"
                title={tool.hint}
                onClick={() => setActiveTool(tool.id)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors border ${
                  active
                    ? 'border-cyan-400/60 bg-cyan-500/25 text-cyan-100'
                    : 'border-transparent bg-slate-900/60 text-slate-300 hover:bg-slate-800/80'
                } ${pulsePlant || pulseTriage ? 'ring-2 ring-emerald-400/85 animate-pulse' : ''}`}
              >
                {tool.label}
              </button>
            );
          })}
        </div>

        <span className="h-5 w-px bg-slate-700/80" />

        {/* Single Collapsible Lens Switcher */}
        <div className="relative" ref={viewRef}>
          <button
            type="button"
            onClick={() => setViewOpen((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border font-medium transition-colors flex items-center gap-1.5 ${
              fieldOverlay === 'keystone' || fieldOverlay === 'lineage'
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                : fieldOverlay !== 'natural'
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-cyan-400/50'
            } ${tutorialActive && tutorialStep === 4 ? 'ring-2 ring-amber-400/85 animate-pulse' : ''}`}
          >
            <span>View: {activeOv.short} ▾</span>
          </button>

          {viewOpen && (
            <div className="absolute right-0 bottom-full mb-2 w-64 rounded-2xl border border-cyan-400/35 bg-[#060f20] shadow-2xl p-2 space-y-1 z-50">
              {OVERLAYS.map((ov) => {
                const isSelected = fieldOverlay === ov.id;
                const pulseKey = tutorialActive && tutorialStep === 4 && ov.id === 'keystone';
                return (
                  <button
                    key={ov.id}
                    type="button"
                    onClick={() => handleSelectOverlay(ov.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl border transition-colors ${
                      isSelected
                        ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                        : 'border-transparent hover:bg-slate-800/80 text-slate-300'
                    } ${pulseKey ? 'ring-2 ring-amber-400/80' : ''}`}
                  >
                    <div className="font-medium text-xs">{ov.label}</div>
                    <div className="text-[10px] text-slate-400 leading-snug">{ov.tip}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
