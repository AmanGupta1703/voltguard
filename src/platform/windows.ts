import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import {
  clean,
  emptyNative,
  type Key,
  type Provider,
  type ReportKind,
  type Snapshot,
} from '../model.js';
import {
  active,
  decode,
  fields,
  guid,
  parseDetail,
  parsePlan,
  parseRequests,
  parseSample,
  validSetting,
} from './parse.js';

// Fixed script only. User input and file paths never enter the PowerShell language.
const base = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$issues = [System.Collections.Generic.List[string]]::new()
function Collect($class, $namespace = 'root\cimv2') {
 try { Get-CimInstance -ClassName $class -Namespace $namespace -OperationTimeoutSec 5 -ErrorAction Stop }
 catch { $issues.Add("$class unavailable or access denied") }
}
$b = @(Collect Win32_Battery | Select-Object BatteryStatus,EstimatedChargeRemaining,EstimatedRunTime,DesignCapacity,FullChargeCapacity)
$ok = $issues.Count -eq 0
$processor = @(Collect Win32_Processor | Select-Object Name,LoadPercentage)
$result = @{
 batteries = $b
 batteryQueryOk = $ok
 status = @(Collect BatteryStatus root\wmi | Select-Object Charging,Discharging,PowerOnline,ChargeRate,DischargeRate,RemainingCapacity)
 full = @(Collect BatteryFullChargedCapacity root\wmi | Select-Object FullChargedCapacity)
 design = @(Collect BatteryStaticData root\wmi | Select-Object DesignedCapacity)
 cycles = @(Collect BatteryCycleCount root\wmi | Select-Object CycleCount)
 os = @(Collect Win32_OperatingSystem | Select-Object Caption,TotalVisibleMemorySize,FreePhysicalMemory)
 processor = $processor
 cpuLoad = ($processor | Measure-Object -Property LoadPercentage -Average).Average
 errors = $issues
}
`;
const inventory = String.raw`
$result.computer = @(Collect Win32_ComputerSystem | Select-Object Manufacturer,Model,TotalPhysicalMemory)
$result.disks = @(Collect Win32_DiskDrive | Select-Object Model,Size)
$result.startup = @(Collect Win32_StartupCommand | Select-Object Name)
`;
const detailed = String.raw`
$result.cores = [Environment]::ProcessorCount
$result.admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$background = @{}
Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
 try { $background[[int]$_.Id] = ($_.MainWindowHandle -eq 0) } catch {}
}
$result.tasks = @(Collect Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -gt 0 } |
 Select-Object Name,IDProcess,PercentProcessorTime,WorkingSetPrivate,@{Name='Background';Expression={$background[[int]$_.IDProcess]}})
`;
export function encodedProbe(detail: boolean, fresh = true) {
  return Buffer.from(
    base +
      (detail && fresh ? inventory : '') +
      (detail ? detailed : '') +
      '\n$result | ConvertTo-Json -Depth 5 -Compress',
    'utf16le',
  ).toString('base64');
}
export type Run = (
  tool: 'powershell' | 'powercfg',
  args: string[],
  signal: AbortSignal,
  timeout?: number,
) => Promise<string>;
export const run: Run = async (tool, args, signal, timeout = 20000) => {
  const root = process.env.SystemRoot;
  if (!root || !/^[a-z]:[\\/]/i.test(root) || process.platform !== 'win32')
    throw Error('Windows system directory unavailable.');
  const file = win32.join(
    root,
    'System32',
    tool === 'powercfg' ? 'powercfg.exe' : 'WindowsPowerShell\\v1.0\\powershell.exe',
  );
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        signal,
        timeout,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const reason = signal.aborted
          ? 'cancelled'
          : err.killed
            ? 'timed out'
            : clean(
                stderr || stdout,
                'access denied or unsupported operation (exit ' + String(err.code) + ')',
              );
        reject(
          Error(tool + ' ' + (tool === 'powercfg' ? args[0] : 'probe') + ' failed: ' + reason),
        );
      },
    );
  });
};
export class Windows implements Provider {
  readonly simulated = false;
  private cached?: { expires: number; machine: Snapshot['machine']; startup: string[] };
  private readonly controller = new AbortController();
  constructor(private readonly execute: Run = run) {}
  stop() {
    this.controller.abort();
  }
  private cfg(args: string[], timeout?: number) {
    return this.execute('powercfg', args, this.controller.signal, timeout);
  }
  private async probe(detail: boolean, fresh = true) {
    return decode(
      await this.execute(
        'powershell',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          encodedProbe(detail, fresh),
        ],
        this.controller.signal,
      ),
    );
  }
  async sample() {
    return parseSample(await this.probe(false));
  }
  async plan() {
    const { id, name } = active(await this.cfg(['/getactivescheme']));
    return parsePlan(await this.cfg(['/query', id]), id, name);
  }
  async snapshot(): Promise<Snapshot> {
    const cached = this.cached && Date.now() < this.cached.expires ? this.cached : undefined;
    const [d, p, r] = await Promise.allSettled([
      this.probe(true, !cached),
      this.plan(),
      this.cfg(['/requests']),
    ]);
    if (d.status === 'rejected') throw d.reason;
    const detail = parseDetail(d.value);
    if (cached) {
      detail.machine = cached.machine;
      detail.startup = cached.startup;
    } else if (
      !detail.warnings.some((w) => /Win32_(ComputerSystem|DiskDrive|StartupCommand)/.test(w))
    ) {
      this.cached = {
        expires: Date.now() + 300000,
        machine: detail.machine,
        startup: detail.startup,
      };
    }
    for (const res of [p, r])
      if (res.status === 'rejected') detail.warnings.push(clean(String(res.reason)));
    return {
      ...detail,
      plan: p.status === 'fulfilled' ? p.value : null,
      requests: r.status === 'fulfilled' ? parseRequests(r.value) : [],
    };
  }
  async set(id: string, key: Key, value: number) {
    if (!guid.test(id) || !Object.hasOwn(fields, key) || !validSetting(key, value))
      throw Error('Invalid DC setting.');
    await this.cfg(['/setdcvalueindex', id, ...fields[key], String(value)]);
  }
  async activate(id: string) {
    if (!guid.test(id) || active(await this.cfg(['/getactivescheme'])).id !== id)
      throw Error('Active plan changed. Return to the original plan before restoring.');
    await this.cfg(['/setactive', id]);
  }
  async native(kind: ReportKind) {
    const out = emptyNative();
    const { batteryXml, energyXml, decodeXml } = await import('./xml.js');
    for (const type of kind === 'both' ? ['battery', 'energy'] : [kind]) {
      const dir = await mkdtemp(join(tmpdir(), 'voltguard-'));
      try {
        const path = join(dir, 'report.xml');
        await this.cfg(
          type === 'battery'
            ? ['/batteryreport', '/output', path, '/xml']
            : ['/energy', '/output', path, '/xml', '/duration', '60'],
          type === 'battery' ? 30000 : 95000,
        );
        if ((await stat(path)).size > 32 * 1024 * 1024) throw Error('Report too large.');
        const xml = decodeXml(await readFile(path));
        const n = type === 'battery' ? batteryXml(xml) : energyXml(xml);
        if (type === 'battery') Object.assign(out, n);
        else {
          out.energy = n.energy;
          out.warnings.push(...n.warnings);
        }
      } catch (e) {
        out.warnings.push(type + ' report: ' + clean(String(e)));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    return out;
  }
}
