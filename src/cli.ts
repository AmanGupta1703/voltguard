#!/usr/bin/env node
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { createInterface } from 'node:readline/promises';
import { writeFile } from 'node:fs/promises';
import { resolve, win32 } from 'node:path';
import pkg from '../package.json' with { type: 'json' };
import { clean, emptyNative, supplement, type Provider, type ReportKind } from './model.js';
import { fmt, reportData } from './analysis.js';
import { ids, type Profile } from './profiles.js';
import {
  bullets,
  diagnose,
  health,
  historyText,
  identity,
  planText,
  previewText,
  profileList,
  summary,
  table,
} from './ui/text.js';

class Unsupported extends Error {}
class UserExit extends Error {}
const program = new Command();
const log = (s: string) => console.log(s);
function integer(min: number, max: number) {
  return (raw: string) => {
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max)
      throw new InvalidArgumentError(`Expected a whole number from ${min} to ${max}.`);
    return Number(raw);
  };
}
const simulated = () => Boolean(program.opts().demo || program.args[0] === 'demo');
const tty = () =>
  process.stdout.isTTY &&
  process.stdin.isTTY &&
  typeof process.stdin.setRawMode === 'function' &&
  process.env.TERM !== 'dumb' &&
  !process.env.CI;
function brand(demo: boolean) {
  log('VoltGuard  /  ' + (demo ? 'SIMULATED · demo data' : 'Windows') + '\n');
}
function warnings(list: string[]) {
  if (list.length) console.error('\nCollection notes\n' + bullets(list));
}
async function storage(demo = simulated()) {
  const { Store, dataPath } = await import('./storage.js');
  return new Store(dataPath(demo));
}
async function provider(demo = simulated()): Promise<Provider> {
  if (demo) {
    const { Demo } = await import('./platform/demo.js');
    const p = new Demo();
    if (
      program.args[0] === 'status' ||
      program.args[0] === 'health' ||
      program.args[0] === 'monitor'
    )
      return p;
    // Replay only successful, outstanding simulated changes, in order.
    const events = (await storage(true)).events();
    const done = new Set(events.filter((e) => e.status === 'restored').map((e) => e.target));
    for (const e of events.filter((e) => e.status === 'applied' && !done.has(e.id))) {
      for (const c of e.changes) await p.set(e.plan, c.key, c.to);
    }
    return p;
  }
  if (process.platform !== 'win32')
    throw new Unsupported(
      'Windows is required for live readings. Run voltguard demo or add --demo for simulation.',
    );
  return new (await import('./platform/windows.js')).Windows();
}
async function reading<T>(fn: (p: Provider) => Promise<T>, demo = simulated()) {
  const p = await provider(demo);
  try {
    return await fn(p);
  } finally {
    p.stop();
  }
}
async function apply(p: Provider, profile: Profile | undefined, dry: boolean, yes: boolean) {
  const { transact, Cancelled } = await import('./engine.js');
  const store = await storage(p.simulated);
  // Do not interrupt a native write mid-transaction. Finish verification before exiting.
  const wait = () => console.error('Finishing the active transaction. Please wait.');
  try {
    const result = await transact(p, store, profile, dry, async (view) => {
      log(previewText(view));
      if (view.missing.length === 4)
        throw new Unsupported('No supported on-battery settings. Run voltguard doctor.');
      if (dry) {
        log('\nDry run · no settings changed.');
        return false;
      }
      if (!view.changes.length && view.action !== 'recover') return false;
      log('\nBackup directory  ' + store.dir);
      if (!yes) {
        if (!tty())
          throw new UserExit(
            'Interactive confirmation required. Review with --dry-run before using --yes.',
          );
        const input = createInterface({ input: process.stdin, output: process.stdout });
        const cancel = new AbortController();
        input.once('SIGINT', () => cancel.abort());
        try {
          const answer = await input
            .question('Type YES to confirm these exact changes: ', { signal: cancel.signal })
            .catch(() => '');
          if (answer !== 'YES') return false;
        } finally {
          input.close();
        }
      }
      process.on('SIGINT', wait);
      process.on('SIGTERM', wait);
      return true;
    });
    if (result !== 'unchanged') log('\nVerified · ' + result + '.');
  } catch (e) {
    if (e instanceof Cancelled) throw new UserExit(e.message);
    throw e;
  } finally {
    process.off('SIGINT', wait);
    process.off('SIGTERM', wait);
  }
}
async function openDashboard(demo: boolean) {
  return reading(async (p) => {
    const first = await p.snapshot();
    if (!tty()) {
      brand(demo);
      log(diagnose(first));
      warnings(first.warnings);
      return;
    }
    const history = demo
      ? (await import('./platform/demo.js')).demoHistory()
      : (await storage(false)).history().samples;
    const profile = await (await import('./ui/dashboard.js')).dashboard(p, first, history);
    if (profile) {
      brand(demo);
      await apply(p, profile, true, false);
    }
  }, demo);
}
program
  .name('voltguard')
  .description('Windows battery diagnostics and reversible power tuning. Read-only by default.')
  .version(pkg.version, '-V, --version')
  .option('--demo', 'use simulated hardware and separate local data')
  .showHelpAfterError()
  .showSuggestionAfterError()
  .exitOverride()
  .addHelpText(
    'after',
    `\nExamples
  voltguard demo
  voltguard diagnose
  voltguard optimize --profile battery-saver --dry-run
  voltguard report --format html --output battery.html
  voltguard monitor --interval 60 --count 10
  voltguard --demo report --format json

Only monitor records periodic samples. No service, elevation or telemetry.
Exit codes  0 success  1 failure  2 usage  3 unsupported  4 cancelled`,
  );
