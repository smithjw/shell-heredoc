const Module = require('module');

// Minimal stand-in for a vscode TextDocument: just what src/ touches.
function fakeDoc(text, props = {}) {
    const lines = text.split('\n');
    return {
        languageId: 'shellscript',
        version: 1,
        uri: { toString: () => 'file:///test.sh' },
        lineCount: lines.length,
        lineAt: (i) => ({ text: lines[i] }),
        ...props
    };
}

const event = () => {
    const listeners = [];
    const subscribe = (fn) => { listeners.push(fn); return { dispose() { } }; };
    subscribe.fire = (arg) => listeners.forEach(fn => fn(arg));
    return subscribe;
};

// Activates src/extension.js against a stubbed vscode API.
function loadExtension(textDocuments = [], settings = {}) {
    const published = new Map(); // uri -> diagnostics
    const collection = {
        set: (uri, diags) => published.set(uri.toString(), diags),
        delete: (uri) => published.delete(uri.toString()),
        dispose() { }
    };
    const vscode = {
        languages: { createDiagnosticCollection: () => collection },
        Range: class { constructor(...at) { this.at = at; } },
        Diagnostic: class { constructor(range, message) { Object.assign(this, { range, message }); } },
        DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
        workspace: {
            textDocuments,
            getConfiguration: () => ({ get: (key) => settings[key] }),
            onDidOpenTextDocument: event(),
            onDidChangeTextDocument: event(),
            onDidSaveTextDocument: event(),
            onDidCloseTextDocument: event(),
            onDidChangeConfiguration: event()
        },
        window: { onDidChangeActiveTextEditor: event() },
        commands: { registerCommand: () => ({ dispose() { } }) }
    };
    const load = Module._load;
    const file = require.resolve('../src/extension');
    delete require.cache[file];
    Module._load = function (request, ...rest) {
        return request === 'vscode' ? vscode : load.call(this, request, ...rest);
    };
    let extension;
    try {
        extension = require(file);
        extension.activate({ subscriptions: [] });
    } finally {
        Module._load = load;
    }
    return { vscode, published, collection, validateDoc: extension.validateDoc };
}

module.exports = { fakeDoc, loadExtension };
