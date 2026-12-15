import { settingKeys, type Key, type Plan, type Settings } from './model.js';
export const ids = ['balanced', 'development', 'battery-saver', 'maximum-efficiency'] as const;
export type Profile = (typeof ids)[number];
export const profiles: Record<Profile, { label: string; use: string; values: Required<Settings> }> =
  {
    balanced: {
      label: 'Balanced',
      use: 'Everyday work with short idle breaks',
      values: { display: 300, sleep: 900, minimum: 5, maximum: 100 },
    },
    development: {
      label: 'Development',
      use: 'Keep compiles responsive and allow longer jobs',
      values: { display: 420, sleep: 1800, minimum: 5, maximum: 100 },
    },
    'battery-saver': {
      label: 'Battery Saver',
      use: 'Shorter idle periods and a modest CPU cap',
      values: { display: 180, sleep: 600, minimum: 5, maximum: 85 },
    },
    'maximum-efficiency': {
      label: 'Maximum Efficiency',
      use: 'Light work away from an outlet',
      values: { display: 60, sleep: 300, minimum: 5, maximum: 65 },
    },
  };
export const labels: Record<Key, string> = {
  display: 'Display off',
  sleep: 'Sleep after',
  minimum: 'CPU minimum',
  maximum: 'CPU maximum',
};
export function value(key: Key, v?: number) {
  if (v === undefined) return 'unavailable';
  if (key === 'display' || key === 'sleep')
    return v === 0 ? 'Never' : v % 60 === 0 ? v / 60 + ' min' : v + ' sec';
  return v + '%';
}
export interface Change {
  key: Key;
  from: number;
  to: number;
}
export function rationale({ key, from, to }: Change) {
  const shorter = to !== 0 && (from === 0 || to < from);
  switch (key) {
    case 'display':
      return shorter
        ? ['Reduce idle panel use', 'Screen blanks sooner']
        : ['Keep reference material visible', 'More idle display use'];
    case 'sleep':
      return shorter
        ? ['Spend less time awake when idle', 'Long unattended jobs may pause']
        : ['Allow longer unattended jobs', 'More idle battery use'];
    case 'minimum':
      return to < from
        ? ['Allow lower idle CPU states', 'Possible wake-up latency']
        : ['Raise the performance floor', 'May increase idle draw'];
    case 'maximum':
      return to < from
        ? ['Limit peak CPU demand', 'Builds and heavy work may slow down']
        : ['Allow faster bursts', 'Higher peak draw and fan use'];
  }
}
export function propose(plan: Plan, profile: Profile) {
  const target = profiles[profile].values,
    missing: string[] = [],
    changes: Change[] = [];
  for (const key of settingKeys) {
    const from = plan.dc[key];
    if (
      from === undefined ||
      ((key === 'maximum' || key === 'minimum') &&
        (plan.dc.minimum === undefined ||
          plan.dc.maximum === undefined ||
          plan.dc.minimum > plan.dc.maximum))
    ) {
      missing.push(labels[key]);
      continue;
    }
    const to = target[key];
    if (from !== to) changes.push({ key, from, to });
  }
  // Raise the ceiling before raising the floor beyond the old ceiling.
  if (plan.dc.maximum !== undefined && target.minimum > plan.dc.maximum)
    changes.sort((a, b) => Number(b.key === 'maximum') - Number(a.key === 'maximum'));
  return { changes, missing };
}
