export type OrganismRole = 'producer' | 'transformer' | 'storage' | 'decomposer' | 'consumer';
export type FaunaType = 'signal_spores' | 'scavenger_motes' | 'drift_mites';
export type ActiveTool = 'inspect' | 'seed' | 'snip' | 'nudge' | 'uproot';
export type FieldOverlay = 'natural' | 'energy' | 'toxicity' | 'lineage' | 'keystone';

export interface RunSummary {
  run_id: string;
  name: string;
  mode: 'progression' | 'sandbox';
  seed: number;
  parent_run_id: string | null;
  fork_tick: number | null;
  current_tick: number;
  maturity_stage: number;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SpeciesInfo {
  species_id: string;
  name: string;
  role: OrganismRole;
  unlock_stage: number;
  biomass_cost: number;
  energy_demand: number;
  base_throughput: number;
  buffer_capacity: number;
  retention_ttl: number;
  clean_efficiency: number;
  default_schema: string;
}

export interface OrganismDto {
  organism_id: string;
  species_id: string;
  role: OrganismRole;
  x: number;
  z: number;
  health: number;
  bio_energy_draw: number;
  efficiency: number;
  buffer_fill: number;
  local_toxicity: number;
  psi_score: number;
  mean: number;
  std: number;
  hist_8: number[];
  schema_out: string;
}

export interface TendrilDto {
  edge_id: string;
  src_id: string;
  dst_id: string;
  thickness: number;
  capacity: number;
  last_volume: number;
  last_latency: number;
  backpressure: number;
  null_rate: number;
  duplicate_rate: number;
  corruption_rate: number;
  schema_signature: string;
  is_overflow: boolean;
}

export interface NudgeDto {
  nudge_id: string;
  x: number;
  z: number;
  radius: number;
  remaining_ticks: number;
  boost: number;
}

export interface FaunaAnchorDto {
  fauna_type: FaunaType;
  x: number;
  z: number;
  target_x: number;
  target_z: number;
  count: number;
  intensity: number;
}

export interface ReefSummaryDto {
  tick: number;
  maturity_stage: number;
  apex_vitality: number;
  total_biomass: number;
  mean_toxicity: number;
  active_organisms: number;
  active_tendrils: number;
  active_shock: string;
  disturbance_phase?: 'calm' | 'precursor' | 'active';
  disturbance_event?: string;
  disturbance_intensity?: number;
  disturbance_eta?: number;
  brownout_zone?: [number, number, number] | null;
  stage1_streak?: number;
  stage2_streak?: number;
  stage3_streak?: number;
  healthy_canopies?: number;
  healthy_crowns?: number;
  weaver_active?: boolean;
}

export interface KeyframeMessage {
  type: 'keyframe';
  run_id: string;
  tick_id: number;
  mode: 'progression' | 'sandbox';
  seed: number;
  grid_size: number;
  world_span: number;
  terrain_height: number[];
  summary: ReefSummaryDto;
  organisms: OrganismDto[];
  tendrils: TendrilDto[];
  nudges: NudgeDto[];
  fauna_anchors: FaunaAnchorDto[];
}

export interface AlertDto {
  tick: number;
  kind: string;
  severity?: string;
  organism_id?: string;
  value: number;
}

export interface MilestoneDto {
  tick: number;
  stage: number;
  name: string;
}

export interface TickDeltaMessage {
  type: 'tick_delta';
  tick_id: number;
  prev_tick_id: number;
  summary: ReefSummaryDto;
  organisms_upsert: OrganismDto[];
  organisms_removed: string[];
  tendrils_upsert: TendrilDto[];
  tendrils_removed: string[];
  nudges: NudgeDto[];
  fauna_anchors: FaunaAnchorDto[];
  alerts: AlertDto[];
  milestones: MilestoneDto[];
}

export interface OrganismTelemetryPoint {
  tick: number;
  health: number;
  bio_energy_draw: number;
  efficiency: number;
  buffer_fill: number;
  local_toxicity: number;
  psi_score: number;
  mean: number;
  std: number;
  hist_8: number[];
  ewma_health?: number;
  health_ucl?: number;
  health_lcl?: number;
  ewma_psi?: number;
  psi_ucl?: number;
  ewma_toxicity?: number;
  toxicity_ucl?: number;
  ewma_buffer?: number;
  buffer_ucl?: number;
}

export interface EwmaAlertDto {
  tick: number;
  metric: string;
  value: number;
  threshold: number;
  direction: string;
}

export interface OrganismTelemetryResponse {
  run_id: string;
  organism_id: string;
  count: number;
  ewma_lambda?: number;
  drift_status?: 'calm' | 'watch' | 'alert';
  ewma_alerts?: EwmaAlertDto[];
  series: OrganismTelemetryPoint[];
  latest: OrganismTelemetryPoint | null;
}

export interface LineageNodeDto {
  organism_id: string;
  species_id: string;
  role: OrganismRole;
  x: number;
  z: number;
  health: number;
  efficiency: number;
  local_toxicity: number;
  psi_score: number;
  schema_out: string;
  hops_from_target: number;
  cumulative_latency: number;
}

export interface LineageEdgeDto {
  edge_id: string;
  src_id: string;
  dst_id: string;
  schema_signature: string;
  record_volume: number;
  age_latency: number;
  backpressure: number;
  null_rate: number;
  duplicate_rate: number;
  corruption_rate: number;
  is_overflow: boolean;
}

export interface LineageRootCauseDto {
  organism_id: string;
  species_id: string;
  role: OrganismRole;
  x: number;
  z: number;
  hops_from_target: number;
  psi_score: number;
  local_toxicity: number;
  corruption_rate: number;
  severity_score: number;
  reason: string;
}

export interface LineageResponseDto {
  run_id: string;
  target_id: string;
  tick: number;
  nodes: LineageNodeDto[];
  edges: LineageEdgeDto[];
  upstream_org_ids: string[];
  upstream_edge_ids: string[];
  cumulative_latency: number;
  root_cause: LineageRootCauseDto | null;
  query_ms: number;
}

export interface DriftRadarItemDto {
  organism_id: string;
  species_id: string;
  role: OrganismRole;
  x: number;
  z: number;
  health: number;
  psi_score: number;
  status: 'calm' | 'watch' | 'alert';
  above_threshold: boolean;
  mean: number;
  std: number;
  schema_out: string;
  hist_8: number[];
  baseline_hist_8: number[];
  bin_deltas: number[];
  watch_tick: number | null;
  alert_tick: number | null;
  peak_psi: number;
}

export interface DriftRadarResponseDto {
  run_id: string;
  tick: number;
  threshold: number;
  counts: {
    calm: number;
    watch: number;
    alert: number;
  };
  query_ms: number;
  items: DriftRadarItemDto[];
}

export interface CentralityNodeDto {
  organism_id: string;
  species_id: string;
  role: OrganismRole;
  x: number;
  z: number;
  health: number;
  psi_score: number;
  betweenness: number;
  in_degree: number;
  out_degree: number;
  is_articulation_point: boolean;
  downstream_consumers: number;
  fragility_score: number;
}

export interface CentralityResponseDto {
  run_id: string;
  tick: number;
  query_ms: number;
  keystone_id: string | null;
  keystone_node: CentralityNodeDto | null;
  articulation_points: string[];
  keystone_org_ids: string[];
  keystone_edge_ids: string[];
  nodes: CentralityNodeDto[];
}

export interface ComparePointDto {
  tick: number;
  base_vitality: number;
  fork_vitality: number;
  delta_vitality: number;
  base_toxicity: number;
  fork_toxicity: number;
  delta_toxicity: number;
  base_psi: number;
  fork_psi: number;
  delta_psi: number;
  base_biomass: number;
  fork_biomass: number;
}

export interface CompareSummaryDto {
  aligned_count: number;
  latest_tick: number;
  final_delta_vitality: number;
  final_delta_toxicity: number;
  final_delta_psi: number;
  mean_delta_vitality: number;
  mean_delta_toxicity: number;
  mean_delta_psi: number;
  winner: 'fork' | 'base' | 'tie';
}

export interface CompareResponseDto {
  base_run_id: string;
  fork_run_id: string;
  base_name: string;
  fork_name: string;
  fork_tick: number;
  query_ms: number;
  summary: CompareSummaryDto;
  aligned_series: ComparePointDto[];
}

export interface ForkResponseDto {
  run: RunSummary;
  keyframe: KeyframeMessage;
}
