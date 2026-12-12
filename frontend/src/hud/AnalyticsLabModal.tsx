import { useEffect, useState } from 'react';
import {
  fetchCentrality,
  fetchCompareRuns,
  fetchDriftRadar,
  fetchOrganismLineage,
  fetchRuns,
  forkRun,
  sendControl,
} from '../api/client';
import type { CompareResponseDto, DriftRadarItemDto, RunSummary } from '../api/types';
import { simFrameBuffer } from '../store/simFrameBuffer';
import { useUIStore } from '../store/uiStore';

const BASELINE = [0.03, 0.08, 0.19, 0.20, 0.20, 0.19, 0.08, 0.03];

interface AnalyticsLabModalProps {
  onSwitchRun: (run: RunSummary, keepParentPlaying?: boolean) => Promise<void>;
}

export function AnalyticsLabModal({ onSwitchRun }: AnalyticsLabModalProps) {
  const open = useUIStore((s) => s.analyticsLabOpen);
  const runId = useUIStore((s) => s.runId);
  const parentRunId = useUIStore((s) => s.parentRunId);
  const availableRuns = useUIStore((s) => s.availableRuns);
  const hudTickVersion = useUIStore((s) => s.hudTickVersion);
  const selectedId = useUIStore((s) => s.selectedOrganismId);
  const activeLineage = useUIStore((s) => s.activeLineage);
  const centralityData = useUIStore((s) => s.centralityData);
  const tab = useUIStore((s) => s.analyticsTab);

  const setAnalyticsLabOpen = useUIStore((s) => s.setAnalyticsLabOpen);
  const setTab = useUIStore((s) => s.setAnalyticsTab);
  const selectOrganism = useUIStore((s) => s.selectOrganism);
  const setActiveLineage = useUIStore((s) => s.setActiveLineage);
  const setCentralityData = useUIStore((s) => s.setCentralityData);
  const setAvailableRuns = useUIStore((s) => s.setAvailableRuns);
  const setFieldOverlay = useUIStore((s) => s.setFieldOverlay);
  const setToast = useUIStore((s) => s.setToast);

  const [items, setItems] = useState<DriftRadarItemDto[]>([]);
  const [counts, setCounts] = useState({ calm: 0, watch: 0, alert: 0 });
  const [queryMs, setQueryMs] = useState<number>(0);

  const [baseId, setBaseId] = useState<string>('');
  const [forkId, setForkId] = useState<string>('');
  const [compareData, setCompareData] = useState<CompareResponseDto | null>(null);
  const [steppingBoth, setSteppingBoth] = useState(false);

  // Sync default Base & Fork IDs automatically
  useEffect(() => {
    if (parentRunId && runId) {
      setBaseId(parentRunId);
      setForkId(runId);
    } else if (runId && !baseId) {
      setBaseId(runId);
    }
  }, [parentRunId, runId, baseId]);

  // Fetch active tab analytics periodically when modal is open
  useEffect(() => {
    if (!open || !runId) return;
    if (hudTickVersion % 4 !== 0 && (items.length > 0 || centralityData !== null)) return;

    let cancelled = false;
    if (tab === 'drift') {
      fetchDriftRadar(runId, 0.10)
        .then((res) => {
          if (cancelled) return;
          setItems(res.items);
          setCounts(res.counts);
          setQueryMs(res.query_ms);
        })
        .catch(() => undefined);
    } else if (tab === 'keystone') {
      fetchCentrality(runId)
        .then((res) => {
          if (cancelled) return;
          setCentralityData(res);
          setQueryMs(res.query_ms);
        })
        .catch(() => undefined);
    } else if (tab === 'compare') {
      fetchRuns().then((r) => !cancelled && setAvailableRuns(r)).catch(() => undefined);
      if (baseId && forkId) {
        fetchCompareRuns(baseId, forkId)
          .then((res) => {
            if (cancelled) return;
            setCompareData(res);
            setQueryMs(res.query_ms);
          })
          .catch(() => undefined);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [open, runId, tab, hudTickVersion, items.length, centralityData, baseId, forkId, setCentralityData, setAvailableRuns]);

  if (!open) return null;

  const handleTraceOrganism = async (organismId: string) => {
    if (!runId) return;
    selectOrganism(organismId);
    setFieldOverlay('lineage');
    try {
      const lin = await fetchOrganismLineage(runId, organismId);
      setActiveLineage(lin);
      simFrameBuffer.setLineageHighlight(
        lin.upstream_org_ids,
        lin.upstream_edge_ids,
        lin.root_cause?.organism_id ?? organismId,
        organismId
      );
      setTab('lineage');
    } catch {
      // ignore transient errors
    }
  };

  const handleSpotlightKeystone = async () => {
    if (!runId) return;
    try {
      const cen = await fetchCentrality(runId);
      setCentralityData(cen);
      simFrameBuffer.setKeystoneHighlight(cen.keystone_id, cen.keystone_org_ids, cen.keystone_edge_ids);
      setFieldOverlay('keystone');
      if (cen.keystone_id) selectOrganism(cen.keystone_id);
      setQueryMs(cen.query_ms);
    } catch {
      // ignore
    }
  };

  const handleForkFromLab = async () => {
    if (!runId) return;
    try {
      const res = await forkRun(runId, 'Branch B: Counterfactual');
      setBaseId(runId);
      setForkId(res.run.run_id);
      await onSwitchRun(res.run, true);
      setTab('compare');
      setToast(`Created Counterfactual Fork @ Tick ${res.run.fork_tick ?? 0}`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Fork failed');
    }
  };

  const handleAdvanceBoth = async () => {
    if (!baseId || !forkId || steppingBoth) return;
    setSteppingBoth(true);
    try {
      for (let i = 0; i < 10; i++) {
        await Promise.all([
          sendControl(baseId, 'step'),
          sendControl(forkId, 'step'),
        ]);
      }
      const res = await fetchCompareRuns(baseId, forkId);
      setCompareData(res);
      setQueryMs(res.query_ms);
      setToast('Aligned 10 post-fork comparison ticks');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Comparison step failed');
    } finally {
      setSteppingBoth(false);
    }
  };

  // Build Branch A vs Branch B dual-line Vitality SVG paths
  let baseVitPath = '';
  let forkVitPath = '';
  if (compareData && compareData.aligned_series.length >= 2) {
    const pts = compareData.aligned_series;
    const xAt = (i: number) => (i / (pts.length - 1)) * 280;
    const yAt = (v: number) => 60 - Math.max(0, Math.min(1, v)) * 52;
    baseVitPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.base_vitality).toFixed(1)}`).join(' ');
    forkVitPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.fork_vitality).toFixed(1)}`).join(' ');
  }

  return (
    <aside className="pointer-events-auto w-[360px] max-w-[92vw] max-h-[62vh] flex flex-col rounded-2xl border border-cyan-400/25 bg-slate-950/90 backdrop-blur-md p-3 shadow-2xl text-xs">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
          <h2 className="text-sm font-semibold text-cyan-100">Analytics Lab · DuckDB</h2>
          <span className="text-[10px] font-mono text-slate-400">{queryMs.toFixed(1)} ms</span>
        </div>
        <button
          type="button"
          onClick={() => setAnalyticsLabOpen(false)}
          className="px-2 py-0.5 rounded border border-slate-700 text-slate-400 hover:text-slate-100"
          aria-label="Close Analytics Lab"
        >
          ×
        </button>
      </div>

      {/* Tier 1-3 Navigation Tabs */}
      <div className="grid grid-cols-4 gap-1 py-2 text-[11px]">
        {(
          [
            ['drift', 'Drift'],
            ['lineage', 'Lineage'],
            ['keystone', 'Keystone'],
            ['compare', 'Compare'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`py-1 rounded-lg border font-medium transition-colors ${
              tab === id
                ? id === 'keystone' || id === 'compare'
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                  : 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tier 2 Drift Radar */}
      {tab === 'drift' && (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-emerald-300">
              Calm: {counts.calm}
            </div>
            <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-2 py-1 text-amber-200">
              Watch: {counts.watch}
            </div>
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-rose-200">
              Alert: {counts.alert}
            </div>
          </div>

          {items.map((item) => {
            const badgeCls =
              item.status === 'alert'
                ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                : item.status === 'watch'
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';

            return (
              <div
                key={item.organism_id}
                className="rounded-xl border border-slate-800 bg-slate-900/75 p-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-100">{item.species_id}</span>{' '}
                    <span className="font-mono text-slate-400">({item.organism_id})</span>
                  </div>
                  <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] uppercase ${badgeCls}`}>
                    {item.status} · {item.psi_score.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>μ={item.mean.toFixed(2)} · {item.schema_out || 'neutral'}</span>
                  <span>
                    {item.watch_tick !== null ? `Watch t${item.watch_tick}` : 'Calm'}
                    {item.alert_tick !== null ? ` · Alert t${item.alert_tick}` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <svg viewBox="0 0 128 24" className="w-32 h-5">
                    {item.hist_8.map((v, i) => {
                      const bh = Math.max(2, Math.min(20, BASELINE[i] * 70));
                      const h = Math.max(2, Math.min(20, v * 70));
                      return (
                        <g key={i}>
                          <rect x={i * 16} y={22 - bh} width={12} height={bh} fill="none" stroke="#475569" strokeWidth={1} />
                          <rect
                            x={i * 16}
                            y={22 - h}
                            width={12}
                            height={h}
                            fill={item.status === 'alert' ? '#f43f5e' : item.status === 'watch' ? '#fbbf24' : '#22d3ee'}
                            fillOpacity={0.85}
                          />
                        </g>
                      );
                    })}
                  </svg>
                  <button
                    type="button"
                    onClick={() => handleTraceOrganism(item.organism_id)}
                    className="px-2 py-0.5 rounded border border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 text-[10px]"
                  >
                    Trace 3D
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tier 1 Lineage DAG */}
      {tab === 'lineage' && (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {!activeLineage || !selectedId ? (
            <div className="py-8 text-center text-slate-400">
              Select any organism on the reef (or click &ldquo;Trace 3D&rdquo;) to inspect its upstream DAG.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-2 space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-amber-200 font-semibold">Target: {activeLineage.target_id}</span>
                  <span className="text-slate-300">{activeLineage.query_ms.toFixed(1)} ms</span>
                </div>
                {activeLineage.root_cause && (
                  <div className="text-slate-100 text-[11px]">
                    Root Cause: <span className="font-mono text-amber-300">{activeLineage.root_cause.organism_id}</span> — {activeLineage.root_cause.reason}
                  </div>
                )}
              </div>
              {activeLineage.edges.map((e) => (
                <div
                  key={e.edge_id}
                  className="rounded-lg border border-slate-800 bg-slate-900/75 px-2.5 py-1.5 font-mono text-[10px] space-y-0.5"
                >
                  <div className="flex justify-between text-cyan-200">
                    <span>{e.src_id} → {e.dst_id}</span>
                    <span>{e.schema_signature}</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Vol {e.record_volume.toFixed(1)} · Lat {e.age_latency.toFixed(1)}t</span>
                    <span className={e.backpressure > 0.6 || e.corruption_rate > 0.12 ? 'text-rose-300' : ''}>
                      BP {(e.backpressure * 100).toFixed(0)}% · Corr {(e.corruption_rate * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {/* Tier 3 NetworkX Keystone Centrality */}
      {tab === 'keystone' && (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/12 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold text-amber-200">NetworkX Keystone Bridge</div>
                <div className="font-mono text-slate-200 text-[11px]">
                  {centralityData?.keystone_node
                    ? `${centralityData.keystone_node.species_id} (${centralityData.keystone_id})`
                    : 'Computing graph centrality...'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleSpotlightKeystone}
                className="px-2.5 py-1 rounded-lg border border-amber-400/60 bg-amber-500/25 text-amber-100 hover:bg-amber-500/35 text-[11px] font-medium"
              >
                Keystone Lens
              </button>
            </div>
            <div className="flex gap-3 font-mono text-[10px] text-amber-300/90">
              <span>Cut Vertices: {centralityData?.articulation_points.length ?? 0}</span>
              <span>
                Fragility: {centralityData?.keystone_node ? `${(centralityData.keystone_node.fragility_score * 100).toFixed(0)}%` : '—'}
              </span>
            </div>
          </div>

          {centralityData?.nodes.map((node) => (
            <div
              key={node.organism_id}
              className="rounded-lg border border-slate-800 bg-slate-900/75 px-2.5 py-1.5 space-y-0.5 font-mono text-[10px]"
            >
              <div className="flex items-center justify-between text-slate-100">
                <span>
                  {node.species_id} <span className="text-slate-400">({node.organism_id})</span>
                </span>
                <span className="text-amber-300 font-semibold">
                  Frag {(node.fragility_score * 100).toFixed(0)}%
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>
                  BW {node.betweenness.toFixed(2)} · Deg {node.in_degree}→{node.out_degree} · Exp {node.downstream_consumers}
                </span>
                {node.is_articulation_point && (
                  <span className="px-1.5 py-0.2 rounded border border-rose-500/40 bg-rose-500/15 text-rose-200">
                    Cut Vertex
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tier 3 Counterfactual Forking A/B Lab */}
      {tab === 'compare' && (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Branch A (Base)</label>
              <select
                value={baseId}
                onChange={(e) => setBaseId(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-200 font-mono text-[10px]"
              >
                {availableRuns.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.name} (t{r.current_tick})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">Branch B (Fork)</label>
              <select
                value={forkId}
                onChange={(e) => setForkId(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-200 font-mono text-[10px]"
              >
                <option value="">— Select Fork —</option>
                {availableRuns.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.name} (t{r.current_tick})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleForkFromLab}
              className="flex-1 py-1 rounded border border-violet-400/50 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 font-medium"
            >
              Fork Current Run
            </button>
            <button
              type="button"
              onClick={handleAdvanceBoth}
              disabled={!baseId || !forkId || steppingBoth}
              className="flex-1 py-1 rounded border border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 font-medium"
            >
              {steppingBoth ? 'Stepping...' : 'Step Both +10t'}
            </button>
          </div>

          {compareData && (
            <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/75 p-2.5">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-slate-300">
                  Fork @ t{compareData.fork_tick} · {compareData.summary.aligned_count} aligned ticks
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded border uppercase text-[10px] ${
                    compareData.summary.winner === 'fork'
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                      : compareData.summary.winner === 'base'
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-slate-700 bg-slate-800 text-slate-300'
                  }`}
                >
                  Winner: {compareData.summary.winner}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
                <div className="rounded bg-slate-950/70 p-1.5">
                  <div className="text-slate-400">ΔVitality</div>
                  <div className={compareData.summary.final_delta_vitality >= 0 ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                    {compareData.summary.final_delta_vitality >= 0 ? '+' : ''}
                    {(compareData.summary.final_delta_vitality * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="rounded bg-slate-950/70 p-1.5">
                  <div className="text-slate-400">ΔToxicity</div>
                  <div className={compareData.summary.final_delta_toxicity <= 0 ? 'text-emerald-300 font-semibold' : 'text-lime-300 font-semibold'}>
                    {compareData.summary.final_delta_toxicity >= 0 ? '+' : ''}
                    {(compareData.summary.final_delta_toxicity * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="rounded bg-slate-950/70 p-1.5">
                  <div className="text-slate-400">ΔPSI Drift</div>
                  <div className={compareData.summary.final_delta_psi <= 0 ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                    {compareData.summary.final_delta_psi >= 0 ? '+' : ''}
                    {compareData.summary.final_delta_psi.toFixed(3)}
                  </div>
                </div>
              </div>

              {baseVitPath && forkVitPath ? (
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-mono text-slate-400">
                    <span>Vitality A/B Trajectory</span>
                    <span>
                      <span className="text-slate-400">--- A</span> · <span className="text-cyan-300">— B</span>
                    </span>
                  </div>
                  <svg viewBox="0 0 280 66" className="w-full h-16">
                    <path d={baseVitPath} fill="none" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="4 3" />
                    <path d={forkVitPath} fill="none" stroke="#22d3ee" strokeWidth="2.2" strokeLinecap="round" />
                  </svg>
                </div>
              ) : (
                <div className="text-[11px] text-slate-400 text-center py-2">
                  Click &ldquo;Step Both +10t&rdquo; to generate aligned post-fork points.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
