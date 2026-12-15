import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Demo, demoHistory, simulatedSample } from '../src/platform/demo.js';
import { configSchema, day, Store } from '../src/storage.js';
import { monitor } from '../src/monitor.js';
import { html, markdown } from '../src/report.js';
import { recommendations, reportData, spark, trend } from '../src/analysis.js';
let store: Store;
beforeEach(() => {
  store = new Store(mkdtempSync(join(tmpdir(), 'vg-data-')));
});
afterEach(() => rmSync(store.dir, { recursive: true, force: true }));
it.each([
  { x: 0 },
  { retentionDays: 0 },
  { retentionDays: 366 },
  { intervalSeconds: '60' },
  { intervalSeconds: 12 },
  { intervalSeconds: 3601 },
  { intervalSeconds: 15.1 },
])('rejects invalid config %o', (c) => expect(() => configSchema.parse(c)).toThrow());
it('retains UTC days, separates charging and discharging and ignores torn lines', () => {
  store.configure({ intervalSeconds: 60, retentionDays: 2 });
  const r = store.recorder(),
    now = Date.UTC(2026, 2, 5, 12);
  r.write(simulatedSample(1, now - 2 * day));
  r.write(simulatedSample(2, now - day));
  r.write({ ...simulatedSample(3, now), state: 'charging' });
  r.write({ ...simulatedSample(4, now + 1000), state: 'charging' });
  r.release();
  appendFileSync(join(store.dir, '2026-03-05.jsonl'), '{');
  const h = store.history(now);
  expect(h.samples).toHaveLength(3);
  expect(h.sessions.map((s) => s.count)).toEqual([1, 2]);
  expect(h.skipped).toBe(1);
  expect(readdirSync(store.dir)).not.toContain('2026-03-03.jsonl');
});
it('releases monitor lock on abort without overlapping samples', async () => {
  const p = new Demo(),
    c = new AbortController();
  const stop = vi.spyOn(p, 'stop');
  const onSample = vi.fn(() => c.abort());
  await monitor(p, store, {
    count: 10,
    seconds: 600,
    signal: c.signal,
    onSample,
    onError: vi.fn(),
  });
  expect(onSample).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalled();
  store.lock('monitor')();
});
it('backs off and releases resources on repeated errors', async () => {
  const p = new Demo(),
    onError = vi.fn();
  vi.spyOn(p, 'sample').mockRejectedValue(Error('unplugged'));
  await expect(
    monitor(p, store, {
      count: 1,
      seconds: 0,
      signal: new AbortController().signal,
      onSample: vi.fn(),
      onError,
    }),
  ).rejects.toThrow('unplugged');
  expect(onError).toHaveBeenCalledTimes(2);
  store.lock('monitor')();
});
it('distinguishes sparse data from trends', () => {
  expect(trend([]).meanDischargeW).toBeNull();
  expect(trend(demoHistory()).chargeChangePoints).toBeLessThan(0);
  expect(spark([null], 20)).toMatch(/No/);
  expect(spark([10, 10, 10], 2)).toHaveLength(2);
});
it('escapes untrusted fields in Markdown and offline HTML', async () => {
  const p = new Demo(),
    s = await p.snapshot();
  s.machine.model = '<script>alert(1)</script>';
  s.tasks[0]!.name = '[click](https://example.org)';
  s.sample.health = 30;
  s.sample.memory = 90;
  const r = reportData(s, await p.native('battery'), demoHistory(), true);
  const out = html(r);
  expect(out).not.toMatch(/<script|<link |<img /i);
  expect(out).toContain('&lt;script&gt;');
  expect(markdown(r)).not.toContain('[click](');
  expect(recommendations(s).join()).toContain('cannot reverse');
  expect(recommendations(s).join()).toContain('Memory pressure');
});
