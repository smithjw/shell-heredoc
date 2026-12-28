// Bundles src/ into dist/extension.js. See AGENTS.md "Bundling model".
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

// pyright statically requires its message translations for 15 locales (~1.7 MB
// of a ~2.4 MB bundle). Ship English only, matching every other validator.
const englishOnly = {
    name: 'pyright-english-only',
    setup(build) {
        build.onLoad({ filter: /pyright-internal[\\/]dist[\\/]localization[\\/]package\.nls\.[\w-]+\.json$/ }, args =>
            args.path.endsWith('package.nls.en-us.json') ? undefined : { contents: '{}', loader: 'json' });
    }
};

const { metafile } = await esbuild.build({
    metafile: true,
    entryPoints: ['src/extension.js'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
    // vscode-json-languageservice's UMD `main` uses conditional requires esbuild can't inline.
    mainFields: ['module', 'main'],
    minify: true,
    sourcemap: true,
    outfile: 'dist/extension.js',
    plugins: [englishOnly],
    logLevel: 'info'
});

// The bundle contains other people's code, so ship their licences beside it.
const packages = new Map();
for (const input of Object.keys(metafile.inputs)) {
    const dir = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (!dir) continue;
    const { name, version, license } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const file = fs.readdirSync(dir).find(f => /^licen[cs]e/i.test(f));
    if (!file && !license) throw new Error(`${name} is bundled but declares no licence`);
    packages.set(`${name} ${version}`, file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : `Licence: ${license}`);
}
const notices = [...packages].sort(([a], [b]) => a.localeCompare(b)).map(([id, text]) => `${id}\n\n${text}\n`);
fs.writeFileSync('dist/THIRD_PARTY_NOTICES.txt', notices.join(`\n${'-'.repeat(80)}\n\n`));
