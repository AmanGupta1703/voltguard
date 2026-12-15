# VoltGuard

Windows laptop battery diagnostics, opt-in monitoring and reversible power profiles in a terminal.

Start with **status** for a quick reading or **diagnose** to investigate short runtime. The dashboard is read-only. Measurement and reporting work without installing a service. VoltGuard has no telemetry, accounts, network calls or automatic updates.

**Validation status for 1.0.0.** The CLI, simulated providers, PowerShell with mocked CIM responses, report rendering and rollback tests ran in Linux. The Windows x64 executable was cross-built and inspected. Physical battery measurements, Windows PowerShell 5.1, native report variants, activation and real restore still need Windows validation. No battery-life improvement is assumed.

## Install on Windows

### Portable Windows x64

1. Verify the SHA-256 of `VoltGuard-1.0.0-windows-x64.zip` against `SHA256SUMS.txt` from the release. For example, use `Get-FileHash .\VoltGuard-1.0.0-windows-x64.zip -Algorithm SHA256`. Checksums detect corruption. They do not authenticate the publisher.
2. Extract the ZIP to a local folder. The program includes a Node runtime. Windows may flag this unsigned build. Follow the security policy for your device. No administrator prompt is built in.
3. Open Windows Terminal or PowerShell in that folder. Run the following commands there.

```powershell
.\voltguard.exe --version
.\voltguard.exe demo
.\voltguard.exe doctor
.\voltguard.exe status
```

Use **q** to leave the demo. Open `sample-report.html` to see an offline simulated report. To run from other directories, optionally add the extracted folder to your **user** Path using Windows environment settings. Commands below use `voltguard` as shorthand for `.\voltguard.exe`.

### Global CLI with Node

Install Node.js 22.14+ (22 or 24 LTS recommended) with npm. Use the release tarball in PowerShell.

```powershell
npm.cmd install --global .\voltguard-1.0.0.tgz
voltguard.cmd --version
voltguard.cmd demo
```

npm downloads runtime dependencies from the configured registry during installation. No TypeScript compiler or repository checkout is required. Use `voltguard.cmd` if PowerShell restricts npm's script shim. This project is private and unpublished. Only install a trusted local package.

Live diagnostics target Windows 11 laptops with Windows PowerShell and `powercfg.exe`. Hardware discovery covers model, operating system, CPU, logical processors, physical RAM and disk models and sizes. No brand, processor model or disk layout is required. The Node demo also runs on Linux and macOS.

## A first investigation

```powershell
voltguard diagnose
voltguard processes --sort memory --limit 8
voltguard health
voltguard monitor --interval 60 --count 31
voltguard history
voltguard optimize --profile battery-saver --dry-run
voltguard report --format html --output baseline.html
```

Run the monitoring command while on battery for about half an hour. Keep brightness, workload, network conditions and starting charge similar across comparison sessions. If you choose to apply a profile, repeat the session after the laptop settles. Look for a repeatable difference in discharge watts and percentage points lost over comparable intervals. Instantaneous before/after readings include noise from the work of changing settings.

### Representative terminal output

```text
ϟ VOLTGUARD  SIMULATED                                    4:25:37 AM

 1 Overview     2 Processes    3 History    4 Profiles    5 Findings

 CHARGE           HEALTH            CPU               RAM
 74%              85%               24%               68%
 ━━━━━━━━━━━┄┄┄┄  ━━━━━━━━━━━━━┄┄   ━━━━┄┄┄┄┄┄┄┄┄┄┄   ━━━━━━━━━━┄┄┄┄┄
 ╭─────────────────────────────────────────────────────────────────╮
 │ DISCHARGING   /   10.8 W out                                    │
 │ ETA 3h 9m  rate   ·   283 cycles                                │
 │ Full 45.9 Wh   /   Design 54 Wh   /   Wear 15%                  │
 │ Charge  74% – 89%                                               │
 │ ███████▇▇▇▇▇▇▇▇▆▆▆▆▆▆▆▆▅▅▅▅▅▅▅▅▄▄▄▄▄▄▄▄▃▃▃▃▃▃▃▃▂▂▂▂▂▂▂▂▁▁▁▁     │
 ╰─────────────────────────────────────────────────────────────────╯
 ← → views   ↑ ↓ select   space pause   ? help   q quit   READ ONLY
```

