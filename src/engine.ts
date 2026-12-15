import { randomUUID } from 'node:crypto';
import type { Plan, Provider } from './model.js';
import { labels, propose, type Change, type Profile } from './profiles.js';
import type { Store, Entry } from './storage.js';

export interface Preview {
  action: 'apply' | 'restore' | 'recover';
  profile: Profile;
  plan: Plan;
  changes: Change[];
  missing: string[];
  target?: Entry;
}
export function pending(events: Entry[]) {
  return events.findLast((e) => e.status === 'pending' || e.status === 'recovery');
}
export function latest(events: Entry[]) {
  const done = new Set(events.filter((e) => e.status === 'restored').map((e) => e.target));
  return events.findLast((e) => e.status === 'applied' && !done.has(e.id));
}
function check(plan: Plan, id: string, list: Change[]) {
  if (plan.id !== id) throw Error('Active power plan changed. Select plan ' + id + ' and retry.');
  for (const c of list)
    if (plan.dc[c.key] !== c.from)
      throw Error(
        labels[c.key] + ' differs from the preview or backup. No overwrite of external changes.',
      );
}
function reverse(list: Change[]) {
  return list.toReversed().map(({ key, to, from }) => ({ key, from: to, to: from }));
}
export function preview(plan: Plan, events: Entry[], profile?: Profile): Preview {
  const interrupted = pending(events);
  if (profile) {
    if (interrupted) throw Error('Incomplete transaction. Run voltguard restore first.');
    return { action: 'apply', profile, plan, ...propose(plan, profile) };
  }
  const target = interrupted ?? latest(events);
  if (!target) throw Error('No outstanding backup to restore.');
  const changes = reverse(target.changes.slice(0, target.attempted)).filter(
    (c) => !interrupted || plan.dc[c.key] !== c.to,
  );
  check(plan, target.plan, changes);
  return {
    action: interrupted ? 'recover' : 'restore',
    profile: target.profile,
    plan,
    target,
    changes,
    missing: [],
  };
}
async function verify(p: Provider, id: string, changes: Change[]) {
  check(await p.plan(), id, reverse(changes));
}
// Each attempted write is journaled before dispatch, including writes that throw after taking effect.
async function undo(p: Provider, e: Entry, approved?: Change[]) {
  const touched = e.changes.slice(0, e.attempted);
  let failure: unknown;
  for (const c of reverse(touched)) {
    try {
      const plan = await p.plan();
      if (plan.id === e.plan && plan.dc[c.key] === c.to) continue;
      check(plan, e.plan, [c]);
      if (approved && !approved.some((item) => item.key === c.key))
        throw Error('Setting changed since recovery preview.');
      await p.set(e.plan, c.key, c.to);
    } catch (err) {
      // Restore other independent values even when one is no longer writable.
      failure ??= err;
    }
  }
  if (touched.length) {
    await p.activate(e.plan);
    await verify(p, e.plan, reverse(touched));
  }
  if (failure) throw failure;
}
export class Cancelled extends Error {}
export async function transact(
  p: Provider,
  store: Store,
  profile: Profile | undefined,
  dry: boolean,
  review: (view: Preview) => Promise<boolean>,
) {
  const events = store.events(),
    initial = JSON.stringify(events);
  const view = preview(await p.plan(), events, profile);
  const confirmed = await review(view);
  if (dry || (!view.changes.length && view.action !== 'recover')) return 'unchanged';
  if (!confirmed) throw new Cancelled('Cancelled. No settings were changed.');
  const release = store.lock('changes');
  try {
    if (JSON.stringify(store.events()) !== initial)
      throw Error('Change history changed. Review again.');
    const { plan, changes, target } = view;
    check(await p.plan(), plan.id, changes);
    if (view.action === 'recover' && target) {
      await undo(p, target, changes);
      target.status = 'rolled-back';
      store.save(events);
      return 'recovered';
    }
    const e: Entry = {
      id: randomUUID(),
      at: Date.now(),
      plan: plan.id,
      profile: view.profile,
      kind: view.action === 'restore' ? 'restore' : 'apply',
      target: target?.id,
      changes,
      attempted: 0,
      status: 'pending',
      before: await p.sample().catch(() => null),
      after: null,
    };
    events.push(e);
    store.save(events);
    try {
      for (const c of changes) {
        check(await p.plan(), plan.id, [c]);
        e.attempted++;
        store.save(events);
        await p.set(plan.id, c.key, c.to);
        await verify(p, plan.id, [c]);
      }
      await p.activate(plan.id);
      await verify(p, plan.id, changes);
      e.after = await p.sample().catch(() => null);
      e.status = target ? 'restored' : 'applied';
      store.save(events);
      return e.status;
    } catch (err) {
      e.status = 'recovery';
      try {
        await undo(p, e);
        e.status = 'rolled-back';
        store.save(events);
      } catch (failure) {
        try {
          store.save(events);
        } catch {
          /* The write-ahead journal still contains the pending change. */
        }
        throw Error(
          String(err) +
            ' Rollback incomplete: ' +
            String(failure) +
            '. Keep backups.json and run voltguard restore.',
        );
      }
      throw Error(String(err) + ' Original settings verified after rollback.');
    }
  } finally {
    release();
  }
}
