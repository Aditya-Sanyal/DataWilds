import { useEffect, useState } from 'react';
import {
  fetchOrganismLineage,
  fetchOrganismTelemetry,
  sendIntervention,
  stepIfPaused,
} from '../api/client';
import type { EwmaAlertDto, OrganismDto, OrganismRole, OrganismTelemetryPoint } from '../api/types';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';

const BASELINE_HIST = [0.03, 0.08, 0.19, 0.20, 0.20, 0.19, 0.08, 0.03];

const ROLE_LABELS: Record<OrganismRole, string> = {
  producer: 'Source',
  transformer: 'Filter',
  storage: 'Buffer',
  decomposer: 'Cleaner',
  consumer: 'Apex Bloom',
};

function getPlainStatus(org: OrganismDto): { text: string; tone: string } {
  let inCount = 0;
  let hasCyan = false;
  let hasAmber = false;
  let hasJoined = false;
  for (const t of simFrameBuffer.tendrils.values()) {
    if (t.dst_id === org.organism_id) {
      inCount++;
      if (t.schema_signature.startsWith('S_CYAN')) hasCyan = true;
      if (t.schema_signature.startsWith('S_AMBER')) hasAmber = true;
      if (t.schema_signature.startsWith('S_JOIN_CYAN_AMBER')) hasJoined = true;
    }
  }

  if (org.role !== 'producer' && org.role !== 'decomposer' && inCount === 0) {
    return {
      text: 'No incoming flow yet — plant closer to a Source/Filter/Buffer, or use Steer nearby to attract a link.',
      tone: 'border-amber-400/35 bg-amber-500/10 text-amber-100',
    };
  }
  if (org.species_id === 'symbiotic_weaver' && !(hasCyan && hasAmber)) {
    return {
      text: 'Needs both Cyan (Crystal Vent/Filter) and Amber (Batch Geyser) links to start joining streams.',
      tone: 'border-amber-400/35 bg-amber-500/10 text-amber-100',
    };
  }
  if (org.species_id === 'harmonic_crown' && !hasJoined) {
    return {
      text: 'Needs steady joined streams — pair Batch Geyser + Archive Trench feeding a Symbiotic Weaver nearby.',
      tone: 'border-amber-400/35 bg-amber-500/10 text-amber-100',
    };
  }
  if (org.psi_score >= 0.25) {
    return {
      text: 'Silent Drift detected — upstream signal shifted. Plant an Adaptive Polyp or check Analytics.',
      tone: 'border-rose-400/35 bg-rose-500/10 text-rose-100',
    };
  }
  if (org.local_toxicity >= 0.20) {
    return {
      text: 'Toxic buildup nearby — plant a Detritivore Sponge to recycle waste into Biomass.',
      tone: 'border-lime-400/35 bg-lime-500/10 text-lime-100',
    };
  }
  if (org.buffer_fill >= 0.78) {
    return {
      text: 'Congested — plant a Tidal Pool Basin nearby or Cut Link on strained detours.',
      tone: 'border-amber-400/35 bg-amber-500/10 text-amber-100',
    };
  }
  if (org.health < 0.65) {
    return {
      text: 'Weakened — ensure clean upstream Filter Coral connections and healthy Bio-Energy.',
      tone: 'border-amber-400/35 bg-amber-500/10 text-amber-100',
    };
  }
  return {
    text: 'Thriving — clean flow is boosting reef harmony.',
    tone: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100',
  };
}

function StatBar({
  label,
  valueText,
  ratio,
  barColor,
}: {
  label: string;
  valueText: string;
  ratio: number;
  barColor: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono text-slate-100">{valueText}</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-200 ${barColor}`}
          style={{ width: `${Math.max(2, Math.min(100, ratio * 100))}%` }}
        />
      </div>
    </div>
  );
}

