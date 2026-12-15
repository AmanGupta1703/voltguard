import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import pkg from '../package.json' with { type: 'json' };

// Package only committed source and a freshly built x64 PE.
if (execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim())
  throw Error('Commit the source for this version first.');
const dir = resolve('release');
const exe = readFileSync(join(dir, 'voltguard.exe'));
if (exe.toString('ascii', 0, 2) !== 'MZ' || exe.readUInt16LE(exe.readUInt32LE(60) + 4) !== 0x8664)
  throw Error('Build an x64 Windows SEA before packaging.');
const prefix = 'VoltGuard-' + pkg.version;
const archive = prefix + '-windows-x64.zip',
  src = prefix + '-source.zip',
  tar = 'voltguard-' + pkg.version + '.tgz';
const stage = mkdtempSync(join(tmpdir(), 'voltguard-package-'));
try {
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--pack-destination', dir], {
    stdio: 'inherit',
  });
  execFileSync('git', [
    'archive',
    '--format=zip',
    '--prefix=VoltGuard/',
    '--output=' + join(dir, src),
    'HEAD',
  ]);
  for (const item of [
    'README.md',
    'scripts/smoke.ps1',
    'release/voltguard.exe',
    'release/THIRD-PARTY.txt',
  ]) {
    copyFileSync(item, join(stage, item.split('/').at(-1)));
  }
  const sample = execFileSync(
    process.execPath,
    ['dist/cli.js', '--demo', 'report', '--native', 'both', '-o', '-'],
    { env: { ...process.env, XDG_STATE_HOME: stage, LOCALAPPDATA: stage } },
  );
  writeFileSync(join(stage, 'sample-report.html'), sample);
  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Compress-Archive -Path ./* -DestinationPath $env:VG_ARCHIVE -Force',
      ],
      { cwd: stage, env: { ...process.env, VG_ARCHIVE: join(dir, archive) } },
    );
  } else {
    execFileSync('zip', ['-q', '-r', join(stage, archive), '.', '-x', archive], { cwd: stage });
    copyFileSync(join(stage, archive), join(dir, archive));
  }
  const sums =
    [archive, src, tar, 'voltguard.exe']
      .map(
        (file) =>
          createHash('sha256')
            .update(readFileSync(join(dir, file)))
            .digest('hex') +
          '  ' +
          file,
      )
      .join('\n') + '\n';
  writeFileSync(join(dir, 'SHA256SUMS.txt'), sums);
  console.log(sums);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
