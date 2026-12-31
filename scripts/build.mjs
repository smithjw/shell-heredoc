// Bundles src/ and every library it uses into dist/extension.js, the only code that
// ships. Usage: node scripts/build.mjs [--watch]
import fs from 'node:fs';
import * as esbuild from 'esbuild';

const outfile = 'dist/extension.js';
const watch = process.argv.includes('--watch');

// pyright statically requires its message translations for 15 locales (~1.7 MB
// of a ~2.4 MB bundle). Ship English only, matching every other validator.
const englishOnly = {
    name: 'pyright-english-only',
    setup(build) {
        build.onLoad({ filter: /pyright-internal[\\/]dist[\\/]localization[\\/]package\.nls\.[\w-]+\.json$/ }, args =>
            args.path.endsWith('package.nls.en-us.json') ? undefined : { contents: '{}', loader: 'json' });
    }
};

// All the bundle may load when it runs. Users have no node_modules, and validation must
// work without other programs, so a library or a way to start one can't be on this list.
const ALLOWED = ['vscode', 'fs', 'fs/promises', 'path'];

// VS Code loads the whole bundle, so don't let it grow by accident. It is ~790 KB.
const MAX_BYTES = 1_000_000;

const selfContained = {
    name: 'self-contained',
    setup(build) {
        build.onEnd(({ metafile, errors }) => {
            if (errors.length) return;
            const problems = Object.entries(metafile.inputs).flatMap(([file, { imports }]) => imports
                .filter(i => i.external && !ALLOWED.includes(i.path.replace(/^node:/, '')))
                .map(i => `${file} loads "${i.path}" at run time. The extension must contain everything it needs and can't run other `
                    + 'programs: use a pure JavaScript library, added to devDependencies, and leave it out of `external`.'));
            // Also reachable without an import, through process.getBuiltinModule.
            if (!problems.length && fs.readFileSync(outfile, 'utf8').includes('child_process')) {
                problems.push('The bundle mentions child_process. Validators must run in-process, because users may not have the program.');
            }
            const size = fs.statSync(outfile).size;
            if (!watch && size > MAX_BYTES) {
                problems.push(`The bundle is ${size} bytes, over the limit of ${MAX_BYTES}. Use a smaller library, or raise MAX_BYTES if it is worth it.`);
            }
            if (!problems.length) return;
            fs.rmSync(outfile);
            problems.forEach(p => console.error(`build: ${p}`)); // esbuild doesn't print errors from onEnd
            return { errors: problems.map(text => ({ text })) };
        });
    }
};

const options = {
    entryPoints: ['src/extension.js'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
    // vscode-json-languageservice's UMD `main` uses conditional requires esbuild can't inline.
    mainFields: ['module', 'main'],
    minify: !watch,
    sourcemap: true,
    metafile: true,
    outfile,
    plugins: [englishOnly, selfContained],
    logLevel: 'info'
};

if (watch) await (await esbuild.context(options)).watch();
else await esbuild.build(options).catch(() => process.exit(1)); // already printed
