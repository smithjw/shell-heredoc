#!/usr/bin/env node
// Post-build smoke test: loads the BUNDLED dist/extension.js (not src/) with a
// stubbed vscode API, validates a script with a broken heredoc in every language
// and one with valid heredocs, and asserts that only the broken ones are flagged.
// This is the canary for esbuild failing to inline a parser — something the
// src-based unit tests structurally cannot catch.
//
// Usage: node scripts/smoke.js [path to extension.js], default dist/extension.js
const assert = require('assert');
const path = require('path');
const Module = require('module');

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

const fakeDoc = (name, blocks) => {
    const lines = blocks.flat();
    return {
        languageId: 'shellscript',
        version: 1,
        uri: { toString: () => `file:///${name}.sh` },
        lineCount: lines.length,
        lineAt: (i) => ({ text: lines[i] })
    };
};

const broken = fakeDoc('broken', [
    ['cat <<JSON', '{"a": }', 'JSON'], // json-languageservice has conditional requires
    ['cat <<YAML', 'a: [1, 2', 'YAML'],
    ['cat <<XML', '<a><b></a>', 'XML'],
    ['cat <<PY', 'def f(:', 'PY'],
    ['cat <<JS', 'const x = ;', 'JS'],
    ['cat <<JSON', '{"views": {"a": "SELECT b c d"}}', 'JSON'] // checked with the SQLite in Node, which older versions lack
]);
const LANGUAGES = ['json', 'yaml', 'xml', 'python', 'javascript', 'sql'];

// A parser that rejects everything would satisfy the checks on the broken script.
const valid = fakeDoc('valid', [
    ['cat <<JSON', '{"a": [1, null]}', 'JSON'],
    ['cat <<YAML', 'a: !Ref B', 'b: [1, 2]', 'YAML'],
    ['cat <<XML', '<a><b c="1"/></a>', 'XML'],
    ['cat <<PY', 'def f(x: int = 1) -> int:', '    return x', 'PY'],
    ['cat <<JS', 'const x = await f?.();', 'JS'],
    ['cat <<JSON', '{"views": {"a": "SELECT b AS c FROM d"}}', 'JSON']
]);

const bundlePath = path.resolve(process.argv[2] ?? path.join(__dirname, '..', 'dist', 'extension.js'));
if (!require('fs').existsSync(bundlePath)) {
    console.error(`smoke: ${bundlePath} not found — run \`pnpm run build\` first`);
    process.exit(1);
}
// Non-English locale: pyright must still report in English (only en-us strings are bundled).
delete process.env.VSCODE_NLS_CONFIG;
process.env.LANG = 'ja';
const ext = require(bundlePath);

// Drive validateDoc directly so the check is deterministic (no debounce timer).
const collection = vscodeStub.languages.createDiagnosticCollection();
(async () => {
    await ext.validateDoc(broken, collection, true);
    const messages = captured.map(d => d.message);

    // A validator that fails to inline throws inside validate(); extension.js turns
    // that into a "[heredoc:<lang>] Cannot find module ..." diagnostic — which would
    // otherwise satisfy the per-language substring checks below. Fail hard on it.
    const loadFailure = messages.find(m => /Cannot find module|is not a function|is not defined/.test(m));
    assert.ok(!loadFailure, `bundle emitted a load-failure diagnostic (a parser is not inlined): ${loadFailure}`);

    for (const language of LANGUAGES) {
        assert.ok(messages.some(m => m.includes(`[heredoc:${language}]`)), `bundle produced no ${language} diagnostic (its parser is not inlined?)`);
    }
    assert.ok(messages.includes('[heredoc:python] Expected expression'), 'Python diagnostics are not in English (pyright locale stripping in scripts/build.mjs broken?)');

    captured = undefined;
    await ext.validateDoc(valid, collection, true);
    assert.deepStrictEqual(captured?.map(d => d.message), [], 'bundle flagged valid heredocs');

    console.log(`smoke: bundle OK — ${messages.length} diagnostics:`);
    for (const m of messages) console.log('  -', m);
})().catch(err => { console.error('smoke FAILED:', err.message); process.exit(1); });
