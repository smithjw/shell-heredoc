#!/usr/bin/env node
// Post-build smoke test: loads the BUNDLED dist/extension.js (not src/) with a
// stubbed vscode API, validates a script with a broken heredoc in every language
// and one with valid heredocs, and asserts that only the broken ones are flagged.
// This is the canary for esbuild failing to inline a parser — something the
// src-based unit tests structurally cannot catch.
//
// Usage: node scripts/smoke.js [path to extension.js], default dist/extension.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { fakeDoc } = require('../test/helpers');
const samples = require('../test/samples');

let captured = [];
const disposable = { dispose() {} };

const vscodeStub = {
    languages: {
        createDiagnosticCollection: () => ({
            set: (_uri, diags) => { captured = diags; },
            clear() {}, delete() {}, dispose() {}
        })
    },
    Range: class { constructor(sl, sc, el, ec) { this.start = { line: sl, character: sc }; this.end = { line: el, character: ec }; } },
    Diagnostic: class { constructor(range, message, severity) { this.range = range; this.message = message; this.severity = severity; } },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    workspace: {
        textDocuments: [],
        getConfiguration: () => ({ get: () => undefined }), // defaults: all validators on
        onDidOpenTextDocument: () => disposable,
        onDidChangeTextDocument: () => disposable,
        onDidSaveTextDocument: () => disposable,
        onDidCloseTextDocument: () => disposable
    },
    window: { activeTextEditor: undefined, onDidChangeActiveTextEditor: () => disposable },
    commands: { registerCommand: () => disposable }
};

const origLoad = Module._load;
Module._load = function (request) {
    if (request === 'vscode') return vscodeStub;
    return origLoad.apply(this, arguments);
};

// Both scripts hold one heredoc per validator, from the samples the unit tests use.
const languages = Object.entries(samples);
const scriptOf = (name, body) => {
    const starts = {}; // validator key -> line its heredoc opens on
    const lines = [];
    for (const [key, sample] of languages) {
        starts[key] = lines.length;
        lines.push(`cat <<${sample.tag}`, ...sample[body], sample.tag);
    }
    return { doc: fakeDoc(lines.join('\n'), { uri: { toString: () => `file:///${name}.sh` } }), starts };
};

const bundlePath = path.resolve(process.argv[2] ?? path.join(__dirname, '..', 'dist', 'extension.js'));
if (!fs.existsSync(bundlePath)) {
    console.error(`smoke: ${bundlePath} not found — run \`pnpm run build\` first`);
    process.exit(1);
}
// Non-English locale: pyright must still report in English (only en-us strings are bundled).
delete process.env.VSCODE_NLS_CONFIG;
process.env.LANG = 'ja';
// Load a copy with nothing around it, neither node_modules nor other files in dist/, so
// that anything the bundle is missing fails here and not for users.
const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));
process.on('exit', () => fs.rmSync(alone, { recursive: true }));
fs.copyFileSync(bundlePath, path.join(alone, 'extension.js'));
const ext = require(path.join(alone, 'extension.js'));

// Drive validateDoc directly so the check is deterministic (no debounce timer).
const collection = vscodeStub.languages.createDiagnosticCollection();
(async () => {
    const broken = scriptOf('broken', 'broken');
    await ext.validateDoc(broken.doc, collection, true);
    const messages = captured.map(d => d.message);

    assert.ok(languages.length > 0, 'no samples');
    for (const [key, sample] of languages) {
        const found = captured.find(d => d.message.startsWith(`[heredoc:${key}]`));
        assert.ok(found, `bundle produced no ${key} diagnostic`);
        // extension.js reports a validator that throws, such as one whose parser isn't
        // in the bundle, on the first line. The samples' errors are further down.
        assert.strictEqual(found.range.start.line, broken.starts[key] + 1 + sample.errorLine,
            `${key} failed instead of reporting the syntax error (its parser is not inlined?): ${found.message}`);
    }
    assert.ok(messages.includes('[heredoc:python] Expected expression'), 'Python diagnostics are not in English (pyright locale stripping in scripts/build.mjs broken?)');

    captured = undefined;
    await ext.validateDoc(scriptOf('valid', 'valid').doc, collection, true);
    assert.deepStrictEqual(captured?.map(d => d.message), [], 'bundle flagged valid heredocs');

    console.log(`smoke: bundle OK — ${messages.length} diagnostics:`);
    for (const m of messages) console.log('  -', m);
})().catch(err => { console.error('smoke FAILED:', err.message); process.exit(1); });
