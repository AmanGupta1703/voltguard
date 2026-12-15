import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { clean, emptyNative, number, type Native } from '../model.js';

type Row = Record<string, unknown>;
function object(x: unknown): x is Row {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
function children(x: unknown): [string, Row][] {
  if (!object(x)) return [];
  return Object.entries(x).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value]).filter(object).map((v): [string, Row] => [key, v]),
  );
}
function* walk(x: Row, depth = 0): Generator<[string, Row]> {
  if (depth > 30) throw Error('Native report nesting is too deep.');
  for (const pair of children(x)) {
    yield pair;
    yield* walk(pair[1], depth + 1);
  }
}
function wh(x: unknown, min = 1) {
  const n = number(x, 1000000, min);
  return n === null ? null : n / 1000;
}
function parse(text: string, root: string): Row {
  if (
    text.length > 16 * 1024 * 1024 ||
    /<!DOCTYPE|<!ENTITY/i.test(text) ||
    XMLValidator.validate(text) !== true
  )
    throw Error('Invalid or unsafe Windows report XML.');
  const parsed: unknown = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    attributeNamePrefix: '',
    parseTagValue: false,
    processEntities: false,
  }).parse(text);
  if (!object(parsed) || !object(parsed[root]))
    throw Error('Missing Windows ' + root + ' element.');
  return parsed[root];
}
export function batteryXml(text: string): Native {
  const root = parse(text, 'BatteryReport'),
    out = emptyNative();
  const packs = children(root.Batteries).filter(([k]) => k === 'Battery');
  if (packs.length === 1) {
    const pack = packs[0]![1];
    out.designWh = wh(pack.DesignCapacity);
    out.fullWh = wh(pack.FullChargeCapacity ?? pack.FullChargedCapacity);
    out.cycles = number(pack.CycleCount, 100000);
  } else if (packs.length > 1)
    out.warnings.push('Windows report contains multiple batteries. Pack totals omitted.');
  for (const [key, x] of walk(root)) {
    const date = clean(
      x.StartDate ?? x.Date ?? x.StartTime ?? x.Timestamp ?? x.Time ?? x.StartDateTime,
      '',
    );
    if (!date) continue;
    const fullWh = wh(x.FullChargeCapacity ?? x.FullChargedCapacity);
    if (fullWh !== null && key !== 'Battery')
      out.capacities.push({ date, fullWh, designWh: wh(x.DesignCapacity) });
    const remainingWh = wh(
      x.CapacityRemaining ?? x.RemainingCapacity ?? x.ChargeCapacity ?? x.Capacity,
      0,
    );
    const percent = number(x.ChargeRemaining ?? x.RemainingPercentage ?? x.Percent, 100);
    if (remainingWh !== null || percent !== null)
      out.usage.push({
        date,
        source: clean(
          x.PowerSource ?? x.Source ?? (x.Ac === '1' ? 'AC' : x.Ac === '0' ? 'Battery' : x.State),
        ),
        remainingWh,
        percent,
      });
  }
  out.usage = out.usage.slice(-100);
  out.capacities = out.capacities.slice(-365);
  if (!packs.length && !out.usage.length && !out.capacities.length)
    out.warnings.push('No recognized battery records in Windows report.');
  return out;
}
export function energyXml(text: string): Native {
  const root = parse(text, 'EnergyReport'),
    out = emptyNative();
  function visit(x: Row, level = '', depth = 0) {
    if (depth > 30) throw Error('Energy report nesting is too deep.');
    for (const [k, v] of children(x)) {
      const severity = /^(errors?|warnings?|information)$/i.test(k)
        ? k
        : clean(v.Severity ?? v.Level, level);
      const title = clean(
        v.Title ?? v.FriendlyName ?? v.Name ?? v.Description ?? v.Message ?? v.IssueName,
        '',
      );
      if (title && (severity || /issue|diagnostic|result/i.test(k)))
        out.energy.push({ level: severity || 'Finding', title });
      visit(v, severity, depth + 1);
    }
  }
  visit(root);
  out.energy = out.energy.slice(0, 100);
  if (!out.energy.length) out.warnings.push('No recognized findings in Windows energy report.');
  return out;
}
export function decodeXml(buf: Buffer) {
  return buf
    .toString((buf[0] === 255 && buf[1] === 254) || buf[1] === 0 ? 'utf16le' : 'utf8')
    .replace(/^\uFEFF/, '');
}