program
  .command('status')
  .description('Read charge, rates, estimated runtime and system load')
  .option('--json', 'print one JSON object')
  .action((o) =>
    reading(async (p) => {
      const sample = await p.sample();
      if (o.json)
        return log(JSON.stringify({ source: p.simulated ? 'SIMULATED' : 'Windows', sample }));
      brand(p.simulated);
      log(summary(sample));
      log(health(sample));
    }),
  );
program
  .command('diagnose')
  .description('Inspect hardware, activity, active power settings and possible drain')
  .action(() =>
    reading(async (p) => {
      const s = await p.snapshot();
      brand(p.simulated);
      log(diagnose(s));
      warnings(s.warnings);
    }),
  );
program
  .command('health')
  .description('Check wear, cycles and Windows capacity history')
  .action(() =>
    reading(async (p) => {
      const b = await p.sample(),
        n = await p.native('battery');
      brand(p.simulated);
      log(summary(b));
      log(health(supplement(b, n)));
      log(
        '\nWindows capacity history  /  full vs design\n' +
          bullets(
            n.capacities
              .slice(-12)
              .map((c) => c.date + '   ' + fmt(c.fullWh, ' Wh') + ' / ' + fmt(c.designWh, ' Wh')),
          ),
      );
      log(
        '\nRecent Windows usage\n' +
          bullets(
            n.usage
              .slice(-8)
              .map(
                (x) =>
                  x.date +
                  '   ' +
                  x.source +
                  '   ' +
                  fmt(x.remainingWh, ' Wh') +
                  '   ' +
                  fmt(x.percent, '%'),
              ),
          ),
      );
      warnings(n.warnings);
    }),
  );
program
  .command('processes')
  .description('Rank processes by CPU or private working set')
  .option('-n, --limit <number>', 'row limit', integer(1, 500), 15)
  .addOption(new Option('--sort <key>', 'rank by usage').choices(['cpu', 'memory']).default('cpu'))
  .option('--background', 'show only processes with no main window')
  .action((o) =>
    reading(async (p) => {
      const s = await p.snapshot();
      brand(p.simulated);
      log(
        table(
          o.background ? s.tasks.filter((t) => t.background) : s.tasks,
          o.limit,
          o.sort === 'cpu' ? 'cpu' : 'mb',
        ),
      );
      warnings(s.warnings);
    }),
  );
program
  .command('startup')
  .description('List startup names without command lines or user paths')
  .action(() =>
    reading(async (p) => {
      const s = await p.snapshot();
      brand(p.simulated);
      log('Startup entries\n' + bullets(s.startup));
      warnings(s.warnings);
    }),
  );
program
  .command('dashboard')
  .description('Open the live read-only dashboard (q to quit)')
  .action(() => openDashboard(simulated()));
program
  .command('demo')
  .description('Explore the interactive dashboard with simulated readings')
  .action(() => openDashboard(true));
program
  .command('profiles')
  .description('List all four on-battery profiles')
  .action(() => log(profileList()));
function changeOptions(c: Command) {
  return c
    .option('--dry-run', 'show current and proposed values without writing')
    .option('--yes', 'explicitly confirm the displayed changes without prompting');
}
changeOptions(
  program
    .command('optimize')
    .description('Preview and confirm changes to the active plan on battery')
    .addOption(
      new Option('-p, --profile <profile>', 'select battery settings')
        .choices(ids)
        .default('balanced'),
    ),
).action((o) =>
  reading((p) => {
    brand(p.simulated);
    return apply(p, o.profile, o.dryRun, o.yes);
  }),
);
changeOptions(
  program
    .command('restore')
    .description('Recover an interrupted operation or undo the latest outstanding profile'),
).action((o) =>
  reading((p) => {
    brand(p.simulated);
    return apply(p, undefined, o.dryRun, o.yes);
  }),
);
program
  .command('history')
  .description('Show local sessions, trends and configuration changes')
  .action(async () => {
    brand(simulated());
    log(historyText(await storage()));
  });
program
  .command('config')
  .description('Inspect local configuration or set monitoring preferences')
  .option('--retention <days>', 'retain 1–365 UTC days of samples', integer(1, 365))
  .option('--interval <seconds>', 'default monitoring interval, 15–3600', integer(15, 3600))
  .action(async (o) => {
    const store = await storage(),
      c = store.config();
    brand(simulated());
    if (o.retention || o.interval)
      store.configure({
        intervalSeconds: o.interval ?? c.intervalSeconds,
        retentionDays: o.retention ?? c.retentionDays,
      });
    log(store.dir + '\n' + JSON.stringify(store.config(), null, 2));
  });
