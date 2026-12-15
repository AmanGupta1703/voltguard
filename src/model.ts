export const settingKeys = ['display', 'sleep', 'minimum', 'maximum'] as const;
export type Key = (typeof settingKeys)[number];
export type Settings = Partial<Record<Key, number>>;
export interface Plan {
  id: string;
  name: string;
  dc: Settings;
  ac: Settings;
}
export interface Machine {
  model: string;
  cpu: string;
  cores: number | null;
  ramGB: number | null;
  os: string;
  disks: string[];
  admin: boolean | null;
}
export interface Task {
  pid: number;
  name: string;
  cpu: number | null;
  mb: number | null;
  background: boolean | null;
}
export interface Sample {
  at: number;
  state: 'charging' | 'discharging' | 'plugged in' | 'full' | 'unknown' | 'absent';
  percent: number | null;
  chargeW: number | null;
  dischargeW: number | null;
  designWh: number | null;
  fullWh: number | null;
  remainingWh: number | null;
  cycles: number | null;
  minutes: number | null;
  runtimeSource: 'OS' | 'rate' | null;
  health: number | null;
  wear: number | null;
  cpu: number | null;
  memory: number | null;
}
export interface Snapshot {
  sample: Sample;
  machine: Machine;
  tasks: Task[];
  startup: string[];
  requests: string[];
  plan: Plan | null;
  warnings: string[];
}
export interface CapacityPoint {
  date: string;
  fullWh: number;
  designWh: number | null;
}
export interface UsagePoint {
  date: string;
  source: string;
  remainingWh: number | null;
  percent: number | null;
}
export interface Native {
  capacities: CapacityPoint[];
  usage: UsagePoint[];
  cycles: number | null;
  designWh: number | null;
  fullWh: number | null;
  energy: { level: string; title: string }[];
  warnings: string[];
}
export type ReportKind = 'battery' | 'energy' | 'both';
export interface Provider {
  readonly simulated: boolean;
  snapshot(): Promise<Snapshot>;
  sample(): Promise<Sample>;
  native(kind: ReportKind): Promise<Native>;
  plan(): Promise<Plan>;
  set(id: string, key: Key, value: number): Promise<void>;
  activate(id: string): Promise<void>;
  stop(): void;
}
export function emptyNative(): Native {
  return {
    capacities: [],
    usage: [],
    cycles: null,
    designWh: null,
    fullWh: null,
    energy: [],
    warnings: [],
  };
}
export function clean(x: unknown, fallback = 'unknown', limit = 240): string {
  return typeof x === 'string' && x.trim()
    ? x
        .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .trim()
        .slice(0, limit)
    : fallback;
}
export function number(x: unknown, max = Number.MAX_SAFE_INTEGER, min = 0): number | null {
  if (typeof x === 'string' && /^\d+(\.\d+)?$/.test(x.trim())) x = Number(x);
  return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : null;
}
export function round(v: number) {
  return Math.round(v * 10) / 10;
}
export function derive(s: Sample): Sample {
  const health = s.designWh && s.fullWh ? round((100 * s.fullWh) / s.designWh) : null;
  let minutes = s.minutes,
    runtimeSource = s.runtimeSource;
  const wh =
    s.remainingWh ?? (s.fullWh && s.percent !== null ? (s.fullWh * s.percent) / 100 : null);
  if (s.state === 'discharging' && minutes === null && wh !== null && s.dischargeW) {
    minutes = Math.round((60 * wh) / s.dischargeW);
    if (minutes > 10080) minutes = null;
    else runtimeSource = 'rate';
  }
  return {
    ...s,
    minutes,
    runtimeSource,
    health,
    wear: health === null ? null : Math.max(0, round(100 - health)),
  };
}
export function supplement(s: Sample, n: Native): Sample {
  if (s.state === 'absent') return s;
  return derive({
    ...s,
    designWh: s.designWh ?? n.designWh,
    fullWh: s.fullWh ?? n.fullWh,
    cycles: s.cycles ?? n.cycles,
  });
}
