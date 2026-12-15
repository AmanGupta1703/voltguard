import { round, type Native, type Snapshot, type Task, type Sample } from './model.js';
export const fmt = (n: number | null | undefined, unit = '') =>
  n == null ? 'n/a' : round(n) + unit;
export const duration = (n: number | null) =>
  n === null ? 'n/a' : Math.floor(n / 60) + 'h ' + Math.round(n % 60) + 'm';
export function sorted(tasks: Task[], key: 'cpu' | 'mb' = 'cpu') {
  return tasks.toSorted((a, b) => (b[key] ?? -1) - (a[key] ?? -1) || a.pid - b.pid);
}
export function recommendations(s: Snapshot) {
  const messages: string[] = [];
  const { sample: b, tasks, plan } = s;
  if (b.state === 'absent')
    messages.push('No battery detected. Check the battery connection or Windows device status.');
  if (b.health !== null && b.health < 80)
    messages.push(
      'Full capacity is below 80% of design. Check OEM diagnostics if runtime is short. Software cannot reverse wear.',
    );
  if (b.health !== null && b.health > 110)
    messages.push(
      'Capacity exceeds design by over 10%. Confirm firmware readings with the manufacturer.',
    );
  const busy = sorted(tasks)[0],
    large = sorted(tasks, 'mb')[0];
  if (busy && (busy.cpu ?? 0) >= 10)
    messages.push(
      busy.name +
        ' used ' +
        fmt(busy.cpu, '%') +
        ' CPU. Recheck after idle and pause optional work.',
    );
  if (large && (b.memory ?? 0) >= 80)
    messages.push(
      'Memory pressure is high. Review ' +
        large.name +
        ' (' +
        fmt(large.mb, ' MiB private') +
        ') and unused tabs.',
    );
  if (tasks.some((t) => t.background && (t.cpu ?? 0) > 3))
    messages.push('A process without a main window is busy. Check background sync schedules.');
  if (s.startup.length > 0)
    messages.push(
      'Review ' +
        s.startup.length +
        ' startup entries in Settings > Apps > Startup. Keep essential tools enabled.',
    );
  if (s.requests.length)
    messages.push(
      'Power requests are active. Check calls, playback and transfers before leaving the laptop idle.',
    );
  if (plan) {
    const d = plan.dc;
    if (d.display === 0 || (d.display ?? 0) > 300)
      messages.push('Consider a five-minute display timeout on battery.');
    if (d.sleep === 0 || (d.sleep ?? 0) > 900)
      messages.push('Consider sleep after 15 idle minutes on battery if jobs allow.');
    if ((d.minimum ?? 0) > 5)
      messages.push('Preview a lower minimum processor state for idle periods.');
    if (d.maximum === 100)
      messages.push(
        'Test Battery Saver during light workloads and compare drain over similar sessions.',
      );
  }
  if (!messages.length)
    messages.push(
      'Repeat a monitored session with a consistent workload and brightness to compare discharge.',
    );
  return messages;
}
function delta(samples: Sample[], key: 'health' | 'fullWh' | 'percent') {
  const a = samples.find((s) => s[key] !== null),
    b = samples.findLast((s) => s[key] !== null);
  return !a || !b || a.at >= b.at ? null : round(b[key]! - a[key]!);
}
export function trend(samples: Sample[]) {
  const watts = samples.flatMap((s) => (s.dischargeW === null ? [] : [s.dischargeW]));
  return {
    points: samples.length,
    healthChangePoints: delta(samples, 'health'),
    capacityChangeWh: delta(samples, 'fullWh'),
    chargeChangePoints: delta(samples, 'percent'),
    meanDischargeW: watts.length ? round(watts.reduce((a, b) => a + b, 0) / watts.length) : null,
  };
}
export function reportData(
  snapshot: Snapshot,
  native: Native,
  history: Sample[],
  simulated: boolean,
) {
  return {
    schema: 1,
    source: simulated ? 'SIMULATED' : 'Windows',
    created: new Date().toISOString(),
    snapshot,
    native,
    history,
    trend: trend(history),
    recommendations: recommendations(snapshot),
  };
}
export type Report = ReturnType<typeof reportData>;
export function spark(values: (number | null)[], width: number) {
  const data = values.slice(-Math.max(1, width)),
    valid = data.filter((x) => x !== null);
  if (!valid.length) return 'No readings';
  const min = Math.min(...valid),
    max = Math.max(...valid);
  return data
    .map((n) =>
      n === null ? '·' : '▁▂▃▄▅▆▇█'[max === min ? 3 : Math.round((7 * (n - min)) / (max - min))],
    )
    .join('');
}
