import {
  clean,
  derive,
  number,
  round,
  type Plan,
  type Sample,
  type Task,
  type Machine,
  type Settings,
} from '../model.js';
export const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const fields = {
  display: ['7516b95f-f776-4464-8c53-06167f40cc99', '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e'],
  sleep: ['238c9fa8-0aad-41ed-83f4-97be242c8f20', '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'],
  minimum: ['54533251-82be-4824-96c1-47b60b740d00', '893dee8e-2bef-41e0-89c6-b55d0929964c'],
  maximum: ['54533251-82be-4824-96c1-47b60b740d00', 'bc5038f7-23e0-4960-96da-33abaf5935ec'],
} as const;
const matchGuid = new RegExp(guid.source.slice(1, -1), 'i');
export function active(text: string) {
  const id = text.match(matchGuid)?.[0].toLowerCase();
  if (!id) throw Error('Cannot identify the active Windows power plan.');
  return { id, name: clean(text.match(/\((.+)\)/)?.[1], 'Unnamed plan') };
}
export function parsePlan(text: string, id: string, name: string): Plan {
  if (active(text).id !== id) throw Error('Power plan query returned a different GUID.');
  const ac: Settings = {},
    dc: Settings = {};
  // Windows localizes the captions. Bind by setting GUID and the two trailing AC/DC indices.
  // Keep indentation to distinguish actual values from range metadata if output is cut short.
  const blocks: { id: string; indent: number; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const id = line.match(matchGuid)?.[0].toLowerCase();
    if (id) blocks.push({ id, indent: line.length - line.trimStart().length, lines: [] });
    else if (line.trim()) blocks.at(-1)?.lines.push(line);
  }
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const matches = blocks.filter((block) => block.id === fields[key][1]);
    if (matches.length !== 1) continue;
    const { lines, indent } = matches[0]!;
    const [first, last] = lines.slice(-2);
    if (!first || !last) continue;
    if ([first, last].some((line) => line.length - line.trimStart().length !== indent)) continue;
    if (/\bDC\b/i.test(first) || /\bAC\b/i.test(last)) continue;
    if ([first, last].some((line) => /\b(minimum|maximum|increment|possible)\b/i.test(line)))
      continue;
    const indices = [first, last].map((r) => r.match(/[:：]\s*0x([a-f0-9]{8})\s*$/i)?.[1]);
    if (!indices[0] || !indices[1]) continue;
    const [a, b] = indices.map((v) => parseInt(v!, 16));
    if (a === undefined || b === undefined || !validSetting(key, a) || !validSetting(key, b))
      continue;
    ac[key] = a;
    dc[key] = b;
  }
  return { id, name, ac, dc };
}
export function validSetting(key: keyof Settings, v: number) {
  return (
    Number.isInteger(v) && v >= 0 && v <= (key === 'display' || key === 'sleep' ? 0xffffffff : 100)
  );
}
export function parseRequests(text: string) {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith('['))
    .map((s) => (/^\[PROCESS\]/i.test(s) ? clean(s.split(/[\\/]/).pop()) : clean(s.split(' (')[0])))
    .slice(0, 40);
}
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
function rows(x: unknown): Row[] {
  return Array.isArray(x) ? x.filter(isRow) : isRow(x) ? [x] : [];
}
export function decode(text: string): Row {
  let x: unknown;
  try {
    x = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Invalid PowerShell JSON. Run voltguard doctor.');
  }
  if (!isRow(x) || !Array.isArray(x.batteries) || !Array.isArray(x.errors))
    throw Error('Unexpected CIM response structure.');
  return x;
}
const milli = (x: unknown, minimum = 1) => {
  const n = number(x, 1000000, minimum);
  return n === null ? null : n / 1000;
};
export function parseSample(data: Row, at = Date.now()): Sample {
  const b = rows(data.batteries),
    statuses = rows(data.status);
  const single = b.length <= 1 && statuses.length <= 1;
  const battery = single ? b[0] : undefined,
    stat = single ? statuses[0] : undefined;
  const code = number(battery?.BatteryStatus);
  const missing = !battery && !stat && single && data.batteryQueryOk === true;
  const state = missing
    ? 'absent'
    : stat?.Charging === true
      ? 'charging'
      : stat?.Discharging === true
        ? 'discharging'
        : stat?.PowerOnline === true
          ? code === 3
            ? 'full'
            : 'plugged in'
          : code === 3
            ? 'full'
            : code !== null && [6, 7, 8, 9].includes(code)
              ? 'charging'
              : code !== null && [1, 4, 5].includes(code)
                ? 'discharging'
                : code === 2
                  ? 'plugged in'
                  : 'unknown';
  const one = (x: unknown) => (!missing && single && rows(x).length === 1 ? rows(x)[0] : undefined);
  const designWh = milli(one(data.design)?.DesignedCapacity) ?? milli(battery?.DesignCapacity);
  const fullWh = milli(one(data.full)?.FullChargedCapacity) ?? milli(battery?.FullChargeCapacity);
  const remainingWh = milli(stat?.RemainingCapacity, 0);
  const percent =
    number(battery?.EstimatedChargeRemaining, 100) ??
    (remainingWh !== null && fullWh ? number(Math.round((100 * remainingWh) / fullWh), 100) : null);
  const minutes = state === 'discharging' ? number(battery?.EstimatedRunTime, 10080, 1) : null;
  const os = rows(data.os)[0],
    total = number(os?.TotalVisibleMemorySize),
    free = number(os?.FreePhysicalMemory);
  return derive({
    at,
    state,
    percent,
    chargeW: state === 'charging' ? milli(stat?.ChargeRate) : null,
    dischargeW: state === 'discharging' ? milli(stat?.DischargeRate) : null,
    designWh,
    fullWh,
    remainingWh,
    cycles: number(one(data.cycles)?.CycleCount, 100000),
    minutes,
    runtimeSource: minutes === null ? null : 'OS',
    health: null,
    wear: null,
    cpu: number(data.cpuLoad, 100),
    memory: total && free !== null && free <= total ? round(100 * (1 - free / total)) : null,
  });
}
export function parseMachine(d: Row): Machine {
  const computer = rows(d.computer)[0],
    ram = number(computer?.TotalPhysicalMemory);
  return {
    model: clean([computer?.Manufacturer, computer?.Model].filter(Boolean).join(' ')),
    cpu: clean(rows(d.processor)[0]?.Name),
    cores: number(d.cores, 4096, 1),
    ramGB: ram ? round(ram / 2 ** 30) : null,
    os: clean(rows(d.os)[0]?.Caption),
    admin: typeof d.admin === 'boolean' ? d.admin : null,
    disks: rows(d.disks).map(
      (x) =>
        clean(x.Model) + ' ' + (number(x.Size) ? Math.round(Number(x.Size) / 1e9) + ' GB' : ''),
    ),
  };
}
export function parseDetail(d: Row) {
  const machine = parseMachine(d);
  const tasks: Task[] = [];
  for (const row of rows(d.tasks)) {
    const pid = number(row.IDProcess, 0xffffffff, 1);
    if (!pid || !Number.isInteger(pid) || row.Name === '_Total') continue;
    const cpu = number(row.PercentProcessorTime),
      mem = number(row.WorkingSetPrivate);
    tasks.push({
      name: clean(row.Name),
      pid,
      cpu: cpu === null || !machine.cores ? null : round(Math.min(100, cpu / machine.cores)),
      mb: mem === null ? null : Math.round(mem / 2 ** 20),
      background: typeof row.Background === 'boolean' ? row.Background : null,
    });
  }
  const warnings = Array.isArray(d.errors) ? d.errors.map((x) => clean(x)) : [];
  if (rows(d.batteries).length > 1 || rows(d.status).length > 1)
    warnings.push(
      'Multiple batteries detected. Per-pack readings are omitted to avoid mixing packs.',
    );
  return {
    machine,
    tasks,
    startup: rows(d.startup).map((x) => clean(x.Name)),
    warnings,
    sample: parseSample(d),
  };
}
