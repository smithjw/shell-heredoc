const assert = require('assert');
const { getLanguageService } = require('vscode-json-languageservice');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { findBlocks, getBlockText, TAG_TO_HANDLER } = require('../src/heredoc');
const { validateBody } = require('../src/body');
const { fakeDoc } = require('./helpers');

// The service extension.js uses, without needing the vscode API.
const jsonService = getLanguageService({});
async function validateJson(text) {
    const document = TextDocument.create('inmemory://model.json', 'json', 0, text);
    return jsonService.doValidation(document, jsonService.parseJSONDocument(document));
}

const VALIDATORS = {
    json: validateJson,
    yaml: require('../src/languages/yaml').validate,
    xml: require('../src/languages/xml').validate,
    python: require('../src/languages/python').validate,
    javascript: require('../src/languages/javascript').validate
};

async function check(...lines) {
    const doc = fakeDoc(lines.join('\n'));
    const [block] = findBlocks(doc);
    const key = TAG_TO_HANDLER[block.tag];
    return validateBody(getBlockText(doc, block), block, key, VALIDATORS[key]);
}

describe('body.validateBody', () => {
    describe('accepts expansions in unquoted heredocs', () => {
        const cases = {
            'JSON value': ['cat <<JSON', '{"n": $COUNT}', 'JSON'],
            'JSON value from a command': ['cat <<JSON', '{"n": $(wc -l < "$f"), "m": `date +%s`}', 'JSON'],
            'JSON default containing quotes and braces': ['cat <<JSON', '{"n": ${COUNT:-"{}"}}', 'JSON'],
            'JSON command spanning lines inside a string': ['cat <<JSON', '{"n": "$(echo "a" |', '  tr a b)"}', 'JSON'],
            'JSON optional trailing content': ['cat <<JSON', '{"n": $COUNT, "a": "b" $EXTRA}', 'JSON'],
            'JSON whole pair': ['cat <<JSON', '{"n": 1, $PAIR}', 'JSON'],
            'JSON key': ['cat <<JSON', '{$KEY: 1}', 'JSON'],
            'JSON whole body': ['cat <<JSON', '$PAYLOAD', 'JSON'],
            'JSON escapes the shell removes': ['cat <<JSON', '{"price": "\\$5", "nl": "a\\\\nb"}', 'JSON'],
            'JSON continued line': ['cat <<JSON', '{"a": "one \\', 'two"}', 'JSON'],
            'YAML block': ['cat <<YAML', 'a: 1', '$EXTRA', 'b: {c: ${D}}', 'YAML'],
            'YAML keys': ['cat <<YAML', '$A: 1', '$B: 2', 'YAML'],
            'XML element names and attributes': ['cat <<XML', '<$TAG $ATTRS>$TEXT</$TAG>', 'XML'],
            'XML whole body': ['cat <<XML', '$DOCUMENT', 'XML'],
            'Python value': ['cat <<PY', 'x = ${VALUE}', 'y = [$A $B]', 'PY'],
            'JavaScript value': ['cat <<JS', 'const a = ${CONFIG:-{\\}};', '$MORE', 'JS']
        };
        for (const [name, lines] of Object.entries(cases)) {
            it(name, async () => assert.deepStrictEqual(await check(...lines), []));
        }
    });

    it('still reports real errors around expansions, where they are in the document', async () => {
        const out = await check('cat <<JSON', '{"name": $A_LONG_NAME, "b": }', 'JSON');
        assert.strictEqual(out.length, 1);
        assert.deepStrictEqual(out[0].range.start, { line: 1, character: 28 });
    });

    it('reports a missing comma after an expansion', async () => {
        assert.strictEqual((await check('cat <<JSON', '{"a": $X "b": 1}', 'JSON')).length, 1);
    });

    it('reports an error on the line after an expansion that spans lines', async () => {
        const out = await check('cat <<JS', 'const a = $(echo \\', '  1);', 'const b = ;', 'JS');
        assert.deepStrictEqual(out.map(d => d.range.start), [{ line: 3, character: 10 }]);
    });

    it('reports a backslash that the shell leaves invalid', async () => {
        // `\\U` reaches the program as `\U`, which JSON does not allow.
        assert.strictEqual((await check('cat <<JSON', '{"p": "C:\\\\Users"}', 'JSON')).length, 1);
    });

    it('does not expand quoted heredocs', async () => {
        assert.strictEqual((await check("cat <<'JSON'", '{"n": $COUNT}', 'JSON')).length, 1);
        assert.deepStrictEqual(await check("cat <<'JSON'", '{"p": "C:\\\\Users"}', 'JSON'), []);
    });

    it('does not leak fillers into messages', async () => {
        const out = await check('cat <<JS', 'const $NAME = 1;', 'const $NAME = 2;', 'JS');
        assert.strictEqual(out.length, 1);
        assert.match(out[0].message, /\$NAME/);
        assert.doesNotMatch(out[0].message, /731\d/);
    });

    it('stays fast on unclosed expansions', async () => {
        const start = Date.now();
        await check('cat <<YAML', '$('.repeat(50000), 'YAML');
        assert.ok(Date.now() - start < 1000);
    });

    it('strips all leading tabs for <<- and puts them back in the range', async () => {
        const good = await check('cat <<-PY', '\t\tdef f():', '\t\t    return 1', '\tPY');
        assert.deepStrictEqual(good, []);
        const out = await check('cat <<-JS', '\t\tconst a = 1;', '\t\tconst x = ;', '\tJS');
        assert.deepStrictEqual(out.map(d => d.range), [
            { start: { line: 2, character: 12 }, end: { line: 2, character: 13 } }
        ]);
    });
});
