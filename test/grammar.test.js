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
const RUBY_CASE = ['source.ruby', 'puts "a #{x}"', 'puts', 'support.function.kernel.ruby'];
const PERL_CASE = ['source.perl', 'my $x = 1;', 'my', 'storage.modifier.perl'];
const INI_CASE = ['source.ini', 'key = value', 'key', 'keyword.other.definition.ini'];
const CASES = {
    JSON: JSON_CASE,
    YAML: YAML_CASE, YML: YAML_CASE,
    XML: XML_CASE, PLIST: XML_CASE, MOBILECONFIG: XML_CASE,
    PYTHON: PYTHON_CASE, PY: PYTHON_CASE,
    JS: JS_CASE, JAVASCRIPT: JS_CASE, NODE: JS_CASE, JXA: JS_CASE,
    TS: TS_CASE, TYPESCRIPT: TS_CASE,
    SHELL: SHELL_CASE, SH: SHELL_CASE, BASH: SHELL_CASE, ZSH: SHELL_CASE,
    SQL: ['source.sql', 'SELECT 1', 'SELECT', 'keyword.other.DML.sql'],
    HTML: ['text.html.basic', '<p>hi</p>', 'p', 'entity.name.tag.html'],
    MARKDOWN: MARKDOWN_CASE, MD: MARKDOWN_CASE,
    RUBY: RUBY_CASE, RB: RUBY_CASE,
    PERL: PERL_CASE, PL: PERL_CASE,
    SWIFT: ['source.swift', 'let x: Int = 1', 'Int', 'support.type.swift'],
    INI: INI_CASE, CONF: INI_CASE,
    TOML: ['source.toml.shell-heredoc', 'count = 1', '1', 'constant.numeric.integer.toml'],
    GRAPHQL: ['source.graphql.shell-heredoc', 'query q { a }', 'query', 'keyword.operation.graphql'],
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
            assert.deepStrictEqual(close.map(t => t.text), [tag]);
            assert.ok(!hasScope(close, scope));
            assert.ok(!hasScope(after, scope));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });
    }

    it('covers every tag in the grammar, and every validated tag', () => {
        const { patterns } = require('../syntaxes/shell-heredoc-injections.tmLanguage.json');
        const tags = patterns.flatMap(gate => gate.patterns).flatMap(p => p.while.match(/\(\?:([A-Z|]+)\)/)?.[1].split('|') ?? []);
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
        "cat <<'JSON' - \"$1\"",
        'cat <<JSON > out.json 2>&1',
        'cat <<JSON >out.json 2>/dev/null',
        'cat <<\\JSON',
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
        ['OSA', 'tell application "Finder"'],
        ['RUBY', '=begin'],
        ['PERL', "my $x = 'a"],
        ['SWIFT', '/* a'],
        ['INI', 'a = "b'],
        ['TOML', 'a = """b'],
        ['GRAPHQL', 'query q {']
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
        '(( x = 1 << JSON ))',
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

    describe('by the command that runs the heredoc', () => {
        for (const [opener, [scope, sample, text, tokenScope]] of [
            ['osascript <<EOF', APPLESCRIPT_CASE],
            ['/usr/bin/osascript <<-EndOfScript', APPLESCRIPT_CASE],
            ['osascript - "$title" "$text" 2>/dev/null <<EOF', APPLESCRIPT_CASE],
            ['launchctl asuser "$uid" sudo -u "$user" /usr/bin/osascript <<EOF', APPLESCRIPT_CASE],
            ['osascript -l JavaScript <<EOF', JS_CASE],
            ['args=$(/usr/bin/osascript -l "JavaScript" - "$1" <<\'EOF\'', JS_CASE],
            ['x=$(python3 <<EOF', PYTHON_CASE],
            ['x="$(python3 - "$1" <<\'EOF\'', PYTHON_CASE],
            ["python3 - <<'EOF' \"$1\"", PYTHON_CASE],
            ['/usr/local/bin/managed_python3 -u <<EOF >"$log" 2>&1', PYTHON_CASE],
            ['node --input-type=module <<EOF', JS_CASE],
            ['ruby <<EOF | sort', RUBY_CASE],
            ['perl -w <<EOF || exit 1', PERL_CASE],
            ['swift - <<EOF', CASES.SWIFT],
            ['sudo bash -euo pipefail <<EOF', SHELL_CASE],
            ['ssh host bash -s -- "$1" <<EOF', SHELL_CASE],
            ['python3 - <<JSON', JSON_CASE] // a tag that names a language wins
        ]) {
            it(`highlights ${opener} as ${scope}`, () => {
                const tag = opener.match(/<<-?\s*\W?(\w+)/)[1];
                const [open, body, close, after] = tokenize(opener, sample, tag, 'echo done');
                assertToken(open, tag, 'entity.name.tag.heredoc.shell');
                assert.ok(body.every(t => t.scopes.includes(scope)));
                assertToken(body, text, tokenScope);
                assert.ok(!hasScope(close, tokenScope));
                assertToken(after, 'echo', 'support.function.builtin.shell');
            });
        }

        // The heredoc is input for a program from elsewhere, or isn't one at all.
        for (const opener of [
            'python3 -m json.tool <<EOF',
            "python3 -c 'import sys' <<EOF",
            'python3 script.py <<EOF',
            'osascript dialog.scpt <<EOF',
            "osascript -e 'beep' <<EOF",
            'bash setup.sh <<EOF',
            "bash -c 'cat' <<EOF",
            'node app.js <<EOF',
            './python3.sh <<EOF',
            'mypython3 <<EOF',
            'python3 --version; cat <<EOF',
            '# osascript <<EOF',
            'echo "osascript <<EOF"',
            'python3 <<< EOF'
        ]) {
            it(`leaves the body alone after: ${opener}`, () => {
                const [, body, , after] = tokenize(opener, 'x = 1', 'EOF', 'echo done');
                assert.ok(!body.some(t => t.scopes.some(s => s.startsWith('source.'))));
                assertToken(after, 'echo', 'support.function.builtin.shell');
            });
        }

        it('ends at its own tag only', () => {
            const [, body, close, after] = tokenize('python3 <<END', 'PY', 'END', 'echo done');
            assert.ok(hasScope(body, 'source.python'));
            assert.ok(!hasScope(close, 'source.python'));
            assertToken(after, 'echo', 'support.function.builtin.shell');
        });
    });

    it('ignores a heredoc that is only mentioned in the text of another', () => {
        for (const [outer, mention] of [['cat <<USAGE', 'try: python3 <<EOF'], ["cat <<'USAGE'", 'cat <<JSON'], ['cat <<USAGE', 'cat <<JSON']]) {
            const [, , , after] = tokenize(outer, mention, 'USAGE', 'echo done');
            assertToken(after, 'echo', 'support.function.builtin.shell');
        }
        const [, , body] = tokenize('cat <<OUTER', '$(cat <<JSON', '{"a": 1}', 'JSON', ')', 'OUTER');
        assertJsonBody(body);
    });

    // VS Code tries these patterns on every line of every shell script, up to 20,000
    // characters. Time that grows with the square of the length takes seconds here.
    it('patterns stay fast on very long lines', () => {
        const { patterns } = require('../syntaxes/shell-heredoc-injections.tmLanguage.json');
        for (const unit of ['a/', 'python3 ', 'python3 - ', "python3 - 'a ", 'python3 -u ', 'python3 >a ', 'python3 <<', 'osascript -s a ', 'bash -o a ', 'bash -s a ', 'node --a=b ', 'cat <<PY ', 'cat <<PY > ']) {
            const line = new oniguruma.OnigString(unit.repeat(20000 / unit.length));
            for (const { begin, contentName = 'a gate' } of [...patterns, ...patterns.flatMap(gate => gate.patterns)]) {
                const start = Date.now();
                new oniguruma.OnigScanner([begin]).findNextMatchSync(line, 0);
                const ms = Date.now() - start;
                assert.ok(ms < 500, `${contentName} took ${ms} ms on ${JSON.stringify(unit)} repeated`);
            }
        }
    }).timeout(30000);
});
