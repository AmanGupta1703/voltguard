import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  readdirSync,
  appendFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { settingKeys, type Sample } from './model.js';
import { ids } from './profiles.js';
import { guid, validSetting } from './platform/parse.js';
const percent = z.number().min(0).max(100).nullable(),
  positive = z.number().nonnegative().nullable();
const sampleSchema = z.strictObject({
  at: z.int().min(0).max(8640000000000000),
  state: z.enum(['charging', 'discharging', 'plugged in', 'full', 'unknown', 'absent']),
  percent,
  chargeW: positive,
  dischargeW: positive,
  designWh: positive,
  fullWh: positive,
  remainingWh: positive,
  cycles: positive,
  minutes: positive,
  runtimeSource: z.enum(['rate', 'OS']).nullable(),
  health: positive,
  wear: positive,
  cpu: percent,
  memory: percent,
});
const change = z
  .strictObject({ key: z.enum(settingKeys), from: z.int(), to: z.int() })
  .refine((c) => c.from !== c.to && validSetting(c.key, c.from) && validSetting(c.key, c.to));
const entry = z
  .strictObject({
    id: z.uuid(),
    at: z.int().min(0).max(8640000000000000),
    plan: z.string().regex(guid),
    profile: z.enum(ids),
    kind: z.enum(['apply', 'restore']),
    target: z.uuid().optional(),
    status: z.enum(['pending', 'applied', 'restored', 'rolled-back', 'recovery']),
    changes: z.array(change).min(1).max(4),
    attempted: z.int().min(0).max(4),
    before: sampleSchema.nullable(),
    after: sampleSchema.nullable(),
  })
  .refine(
    (e) =>
      new Set(e.changes.map((c) => c.key)).size === e.changes.length &&
      e.attempted <= e.changes.length &&
      (e.kind === 'restore') === !!e.target &&
      (e.status !== 'applied' || e.kind === 'apply') &&
      (e.status !== 'restored' || e.kind === 'restore') &&
      (!['applied', 'restored'].includes(e.status) || e.attempted === e.changes.length),
  );
export type Entry = z.infer<typeof entry>;
const journalSchema = z
  .strictObject({ version: z.literal(1), events: z.array(entry) })
  .refine(
    (j) =>
      new Set(j.events.map((e) => e.id)).size === j.events.length &&
      j.events.filter((e) => ['pending', 'recovery'].includes(e.status)).length <= 1,
  );
export const configSchema = z.strictObject({
  retentionDays: z.int().min(1).max(365).default(90),
  intervalSeconds: z.int().min(15).max(3600).default(60),
});
export type Config = z.infer<typeof configSchema>;
export function dataPath(simulated: boolean) {
  const parent =
    process.platform === 'win32'
      ? (process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'))
      : (process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'));
  return join(parent, 'VoltGuard', simulated ? 'demo' : 'local');
}
function atomic(file: string, data: unknown) {
  const temp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
    flush: true,
  });
  renameSync(temp, file);
}
function load<T>(file: string, schema: z.ZodType<T>, fallback: unknown): T {
  try {
    return schema.parse(
      existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : fallback,
    );
  } catch {
    throw Error(
      'Invalid or unreadable ' + file + '. Check the file against the README before continuing.',
    );
  }
}
export const day = 86400000;
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
export class Store {
  constructor(readonly dir: string) {}
  config() {
    return load(join(this.dir, 'config.json'), configSchema, {});
  }
  configure(config: Config) {
    this.create();
    atomic(join(this.dir, 'config.json'), configSchema.parse(config));
  }
  private create() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  events() {
    return load(join(this.dir, 'backups.json'), journalSchema, { version: 1, events: [] }).events;
  }
  save(events: Entry[]) {
    this.create();
    const restored = new Set(events.filter((e) => e.status === 'restored').map((e) => e.target));
    const cutoff = Date.now() - this.config().retentionDays * day;
    const keep = events.filter(
      (e) =>
        e.at >= cutoff ||
        e.status === 'pending' ||
        e.status === 'recovery' ||
        (e.status === 'applied' && !restored.has(e.id)),
    );
    atomic(join(this.dir, 'backups.json'), journalSchema.parse({ version: 1, events: keep }));
  }
  lock(name: 'monitor' | 'changes') {
    this.create();
    const file = join(this.dir, name + '.lock');
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 });
    } catch {
      throw Error(
        'Cannot acquire ' +
          file +
          '. Check for a running instance, stale lock or missing permissions.',
      );
    }
    return () => unlinkSync(file);
  }
  private files() {
    return existsSync(this.dir)
      ? readdirSync(this.dir)
          .filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f))
          .sort()
      : [];
  }
  recorder() {
    const release = this.lock('monitor'),
      session = randomUUID();
    let previous = '';
    return {
      release,
      write: (s: Sample) => {
        const today = date(s.at);
        if (today !== previous) {
          const cutoff = date(s.at - (this.config().retentionDays - 1) * day);
          for (const file of this.files())
            if (file.slice(0, 10) < cutoff) unlinkSync(join(this.dir, file));
          previous = today;
        }
        const line = JSON.stringify({ session, sample: sampleSchema.parse(s) });
        appendFileSync(join(this.dir, today + '.jsonl'), line + '\n', { mode: 0o600 });
      },
    };
  }
  history(now = Date.now()) {
    const since = date(now - (this.config().retentionDays - 1) * day);
    const samples: Sample[] = [],
      sessions: {
        id: string;
        state: string;
        start: number;
        end: number;
        from: number | null;
        to: number | null;
        count: number;
      }[] = [];
    let skipped = 0;
    const record = z.strictObject({ session: z.uuid(), sample: sampleSchema });
    // Keep daily endpoints and the most recent detail bounded even after a year of use.
    for (const file of this.files()) {
      if (file.slice(0, 10) < since) continue;
      const daily: Sample[] = [];
      for (const line of readFileSync(join(this.dir, file), 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const { session, sample: s } = record.parse(JSON.parse(line));
          const last = sessions.at(-1);
          if (last && last.id === session && last.state === s.state && last.end <= s.at) {
            last.end = s.at;
            last.to = s.percent;
            last.count++;
          } else
            sessions.push({
              id: session,
              state: s.state,
              start: s.at,
              end: s.at,
              from: s.percent,
              to: s.percent,
              count: 1,
            });
          daily.push(s);
        } catch {
          skipped++;
        }
      }
      if (daily.length)
        samples.push(
          ...(file === date(now) + '.jsonl'
            ? daily
            : [daily[0]!, ...(daily.length > 1 ? [daily.at(-1)!] : [])]),
        );
      if (sessions.length > 500) sessions.splice(0, sessions.length - 500);
    }
    return { samples, sessions, skipped };
  }
}
