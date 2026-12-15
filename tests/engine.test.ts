import { it, beforeEach, afterEach, expect, vi } from 'vitest';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Demo, demoId } from '../src/platform/demo.js';
import { Store } from '../src/storage.js';
import { Cancelled, latest, pending, preview, transact } from '../src/engine.js';
import { ids, propose, profiles, type Profile } from '../src/profiles.js';
import { fields } from '../src/platform/parse.js';

let dir: string, store: Store, p: Demo;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vg-engine-'));
  store = new Store(dir);
  p = new Demo();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const yes = async () => true;
const run = (id?: Profile) => transact(p, store, id, false, yes);
it.each(ids)('applies and restores only DC differences for %s', async (id) => {
  const original = await p.plan();
  expect(await run(id)).toBe('applied');
  expect(await p.plan()).toEqual({ ...original, dc: profiles[id].values });
  const [e] = store.events();
  expect(e?.before?.percent).not.toBeNull();
  expect(e?.after?.dischargeW).not.toBeNull();
  expect(await run()).toBe('restored');
  expect(await p.plan()).toEqual(original);
  expect(latest(store.events())).toBeUndefined();
});
it('rolls back an apply that throws after a partial write', async () => {
  const old = await p.plan(),
    set = p.set.bind(p);
  let calls = 0;
  vi.spyOn(p, 'set').mockImplementation(async (...args) => {
    await set(...args);
    if (++calls === 2) throw Error('interrupted');
  });
  await expect(run('battery-saver')).rejects.toThrow(/rollback/);
  expect(store.events()[0]?.status).toBe('rolled-back');
  expect(await p.plan()).toEqual(old);
});
it('protects a restore with the same rollback guarantee', async () => {
  await run('maximum-efficiency');
  const previous = await p.plan();
  vi.spyOn(p, 'activate').mockRejectedValueOnce(Error('refused'));
  await expect(run()).rejects.toThrow(/rollback/);
  expect(await p.plan()).toEqual(previous);
  expect(latest(store.events())?.profile).toBe('maximum-efficiency');
  await run();
  expect((await p.plan()).dc.display).toBe(600);
});
it('handles denied writes and failed verification', async () => {
  vi.spyOn(p, 'set').mockRejectedValueOnce(Error('denied')).mockResolvedValueOnce(undefined);
  await expect(run('balanced')).rejects.toThrow(/denied/);
  await expect(run('balanced')).rejects.toThrow(/differs/);
  expect(store.events().every((e) => e.status === 'rolled-back')).toBe(true);
});
it('retains a recoverable backup when rollback also fails', async () => {
  vi.spyOn(p, 'activate')
    .mockRejectedValueOnce(Error('failure'))
    .mockRejectedValueOnce(Error('still denied'));
  await expect(run('battery-saver')).rejects.toThrow(/Rollback incomplete/);
  expect(pending(store.events())).toBeDefined();
  await expect(run('balanced')).rejects.toThrow(/restore first/);
  expect(await run()).toBe('recovered');
  expect(pending(store.events())).toBeUndefined();
});
it('recovers only attempted writes from an interrupted operation', async () => {
  await run('battery-saver');
  const events = store.events(),
    e = events[0]!;
  e.status = 'pending';
  e.attempted = 1;
  store.save(events);
  const view = preview(await p.plan(), events);
  expect(view.changes).toEqual([{ key: 'display', from: 180, to: 600 }]);
  expect(await run()).toBe('recovered');
  expect((await p.plan()).dc.sleep).toBe(600);
});
it('rejects changes to the plan or touched values after preview', async () => {
  await expect(
    transact(p, store, 'balanced', false, async () => {
      await p.set(demoId, 'sleep', 314);
      return true;
    }),
  ).rejects.toThrow(/differs/);
  expect(store.events()).toHaveLength(0);
  await run('balanced');
  const plan = await p.plan();
  expect(() => preview({ ...plan, id: fields.minimum[0] }, store.events())).toThrow(/changed/);
  await p.set(demoId, 'display', 123);
  await expect(run()).rejects.toThrow(/external/);
  expect((await p.plan()).dc.display).toBe(123);
});
it('restores profiles in reverse order and leaves unrelated values alone', async () => {
  await run('balanced');
  await run('battery-saver');
  await run();
  expect((await p.plan()).dc).toEqual(profiles.balanced.values);
  await p.set(demoId, 'maximum', 95);
  await run();
  expect((await p.plan()).dc.maximum).toBe(95);
  await expect(run()).rejects.toThrow(/No outstanding/);
});
it('does not guess unsupported, inconsistent or hidden processor values', async () => {
  const plan = await p.plan();
  plan.dc = { minimum: 90, maximum: 20 };
  expect(propose(plan, 'balanced').changes).toHaveLength(0);
  plan.dc = { minimum: 1, maximum: 2 };
  expect(propose(plan, 'development').changes[0]?.key).toBe('maximum');
});
it('never writes settings or history in a dry run, cancellation or backup failure', async () => {
  const set = vi.spyOn(p, 'set');
  await transact(p, store, 'balanced', true, yes);
  await expect(transact(p, store, 'balanced', false, async () => false)).rejects.toThrow(Cancelled);
  expect(existsSync(join(dir, 'backups.json'))).toBe(false);
  vi.spyOn(store, 'save').mockImplementation(() => {
    throw Error('disk full');
  });
  await expect(run('balanced')).rejects.toThrow(/disk full/);
  expect(set).not.toHaveBeenCalled();
});
it('blocks concurrent changes and corrupt journals', async () => {
  const unlock = store.lock('changes');
  await expect(run('development')).rejects.toThrow(/lock/);
  unlock();
  writeFileSync(join(dir, 'backups.json'), '{"version":1,"events":[{"plan":"bad"}]}');
  await expect(run('balanced')).rejects.toThrow(/Invalid/);
});
it('keeps outstanding backups after retention, prunes completed pairs safely', async () => {
  await run('balanced');
  const events = store.events();
  events[0]!.at = 0;
  store.save(events);
  expect(store.events()).toHaveLength(1);
  await run();
  expect(latest(store.events())).toBeUndefined();
});
it('restores independent settings when one undo is blocked', async () => {
  const set = p.set.bind(p);
  vi.spyOn(p, 'activate').mockRejectedValueOnce(Error('power service unavailable'));
  vi.spyOn(p, 'set').mockImplementation(async (id, key, value) => {
    if (key === 'maximum' && value === 100) throw Error('CPU policy locked');
    await set(id, key, value);
  });
  await expect(run('battery-saver')).rejects.toThrow(/incomplete/);
  expect((await p.plan()).dc).toEqual({ display: 600, sleep: 1200, minimum: 10, maximum: 85 });
  vi.restoreAllMocks();
  expect(await run()).toBe('recovered');
});
it('rejects an overlapping transaction after the review prompt', async () => {
  const action = transact(p, store, 'balanced', false, async () => {
    await run('development');
    return true;
  });
  await expect(action).rejects.toThrow(/history changed/);
  expect(store.events()).toHaveLength(1);
});