export function OrganismInspector() {
  const runId = useUIStore((s) => s.runId);
  const selectedId = useUIStore((s) => s.selectedOrganismId);
  const hudTickVersion = useUIStore((s) => s.hudTickVersion);
  const speciesList = useUIStore((s) => s.speciesList);
  const fieldOverlay = useUIStore((s) => s.fieldOverlay);
  const activeLineage = useUIStore((s) => s.activeLineage);
  const selectOrganism = useUIStore((s) => s.selectOrganism);
  const setFieldOverlay = useUIStore((s) => s.setFieldOverlay);
  const setActiveLineage = useUIStore((s) => s.setActiveLineage);
  const setToast = useUIStore((s) => s.setToast);

  const [history, setHistory] = useState<OrganismTelemetryPoint[]>([]);
  const [ewmaAlerts, setEwmaAlerts] = useState<EwmaAlertDto[]>([]);
  const [techOpen, setTechOpen] = useState(false);

  const org = selectedId ? simFrameBuffer.organisms.get(selectedId) : undefined;
  const spec = org ? speciesList.find((s) => s.species_id === org.species_id) : undefined;

  useEffect(() => {
    if (!runId || !selectedId) {
      setHistory([]);
      setEwmaAlerts([]);
      return;
    }
    if (hudTickVersion % 4 !== 0 && history.length > 0) return;

    let cancelled = false;
    Promise.all([
      fetchOrganismTelemetry(runId, selectedId, 60),
      fetchOrganismLineage(runId, selectedId),
    ])
      .then(([telRes, linRes]) => {
        if (cancelled) return;
        setHistory(telRes.series);
        setEwmaAlerts(telRes.ewma_alerts ?? []);
        setActiveLineage(linRes);
        simFrameBuffer.setLineageHighlight(
          linRes.upstream_org_ids,
          linRes.upstream_edge_ids,
          linRes.root_cause?.organism_id ?? selectedId,
          selectedId
        );
      })
      .catch(() => {
        // ignore transient cancellations
      });
    return () => {
      cancelled = true;
    };
  }, [runId, selectedId, hudTickVersion, history.length, setActiveLineage]);

  if (!selectedId || !org) return null;

  const handleRemove = async () => {
    if (!runId) return;
    try {
      await sendIntervention(runId, { action_type: 'uproot', target_id: org.organism_id });
      await stepIfPaused(runId);
      selectOrganism(null);
      setToast(`Removed ${spec?.name ?? org.species_id} (+50% Biomass)`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Remove failed');
    }
  };

  let sparkPath = '';
  let ewmaPath = '';
  let bandPath = '';
  if (history.length >= 2) {
    const n = history.length;
    const xAt = (i: number) => (i / (n - 1)) * 224;
    const yAt = (v: number) => 42 - Math.max(0, Math.min(1, v)) * 38;

    sparkPath = history
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.health).toFixed(1)}`)
      .join(' ');
    ewmaPath = history
      .map(
        (pt, i) =>
          `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.ewma_health ?? pt.health).toFixed(1)}`
      )
      .join(' ');

    const upper = history.map(
      (pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(pt.health_ucl ?? pt.health).toFixed(1)}`
    );
    const lower = [...history]
      .reverse()
      .map(
        (pt, i) =>
          `L ${xAt(n - 1 - i).toFixed(1)} ${yAt(pt.health_lcl ?? pt.health).toFixed(1)}`
      );
    bandPath = `${upper.join(' ')} ${lower.join(' ')} Z`;
  }

  const rootCause = activeLineage?.root_cause;
  const diagnosis = getPlainStatus(org);

  return (
    <aside className="pointer-events-auto w-[288px] rounded-2xl border border-cyan-400/25 bg-slate-950/85 backdrop-blur-md p-3.5 shadow-2xl space-y-2.5 text-xs">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-cyan-100">{spec?.name ?? org.species_id}</h2>
          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full bg-slate-800/90 text-[10px] font-medium text-cyan-200">
            {ROLE_LABELS[org.role]}
          </span>
        </div>
        <button
          type="button"
          onClick={() => selectOrganism(null)}
          className="px-2 py-0.5 rounded border border-slate-700 text-slate-400 hover:text-slate-100"
          aria-label="Close inspector"
        >
          ×
        </button>
      </div>

      {/* Plain-English Health Diagnosis */}
      <div className={`rounded-xl border px-2.5 py-2 text-[11px] leading-snug ${diagnosis.tone}`}>
        {diagnosis.text}
      </div>

      {/* 3 Core Player Gauges */}
      <div className="space-y-1.5">
        <StatBar
          label="Health"
          valueText={`${Math.round(org.health * 100)}%`}
          ratio={org.health}
          barColor={org.health >= 0.65 ? 'bg-cyan-400' : 'bg-rose-400'}
        />
        <StatBar
          label="Flow Load"
          valueText={`${Math.round(org.buffer_fill * 100)}%`}
          ratio={org.buffer_fill}
          barColor={org.buffer_fill > 0.78 ? 'bg-amber-400' : 'bg-indigo-400'}
        />
        <StatBar
          label="Local Toxicity"
          valueText={`${Math.round(org.local_toxicity * 100)}%`}
          ratio={Math.min(1, org.local_toxicity * 2)}
          barColor="bg-lime-400"
        />
      </div>

      {/* Primary Player Actions */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setFieldOverlay(fieldOverlay === 'lineage' ? 'natural' : 'lineage')}
          className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-colors ${
            fieldOverlay === 'lineage'
              ? 'border-amber-400 bg-amber-500/25 text-amber-100'
              : 'border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
          }`}
        >
          {fieldOverlay === 'lineage' ? 'Exit 3D Trace' : 'Trace Flow in 3D'}
        </button>
        <button
          type="button"
          onClick={handleRemove}
          className="py-1.5 px-2 rounded-lg border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 text-[11px] font-medium transition-colors"
        >
          Remove (+50% Bio)
        </button>
      </div>

      {/* Collapsible Advanced Telemetry Accordion */}
      <div className="border-t border-slate-800/80 pt-2">
        <button
          type="button"
          onClick={() => setTechOpen((v) => !v)}
          className="w-full flex items-center justify-between text-[11px] font-medium text-slate-400 hover:text-cyan-200 transition-colors"
        >
          <span>Technical Telemetry</span>
          <span className="font-mono">{techOpen ? '▴' : '▾'}</span>
        </button>

        {techOpen && (
          <div className="mt-2.5 space-y-2">
            <div className="space-y-1 text-[11px] font-mono">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Node ID</span>
                <span className="text-slate-200">{org.organism_id}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Efficiency</span>
                <span className="text-sky-300">{Math.round(org.efficiency * 100)}%</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">PSI Drift Score</span>
                <span
                  className={
                    org.psi_score >= 0.25
                      ? 'text-rose-400 font-semibold'
                      : org.psi_score >= 0.10
                        ? 'text-amber-300 font-semibold'
                        : 'text-emerald-300'
                  }
                >
                  {org.psi_score.toFixed(3)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Schema Stream</span>
                <span
                  className={
                    org.schema_out.endsWith('.v2')
                      ? 'text-fuchsia-300 font-semibold'
                      : org.schema_out.startsWith('S_JOIN')
                        ? 'text-amber-300 font-semibold'
                        : 'text-cyan-200'
                  }
                >
                  {org.schema_out || 'neutral'}
                </span>
              </div>
            </div>

            {/* 8-Bin Histogram Sketch */}
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 space-y-1">
              <div className="flex justify-between text-[10px] text-slate-300 font-mono">
                <span>Signal Sketch (8-Bin)</span>
                <span>μ={org.mean.toFixed(2)}</span>
              </div>
              <svg viewBox="0 0 192 48" className="w-full h-10" aria-label="8-bin signal distribution">
                {org.hist_8.map((val, i) => {
                  const h = Math.max(2, Math.min(40, val * 140));
                  const bh = Math.max(2, Math.min(40, BASELINE_HIST[i] * 140));
                  const x = 4 + i * 23;
                  return (
                    <g key={i}>
                      <rect
                        x={x}
                        y={44 - bh}
                        width={18}
                        height={bh}
                        rx={2}
                        fill="none"
                        stroke="#64748b"
                        strokeDasharray="2 2"
                      />
                      <rect
                        x={x}
                        y={44 - h}
                        width={18}
                        height={h}
                        rx={2}
                        fill={org.psi_score > 0.25 ? '#f43f5e' : '#22d3ee'}
                        fillOpacity={0.85}
                      />
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* DuckDB EWMA Control Chart */}
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-slate-300 font-mono">
                <span>EWMA ±2.5σ Control</span>
                <span className={ewmaAlerts.length > 0 ? 'text-amber-300' : 'text-slate-400'}>
                  {ewmaAlerts.length > 0 ? `${ewmaAlerts.length} breach` : `${history.length}t`}
                </span>
              </div>
              {sparkPath ? (
                <svg viewBox="0 0 224 44" className="w-full h-10" aria-label="EWMA Health control chart">
                  <path d={bandPath} fill="#38bdf8" fillOpacity={0.14} />
                  <path d={ewmaPath} fill="none" stroke="#facc15" strokeWidth="1.2" strokeDasharray="3 2" />
                  <path d={sparkPath} fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
                </svg>
              ) : (
                <div className="h-10 flex items-center justify-center text-[10px] text-slate-500">
                  Collecting DuckDB ticks...
                </div>
              )}
            </div>

            {/* Upstream Root-Cause Attribution */}
            {activeLineage && (
              <div className="rounded-lg border border-amber-400/25 bg-slate-900/75 p-2 space-y-1">
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span className="text-amber-300 font-semibold">Lineage Root Cause</span>
                  <span className="text-slate-400">
                    {activeLineage.upstream_org_ids.length} nodes · {activeLineage.cumulative_latency.toFixed(1)}t
                  </span>
                </div>
                {rootCause && (
                  <div className="text-[10px] text-slate-200 leading-snug">
                    <span className="font-mono text-amber-200">{rootCause.organism_id}</span>:{' '}
                    {rootCause.reason}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