**Controls.** Use Left/Right, Tab or 1–5 to switch views. Up/Down or j/k moves the selection. On Processes, **s** switches CPU and memory sorting and Enter shows details. On Profiles, Enter exits to a dry run. Space pauses refresh. **?** opens help, Esc closes it and **q** exits. Dashboard readings stay in memory. Existing monitoring history is used if available. Without an interactive terminal, the dashboard prints one diagnostic snapshot. Small terminals get a compact layout or a resize prompt.

## Commands

Use `voltguard <command> --help` for options. Place `--demo` before a command to run it against isolated, simulated hardware. Try `voltguard --demo optimize --profile battery-saver --dry-run`. The demo dashboard and demo reports include synthetic history. Simulated changes and recorded sessions use a separate data directory.

| Command              | Purpose and options                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`             | Charge, state, rates, runtime, health, CPU and RAM. `--json` emits one object.                                                                |
| `diagnose`           | Device inventory, AC and DC values, process activity, startup entries, power requests and suggested checks.                                   |
| `dashboard` / `demo` | Live Windows dashboard or interactive simulation. Refreshes after 30 seconds or 4 seconds in demo mode respectively.                          |
| `health`             | Wear, cycle count, remaining, design and full capacities, plus recent Windows usage and capacity history where supported.                     |
| `processes`          | `--sort cpu` or `--sort memory`, `--limit 1..500` and optional `--background`.                                                                |
| `startup`            | Startup names without command lines.                                                                                                          |
| `profiles`           | Show all on-battery targets.                                                                                                                  |
| `optimize`           | `--profile` accepts one of the IDs below. Default is `balanced`. Review with `--dry-run`.                                                     |
| `restore`            | Undo the last outstanding profile, or recover a pending write first. Supports `--dry-run`.                                                    |
| `monitor`            | Record until Ctrl+C. `--count 1..100000` stops after that many readings. `--interval 15..3600` overrides the default seconds between samples. |
| `history`            | Local trend summary, 12 latest session segments and retained power changes with before/after readings.                                        |
| `config`             | Show directory and preferences. Set `--retention 1..365` days or `--interval 15..3600` seconds.                                               |
| `report`             | `--format html` (default), `json`, `markdown` or `md`. `--output` accepts a new local file with matching extension or `-` for stdout.         |
| `doctor`             | Check host, data validation, admin status, supported settings and probe warnings.                                                             |
| `--version`          | Print the version from package metadata.                                                                                                      |

**Exit codes.** 0 means completion, including partial optional data with warnings. 1 indicates a failure such as an invalid backup, denied write or unsuccessful restore. 2 indicates usage errors. 3 indicates an unsupported platform or no adjustable fields for optimization. 4 indicates cancelled or unavailable confirmation. Diagnostics and warnings go to stderr when emitting JSON.

### Reading the evidence

- **Measurements** come from Windows CIM classes. Capacity is converted from mWh to Wh and rate from mW to W. Power is a battery-level observation. A blank sensor, sentinel value or unsupported feature appears as `n/a` or JSON `null`.
- **Calculated values** include health (full divided by design capacity, multiplied by 100), wear (100 minus health, floored at zero), and runtime. A plausible Windows runtime estimate takes priority during discharge. The fallback divides remaining Wh by current discharge W, optionally inferring remaining Wh from full capacity and charge percentage. Estimates vary with activity. Health may exceed 100% on a new pack.
- **Indicators** include CPU normalized across logical processors, private working set in MiB, startup registrations, main-window visibility and power requests. Processes without a main window may be essential. A power request may be deliberate. These findings support investigation and cannot assign watts to individual applications. CPU activity can include the probe itself.
- **Reports** include summaries of recognized native XML sections. `--native battery` is the default. Use `none` to skip native data, `energy` for a 60-second assessment or `both` for both reports. Energy assessment normally needs administrator access and an idle system. Temporary native XML is removed after parsing. An unavailable section produces a note where detected. HTML contains inline CSS and SVG only. Charts need at least two readings and show observation order. JSON includes raw normalized samples, tasks, parsed records and findings. Report files are never overwritten.

```powershell
voltguard report --native both --format html --output laptop.html
voltguard report --native none --format json -o -
voltguard report --format markdown -o laptop.md
```

## Profiles and safety

| Profile ID           | Display off |  Sleep | CPU min / max | Intended workload                      |
| -------------------- | ----------: | -----: | ------------: | -------------------------------------- |
| `balanced`           |       5 min | 15 min |     5% / 100% | Everyday work                          |
| `development`        |       7 min | 30 min |     5% / 100% | Longer builds, terminals and dev tools |
| `battery-saver`      |       3 min | 10 min |      5% / 85% | Light work and browsing                |
| `maximum-efficiency` |       1 min |  5 min |      5% / 65% | Light tasks when runtime matters most  |

Targets apply only to **DC (on battery)** indices on the currently active Windows power scheme. These profiles are VoltGuard presets. They do not toggle the Windows Energy Saver feature or switch schemes. The processor settings are Windows performance-state percentages. Actual frequencies, turbo behavior and savings depend on hardware. A profile may increase an existing timeout or raise an existing cap. Read the preview.

```powershell
voltguard optimize --profile battery-saver --dry-run
voltguard optimize --profile battery-saver
voltguard restore --dry-run
voltguard restore
```

1. Inspect old and new values, expected direction, cost and administrative requirements. Unreadable values are skipped. Both processor values must be readable and consistent. No supported differences means no write.
2. Type **YES** at the prompt. A noninteractive shell cannot approve by piping input. `--yes` supplies explicit confirmation for automation, accepting the current preview. `--dry-run` always takes priority.
3. VoltGuard locks changes, checks the plan and current values again and saves a scoped backup before dispatching writes. It tracks attempts before each `powercfg /setdcvalueindex`, reads settings back, reactivates only the same scheme and verifies the final state.
4. On failure it attempts reversal in reverse order, including a command that may have written before failing. It refuses to overwrite unexpected values or switch to another scheme. A failed restore also triggers rollback. Incomplete changes remain in the journal and block new optimizations. Check `doctor` and `restore --dry-run` before retrying `restore`. Once recovery completes, repeat restore if another applied profile remains.
5. Restore is last-in, first-out. Only keys changed in that transaction are restored. Keep the same Windows account, device and active plan. Do not copy backups between machines. Avoid concurrent power editors. Windows offers no atomic multi-setting transaction, so permission changes, power loss or an external edit can require manual recovery.

VoltGuard never stops applications or services, edits the registry, deletes startup entries, changes firmware, disables Windows Update or Defender, bypasses thermal controls or requests elevation. If policy blocks changes, consult your administrator. Battery degradation is physical and cannot be reversed by software.

## Local data and retention

On Windows the default is `%LOCALAPPDATA%\VoltGuard\local`. Simulation uses `demo` instead of `local`. On other platforms the base is `$XDG_STATE_HOME/VoltGuard` or `$HOME/.local/state/VoltGuard`. Run `config` for the exact location.

- Only `monitor` writes periodic measurements. The default gap is 60 seconds after a sample finishes. No scheduled task, resident agent or auto-start is created. Stop with Ctrl+C. Three consecutive probe errors end recording.
- `YYYY-MM-DD.jsonl` contains session IDs and timestamps, rates, charge, capacities, cycle count, health, CPU and memory. A state transition starts a new session segment. Raw samples stay local for 90 UTC days by default. Old day files are removed when recording starts or advances to another UTC date. Reducing retention affects reads immediately. Malformed lines are counted and skipped.
- Trends use today's readings and earlier daily endpoints. Mean draw is an unweighted sample mean. Health and charge differences use percentage points. Session summaries retain at most 500 recent segments in memory. A device or pack change can cause a discontinuity.
- `backups.json` stores transaction history and optional instantaneous samples before and after writes. Completed history is pruned on journal writes. Pending operations and outstanding backups are kept until resolved even if older than retention. Keep this file until all desired restores are complete.
- `config.json` accepts only integer `retentionDays` (1–365) and `intervalSeconds` (15–3600). Use `voltguard config --retention 30 --interval 120`. Invalid settings or journal structures fail closed when accessed.
- Data is plaintext under your Windows account. Keep reports outside synced folders and review device and application names before sharing. Reports persist until you remove them.

## Windows verification

Start as a standard user. The smoke test runs status, doctor, diagnose, an optimization **dry run**, and a temporary JSON report. It makes no settings changes. Use the script from a trusted local copy when permitted by Windows execution policy.

```powershell
# From the extracted portable ZIP
.\smoke.ps1 -Binary .\voltguard.exe -DemoOnly
.\smoke.ps1 -Binary .\voltguard.exe

