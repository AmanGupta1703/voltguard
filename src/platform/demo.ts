import {
  derive,
  emptyNative,
  type Key,
  type Provider,
  type ReportKind,
  type Sample,
  type Plan,
  type Snapshot,
} from '../model.js';
export const demoId = '381b4222-f694-41f0-9685-ff5bb260df2e';
export function simulatedSample(index: number, at: number): Sample {
  const wave = Math.sin(index * 0.65);
  const percent = Math.round(74 - index * 0.25);
  const watts = Math.round((10.8 + 2.4 * wave) * 10) / 10;
  return derive({
    state: 'discharging',
    at,
    percent,
    designWh: 54,
    fullWh: 45.9,
    remainingWh: Math.round(percent * 45.9) / 100,
    health: null,
    wear: null,
    cycles: 283,
    chargeW: null,
    dischargeW: watts,
    minutes: null,
    runtimeSource: null,
    cpu: Math.round(24 + 8 * wave),
    memory: Math.round(68 + wave * 3),
  });
}
export function demoHistory(now = Date.now()) {
  return Array.from({ length: 60 }, (_, i) => simulatedSample(i - 60, now - (60 - i) * 60000));
}
export class Demo implements Provider {
  readonly simulated = true;
  private index = 0;
  private current: Plan = {
    id: demoId,
    name: 'Balanced',
    ac: { display: 900, sleep: 1800, minimum: 5, maximum: 100 },
    dc: { display: 600, sleep: 1200, minimum: 10, maximum: 100 },
  };
  async plan() {
    return structuredClone(this.current);
  }
  async set(id: string, k: Key, value: number) {
    if (id !== demoId) throw Error('Wrong plan');
    this.current.dc[k] = value;
  }
  async activate(id: string) {
    if (id !== demoId) throw Error('Wrong plan');
  }
  async sample() {
    return simulatedSample(this.index++ % 240, Date.now());
  }
  async snapshot(): Promise<Snapshot> {
    const sample = await this.sample();
    const names = [
      'Browser',
      'IDE',
      'Photo sync',
      'Video chat',
      'Terminal',
      'Explorer',
      'Music',
      'Notes',
      'Local server',
      'Mail',
      'WebView',
      'Search',
      'Calendar',
      'Widget',
    ];
    return {
      sample,
      plan: await this.plan(),
      warnings: [],
      machine: {
        model: 'Example Ultrabook 14',
        cpu: 'Intel Core i7 Mobile',
        cores: 12,
        ramGB: 16,
        os: 'Windows 11 Home',
        disks: ['NVMe SSD 512 GB'],
        admin: false,
      },
      tasks: names.map((name, i) => ({
        name,
        pid: 4632 + 34 * i,
        mb: [1580, 2176, 388, 691, 227, 143][i] ?? 75 + i * 13,
        cpu: i === 0 ? Math.round(sample.cpu! * 0.5) : ([0, 4, 3.7, 1.5, 0.9, 0.6][i] ?? 0.2),
        background: i % 3 === 2,
      })),
      startup: ['Photo sync', 'Chat', 'Music helper'],
      requests: ['Video chat.exe'],
    };
  }
  async native(kind: ReportKind) {
    const n = emptyNative();
    if (kind !== 'energy') {
      n.capacities = Array.from({ length: 12 }, (_, i) => ({
        date: new Date(Date.now() - (11 - i) * 30 * 86400000).toISOString().slice(0, 10),
        fullWh: 50.3 - i * 0.4,
        designWh: 54,
      }));
      n.usage = demoHistory().map((s) => ({
        date: new Date(s.at).toISOString(),
        source: 'Battery',
        remainingWh: s.remainingWh,
        percent: s.percent,
      }));
      n.cycles = 283;
      n.designWh = 54;
      n.fullWh = 45.9;
    }
    if (kind !== 'battery')
      n.energy.push({
        level: 'Warning',
        title: 'An application requested continued system availability.',
      });
    return n;
  }
  stop() {}
}
