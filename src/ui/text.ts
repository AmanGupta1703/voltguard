import { duration, fmt, recommendations, sorted, trend } from '../analysis.js';
import { settingKeys, type Snapshot, type Sample, type Plan, type Task } from '../model.js';
import { ids, labels, profiles, rationale, value } from '../profiles.js';
import type { Preview } from '../engine.js';
import type { Store } from '../storage.js';

export function summary(b: Sample) {
  return [
    fmt(b.percent, '%'),
    b.state,
    'In ' + fmt(b.chargeW, ' W'),
    'Out ' + fmt(b.dischargeW, ' W'),
    'ETA ' + duration(b.minutes) + (b.runtimeSource ? ' (' + b.runtimeSource + ')' : ''),
    'CPU ' + fmt(b.cpu, '%'),
    'RAM ' + fmt(b.memory, '%'),
  ].join('  |  ');
}
export function health(b: Sample) {
  return [
    'Health ' + fmt(b.health, '%') + '   Wear ' + fmt(b.wear, '%') + '   Cycles ' + fmt(b.cycles),
    'Capacity   ' +
      fmt(b.remainingWh, ' Wh remaining') +
      '   ' +
      fmt(b.fullWh, ' Wh full') +
      '   ' +
      fmt(b.designWh, ' Wh design'),
  ].join('\n');
}
export function identity({ machine: m }: Snapshot) {
  return [
    m.model + '  /  ' + m.os,
    m.cpu + '  /  ' + fmt(m.cores, ' logical CPUs') + '  /  ' + fmt(m.ramGB, ' GiB RAM'),
    m.disks.join('  /  '),
  ]
    .filter(Boolean)
    .join('\n');
}
export function planText(plan: Plan | null) {
  return !plan
    ? 'Active plan unavailable'
    : [
        plan.name + '  ' + plan.id,
        '                       Battery      Plugged in',
        ...settingKeys.map(
          (k) => labels[k].padEnd(23) + value(k, plan.dc[k]).padEnd(13) + value(k, plan.ac[k]),
        ),
      ].join('\n');
}
export function table(tasks: Task[], max: number, key: 'cpu' | 'mb') {
  return [
    '    PID     CPU   Private MiB   No window   Process',
    ...sorted(tasks, key)
      .slice(0, max)
      .map(
        (t) =>
          `${String(t.pid).padStart(7)} ${fmt(t.cpu, '%').padStart(7)} ${fmt(t.mb).padStart(13)}   ${(t.background === null ? '?' : t.background ? 'yes' : 'no').padEnd(11)} ${t.name}`,
      ),
    'CPU and private working set are indicators only. No window is a background heuristic.',
  ].join('\n');
}
export function bullets(items: string[], fallback = 'No entries reported.') {
  return items.length ? items.map((x) => '  - ' + x).join('\n') : fallback;
}
export function diagnose(s: Snapshot) {
  return [
    identity(s),
    summary(s.sample) + '\n' + health(s.sample),
    'Power plan\n' + planText(s.plan),
    'Process activity\n' + table(s.tasks, 8, 'cpu'),
    'Largest private working sets\n' + table(s.tasks, 3, 'mb'),
    'Startup entries\n' + bullets(s.startup),
    'Windows power requests\n' + bullets(s.requests),
    'Possible contributors and next steps (inferred, no per-process watts)\n' +
      bullets(recommendations(s)),
  ].join('\n\n');
}
export function profileList() {
  return ids
    .map((id) => {
      const p = profiles[id];
      return `${id.padEnd(20)} ${p.use}\n                     ${settingKeys.map((k) => labels[k] + ' ' + value(k, p.values[k])).join('  /  ')}`;
    })
    .join('\n\n');
}
export function previewText(view: Preview) {
  return [
    view.action.toUpperCase() + '  /  ' + profiles[view.profile].label,
    'Active plan  ' + view.plan.name + '  ' + view.plan.id,
    'Battery only. All listed changes may require administrator rights under Windows policy.\nNo elevation will be requested.',
    ...view.changes.map((c) => {
      const [benefit, cost] = rationale(c);
      return `\n${labels[c.key]}   ${value(c.key, c.from)}  ->  ${value(c.key, c.to)}\n  Benefit   ${benefit}\n  Tradeoff  ${cost}`;
    }),
    view.missing.length
      ? '\nSkipped (unavailable or inconsistent)  ' + view.missing.join(', ')
      : '',
    !view.changes.length
      ? view.action === 'recover'
        ? 'Verify and finalize incomplete transaction.'
        : 'No supported changes needed.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
export function historyText(store: Store) {
  const events = store.events(),
    { samples, sessions, skipped } = store.history(),
    t = trend(samples);
  return [
    'History  /  ' + store.dir,
    `${t.points} trend samples   Health change ${fmt(t.healthChangePoints, ' pp')}   Full capacity change ${fmt(t.capacityChangeWh, ' Wh')}   Mean draw ${fmt(t.meanDischargeW, ' W')}`,
    'Recent monitoring sessions (UTC)',
    bullets(
      sessions
        .slice(-12)
        .map(
          (s) =>
            `${new Date(s.start).toISOString()}  ${s.state}  ${fmt(s.from, '%')} -> ${fmt(s.to, '%')}  ${Math.round((s.end - s.start) / 60000)} min  (${s.count} samples)`,
        ),
      'No samples yet. Start voltguard monitor to record.',
    ),
    'Change history (UTC)',
    bullets(
      events.map(
        (e) =>
          `${new Date(e.at).toISOString()}   ${e.kind} ${e.profile}   ${e.status}   ${e.id.slice(0, 8)}\n    ${e.changes.map((c) => labels[c.key] + ' ' + value(c.key, c.from) + ' -> ' + value(c.key, c.to)).join(', ')}\n    Draw before/after  ${fmt(e.before?.dischargeW, ' W')} / ${fmt(e.after?.dischargeW, ' W')} (instantaneous)`,
      ),
    ),
    skipped ? `Skipped ${skipped} invalid records.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
