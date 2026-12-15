import { it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'voltguard-cli-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
function cli(...args: string[]) {
  const result = spawnSync(process.execPath, [resolve('dist/cli.js'), ...args], {
    env: { ...process.env, XDG_STATE_HOME: home, LOCALAPPDATA: home, TERM: 'dumb' },
    encoding: 'utf8',
    cwd: home,
    timeout: 10000,
  });
  if (result.error) throw result.error;
  return { status: result.status, out: result.stdout, err: result.stderr };
}
it.each([
  'status',
  'diagnose',
  'dashboard',
  'health',
  'processes',
  'startup',
  'history',
  'doctor',
  'config',
  'demo',
])('labels simulated %s without writing', (name) => {
  const r = name === 'demo' ? cli(name) : cli('--demo', name);
  expect(r.status, r.err).toBe(0);
  expect(r.out).toContain('SIMULATED');
  expect(readdirSync(home)).toEqual([]);
});
it.each([
  ['optimize', '--profile', 'balanced & whoami'],
  ['monitor', '--interval', '0'],
  ['monitor', '--count', '1e2'],
  ['config', '--retention', '366'],
  ['processes', '--limit', '+12'],
  ['status', 'surprise'],
  ['restore', '--unknown'],
  ['report', '--format', 'pdf'],
  ['report', '-o', 'test.cmd'],
  ['report', '-o', '//server/test.html'],
  ['report', '-o', 'x:y.html'],
])('validates %s %s %s', (...args) => {
  const r = cli('--demo', ...args);
  expect(r.status, r.err).toBe(2);
  expect(readdirSync(home)).toEqual([]);
});
it('provides guided help, version and profile discovery', () => {
  expect(cli('--help').out).toContain('Exit codes');
  expect(cli('-V').out).toMatch(/^\d+\.\d+\.\d+/);
  expect(cli('profiles').out).toContain('maximum-efficiency');
});
it.skipIf(process.platform === 'win32')('rejects live status on other platforms', () =>
  expect(cli('status').status).toBe(3),
);
it('previews benefits, tradeoffs and permissions and requires confirmation', () => {
  const dry = cli('optimize', '--demo', '--dry-run', '--yes');
  expect(dry.out).toMatch(/administrator[\s\S]+Benefit[\s\S]+Tradeoff[\s\S]+Dry run/);
  expect(cli('--demo', 'optimize').status).toBe(4);
  expect(readdirSync(home)).toEqual([]);
});
it('persists simulated backups across invocations', () => {
  expect(cli('--demo', 'optimize', '--yes').out).toContain('Verified · applied');
  expect(cli('--demo', 'restore', '--dry-run').out).toContain('5 min  ->  10 min');
  expect(cli('--demo', 'restore', '--yes').out).toContain('Verified · restored');
  expect(cli('--demo', 'history').out).toContain('restored');
});
it('configures a bounded opt-in monitor', () => {
  expect(cli('--demo', 'config', '--retention', '7', '--interval', '30').out).toContain(
    '"retentionDays": 7',
  );
  expect(cli('--demo', 'monitor', '--count', '1').out).toContain('30 s');
  expect(cli('--demo', 'history').out).toContain('1 samples');
});
it.each(['html', 'markdown', 'json'])('exports %s and refuses overwrite', (format) => {
  const file = join(home, 'sample.' + (format === 'markdown' ? 'md' : format));
  const args = ['--demo', 'report', '--native', 'both', '--format', format, '--output', file];
  const r = cli(...args);
  expect(r.status, r.err).toBe(0);
  const data = readFileSync(file, 'utf8');
  expect(data).toContain('SIMULATED');
  expect(data).toContain('system availability');
  if (format === 'json') expect(JSON.parse(data).snapshot.sample.health).toBe(85);
  if (format === 'html') expect(data).toContain('<svg');
  expect(cli(...args).status).toBe(1);
  expect(readFileSync(file, 'utf8')).toBe(data);
});
it('keeps JSON stdout machine readable', () => {
  expect(JSON.parse(cli('status', '--demo', '--json').out).source).toBe('SIMULATED');
  expect(JSON.parse(cli('report', '-o', '-', '--demo', '--format', 'json').out).source).toBe(
    'SIMULATED',
  );
});
it('refuses reserved Windows device names', () => {
  expect(cli('--demo', 'report', '--output', 'CON.html').status).toBe(2);
});
