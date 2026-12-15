import { useEffect, useState } from 'react';
import { Box, Text, render, useApp, useInput, useStdout } from 'ink';
import { duration, fmt, recommendations, sorted, spark } from '../analysis.js';
import type { Provider, Sample, Snapshot } from '../model.js';
import { ids, labels, profiles, propose, rationale, value, type Profile } from '../profiles.js';

const sea = '#4fd6bc',
  blue = '#85b6ff',
  amber = '#f4bf70',
  red = '#ff8888';
const tabs = ['Overview', 'Processes', 'History', 'Profiles', 'Findings'];
const cap = (n: number, max: number) => Math.max(0, Math.min(n, max));
const slice = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…');
function meter(n: number | null, width: number) {
  const filled = n === null ? 0 : cap(Math.round((n * width) / 100), width);
  return '━'.repeat(filled) + '┄'.repeat(width - filled);
}
function Gauge({ label, n, width }: { label: string; n: number | null; width: number }) {
  const color =
    (label === 'Health' && n !== null && n < 80) || (label === 'Charge' && n !== null && n < 20)
      ? amber
      : sea;
  return (
    <Box width={width} flexDirection="column">
      <Text dimColor>{label.toUpperCase()}</Text>
      <Text bold color={color}>
        {fmt(n, '%')}
      </Text>
      <Text color={color}>{meter(n, width - 2)}</Text>
    </Box>
  );
}
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box borderStyle="round" borderColor={blue} flexDirection="column" paddingX={1} flexShrink={0}>
      <Text color={blue} bold>
        {title}
      </Text>
      {children}
    </Box>
  );
}
function Trace({
  samples,
  field,
  width,
  label,
  unit,
}: {
  samples: Sample[];
  field: 'percent' | 'dischargeW' | 'fullWh' | 'health';
  width: number;
  label: string;
  unit: string;
}) {
  const data = samples.slice(-width).map((s) => s[field]),
    valid = data.filter((x) => x !== null);
  return (
    <Box flexDirection="column">
      <Text>
        {label}{' '}
        <Text dimColor>
          {valid.length
            ? fmt(Math.min(...valid), unit) + ' – ' + fmt(Math.max(...valid), unit)
            : 'waiting for measurements'}
        </Text>
      </Text>
      <Text color={sea}>{spark(data, width)}</Text>
    </Box>
  );
}
function Dashboard({
  provider,
  first,
  history,
  select,
}: {
  provider: Provider;
  first: Snapshot;
  history: Sample[];
  select: (p: Profile) => void;
}) {
  const { exit } = useApp(),
    { stdout } = useStdout();
  const [size, setSize] = useState([stdout.columns || 80, stdout.rows || 24] as const);
  const [tab, page] = useState(0),
    [cursor, move] = useState(0);
  const [snapshot, update] = useState(first),
    [problem, warn] = useState('');
  const [samples, append] = useState([...history, first.sample].slice(-300));
  const [sort, sortBy] = useState<'cpu' | 'mb'>('cpu'),
    [paused, pause] = useState(false);
  const [details, expand] = useState(false),
    [help, toggle] = useState(false);
  const w = Math.min(126, size[0]),
    h = size[1],
    narrow = w < 74,
    short = h < 23,
    b = snapshot.sample;
  const tasks = sorted(snapshot.tasks, sort);
  const findings = [
    ...snapshot.warnings,
    ...recommendations(snapshot),
    ...snapshot.requests.map((x) => 'Power request · ' + x),
    ...snapshot.startup.map((x) => 'Startup · ' + x),
  ];
  const limits = [0, tasks.length - 1, 0, 3, findings.length - 1];
  const selected = cap(cursor, limits[tab]!);
  const profile = ids[tab === 3 ? selected : 0]!;
  const plan = snapshot.plan,
    preview = plan ? propose(plan, profile) : null;
  useEffect(() => {
    const resize = () => setSize([stdout.columns, stdout.rows]);
    stdout.on('resize', resize);
    return () => {
      stdout.off('resize', resize);
    };
  }, [stdout]);
  useEffect(() => {
    if (paused) return;
    let done = false,
      handle: NodeJS.Timeout;
    const tick = async () => {
      try {
        const next = await provider.snapshot();
        if (done) return;
        update(next);
        append((a) => [...a, next.sample].slice(-300));
        warn('');
      } catch {
        if (!done) warn('Refresh failed · showing last readings');
      }
      if (!done) handle = setTimeout(tick, provider.simulated ? 4000 : 30000);
    };
    handle = setTimeout(tick, provider.simulated ? 4000 : 30000);
    return () => {
      done = true;
      clearTimeout(handle);
    };
  }, [provider, paused]);
  useInput((input, key) => {
    if (input === 'q' || (input === 'c' && key.ctrl)) {
      exit();
      return;
    }
    if (input === '?' || key.escape) {
      toggle(!help && input === '?');
      expand(false);
      return;
    }
    if (help) return;
    if (input === ' ') {
      pause(!paused);
      return;
    }
    if (key.rightArrow || key.leftArrow || key.tab || /^[1-5]$/.test(input)) {
      page(
        input.match(/^[1-5]$/)
          ? Number(input) - 1
          : (tab + (key.leftArrow || key.shift ? 4 : 1)) % 5,
      );
      move(0);
      expand(false);
      return;
    }
    if (key.downArrow || input === 'j') move(cap(selected + 1, limits[tab]!));
    if (key.upArrow || input === 'k') move(cap(selected - 1, limits[tab]!));
    if (tab === 1 && input === 's') {
      sortBy(sort === 'cpu' ? 'mb' : 'cpu');
      move(0);
    }
    if (tab === 3 && key.return && plan) {
      select(profile);
      exit();
    }
    if (tab === 1 && key.return) expand(!details);
  });
  if (w < 40 || h < 15)
    return (
      <Box flexDirection="column">
        <Text color={sea}>VoltGuard {provider.simulated ? 'SIMULATED' : ''}</Text>
        <Text>
          {fmt(b.percent, '%')} {b.state} · {fmt(b.dischargeW, ' W')}
        </Text>
        <Text>Resize to 40 × 15 · q quit</Text>
      </Box>
    );
  const rows = Math.max(2, h - 14),
    start = cap(selected - Math.floor(rows / 2), tasks.length - rows),
    nameW = w - (narrow ? 29 : 45);
  const task = tasks[selected];
  return (
    <Box width={w} flexDirection="column" paddingX={1}>
      <Box justifyContent="space-between">
        <Text bold color={sea}>
          ϟ VOLTGUARD{' '}
          <Text color={provider.simulated ? amber : blue}>
            {provider.simulated ? 'SIMULATED' : 'WINDOWS'}
          </Text>
        </Text>
        <Text dimColor>{paused ? 'PAUSED' : new Date(b.at).toLocaleTimeString()}</Text>
      </Box>
      <Box marginY={short ? 0 : 1} justifyContent="space-between">
        {tabs.map((t, i) => (
          <Text key={t} bold={tab === i} inverse={tab === i} color={tab === i ? sea : undefined}>
            {narrow
              ? ['Home', 'Tasks', 'Trend', 'Plans', 'Checks'][i]
              : ' ' + (i + 1) + ' ' + t + ' '}
          </Text>
        ))}
      </Box>
      {help ? (
        <Panel title="Keyboard">
          <Text>← → or 1–5 Switch views</Text>
          <Text>↑ ↓ or j/k Move selection</Text>
          <Text>s Sort by CPU or memory</Text>
          <Text>↵ Inspect process / preview profile</Text>
          <Text>Space Pause or resume refresh</Text>
          <Text>? / Esc Close help q Quit</Text>
        </Panel>
      ) : tab === 0 ? (
        <>
          <Box marginTop={short ? 0 : 1}>
            {[b.percent, b.health, b.cpu, b.memory].map((v, i) => (
              <Gauge
                key={i}
                label={['Charge', 'Health', 'CPU', 'RAM'][i]!}
                n={v}
                width={Math.floor((w - 2) / 4)}
              />
            ))}
          </Box>
          <Panel
            title={
              b.state.toUpperCase() +
              '   /   ' +
              (b.state === 'charging' ? fmt(b.chargeW, ' W in') : fmt(b.dischargeW, ' W out'))
            }
          >
            <Text wrap="truncate">
              ETA {duration(b.minutes)} {b.runtimeSource ?? ''} · {fmt(b.cycles)} cycles
            </Text>
            {!short && (
              <Text wrap="truncate">
                Full {fmt(b.fullWh, ' Wh')} / Design {fmt(b.designWh, ' Wh')} / Wear{' '}
                {fmt(b.wear, '%')}
              </Text>
            )}
            <Trace samples={samples} width={w - 7} label="Charge" field="percent" unit="%" />
          </Panel>
          {!short && (
            <>
              <Text wrap="truncate" color={blue}>
                {snapshot.machine.model} / {plan?.name ?? 'Plan unavailable'}
              </Text>
              <Text wrap="truncate" dimColor>
                {snapshot.machine.cpu} · {fmt(snapshot.machine.ramGB, ' GiB RAM')}
              </Text>
              <Box marginTop={1}>
                <Text wrap="truncate">
                  <Text color={amber}>Check </Text>
                  {findings[0]}
                </Text>
              </Box>
            </>
          )}
        </>
      ) : tab === 1 ? (
        <Panel
          title={'ACTIVITY   /   ' + (sort === 'cpu' ? 'CPU ↓' : 'PRIVATE MiB ↓') + '   ·   s sort'}
        >
          <Text dimColor>
            {'  ' +
              'Process'.padEnd(nameW) +
              '    CPU     MiB   ' +
              (narrow ? '' : '    PID    Window')}
          </Text>
          {tasks.slice(start, start + rows).map((t, i) => (
            <Text
              key={t.pid}
              wrap="truncate"
              color={selected === start + i ? sea : undefined}
              bold={selected === start + i}
            >
              {(selected === start + i ? '› ' : '  ') +
                slice(t.name, nameW).padEnd(nameW) +
                fmt(t.cpu, '%').padStart(7) +
                fmt(t.mb).padStart(8) +
                (narrow
                  ? ''
                  : String(t.pid).padStart(10) +
                    (t.background === null ? '?' : t.background ? 'none' : 'yes').padStart(10))}
            </Text>
          ))}
          {!task ? (
            <Text>No process counters available.</Text>
          ) : details ? (
            <Text wrap="truncate">
              PID {task.pid} ·{' '}
              {task.background === null
                ? 'Window unknown'
                : task.background
                  ? 'No main window'
                  : 'Visible window'}{' '}
              · {task.name}
            </Text>
          ) : (
            <Text dimColor>
              {selected + 1}/{tasks.length} ↵ details · No watt estimates
            </Text>
          )}
        </Panel>
      ) : tab === 2 ? (
        <Panel title={'TREND   /   ' + samples.length + ' readings'}>
          <Trace samples={samples} field="percent" label="Charge" unit="%" width={w - 7} />
          <Trace samples={samples} field="dischargeW" label="Draw" unit=" W" width={w - 7} />
          {!short && (
            <>
              <Trace samples={samples} field="health" label="Health" unit="%" width={w - 7} />
              <Trace
                samples={samples}
                field="fullWh"
                label="Full capacity"
                unit=" Wh"
                width={w - 7}
              />
              <Text dimColor wrap="truncate">
                Latest readings · auto-scaled · use monitor to save sessions
              </Text>
            </>
          )}
        </Panel>
      ) : tab === 3 ? (
        <Panel title="PROFILES   /   BATTERY ONLY">
          {ids.map((id) => (
            <Text key={id} color={profile === id ? sea : undefined} wrap="truncate">
              {(profile === id ? '› ' : '  ') +
                profiles[id].label.padEnd(22) +
                (narrow ? '' : profiles[id].use)}
            </Text>
          ))}
          {!short && (
            <>
              <Text dimColor wrap="truncate">
                {profiles[profile].use}
              </Text>
              {preview?.changes.map((c) => (
                <Text key={c.key} wrap="truncate">
                  {labels[c.key].padEnd(14) + value(c.key, c.from) + ' → ' + value(c.key, c.to)}{' '}
                  <Text dimColor>{narrow ? '' : ' · ' + rationale(c)[1]}</Text>
                </Text>
              ))}
            </>
          )}
          <Text color={amber} wrap="truncate">
            {plan ? '↵ Exit to dry run · no changes' : 'Active plan unavailable'}
          </Text>
        </Panel>
      ) : (
        <Panel title="FINDINGS   /   Inferred & reported">
          {findings
            .slice(selected, selected + Math.max(1, Math.floor((h - 11) / 3)))
            .map((x, i) => (
              <Box key={i} height={3} overflow="hidden">
                <Text color={i === 0 ? amber : undefined}>
                  {i === 0 ? '› ' : '  '}
                  {x}
                </Text>
              </Box>
            ))}
          <Text dimColor>
            {selected + 1}/{findings.length} ↑ ↓ scroll
          </Text>
        </Panel>
      )}
      {problem && (
        <Text color={red} wrap="truncate">
          {problem}
        </Text>
      )}
      <Box marginTop={short ? 0 : 1} justifyContent="space-between">
        <Text dimColor>
          {narrow
            ? '← → view  ↑ ↓ move  ? help  q quit'
            : '← → views   ↑ ↓ select   space pause   ? help   q quit'}
        </Text>
        {!narrow && <Text color={sea}>READ ONLY</Text>}
      </Box>
    </Box>
  );
}
export async function dashboard(provider: Provider, first: Snapshot, history: Sample[]) {
  let selected: Profile | undefined;
  const app = render(
    <Dashboard
      provider={provider}
      first={first}
      history={history}
      select={(x) => {
        selected = x;
      }}
    />,
    { incrementalRendering: true, maxFps: 12 },
  );
  await app.waitUntilExit();
  return selected;
}
