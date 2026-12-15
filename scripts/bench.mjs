// Benchmark the compiled CLI with no access to a real user profile or Windows settings.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = mkdtempSync(join(tmpdir(), 'vg-bench-'));
const cli = resolve('dist/cli.js');
const probe = pathToFileURL(resolve('scripts/measure.mjs')).href;
const round = (n) => Math.round(n * 100) / 100;
const env = { ...process.env, XDG_STATE_HOME: dir, LOCALAPPDATA: dir, TERM: 'dumb' };
function run(args, withProbe = false) {
  const t = performance.now();
  const out = execFileSync(
    process.execPath,
    [...(withProbe ? ['--import', probe] : []), cli, ...args],
    { encoding: 'utf8', env },
  );
  return withProbe ? JSON.parse(out.trim().split('\n').at(-1)) : performance.now() - t;
}
function startup(args) {
  run(args);
  const times = Array.from({ length: 15 }, () => run(args)).sort((a, b) => a - b);
  const memory = run(args, true);
  return { medianMs: round(times[7]), p95Ms: round(times[14]), peakMiB: memory.peakMiB };
}
try {
  const result = {
    host: process.platform + ' ' + process.arch,
    node: process.version,
    cpu: cpus()[0]?.model,
    version: startup(['--version']),
    status: startup(['--demo', 'status', '--json']),
  };
  const sample = run(['--demo', 'monitor', '--count', '3', '--interval', '15'], true);
  const folder = join(dir, 'VoltGuard', 'demo');
  const bytes = readdirSync(folder)
    .filter((f) => f.endsWith('.jsonl'))
    .reduce((sum, f) => sum + statSync(join(folder, f)).size, 0);
  result.monitor = { ...sample, bytes, bytesPerSample: round(bytes / 3) };
  console.log(JSON.stringify(result, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
