const vscode = require('vscode');
const { findBlocks, getBlockText, TAG_TO_HANDLER } = require('./heredoc');
const { validateBody } = require('./body');
const { enabledFor, maxBytes } = require('./config');

// JSON Language Service (full) for richer diagnostics
const { getLanguageService } = require('vscode-json-languageservice');
// (avoid requiring internal ./services/* paths)
const { TextDocument } = require('vscode-languageserver-textdocument');
const yamlValidator = require('./languages/yaml');
const xmlValidator = require('./languages/xml');
const pythonValidator = require('./languages/python');
const javascriptValidator = require('./languages/javascript');
const osqueryValidator = require('./languages/osquery');

// Initialize JSON language service once.
const jsonService = getLanguageService({});

async function validateJson(text) {
    // Create an in-memory TextDocument for the service
    const document = TextDocument.create('inmemory://model.json', 'json', 0, text);
    const jsonDoc = jsonService.parseJSONDocument(document);
    const diagnostics = await jsonService.doValidation(document, jsonDoc);
    return diagnostics.map(d => ({
        message: d.message,
        severity: 1, // map all to error; could map d.severity
        range: {
            start: { line: d.range.start.line, character: d.range.start.character },
            end: { line: d.range.end.line, character: d.range.end.character }
        }
    }));
}

const HANDLERS = {
    json: validateJson,
    yaml: yamlValidator.validate,
    xml: xmlValidator.validate,
    python: pythonValidator.validate,
    javascript: javascriptValidator.validate,
    sql: osqueryValidator.validate
};

// Validator keys for the languages inside another one, by the key of the outer one.
const NESTED = { json: ['sql'] };

// Cache what each document was last validated against, to avoid redundant work.
const validatedCache = new Map(); // uri -> revision
let settingsVersion = 0; // bumped whenever this extension's settings change

// Identifies everything the diagnostics depend on: the text and the settings.
const revisionOf = (doc) => `${doc.version}:${settingsVersion}`;

function mapSeverity(s) {
    const VS = vscode.DiagnosticSeverity;
    return s === 1 ? VS.Error : s === 2 ? VS.Warning : s === 3 ? VS.Information : VS.Hint;
}

async function validateDoc(doc, collection, force = false) {
    if (!doc || doc.languageId !== 'shellscript') return;
    const revision = revisionOf(doc);
    if (!force && validatedCache.get(doc.uri.toString()) === revision) return; // unchanged
    const diags = [];
    const cfg = vscode.workspace.getConfiguration();
    const limit = maxBytes(cfg);
    const blocks = findBlocks(doc);
    for (const b of blocks) {
        const outer = TAG_TO_HANDLER[b.tag];
        const keys = [outer, ...(NESTED[outer] ?? [])].filter(key => HANDLERS[key] && enabledFor(cfg, key));
        if (!keys.length) continue;
        const text = getBlockText(doc, b);
        if (Buffer.byteLength(text, 'utf8') > limit) {
            // Provide informational diagnostic about skipped large block
            const range = new vscode.Range(b.startLine, 0, b.startLine, 0);
            const d = new vscode.Diagnostic(range, `[heredoc:${keys[0]}] skipped validation (exceeds size limit)`, vscode.DiagnosticSeverity.Information);
            diags.push(d);
            continue;
        }
        for (const key of keys) {
            try {
                const results = await validateBody(text, b, key, HANDLERS[key]);
                for (const r of results) {
                    const { start, end } = r.range;
                    const range = new vscode.Range(start.line, start.character, end.line, end.character);
                    const messagePrefix = `[heredoc:${key}] `;
                    const d = new vscode.Diagnostic(range, messagePrefix + r.message, mapSeverity(r.severity));
                    diags.push(d);
                }
            } catch (err) {
                const range = new vscode.Range(b.startLine, 0, b.startLine, 0);
                diags.push(new vscode.Diagnostic(range, `[heredoc:${key}] ${err.message || err}`, vscode.DiagnosticSeverity.Error));
            }
        }
    }
    // Edited, closed or reconfigured while validating: these results are stale.
    if (revisionOf(doc) !== revision || doc.isClosed) return;
    collection.set(doc.uri, diags);
    validatedCache.set(doc.uri.toString(), revision);
}

function activate(context) {
    const collection = vscode.languages.createDiagnosticCollection('heredoc');
    context.subscriptions.push(collection);
    const debounceMs = 250;
    // One timer per document, so activity in one never cancels another's validation.
    const timers = new Map(); // uri -> timer
    const cancel = (key) => {
        clearTimeout(timers.get(key));
        timers.delete(key);
    };
    const schedule = (doc) => {
        if (doc.languageId !== 'shellscript') return;
        const key = doc.uri.toString();
        cancel(key);
        timers.set(key, setTimeout(() => {
            timers.delete(key);
            validateDoc(doc, collection);
        }, debounceMs));
    };
    // Also fires when a document's language changes away from shellscript.
    const forget = (doc) => {
        const key = doc.uri.toString();
        cancel(key);
        validatedCache.delete(key); // versions restart when a file is reopened
        collection.delete(doc.uri);
    };
    vscode.workspace.textDocuments.forEach(schedule);
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(schedule),
        vscode.workspace.onDidChangeTextDocument(e => schedule(e.document)),
        vscode.workspace.onDidSaveTextDocument(schedule),
        vscode.workspace.onDidCloseTextDocument(forget),
        vscode.workspace.onDidChangeConfiguration(e => {
            if (!e.affectsConfiguration('shellHeredoc')) return;
            settingsVersion++;
            vscode.workspace.textDocuments.forEach(schedule);
        }),
        vscode.window.onDidChangeActiveTextEditor(ed => ed && schedule(ed.document)),
        { dispose: () => [...timers.keys()].forEach(cancel) }
    );

    // Command to force revalidation.
    const revalidateCmd = vscode.commands.registerCommand('shellHeredoc.revalidateCurrent', () => {
        const ed = vscode.window.activeTextEditor;
        if (ed) {
            validatedCache.delete(ed.document.uri.toString());
            validateDoc(ed.document, collection, true);
        }
    });
    context.subscriptions.push(revalidateCmd);
}

function deactivate() { }

// validateDoc is exported for the bundle smoke test (scripts/smoke.js).
module.exports = { activate, deactivate, validateDoc };
