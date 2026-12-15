import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  active,
  decode,
  fields,
  parseDetail,
  parsePlan,
  parseRequests,
  parseSample,
} from '../src/platform/parse.js';
import { batteryXml, decodeXml, energyXml } from '../src/platform/xml.js';
import { Windows, encodedProbe, type Run } from '../src/platform/windows.js';
import { demoId } from '../src/platform/demo.js';
import { supplement } from '../src/model.js';

const fixture = (name: string) => readFileSync(resolve('tests/fixtures', name), 'utf8');
const row = decode(fixture('probe.json'));
const plan = fixture('query.txt');
const read = (out: string) => parsePlan(out, demoId, 'Balanced');
describe('CIM measurements', () => {
  it('converts units and normalizes CPU across logical processors', () => {
    const s = parseDetail(row);
    expect(s.sample).toMatchObject({
      state: 'discharging',
      health: 85.7,
      wear: 14.3,
      minutes: 120,
      runtimeSource: 'rate',
      percent: 63,
      cycles: 154,
      memory: 85,
      cpu: 38,
      dischargeW: 11.34,
    });
    expect(s.tasks).toHaveLength(2);
    expect(s.tasks[0]).toMatchObject({ cpu: 19, mb: 1280 });
    expect(s.machine.ramGB).toBe(8);
    expect(s.machine.disks).toHaveLength(2);
    expect(s.startup).toEqual(['OneDrive']);
  });
  it('prefers OS estimates', () => {
    expect(parseSample({ ...row, batteries: [{ EstimatedRunTime: 72 }] })).toMatchObject({
      minutes: 72,
      runtimeSource: 'OS',
    });
  });
  it('reports charge without discharge estimates', () => {
    expect(
      parseSample({
        ...row,
        status: [{ Charging: true, ChargeRate: 25400, DischargeRate: 20000 }],
      }),
    ).toMatchObject({ state: 'charging', chargeW: 25.4, dischargeW: null, minutes: null });
  });
  it.each([
    [2, 'plugged in'],
    [3, 'full'],
    [7, 'charging'],
    [1, 'discharging'],
    [99, 'unknown'],
  ])('decodes battery status %d', (BatteryStatus, state) => {
    expect(parseSample({ batteries: [{ BatteryStatus }] }).state).toEqual(state);
  });
  it('handles missing batteries separately from permission failure', () => {
    const s = parseSample({ batteries: [], batteryQueryOk: true });
    expect(s.state).toBe('absent');
    expect(supplement(s, batteryXml(fixture('battery.xml'))).cycles).toBeNull();
    expect(parseSample({ batteries: [], batteryQueryOk: false }).state).toBe('unknown');
  });
  it('discards ambiguous packs and unavailable sentinels', () => {
    const s = parseDetail({ ...row, batteries: [{}, {}] });
    expect(s.sample.health).toBeNull();
    expect(s.warnings.join()).toMatch(/Multiple/);
    expect(
      parseSample({
        ...row,
        design: [{ DesignedCapacity: 0 }],
        cycles: [{ CycleCount: 4294967295 }],
        status: [{ Discharging: true, DischargeRate: 4294967295 }],
      }),
    ).toMatchObject({ health: null, dischargeW: null, cycles: null });
  });
  it.each(['oops', '[1]', '{"batteries":null}', 'null'])('rejects bad payload %s', (s) =>
    expect(() => decode(s)).toThrow(),
  );
});
describe('Windows powercfg', () => {
  it('parses GUID and localized lines without using alias names', () => {
    expect(active(fixture('active.txt')).id).toBe(demoId);
    const s = read(plan.replaceAll('Current', 'Aktuell').replaceAll('\n', '\r\n'));
    expect(s.dc).toEqual({ display: 600, sleep: 0, minimum: 10, maximum: 100 });
    expect(s.ac.display).toBe(900);
  });
  it('rejects unknown plans, malformed values and duplicate blocks', () => {
    expect(() => read('garbage')).toThrow();
    expect(() => read(plan.replace(demoId, fields.display[0]))).toThrow();
    expect(read(plan.replace('0x00000258', 'broken')).dc.display).toBeUndefined();
    expect(read(plan + plan).dc).toEqual({});
  });
  it('extracts power requests', () =>
    expect(parseRequests(fixture('requests.txt'))[0]).toBe('Meeting.exe'));
  it('survives access denied and calls fixed PowerShell script', async () => {
    const runner: Run = async (tool, args) => {
      if (tool === 'powershell') {
        expect(args.at(-1)).toBe(encodedProbe(true));
        return fixture('probe.json');
      }
      if (args[0] === '/requests') throw Error('permission denied');
      return fixture(args[0] === '/query' ? 'query.txt' : 'active.txt');
    };
    const s = await new Windows(runner).snapshot();
    expect(s.warnings.join()).toContain('permission denied');
    expect(s.plan?.dc.display).toBe(600);
  });
  it('uses allowlisted argv and prevents injection', async () => {
    const runner = vi.fn<Run>(async () => fixture('active.txt'));
    const p = new Windows(runner);
    await expect(p.set(demoId + ' & echo', 'display', 1)).rejects.toThrow();
    await expect(p.set(demoId, 'minimum', 101)).rejects.toThrow();
    await expect(p.set(demoId, 'sleep', -1)).rejects.toThrow();
    await expect(p.set(demoId, 'unexpected' as 'sleep', 0)).rejects.toThrow();
    expect(runner).not.toHaveBeenCalled();
    await p.set(demoId, 'display', 120);
    expect(runner.mock.calls[0]![1]).toEqual([
      '/setdcvalueindex',
      demoId,
      ...fields.display,
      '120',
    ]);
    await expect(p.activate(fields.sleep[0])).rejects.toThrow(/changed/);
    p.stop();
    expect(runner.mock.calls[0]![2].aborted).toBe(true);
  });
});
describe('native XML', () => {
  it('parses UTF-16 battery records and historical capacities', () => {
    const n = batteryXml(decodeXml(Buffer.from('\ufeff' + fixture('battery.xml'), 'utf16le')));
    expect(n).toMatchObject({ cycles: 154, fullWh: 36, designWh: 42 });
    expect(n.capacities[0]?.fullWh).toBe(36.9);
    expect(n.usage.at(-1)?.source).toBe('AC');
  });
  it('reads severity groups from energy XML', () => {
    expect(energyXml(fixture('energy.xml')).energy.map((x) => x.level)).toEqual([
      'Error',
      'Warning',
    ]);
  });
  it.each(['<bad>', '<!DOCTYPE X><BatteryReport/>', '<Other/>', 'not xml'])(
    'rejects unsafe or unexpected XML %s',
    (s) => expect(() => batteryXml(s)).toThrow(),
  );
  it('reports unknown fields without inventing data', () =>
    expect(batteryXml('<BatteryReport><X>Test</X></BatteryReport>').warnings.length).toBe(1));
});
it('caches hardware and startup inventory while refreshing processes', async () => {
  const probes: string[] = [];
  const runner: Run = async (tool, args) => {
    if (tool === 'powershell') {
      const code = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
      probes.push(code);
      return JSON.stringify(
        code.includes('Win32_DiskDrive') ? row : { ...row, computer: [], startup: [], disks: [] },
      );
    }
    if (args[0] === '/requests') return fixture('requests.txt');
    return fixture(args[0] === '/query' ? 'query.txt' : 'active.txt');
  };
  const p = new Windows(runner);
  const first = await p.snapshot(),
    second = await p.snapshot();
  expect(first.machine).toEqual(second.machine);
  expect(first.startup).toEqual(second.startup);
  expect(probes[1]).not.toContain('Win32_DiskDrive');
  expect(probes[1]).toContain('Win32_PerfFormattedData');
});
it('runs the read-only native report adapter and cleans temporary XML files', async () => {
  const { existsSync, writeFileSync } = await import('node:fs');
  const paths: string[] = [];
  const p = new Windows(async (_, args) => {
    const path = args[args.indexOf('/output') + 1]!;
    paths.push(path);
    writeFileSync(path, fixture(args[0] === '/energy' ? 'energy.xml' : 'battery.xml'));
    return '';
  });
  const n = await p.native('both');
  expect(n.cycles).toBe(154);
  expect(n.energy).toHaveLength(2);
  expect(paths.every((path) => !existsSync(path))).toBe(true);
});
it('surfaces optional report failures without losing other sources', async () => {
  const p = new Windows(async () => {
    throw Error('administrator privileges required');
  });
  const n = await p.native('both');
  expect(n.warnings).toHaveLength(2);
  expect(n.energy).toEqual([]);
});
it('does not use range metadata from a truncated setting as a backup', () => {
  const truncated = plan.split('Possible Settings increment')[0]!;
  expect(read(truncated).dc.display).toBeUndefined();
  const localized = truncated
    .replace('Minimum Possible Setting', 'untere Grenze')
    .replace('Maximum Possible Setting', 'obere Grenze');
  expect(read(localized).dc.display).toBeUndefined();
});
it('refuses reversed or duplicated index labels even when both numbers are plausible', () => {
  const reversed = plan
    .replace('Current AC', 'Current DC')
    .replace(
      'Current DC Power Setting Index: 0x00000258',
      'Current AC Power Setting Index: 0x00000258',
    );
  expect(read(reversed).dc.display).toBeUndefined();
  expect(read(plan.replace('Current DC', 'Current AC')).dc.display).toBeUndefined();
});
