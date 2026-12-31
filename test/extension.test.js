const assert = require('assert');
const Module = require('module');
const { fakeDoc } = require('./helpers');

const event = () => {
    const listeners = [];
    const subscribe = (fn) => { listeners.push(fn); return { dispose() { } }; };
    subscribe.fire = (arg) => listeners.forEach(fn => fn(arg));
    return subscribe;
};

function loadExtension(textDocuments = [], settings = {}) {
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
    return { vscode, published, validateDoc: extension.validateDoc };
}

const script = (name, body = '{"a": }', props) =>
    fakeDoc(['cat <<JSON', body, 'JSON'].join('\n'), { uri: { toString: () => `file:///${name}` }, ...props });
const changed = (section) => ({ affectsConfiguration: (s) => s === section });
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

    it('revalidates every open script when a validator is switched off and on', async () => {
        const settings = {};
        const { vscode, published } = loadExtension([script('a.sh'), script('b.sh')], settings);
        const counts = () => [...published.values()].map(d => d.length);
        await settle();
        assert.deepStrictEqual(counts(), [1, 1]);
        for (const [enabled, expected] of [[false, [0, 0]], [true, [1, 1]]]) {
            settings['shellHeredoc.validate.json'] = enabled;
            vscode.workspace.onDidChangeConfiguration.fire(changed('shellHeredoc'));
            await settle();
            assert.deepStrictEqual(counts(), expected);
        }
    });

    it('applies a new size limit to open scripts', async () => {
        const settings = {};
        const { vscode, published } = loadExtension([script('a.sh')], settings);
        await settle();
        settings['shellHeredoc.maxBytes'] = 1;
        vscode.workspace.onDidChangeConfiguration.fire(changed('shellHeredoc'));
        await settle();
        assert.match(published.get('file:///a.sh')[0].message, /exceeds size limit/);
    });

    it('ignores changes to other settings', async () => {
        const { vscode, published } = loadExtension([script('a.sh')]);
        await settle();
        const before = published.get('file:///a.sh');
        vscode.workspace.onDidChangeConfiguration.fire(changed('editor'));
        await settle();
        assert.strictEqual(published.get('file:///a.sh'), before);
    });

    it('drops results from a validation that was running when the settings changed', async () => {
        const settings = {};
        const { vscode, validateDoc } = loadExtension([], settings);
        const results = [];
        const running = validateDoc(script('a.sh'), { set: (_uri, diags) => results.push(diags) });
        settings['shellHeredoc.validate.json'] = false;
        vscode.workspace.onDidChangeConfiguration.fire(changed('shellHeredoc'));
        await running;
        assert.deepStrictEqual(results, []);
    });

    it('checks the SQL inside JSON, with a setting of its own', async () => {
        const settings = {};
        const { vscode, published } = loadExtension([script('a.sh', '{"n": , "views": {"v": "SELECT a FORM b c"}}')], settings);
        const languages = () => published.get('file:///a.sh').map(d => d.message.match(/heredoc:(\w+)/)[1]);
        await settle();
        assert.deepStrictEqual(languages(), ['json', 'sql']);
        for (const [json, sql, expected] of [[false, true, ['sql']], [true, false, ['json']], [false, false, []]]) {
            settings['shellHeredoc.validate.json'] = json;
            settings['shellHeredoc.validate.sql'] = sql;
            vscode.workspace.onDidChangeConfiguration.fire(changed('shellHeredoc'));
            await settle();
            assert.deepStrictEqual(languages(), expected);
        }
    });

    it('accepts shell expansions with the full JSON service', async () => {
        const bodies = ['{"n": $COUNT}', '{"$A": 1, "$B": 2}', '{"n": $COUNT, "a": "b" $EXTRA}', '{"n": 1, $PAIR}', '[$A, ${B:-0}]', '$PAYLOAD'];
        const { published } = loadExtension(bodies.map((b, i) => script(`${i}.sh`, b)));
        await settle();
        assert.deepStrictEqual([...published.values()], bodies.map(() => []));
    });
});