# From a source checkout after building
.\scripts\smoke.ps1
# Optional one-minute Windows energy assessment with suitable permissions
.\scripts\smoke.ps1 -Energy
```

A passing smoke test establishes basic command execution. Review collection notes separately. For hardware acceptance, check the following on the target laptop.

1. Compare status while plugged in, charging and discharging against Windows. Confirm unavailable fields stay unavailable. Compare design, full capacity and cycles against `powercfg /batteryreport` in a local working directory.
2. Compare AC/DC values and the active GUID against `powercfg /getactivescheme` and `powercfg /query`. Compare process activity to Task Manager across several readings. Review `powercfg /requests` with appropriate permission.
3. Resize the dashboard, sort the table and exit during a refresh. Run a bounded monitor and inspect session boundaries after changing power source. Check Task Manager for leftover children and CPU use.
4. **Optional controlled write test.** Save a copy of `powercfg /query` output. Close competing power editors and save open work. Review one dry run, apply only if acceptable, then restore and compare the plan GUID, DC values, AC settings and unrelated settings with the original. Never use an unreviewed write for a smoke check.
5. Repeat the workload comparison from the first investigation. Measure laptop overhead with Task Manager or Performance Monitor including PowerShell child processes. Record the Windows build, firmware and power mode.

## Troubleshooting and limits

| Symptom                               | Action                                                                                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing rates, capacities or cycles   | Check `doctor` and `health`. Many battery drivers omit fields. Windows may expose a UPS or no battery. Ambiguous multiple packs are omitted during live sampling.                                                                |
| No adjustable fields                  | Modern Standby, OEM policy or hidden settings may limit `powercfg`. VoltGuard skips unsupported values. It does not unhide settings.                                                                                             |
| Missing power requests or energy data | Read warnings. Standard accounts may lack access. Continue using available diagnostics or run only the necessary diagnostic with authorized privileges.                                                                          |
| Native report is incomplete           | Windows versions and localized XML schemas vary. Compare with the native report. Only recognized fields are extracted. Localized captions can render incorrectly under legacy Windows code pages.                                |
| Restore conflict                      | Return to the recorded power scheme, inspect current values and the backup, and resolve external edits deliberately. No override flag is provided. If recovery remains blocked, have the owner review the saved original values. |
| Lock remains after a crash            | Inspect the PID in `changes.lock` or `monitor.lock`. Only after verifying no instance is running, remove that specific stale lock. Preserve the journal and run `restore --dry-run`.                                             |
| Invalid configuration or backup       | Preserve a copy. Correct the documented preferences or restore a known-good journal for the same user and machine. Do not replace an unresolved journal with an empty file.                                                      |
| Plain output or broken symbols        | Use Windows Terminal with a Unicode font. Remove stale `CI` or `TERM=dumb` environment overrides for interactive use. Use `status --json` for automation.                                                                        |
| Output already exists                 | Choose a new local filename with `.html`, `.md` or `.json`. UNC paths and Windows device names are rejected.                                                                                                                     |

## Performance measurements

Measured on a Linux x64 cloud VM, Intel Xeon Platinum 8573C, Node 24.22.3. `npm run bench` runs the compiled Node CLI as fresh processes with isolated local data. Each startup test warms once and records 15 end-to-end runs, including process exit. Peak resident memory is measured in a separate instrumented invocation.

| Command                |   Median |      p95 |  Peak RSS |
| ---------------------- | -------: | -------: | --------: |
| `--version`            | 42.84 ms | 46.42 ms | 31.38 MiB |
| `--demo status --json` | 43.80 ms | 52.34 ms | 31.62 MiB |

The simulated monitor recorded three samples 15 seconds apart in 30.15 s, used 161.2 ms of process CPU time (0.53% of one logical core including startup), peaked at 51.15 MiB RSS and wrote 870 bytes of measurement data. These measurements exclude real Windows probes, the standalone runtime, terminal drawing and hardware-specific overhead. They do not establish energy savings.

The CLI loads Ink, the XML parser and validation code only on relevant paths. Probes use bounded subprocesses with timeouts. Monitoring serializes reads and writes one record per sample. The dashboard caches hardware and startup inventory for five minutes and refreshes activity separately. Pausing stops scheduled refreshes.

## Architecture and development

| Module                             | Responsibility                                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/cli.ts`, `src/ui/`            | Commander routes, human and machine output, lazy Ink/React dashboard                            |
| `src/model.ts`, `src/analysis.ts`  | Platform contract, units, estimates, trends and recommendations                                 |
| `src/platform/`                    | Windows adapter, PowerShell/CIM probe, powercfg parsers, simulated provider, native XML parsing |
| `src/profiles.ts`, `src/engine.ts` | Allowlisted profile targets, previews, verification and recovery                                |
| `src/storage.ts`, `src/monitor.ts` | Zod-validated local records, locks, retention and abortable sampling                            |
| `src/report.ts`                    | Escaped Markdown and self-contained HTML. JSON uses the normalized report model.                |
| `tests/`                           | Vitest unit, adapter, command and recovery tests with synthetic Windows fixtures                |

