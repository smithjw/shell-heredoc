const assert = require('assert');
const { findSyntaxError } = require('../src/languages/sql');
const osquery = require('../src/languages/osquery');
const { findBlocks, getBlockText } = require('../src/heredoc');
const { validateBody } = require('../src/body');
const { fakeDoc } = require('./helpers');

describe('sql.findSyntaxError', () => {
    const valid = {
        'a table that only osquery has': 'SELECT * FROM launchd;',
        'a join': "SELECT u.*, hash.sha256 FROM users u CROSS JOIN hash USING (path) WHERE path LIKE '/%%'",
        'a function that only osquery has': "SELECT split(version, '.', 0) AS major FROM os_version",
        'a WITH clause': 'WITH a AS (SELECT 1 AS n) SELECT n FROM a',
        'a comment before the query': '-- note\nSELECT 1',
        'a query plan': 'EXPLAIN QUERY PLAN SELECT 1',
        'nothing': ' \n'
    };
    for (const [name, sql] of Object.entries(valid)) {
        it(`accepts ${name}`, () => assert.strictEqual(findSyntaxError(sql), null));
    }

    // The error is where the text between the | marks is.
    const broken = {
        'a misspelled keyword': 'SELECT * |FORM| users',
        'a word that is fine the first two times': 'SELECT 1 FROM a WHERE b = 1 AND c = 1 AND |AND| d = 1 AND e = 1',
        'a word that is part of an earlier one': 'SELECT ands FROM a WHERE |AND| b',
        'a comma before FROM': 'SELECT a, b, |FROM| t',
        'a quote left open': "SELECT * FROM t WHERE a = |'b|",
        'a query that stops early': 'SELECT * FROM t WHERE a |=| ',
        'a second bracket': 'SELECT count(a)|)| FROM t',
        'only a comment': '-- not|e|' // without the EXPLAIN in sql.js, this can crash Node 22 as it exits
    };
    for (const [name, marked] of Object.entries(broken)) {
        it(`finds ${name}`, () => {
            const [before, at, after] = marked.split('|');
            const { start, end, message } = findSyntaxError(before + at + after);
            assert.deepStrictEqual([start, end], [before.length, before.length + at.length]);
            assert.match(message, /syntax error|unrecognized token|incomplete input/);
        });
    }

    it('finds an error late in a very long query quickly', () => {
        const sql = `SELECT * FROM t WHERE a IN (${'1, '.repeat(50000)}, 2)`;
        const started = Date.now();
        assert.strictEqual(findSyntaxError(sql).start, sql.lastIndexOf(','));
        assert.ok(Date.now() - started < 1000);
    });

    it('accepts everything where there is no SQLite, as before VS Code 1.101', () => {
        const Module = require('module');
        const load = Module._load;
        const file = require.resolve('../src/languages/sql');
        const cached = require.cache[file];
        delete require.cache[file];
        Module._load = function (request, ...rest) {
            if (request === 'node:sqlite') throw new Error('No such built-in module: node:sqlite');
            return load.call(this, request, ...rest);
        };
        try {
            assert.strictEqual(require(file).findSyntaxError('SELECT * FORM t'), null);
        } finally {
            Module._load = load;
            require.cache[file] = cached;
        }
    });
});

// Returns the text each diagnostic underlines, in a script with this heredoc.
async function underlined(...lines) {
    const doc = fakeDoc(lines.join('\n'));
    const [block] = findBlocks(doc);
    const results = await validateBody(getBlockText(doc, block), block, 'sql', osquery.validate);
    return results.map(({ range: { start, end } }) => {
        assert.strictEqual(start.line, end.line);
        return lines[start.line].slice(start.character, end.character);
    });
}

