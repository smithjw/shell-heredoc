const assert = require('assert');
const { findBlocks, getBlockText, TAG_TO_HANDLER } = require('../src/heredoc');
const { fakeDoc } = require('./helpers');

const tagsIn = (...lines) => findBlocks(fakeDoc(lines.join('\n'))).map(b => b.tag);
const BROKEN_JSON = ['cat <<JSON', '{"a": }', 'JSON'];

describe('heredoc.findBlocks', () => {
    it('finds a simple block and reports body line range', () => {
        const doc = fakeDoc(['cat <<JSON', '{"a":1}', 'JSON', 'echo done'].join('\n'));
        const blocks = findBlocks(doc);
        assert.strictEqual(blocks.length, 1);
        assert.strictEqual(blocks[0].tag, 'JSON');
        assert.strictEqual(blocks[0].startLine, 1); // body starts after opener
        assert.strictEqual(blocks[0].endLine, 2);   // exclusive: closer is line 2
        assert.strictEqual(blocks[0].stripTabs, false);
    });

    it('marks <<- blocks for tab stripping', () => {
        const doc = fakeDoc(['cat <<-PY', '\tprint(1)', 'PY'].join('\n'));
        const blocks = findBlocks(doc);
        assert.strictEqual(blocks.length, 1);
        assert.strictEqual(blocks[0].stripTabs, true);
    });

    it('returns no block for an unterminated heredoc (and stays linear)', () => {
        // 50k unclosed start lines: O(N^2) would rescan to EOF each time and hang.
        const doc = fakeDoc(Array(50000).fill('cat <<JSON').join('\n'));
        const start = Date.now();
        const blocks = findBlocks(doc);
        assert.strictEqual(blocks.length, 0);
        assert.ok(Date.now() - start < 1000, 'scan should be linear, not O(n^2)');
    });

    it('does not treat the body opener as a nested block', () => {
        const doc = fakeDoc(['cat <<JSON', 'cat <<YAML', 'JSON', 'YAML'].join('\n'));
        const blocks = findBlocks(doc);
        assert.strictEqual(blocks.length, 1);
        assert.strictEqual(blocks[0].tag, 'JSON');
    });

    it('finds multiple independent blocks and resumes after each', () => {
        const doc = fakeDoc([
            'cat <<JSON', '{"a":1}', 'JSON',
            'echo mid',
            'cat <<PY', 'print(1)', 'PY'
        ].join('\n'));
        const blocks = findBlocks(doc);
        assert.strictEqual(blocks.length, 2);
        assert.deepStrictEqual(blocks.map(b => b.tag), ['JSON', 'PY']);
        assert.strictEqual(blocks[1].startLine, 5);
    });

    describe('is not thrown off by text that only looks like a heredoc', () => {
        const decoys = {
            'a comment': ['# usage: cat <<JSON'],
            'a trailing comment': ["echo hi # don't use <<JSON"],
            'a here-string': ['jq . <<< JSON'],
            'a here-string without a space': ['jq . <<<JSON'],
            'the body of another heredoc': ['cat <<EOF', "it's like: cat <<JSON", 'EOF'],
            'the body of a heredoc with a quoted or odd delimiter': ['cat <<"END-1"', 'cat <<JSON', 'END-1', 'cat <<\\X', '<<JSON', 'X'],
            'a longer tag': ['cat <<JSON_DATA', 'text', 'JSON_DATA'],
            'a longer tag that is never closed': ['cat <<JS_X', 'text'],
            'a hyphenated tag': ['cat <<JSON-DATA', 'text', 'JSON-DATA'],
            'single quotes': ["echo 'cat <<JSON'"],
            'double quotes': ['echo "cat <<JSON"'],
            'a multi-line string': ['echo "', 'cat <<JSON', '"'],
            'an arithmetic shift': ['(( x = 1 << JSON ))', 'y=$(( (1 << JSON) + 2 ))'],
            'an unterminated heredoc': ['cat <<YAML', 'a: 1'],
            'an unbalanced quote': ['echo "oops'],
            'an unbalanced apostrophe before balanced ones': ["echo don't", "echo 'fine'", "echo 'fine'"],
            'quotes in parameter expansions': ['a="${x:-it\'s}" b="${x#\'"\'}" c=${x//\\"/} d=${#x}'],
            'an ANSI-C string': ["IFS=$'\\'' read -r x"]
        };
        for (const [name, lines] of Object.entries(decoys)) {
            it(name, () => {
                const doc = fakeDoc([...lines, ...BROKEN_JSON].join('\n'));
                const found = findBlocks(doc).map(b => [b.tag, getBlockText(doc, b)]);
                assert.deepStrictEqual(found, [['JSON', BROKEN_JSON[1]]]);
            });
        }
    });

    it('finds heredocs inside quoted and nested command substitutions', () => {
        assert.deepStrictEqual(tagsIn('x="$(cat <<JSON', '{}', 'JSON', ')"', 'y=`cat <<PY', '1', 'PY', '`', ...BROKEN_JSON), ['JSON', 'PY', 'JSON']);
        assert.deepStrictEqual(tagsIn('x="$(case "$1" in', '  a) cat <<YAML', "it's: 1", 'YAML', '  ;;', 'esac)"', ...BROKEN_JSON), ['YAML', 'JSON']);
        assert.deepStrictEqual(tagsIn('((cat <<A; true) | cat)', 'A', ...BROKEN_JSON), ['JSON']);
    });

    it('finds NODE blocks and validates them as JavaScript', () => {
        const doc = fakeDoc(["node <<'NODE'", 'const x = 1;', 'NODE'].join('\n'));
        const [block] = findBlocks(doc);
        assert.strictEqual(block.tag, 'NODE');
        assert.strictEqual(getBlockText(doc, block), 'const x = 1;');
        assert.strictEqual(TAG_TO_HANDLER[block.tag], 'javascript');
        assert.deepStrictEqual(tagsIn('cat <<NODE_ENV', 'text', 'NODE_ENV'), []);
    });

    it('validates JXA as JavaScript and MOBILECONFIG as XML', () => {
        assert.strictEqual(TAG_TO_HANDLER.JXA, 'javascript');
        assert.strictEqual(TAG_TO_HANDLER.MOBILECONFIG, 'xml');
        assert.deepStrictEqual(tagsIn("osascript -l JavaScript <<'JXA'", '1', 'JXA', 'cat <<MOBILECONFIG', '<a/>', 'MOBILECONFIG'), ['JXA', 'MOBILECONFIG']);
    });

    it('handles several heredocs on one line', () => {
        const doc = fakeDoc(['diff <(cat <<JSON) <(cat <<YAML)', '{}', 'JSON', 'a: 1', 'YAML'].join('\n'));
        assert.deepStrictEqual(findBlocks(doc).map(b => [b.tag, b.startLine, b.endLine]), [['JSON', 1, 2], ['YAML', 3, 4]]);
    });

    it('starts the body after a command that continues past the opener line', () => {
        for (const rest of [["| jq '", ".a'"], ['\\', '| jq .a']]) {
            const doc = fakeDoc([`cat <<JSON ${rest[0]}`, rest[1], '{}', 'JSON'].join('\n'));
            assert.deepStrictEqual(findBlocks(doc).map(b => [b.startLine, b.endLine]), [[2, 3]]);
        }
    });

    it('reports whether the delimiter was quoted', () => {
        const quoted = (opener) => findBlocks(fakeDoc([opener, '{}', 'JSON'].join('\n')))[0].quoted;
        assert.strictEqual(quoted('cat <<JSON'), false);
        for (const opener of ["cat << 'JSON'", 'cat <<"JSON"', 'cat <<\\JSON']) assert.strictEqual(quoted(opener), true);
    });

    it('prefers an exact closing delimiter but tolerates a badly indented one', () => {
        const end = (...lines) => findBlocks(fakeDoc(['cat <<JSON', ...lines].join('\n')))[0].endLine;
        assert.strictEqual(end('  JSON', 'JSON'), 2);
        assert.strictEqual(end('{}', '  JSON', 'echo'), 2);
    });
});

describe('heredoc.getBlockText', () => {
    it('joins body lines verbatim for plain heredocs', () => {
        const doc = fakeDoc(['cat <<JSON', '{"a":1}', '  nested', 'JSON'].join('\n'));
        const [b] = findBlocks(doc);
        assert.strictEqual(getBlockText(doc, b), '{"a":1}\n  nested');
    });
});
