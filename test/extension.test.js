const assert = require('assert');
const Module = require('module');
const { fakeDoc } = require('./helpers');

const event = () => {
    const listeners = [];
    const subscribe = (fn) => { listeners.push(fn); return { dispose() { } }; };
    subscribe.fire = (arg) => listeners.forEach(fn => fn(arg));
    return subscribe;
};

function loadExtension(textDocuments = []) {
    const published = new Map(); // uri -> diagnostics
    const vscode = {
        languages: {
            createDiagnosticCollection: () => ({
                set: (uri, diags) => published.set(uri.toString(), diags),
                delete: (uri) => published.delete(uri.toString()),
                dispose() { }
            })
        },
        Range: class { constructor(...at) { this.at = at; } },
        Diagnostic: class { constructor(range, message) { Object.assign(this, { range, message }); } },
        DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
        workspace: {
            textDocuments,
            getConfiguration: () => ({ get: () => undefined }),
            onDidOpenTextDocument: event(),
            onDidChangeTextDocument: event(),
            onDidSaveTextDocument: event(),
            onDidCloseTextDocument: event()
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
    try {
        require(file).activate({ subscriptions: [] });
    } finally {
        Module._load = load;
    }
    return { vscode, published };
}

const script = (name, body = '{"a": }', props) =>
    fakeDoc(['cat <<JSON', body, 'JSON'].join('\n'), { uri: { toString: () => `file:///${name}` }, ...props });
const settle = () => new Promise(resolve => setTimeout(resolve, 350));

describe('extension', () => {
    it('validates every script opened in quick succession', async () => {
        const { vscode, published } = loadExtension();
        vscode.workspace.onDidOpenTextDocument.fire(script('a.sh'));
        vscode.workspace.onDidOpenTextDocument.fire(script('b.sh'));
        vscode.workspace.onDidChangeTextDocument.fire({ document: script('notes.txt', '', { languageId: 'plaintext' }) });
        await settle();
        assert.deepStrictEqual([...published.keys()], ['file:///a.sh', 'file:///b.sh']);
        assert.ok([...published.values()].every(d => d.length === 1));
    });

    it('validates scripts that were already open at activation', async () => {
        const { published } = loadExtension([script('a.sh'), script('b.sh')]);
        await settle();
        assert.strictEqual(published.size, 2);
    });

    it('clears a closed script, and validates it again when reopened', async () => {
        const { vscode, published } = loadExtension([script('a.sh')]);
        await settle();
        vscode.workspace.onDidCloseTextDocument.fire(script('a.sh'));
        assert.strictEqual(published.size, 0);
        vscode.workspace.onDidOpenTextDocument.fire(script('a.sh', '{"a": 1}')); // same version, new text
        await settle();
        assert.deepStrictEqual(published.get('file:///a.sh'), []);
    });

    it('accepts shell expansions with the full JSON service', async () => {
        const bodies = ['{"n": $COUNT}', '{"$A": 1, "$B": 2}', '{"n": $COUNT, "a": "b" $EXTRA}', '{"n": 1, $PAIR}', '[$A, ${B:-0}]', '$PAYLOAD'];
        const { published } = loadExtension(bodies.map((b, i) => script(`${i}.sh`, b)));
        await settle();
        assert.deepStrictEqual([...published.values()], bodies.map(() => []));
    });
});
