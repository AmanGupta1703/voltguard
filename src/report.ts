import { duration, fmt, sorted, type Report } from './analysis.js';
import { settingKeys } from './model.js';
import { value, labels } from './profiles.js';

function content(r: Report) {
  const { snapshot: s, native: n } = r,
    b = s.sample,
    m = s.machine;
  const metrics = [
    ['Charge', fmt(b.percent, '%'), b.state],
    ['Health', fmt(b.health, '%'), fmt(b.wear, '% wear')],
    ['Discharge', fmt(b.dischargeW, ' W'), 'Battery sensor'],
    [
      'Runtime',
      duration(b.minutes),
      b.runtimeSource === 'OS'
        ? 'Windows estimate'
        : b.runtimeSource
          ? 'Rate estimate'
          : 'Unavailable',
    ],
  ];
  const specs = [
    ['Device', m.model],
    ['OS', m.os],
    ['Processor', m.cpu],
    ['Logical CPUs', fmt(m.cores)],
    ['Memory', fmt(m.ramGB, ' GiB')],
    ['Storage', m.disks.join(', ') || 'n/a'],
    ['CPU load', fmt(b.cpu, '%')],
    ['RAM used', fmt(b.memory, '%')],
    ['Design', fmt(b.designWh, ' Wh')],
    ['Full charge', fmt(b.fullWh, ' Wh')],
    ['Remaining', fmt(b.remainingWh, ' Wh')],
    ['Cycles', fmt(b.cycles)],
    ['Charge rate', fmt(b.chargeW, ' W')],
    ['Active plan', s.plan?.name ?? 'n/a'],
  ];
  const settings = settingKeys.map((k) => [
    labels[k],
    value(k, s.plan?.dc[k]),
    value(k, s.plan?.ac[k]),
  ]);
  const tasks = sorted(s.tasks)
    .slice(0, 10)
    .map((t) => [
      t.name,
      String(t.pid),
      fmt(t.cpu, '%'),
      fmt(t.mb),
      t.background === null ? 'n/a' : t.background ? 'Yes' : 'No',
    ]);
  const sections: [string, string[]][] = [
    ['Recommended checks', r.recommendations],
    ['Power requests', s.requests],
    ['Startup entries', s.startup],
    ['Windows energy findings', n.energy.map((v) => v.level + ' · ' + v.title)],
    ['Collection notes', [...s.warnings, ...n.warnings]],
  ];
  const t = r.trend;
  const note = `${t.points} local trend samples · Health change ${fmt(t.healthChangePoints, ' pp')} · Capacity change ${fmt(t.capacityChangeWh, ' Wh')} · Mean draw ${fmt(t.meanDischargeW, ' W')}`;
  return { metrics, specs, settings, tasks, sections, note };
}
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const md = (s: string) => escape(s).replace(/([\\|[\]*_#()`!])/g, '\\$1');
const disclaimer =
  'CPU, memory and power requests suggest possible causes. They do not measure per-process energy. Runtime depends on workload. Missing measurements appear as n/a.';
export function markdown(r: Report) {
  const { metrics, specs, settings, tasks, sections, note } = content(r);
  const table = (headers: string[], rows: string[][]) =>
    [headers, headers.map(() => '---'), ...rows]
      .map((row) => '| ' + row.map(md).join(' | ') + ' |')
      .join('\n');
  return (
    [
      '# VoltGuard / Battery diagnostics',
      r.source + ' · ' + r.created,
      table(['Metric', 'Value', 'Context'], metrics),
      disclaimer,
      '## System and battery',
      table(['Item', 'Reading'], specs),
      '## Power plan',
      table(['Setting', 'Battery', 'Plugged in'], settings),
      '## Process activity',
      table(['Name', 'PID', 'CPU', 'Private MiB', 'No window'], tasks),
      '## Trends',
      note,
      table(
        ['Date', 'Full', 'Design'],
        r.native.capacities
          .slice(-12)
          .map((c) => [c.date, fmt(c.fullWh, ' Wh'), fmt(c.designWh, ' Wh')]),
      ),
      table(
        ['Time', 'Source', 'Remaining', 'Charge'],
        r.native.usage
          .slice(-12)
          .map((u) => [u.date, u.source, fmt(u.remainingWh, ' Wh'), fmt(u.percent, '%')]),
      ),
      ...sections
        .filter(([, items]) => items.length)
        .map(
          ([title, items]) => '## ' + title + '\n\n' + items.map((x) => '- ' + md(x)).join('\n'),
        ),
    ].join('\n\n') + '\n'
  );
}
function chart(title: string, points: [string, number | null][], unit: string, color: string) {
  const valid = points.filter((p): p is [string, number] => p[1] !== null);
  const lo = Math.min(...valid.map((p) => p[1])),
    hi = Math.max(...valid.map((p) => p[1]));
  const path = valid
    .map(
      ([, n], i) =>
        (i ? 'L' : 'M') +
        (10 + (i * 480) / Math.max(1, valid.length - 1)).toFixed(1) +
        ',' +
        (hi === lo ? 68 : 120 - (104 * (n - lo)) / (hi - lo)).toFixed(1),
    )
    .join(' ');
  return `<article><h3>${title}</h3>${
    valid.length < 2
      ? '<p>Two readings needed. Collect a monitoring session or include a Windows battery report.</p>'
      : `
 <p>${fmt(lo, unit)} – ${fmt(hi, unit)} · ${valid.length} readings</p>
 <svg viewBox="0 0 500 140" role="img" aria-label="${title} by observation order">
 <path d="M10 16H490M10 68H490M10 120H490" stroke="#dbe5ed" stroke-dasharray="4 5"/>
 <path d="${path} L490 134 L10 134 Z" fill="${color}" opacity=".09"/>
 <path d="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/></svg>
 <small>${escape(valid[0]![0])} &rarr; ${escape(valid.at(-1)![0])}</small>`
  }</article>`;
}
const css = `
*{box-sizing:border-box}body{margin:0;background:#f0f5f7;color:#163044;font:15px/1.55 system-ui,sans-serif}
main{max-width:1060px;margin:auto;padding:32px 4%}header{background:#102d41;color:#fff;padding:32px;border-radius:24px}
header b{color:#7ae6cd;letter-spacing:3px}h1{font-size:clamp(26px,5vw,40px);margin:22px 0 4px;line-height:1.2;letter-spacing:-1px}
h2{font-size:21px;margin:26px 0 12px}h3{font-size:16px;margin:0}small,p{color:#486074}header small{color:#c5dbe8}
.grid,.cards{display:grid;gap:14px;grid-template-columns:repeat(2,minmax(0,1fr));margin:16px 0}.cards{grid-template-columns:repeat(4,minmax(0,1fr))}
article,section{overflow-wrap:anywhere;background:white;border:1px solid #dbe5ed;border-radius:16px;padding:20px;break-inside:avoid}
.cards article{border-top:4px solid #149e85}.cards strong{display:block;font-size:26px;letter-spacing:-1px}
section{margin:14px 0;overflow-x:auto}section h2{margin-top:0}svg{width:100%}ul{margin:0;padding-left:20px}li{padding:5px}
li::marker{color:#098372}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
td,th{padding:8px;text-align:left;border-bottom:1px solid #e1ebf0}th{color:#486074;background:#f6f9fb}
.badge{float:right;font-weight:bold;border-radius:6px;padding:2px 10px;background:#ffdc91;color:#172d41}
@media(max-width:740px){.grid{grid-template-columns:1fr}.cards{grid-template-columns:1fr 1fr}article,section,header{padding:14px}td,th{padding:5px}}
@media print{body{background:#fff}main{padding:0}header{print-color-adjust:exact}section{overflow:visible}}
`;
export function html(r: Report) {
  const { specs, metrics, settings, tasks, sections, note } = content(r);
  const table = (heads: string[], rows: string[][]) =>
    `<table><thead><tr>${heads.map((h) => '<th>' + h + '</th>').join('')}</tr></thead><tbody>${rows.map((row) => '<tr>' + row.map((v) => '<td>' + escape(v) + '</td>').join('') + '</tr>').join('')}</tbody></table>`;
  const list = (pair: [string, string[]]) =>
    pair[1].length
      ? `<section><h2>${pair[0]}</h2><ul>${pair[1].map((i) => '<li>' + escape(i) + '</li>').join('')}</ul></section>`
      : '';
  const history = r.history.slice(-300),
    date = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const usage = r.native.usage,
    capacities = r.native.capacities;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>VoltGuard · Battery diagnostics</title><style>${css}</style></head><body><main>
<header><span class="badge">${escape(r.source)}</span><b>VOLTGUARD</b><h1>Battery diagnostics</h1><small>${escape(r.snapshot.machine.model)} &nbsp; / &nbsp; ${escape(r.created)}</small></header>
<div class="cards">${metrics.map(([k, v, c]) => `<article><small>${escape(k!)}</small><strong>${escape(v!)}</strong>${escape(c!)}</article>`).join('')}</div>
<p>${disclaimer}</p>${list(sections[0]!)}
<h2>Battery trends</h2><p>${note}</p><div class="grid">
${
  history.length > 1
    ? chart(
        'Charge · local',
        history.map((s) => [date(s.at), s.percent]),
        '%',
        '#067c70',
      )
    : chart(
        'Remaining energy · Windows',
        usage.map((u) => [u.date, u.remainingWh]),
        ' Wh',
        '#067c70',
      )
}
${
  capacities.length > 1
    ? chart(
        'Full capacity · Windows',
        capacities.map((c) => [c.date, c.fullWh]),
        ' Wh',
        '#3d61c2',
      )
    : chart(
        'Full capacity · local',
        history.map((s) => [date(s.at), s.fullWh]),
        ' Wh',
        '#3d61c2',
      )
}
</div><small>Each step represents one available reading. Time between readings can vary.</small>
<div class="grid"><article><h3>System and battery</h3>${table(['Item', 'Reading'], specs)}</article>
<article><h3>Active plan</h3>${table(['Setting', 'Battery', 'Plugged in'], settings)}<h2>Recent Windows usage</h2>${table(
    ['Time', 'Source', 'Remaining'],
    usage.slice(-6).map((u) => [u.date, u.source, fmt(u.remainingWh, ' Wh')]),
  )}</article></div>
<section><h2>Process activity</h2>${table(['Process', 'PID', 'CPU', 'Private MiB', 'No window'], tasks)}</section>
${sections.slice(1).map(list).join('')}<small>VoltGuard · Generated locally · Review device and application names before sharing.</small>
</main></body></html>`;
}
