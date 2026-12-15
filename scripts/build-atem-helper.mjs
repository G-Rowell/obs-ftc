// Bundles the ATEM helper (src/atemSwitcher/helperMain.ts) into one file, build/atem-helper.cjs,
// which the dashboard offers for download and volunteers run with `node atem-helper.cjs`. Runs after
// `vite build` (which empties build/). The licenses of the packages bundled in are appended to it.
import { readFileSync, readdirSync, appendFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = join(root, 'build', 'atem-helper.cjs');

const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/atemSwitcher/helperMain.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  // Node.js 18 is the oldest atem-connection supports.
  target: 'node18',
  format: 'cjs',
  alias: {
    // See the comments in these files.
    threadedclass: './src/atemSwitcher/bundle/threadedclass.ts',
    '@julusian/freetype2': './src/atemSwitcher/bundle/freetype2.ts',
    // JSON messages, as the dashboard sends. For an `import`, the package's exports otherwise pick
    // its MessagePack build.
    'obs-websocket-js': './node_modules/obs-websocket-js/dist/json.modern.js',
  },
  // Optional speed-ups the ws package loads if they are installed.
  external: ['bufferutil', 'utf-8-validate'],
  banner: {
    js: '#!/usr/bin/env node\n// ATEM helper for the FTC OBS dashboard. Run with: node atem-helper.cjs --help',
  },
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
});

// The package each bundled file came from (the innermost node_modules/<name> or <@scope/name>).
const packageOf = file => {
  const match = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(file);
  return match ? { name: match[2], dir: join(root, match[1]) } : undefined;
};

const packages = new Map();
for (const file of Object.keys(result.metafile.inputs)) {
  const found = packageOf(file);
  if (found) packages.set(found.dir, found.name);
}

const licenseText = dir => {
  const file = readdirSync(dir).find(name => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(name));
  if (file) return readFileSync(join(dir, file), 'utf8').trim();
  const { license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  return `License: ${license ?? 'unknown'} (no license file in the package)`;
};

const notices = [...packages.entries()]
  .filter(([dir]) => existsSync(join(dir, 'package.json')))
  .map(([dir, name]) => {
    const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return `${name} ${version}\n\n${licenseText(dir)}`;
  })
  .sort((a, b) => a.localeCompare(b));

appendFileSync(outfile, `\n/*\nThird-party software bundled in this file:\n\n${notices.join('\n\n----------------------------------------\n\n').replaceAll('*/', '* /')}\n*/\n`);
console.log(`Built ${outfile} (${notices.length} bundled packages).`);