describe('osquery.validate', () => {
    const scheduled = (query) => `{"schedule": {"a": {"query": "${query}", "interval": 60}}}`;

    describe('finds the SQL in every part of a config', () => {
        const BAD = '"SELECT a FROM t WERE b = 1"';
        for (const config of [
            `{"schedule": {"a": {"query": ${BAD}, "interval": 60}}}`,
            `{"queries": {"a": {"interval": "60", "query": ${BAD}}}}`,
            `{"packs": {"p": {"discovery": [${BAD}]}}}`,
            `{"packs": {"p": {"queries": {"a": {"query": ${BAD}, "interval": 60}}}, "q": "/etc/osquery/q.conf"}}`,
            `{"decorators": {"load": [${BAD}]}}`,
            `{"decorators": {"always": [${BAD}]}}`,
            `{"decorators": {"interval": {"3600": [${BAD}]}}}`,
            `{"views": {"v": ${BAD}}}`,
            `{"auto_table_construction": {"t": {"query": ${BAD}, "path": "/a.db", "columns": ["a"]}}}`,
            `{"file_paths_query": {"c": [${BAD}]}}`
        ]) {
            it(config.replace(BAD, '…'), async () => {
                assert.deepStrictEqual(await underlined("cat <<'JSON'", config, 'JSON'), ['b']);
            });
        }
    });

    describe('leaves alone', () => {
        for (const [name, config] of Object.entries({
            'valid queries': scheduled("SELECT \\\"group\\\" FROM users WHERE shell NOT LIKE '%false';"),
            'a query for another kind of database': '{"query": "SELECT DISTINCT ON (a) b::text FROM t", "useLegacySql": false}',
            'a query in another language': '{"queries": {"cpu": {"query": "avg(cpu) by (host)", "interval": "1m"}}}',
            'views that are not SQL': '{"views": {"home": "pages/from/home.html"}, "discovery": ["dns", 1, null]}',
            'text about selecting': '{"schedule": "select one from the list", "decorators": null, "packs": []}',
            'a query the JSON validator already reports': scheduled('SELECT \\q FORM t')
        })) {
            it(name, async () => assert.deepStrictEqual(await underlined("cat <<'JSON'", config, 'JSON'), []));
        }
    });

    it('underlines the right place after JSON escapes', async () => {
        const query = 'SELECT \\"a\\", \\u0062\\n FORM t WHERE x';
        assert.deepStrictEqual(await underlined("cat <<'JSON'", scheduled(query), 'JSON'), ['t']);
    });

    it('finds an error in a query that starts with a comment', async () => {
        assert.deepStrictEqual(await underlined("cat <<'JSON'", scheduled('-- users\\nSELECT * FORM users'), 'JSON'), ['FORM']);
    });

    it('underlines the right line of a query continued with backslashes', async () => {
        const lines = ['{"schedule": {"a": {"query": "SELECT * FROM launchd WHERE \\', "  name = 'a' ORR \\", "  name = 'b';\", \"interval\": 60}}}"];
        assert.deepStrictEqual(await underlined('cat <<JSON', ...lines, 'JSON'), ['ORR']);
    });

    describe('accepts shell variables', () => {
        for (const query of [
            "SELECT * FROM t WHERE n = '$N' LIMIT $L",
            'SELECT $COLS FROM ${TABLE} WHERE 1',
            'SELECT a FROM t $WHERE',
            'SELECT a FROM t $JOIN WHERE x = 1 $AND ORDER BY $COL $DIRECTION',
            'SELECT a FROM t WHERE b IN ($LIST) AND c > $(date +%s) - 3600',
            'SELECT a FROM $PREFIX_t WHERE b $OPERATOR 1',
            '$QUERY'
        ]) {
            it(query, async () => {
                const config = scheduled(query).replace('60', '$INTERVAL');
                assert.deepStrictEqual(await underlined('cat <<JSON', config, 'JSON'), []);
            });
        }

        it('but still finds an error away from them', async () => {
            assert.deepStrictEqual(await underlined('cat <<JSON', scheduled("SELECT * FORM $T WHERE n = '$N'"), 'JSON'), ['FORM']);
            assert.deepStrictEqual(await underlined('cat <<JSON', scheduled("SELECT * FROM $T WHERE a == AND n = '$N'"), 'JSON'), ['AND']);
        });
    });
});
