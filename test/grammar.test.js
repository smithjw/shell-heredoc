const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { Registry, INITIAL, parseRawGrammar } = require('vscode-textmate');
const oniguruma = require('vscode-oniguruma');
const { contributes } = require('../package.json');
const { TAG_TO_HANDLER } = require('../src/heredoc');

// Loads the shell grammar with this extension's injection, using VS Code's own
// tokenizer. The shell and embedded-language grammars come from tm-grammars; the
// injection and AppleScript come from what package.json contributes.
async function loadShellGrammar() {
    const { grammars } = await import('tm-grammars'); // ESM only
    const files = new Map(grammars.map(g => [g.scopeName, require.resolve(`tm-grammars/grammars/${g.name}.json`)]));
    for (const g of contributes.grammars) files.set(g.scopeName, path.join(__dirname, '..', g.path));

    await oniguruma.loadWASM(fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')));
    const registry = new Registry({
        onigLib: Promise.resolve({
            createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
            createOnigString: (s) => new oniguruma.OnigString(s)
        }),
        loadGrammar: async (scopeName) => {
            const file = files.get(scopeName);
            return file ? parseRawGrammar(fs.readFileSync(file, 'utf8'), file) : null;
        },
        getInjections: (scopeName) =>
            contributes.grammars.filter(g => g.injectTo?.includes(scopeName)).map(g => g.scopeName)
    });
    return registry.loadGrammar('source.shell');
}

// tag -> [embedded scope, sample line, text of one token, scope only that language's grammar gives it]
const JSON_CASE = ['source.json', '{"a": 1}', '1', 'constant.numeric.json'];
const YAML_CASE = ['source.yaml', 'a: 1', 'a', 'entity.name.tag.yaml'];
const XML_CASE = ['text.xml', '<a/>', 'a', 'entity.name.tag.localname.xml'];
const PYTHON_CASE = ['source.python', 'def f(): pass', 'def', 'storage.type.function.python'];
const JS_CASE = ['source.js', 'const x = 1;', 'const', 'storage.type.js'];
const TS_CASE = ['source.ts', 'let x: number;', 'number', 'support.type.primitive.ts'];
const SHELL_CASE = ['source.shell', 'echo $A', 'echo', 'support.function.builtin.shell'];
const MARKDOWN_CASE = ['text.html.markdown', '# Title', 'Title', 'entity.name.section.markdown'];
const APPLESCRIPT_CASE = ['source.applescript.shell-heredoc', 'display dialog "hi"', 'hi', 'string.quoted.double.applescript'];
const CASES = {
    JSON: JSON_CASE,
    YAML: YAML_CASE, YML: YAML_CASE,
    XML: XML_CASE, PLIST: XML_CASE,
    PYTHON: PYTHON_CASE, PY: PYTHON_CASE,
    JS: JS_CASE, JAVASCRIPT: JS_CASE, NODE: JS_CASE,
    TS: TS_CASE, TYPESCRIPT: TS_CASE,
    SHELL: SHELL_CASE, BASH: SHELL_CASE, ZSH: SHELL_CASE,
    SQL: ['source.sql', 'SELECT 1', 'SELECT', 'keyword.other.DML.sql'],
    HTML: ['text.html.basic', '<p>hi</p>', 'p', 'entity.name.tag.html'],
    MARKDOWN: MARKDOWN_CASE, MD: MARKDOWN_CASE,
    APPLESCRIPT: APPLESCRIPT_CASE, OSA: APPLESCRIPT_CASE
};

describe('highlighting grammar', () => {
    let grammar;
    before(async () => { grammar = await loadShellGrammar(); });

    // One array per line of { text, scopes }, without the root source.shell scope.
    const tokenize = (...lines) => {
        let state = INITIAL;
        return lines.map(line => {
            const { tokens, ruleStack } = grammar.tokenizeLine(line, state);
            state = ruleStack;
            return tokens.map(t => ({ text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes.slice(1) }));
        });
    };
    const hasScope = (tokens, scope) => tokens.some(t => t.scopes.includes(scope));
    const assertToken = (tokens, text, scope) => assert.ok(
        tokens.some(t => t.text === text && t.scopes.includes(scope)),
        `no ${JSON.stringify(text)} token with scope ${scope} in ${JSON.stringify(tokens, null, 1)}`
    );
    const assertJsonBody = (tokens) => assertToken(tokens, '1', 'constant.numeric.json');

    for (const [tag, [scope, sample, text, tokenScope]] of Object.entries(CASES)) {
        it(`highlights ${tag} as ${scope}, up to the closing delimiter`, () => {
            const [open, body, close, after] = tokenize(`cat <<${tag}`, sample, tag, 'echo done');
            assertToken(open, tag, 'entity.name.tag.heredoc.shell');
            assert.ok(body.every(t => t.scopes.includes(scope)));
            assertToken(body, text, tokenScope);
            assert.ok(!hasScope(close, scope));
            assert.ok(!hasScope(after, scope));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });
    }

    it('covers every tag in the grammar, and every validated tag', () => {
        const { patterns } = require('../syntaxes/shell-heredoc-injections.tmLanguage.json');
        const tags = patterns.flatMap(p => p.while.match(/\(\?:([A-Z|]+)\)/)[1].split('|'));
        assert.deepStrictEqual(tags.sort(), Object.keys(CASES).sort());
        assert.deepStrictEqual(Object.keys(TAG_TO_HANDLER).filter(tag => !tags.includes(tag)), []);
    });

    for (const opener of [
        "cat <<'JSON'",
        'cat <<"JSON"',
        'cat << JSON',
        'cat <<JSON # note',
        'cat <<JSON > out.json',
        'cat <<JSON >> "$OUT"',
        "cat <<JSON 2> 'a b'",
        'cat <<JSON | jq .',
        'value=$(cat <<JSON',
        'value="$(cat <<JSON',
        'value="`cat <<JSON'
    ]) {
        it(`highlights the body after: ${opener}`, () => {
            const [, body, close] = tokenize(opener, '{"a": 1}', 'JSON');
            assertJsonBody(body);
            assert.ok(!hasScope(close, 'source.json'));
        });
    }

    it('scopes the quotes, redirect, target and comment on the opening line', () => {
        const [open] = tokenize('cat <<-\'JSON\' > "$OUT" # note');
        assertToken(open, '<<-', 'keyword.operator.heredoc.shell');
        assertToken(open, "'", 'punctuation.definition.string.begin.shell');
        assertToken(open, "'", 'punctuation.definition.string.end.shell');
        assertToken(open, '>', 'keyword.operator.redirect.shell');
        assertToken(open, '$OUT', 'variable.other.readwrite.shell');
        assertToken(open, '# note', 'comment.line.number-sign.shell');
    });

    it('scopes the pipe and its command on the opening line', () => {
        const [open] = tokenize('cat <<JSON | jq .');
        assertToken(open, '|', 'keyword.operator.pipe.shell');
        assertToken(open, 'jq .', 'meta.pipeline.command.shell');
    });

    it('ends <<- blocks at a tab-indented delimiter', () => {
        const [, body, close, after] = tokenize('cat <<-JSON', '\t{"a": 1}', '\tJSON', 'echo done');
        assertJsonBody(body);
        assert.ok(!hasScope(close, 'source.json'));
        assertToken(after, 'echo', 'support.function.builtin.shell');
    });

    describe('SQL in JSON', () => {
        const SELECT = ['SELECT', 'keyword.other.DML.sql'];
        const assertInterval = (tokens) => assertToken(tokens, '60', 'constant.numeric.json');

        for (const [name, line] of Object.entries({
            'a query': '{"query": "SELECT a FROM b", "interval": 60}',
            'a query with spaces around the colon': '{"query" : "SELECT a FROM b", "interval": 60}',
            'a query that is last': '{"interval": 60, "query": "SELECT a FROM b"}',
            'a list of queries': '{"load": ["SELECT a FROM b", "SELECT c FROM d"], "interval": 60}',
            'a query with an escaped quote': '{"query": "SELECT \\"a\\" FROM b", "interval": 60}',
            'a query with an open quote': '{"query": "SELECT \'a FROM b", "interval": 60}',
            'a query with a comment': '{"query": "SELECT a FROM b -- c", "interval": 60}'
        })) {
            it(`highlights ${name}, and the JSON around it`, () => {
                const [, body, close, after] = tokenize('cat <<JSON', line, 'JSON', 'echo done');
                assertToken(body, ...SELECT);
                assertInterval(body);
                assertToken(body, 'interval', 'support.type.property-name.json');
                assert.ok(!hasScope(body, 'invalid.illegal.expected-dictionary-separator.json'));
                assert.ok(!hasScope(close, 'source.json'));
                assertToken(after, 'echo', 'support.function.builtin.shell');
            });
        }

        it('highlights a query continued over lines with backslashes', () => {
            const [, , second, next] = tokenize('cat <<JSON', '{"query": "SELECT a \\', "  FROM b WHERE c = 'd'\",", '"interval": 60}', 'JSON');
            assertToken(second, 'FROM', 'keyword.other.DML.sql');
            assertToken(second, 'd', 'string.quoted.single.sql');
            assertInterval(next);
        });

        it('stops at the closing delimiter when a query is left open', () => {
            const [, , close, after] = tokenize('cat <<JSON', '{"query": "SELECT a', 'JSON', 'echo done');
            assert.ok(!hasScope(close, 'source.json'));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });

        for (const line of ['{"a": "Select a file from the list"}', '{"query": "query { a }"}', '{"SELECT a FROM b": 1}', '{"a": 1} // "SELECT a FROM b"']) {
            it(`leaves as JSON: ${line}`, () => {
                const [, body] = tokenize('cat <<JSON', line, 'JSON');
                assert.ok(!hasScope(body, 'meta.embedded.inline.sql'));
            });
        }
    });

    it('does not end a block at a body line that merely mentions the tag', () => {
        const [, first, second] = tokenize('cat <<YAML', 'a: YAML', 'b: 1', 'YAML');
        assert.ok(hasScope(first, 'source.yaml'));
        assertToken(second, 'b', 'entity.name.tag.yaml');
    });

    it('highlights consecutive heredocs separately', () => {
        const lines = tokenize('cat <<JSON', '{"a": 1}', 'JSON', 'cat <<YAML', 'a: 1', 'YAML');
        assertJsonBody(lines[1]);
        assertToken(lines[4], 'a', 'entity.name.tag.yaml');
        assert.ok(!hasScope(lines[4], 'source.json'));
    });

    for (const [tag, unclosed] of [
        ['JSON', '{"a": ['],
        ['YAML', 'a: "b'],
        ['XML', '<a><!-- b'],
        ['PYTHON', 'x = """'],
        ['JS', 'const s = `'],
        ['TS', '/* a'],
        ['BASH', 'echo "a'],
        ['SQL', "SELECT 'a"],
        ['HTML', '<script>'],
        ['MD', '```js'],
        ['OSA', 'tell application "Finder"']
    ]) {
        it(`stops at the closing delimiter when ${tag} code is left open: ${unclosed}`, () => {
            const [, body, more, close, after] = tokenize(`cat <<${tag}`, unclosed, 'x', tag, 'echo done');
            const [scope] = CASES[tag];
            assert.ok(hasScope(body, scope));
            assert.ok(hasScope(more, scope));
            assert.ok(!hasScope(close, scope));
            assertToken(after, 'echo', 'support.function.builtin.shell');
            assert.ok(!hasScope(after, scope));
        });
    }

    for (const [opener, operator] of [
        ['cat <<JSON && echo ok', '&&'],
        ['cat <<JSON&&echo ok', '&&'],
        ["cat <<-'JSON' || echo failed", '||'],
        ['cat <<JSON; echo ok # note', ';'],
        ['cat <<JSON & echo ok', '&'],
        ['cat <<JSON > out.json && echo ok', '&&'],
        ['cat <<JSON > "$OUT"; echo ok', ';']
    ]) {
        it(`highlights the body and the next command after: ${opener}`, () => {
            const [open, body, close, after] = tokenize(opener, '{"a": 1}', 'JSON', 'echo done');
            assertToken(open, operator, 'keyword.operator.list.shell');
            assertToken(open, 'echo', 'support.function.builtin.shell');
            assertJsonBody(body);
            assert.ok(!hasScope(close, 'source.json'));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });
    }

    it('highlights the body after a redirect followed by a pipe', () => {
        const [open, body] = tokenize('cat <<JSON 2> err.log | jq .', '{"a": 1}', 'JSON');
        assertToken(open, '>', 'keyword.operator.redirect.shell');
        assertToken(open, 'jq .', 'meta.pipeline.command.shell');
        assertJsonBody(body);
    });

    for (const line of [
        '# cat <<JSON',
        'echo hi # cat <<JSON && echo',
        'cat <<< JSON',
        'cat <<<JSON && echo ok',
        'echo "a <<JSON"',
        "echo 'a <<JSON; b'"
    ]) {
        it(`does not start a block at: ${line}`, () => {
            const [, after] = tokenize(line, 'echo done');
            assert.ok(!hasScope(after, 'source.json'));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });
    }

    for (const tag of ['TXT', 'JSONX', 'JSON_DATA', 'json']) {
        it(`leaves <<${tag} to the shell grammar`, () => {
            const [, body, , after] = tokenize(`cat <<${tag}`, '{"a": 1}', tag, 'echo done');
            assert.ok(!hasScope(body, 'source.json'));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });
    }
});