program
  .command('monitor')
  .description('Opt in to local recording until Ctrl+C or the sample count')
  .option('-i, --interval <seconds>', '15–3600 seconds between samples', integer(15, 3600))
  .option('-n, --count <number>', 'stop after 1–100000 samples', integer(1, 100000))
  .action((o) =>
    reading(async (p) => {
      const store = await storage(),
        seconds = o.interval ?? store.config().intervalSeconds;
      const { monitor } = await import('./monitor.js');
      brand(p.simulated);
      log('Recording every ' + seconds + ' s · Ctrl+C stops · ' + store.dir);
      const ctrl = new AbortController(),
        stop = () => {
          ctrl.abort();
          p.stop();
        };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try {
        await monitor(p, store, {
          seconds,
          count: o.count ?? Infinity,
          signal: ctrl.signal,
          onSample: (s) => log(new Date(s.at).toLocaleTimeString() + '  ' + summary(s)),
          onError: (e) => console.error('Retry next interval: ' + clean(String(e))),
        });
      } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
      }
    }),
  );
program
  .command('report')
  .description('Generate a local report, with optional native Windows XML analysis')
  .addOption(
    new Option('-f, --format <format>', 'report type')
      .choices(['html', 'json', 'markdown', 'md'])
      .default('html'),
  )
  .addOption(
    new Option(
      '--native <type>',
      'powercfg data (energy takes 60 seconds and normally needs admin)',
    )
      .choices(['none', 'battery', 'energy', 'both'])
      .default('battery'),
  )
  .option('-o, --output <file>', 'new local file with matching extension, or - for stdout')
  .action((o) =>
    reading(async (p) => {
      const ext = o.format === 'markdown' ? 'md' : o.format;
      const file: string =
        o.output ?? 'voltguard-' + (p.simulated ? 'demo-' : '') + Date.now() + '.' + ext;
      if (
        file !== '-' &&
        (!file.toLowerCase().endsWith('.' + ext) ||
          /[\x00-\x1f]/.test(file) ||
          /^[\\/]{2}/.test(file) ||
          /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(win32.basename(file)) ||
          file.replace(/^[A-Za-z]:[\\/]/, '').includes(':'))
      )
        throw new InvalidArgumentError('Use a new local .' + ext + ' path or -.');
      if (['energy', 'both'].includes(o.native) && !p.simulated)
        console.error(
          'Collecting Windows energy diagnostics for 60 seconds. Keep the system idle.',
        );
      const n = o.native === 'none' ? emptyNative() : await p.native(o.native as ReportKind);
      const s = await p.snapshot();
      s.sample = supplement(s.sample, n);
      const hist = p.simulated
        ? (await import('./platform/demo.js')).demoHistory()
        : (await storage()).history().samples;
      const data = reportData(s, n, hist, p.simulated);
      const output =
        ext === 'json'
          ? JSON.stringify(data, null, 2)
          : ext === 'md'
            ? (await import('./report.js')).markdown(data)
            : (await import('./report.js')).html(data);
      if (file === '-') log(output);
      else {
        await writeFile(resolve(file), output, { flag: 'wx', mode: 0o600 });
        log('VoltGuard · ' + data.source + ' · saved ' + resolve(file));
      }
      warnings([...s.warnings, ...n.warnings]);
    }),
  );
program
  .command('doctor')
  .description('Check host, permissions, local data and Windows probe support')
  .action(async () => {
    brand(simulated());
    log(
      `Host  ${process.platform} ${process.arch}  /  Node ${process.version}  /  ${tty() ? 'Interactive' : 'Plain output'}`,
    );
    const store = await storage();
    store.config();
    const events = store.events();
    log('Data  ' + store.dir);
    if (events.some((e) => e.status === 'pending' || e.status === 'recovery'))
      log('Incomplete write. Inspect voltguard restore --dry-run.');
    await reading(async (p) => {
      const s = await p.snapshot();
      log(identity(s));
      log('Administrator  ' + (s.machine.admin ?? 'unknown'));
      log(planText(s.plan));
      log(summary(s.sample));
      warnings(s.warnings);
      if (!s.plan || !Object.keys(s.plan.dc).length)
        throw Error('No readable battery power settings. Optimization may be unavailable.');
    });
  });
try {
  await program.parseAsync(process.argv);
} catch (e) {
  if (e instanceof CommanderError) {
    if (e instanceof InvalidArgumentError) console.error(e.message);
    process.exitCode = e.exitCode ? 2 : 0;
  } else {
    console.error(
      'VoltGuard · ' + clean(e instanceof Error ? e.message : String(e), 'unknown', 1200),
    );
    process.exitCode = e instanceof Unsupported ? 3 : e instanceof UserExit ? 4 : 1;
  }
}
