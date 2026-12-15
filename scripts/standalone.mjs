import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';

if (Number(process.versions.node.split('.')[0]) < 26) throw Error('Use Node 26+ for --build-sea.');
const executable = resolve(process.argv[2] ?? process.execPath);
const win = executable.toLowerCase().endsWith('.exe');
const output = win ? 'release/voltguard.exe' : 'release/voltguard';
mkdirSync('release', { recursive: true });
const main = 'release/bundle.mjs';
const result = await build({
  entryPoints: ['dist/cli.js'],
  format: 'esm',
  target: 'node26',
  platform: 'node',
  bundle: true,
  minify: true,
  metafile: true,
  outfile: main,
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.DEV': '"false"' },
  banner: {
    js: "import {createRequire as vgRequire} from 'node:module'; const require=vgRequire(process.execPath);",
  },
  plugins: [
    {
      name: 'no-debugger',
      setup(ctx) {
        ctx.onLoad({ filter: /ink[/\\]build[/\\]devtools\.js$/ }, () => ({
          contents: 'export {}',
        }));
      },
    },
  ],
});
const config = 'release/sea.json';
writeFileSync(
  config,
  JSON.stringify({
    main,
    output,
    executable,
    mainFormat: 'module',
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshot: false,
  }),
);
execFileSync(process.execPath, ['--build-sea=' + config], { stdio: 'inherit' });
const inputs = Object.keys(result.metafile.inputs).filter((path) => path.includes('node_modules/'));
const roots = new Set();
for (const input of inputs) {
  let dir = dirname(input);
  while (
    dir !== '.' &&
    basename(dirname(dir)) !== 'node_modules' &&
    !basename(dirname(dir)).startsWith('@')
  )
    dir = dirname(dir);
  if (dir !== '.') roots.add(dir);
}
const notices = [];
for (const root of [...roots].sort()) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const file = readdirSync(root).find((f) => /^licen[cs]e([.-].*)?$/i.test(f));
  const notice = file ? join(root, file) : join('scripts', 'licenses', basename(root) + '.txt');
  notices.push(
    [pkg.name, pkg.version, pkg.license].join(' ') + '\n' + readFileSync(notice, 'utf8'),
  );
}
const license =
  process.env.NODE_LICENSE ||
  resolve(dirname(process.execPath), process.platform === 'win32' ? 'LICENSE' : '../LICENSE');
if (!existsSync(license))
  throw Error('Set NODE_LICENSE to the LICENSE of the target Node release.');
writeFileSync(
  'release/THIRD-PARTY.txt',
  ['Node.js ' + process.version, readFileSync(license, 'utf8'), ...notices].join('\n\n'),
);
console.log('Built', output);