PowerShell receives fixed encoded scripts. Native calls use absolute system paths, argv arrays and no shell. Power settings use validated GUIDs, allowlisted keys and bounded integers. Report output uses exclusive creation. The XML parser rejects DTDs and external entity declarations. Zod protects data loaded from disk. No commands are constructed from process names or report contents.

```powershell
npm.cmd ci
npm.cmd run check
node dist/cli.js demo
npm.cmd run bench
npm.cmd pack
```

`check` runs strict type checks, ESLint, Prettier, compilation and Vitest. The included Actions workflow covers Linux and Windows, Node 22 and 24, and Windows executable smoke checks with Node 26. A workflow file does not establish a passing CI run.

### Release

Version and CLI output come from `package.json`. Use semantic versioning and `npm version patch --no-git-tag-version` (or minor/major), review lockfile changes, update documentation, commit and tag locally. This repository does not publish packages automatically.

On an x64 Windows build host with Node 26 and its corresponding Node LICENSE, run `npm run standalone`. If the license is outside the Node directory, set `NODE_LICENSE` to its path. The script uses esbuild and Node's single-executable builder. For cross-builds, pass the matching-version Windows x64 `node.exe` as `npm run standalone -- path/to/node.exe` using Node 26 on the build host. Do not enable cross-platform code caches or snapshots.

Run `npm run package` from a clean committed Git checkout after a fresh Windows build. It creates the portable ZIP with runtime notices, script and demo report, the npm tarball, source ZIP and SHA-256 manifest under `release/`. Linux cross-packaging also needs `zip`. Verify the executable on Windows before distribution.

## Uninstall

Stop monitoring. If you want original power settings, run `voltguard restore --dry-run` and `voltguard restore` for each outstanding change before removing the tool. Removing the program leaves Windows plan settings in place.

- For a portable installation, remove the extracted folder and any user Path entry you added.
- For an npm installation, run `npm.cmd uninstall --global voltguard`.
- To delete remaining local data, remove the VoltGuard data directory shown by `config` after resolving backups. Remove exported reports separately. No service cleanup is required.
