// Checks the SQL in an osquery config, which is JSON. osquery runs its queries with SQLite.
const { getLanguageService } = require('vscode-json-languageservice');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { findSyntaxError } = require('./sql');

let jsonService;

const propertyOf = (node, key) =>
    node?.type === 'object' ? node.properties.find(p => p.keyNode.value === key) : undefined;
const valueOf = (node, key) => propertyOf(node, key)?.valueNode;
const valuesOf = (node) => (node?.type === 'object' ? node.properties.map(p => p.valueNode) : []);
const itemsOf = (node) => (node?.type === 'array' ? node.items : []);

// The places in a config, or in a query pack, that hold SQL. Other tools have a "query" in
// their JSON too, for databases with another kind of SQL, so don't look anywhere else.
// https://osquery.readthedocs.io/en/stable/deployment/configuration/
function queryNodes(config) {
    const decorators = valueOf(config, 'decorators');
    return [
        ...['schedule', 'queries'].flatMap(key => valuesOf(valueOf(config, key)))
            .filter(entry => propertyOf(entry, 'interval'))
            .map(entry => valueOf(entry, 'query')),
        ...itemsOf(valueOf(config, 'discovery')),
        ...['load', 'always'].flatMap(key => itemsOf(valueOf(decorators, key))),
        ...valuesOf(valueOf(decorators, 'interval')).flatMap(itemsOf),
        ...valuesOf(valueOf(config, 'views')),
        ...valuesOf(valueOf(config, 'auto_table_construction')).map(table => valueOf(table, 'query')),
        ...valuesOf(valueOf(config, 'file_paths_query')).flatMap(itemsOf),
        ...valuesOf(valueOf(config, 'packs')).flatMap(queryNodes)
    ].filter(node => node?.type === 'string');
}

// Accepts a misspelled SELECT, as long as there is a FROM.
const LOOKS_LIKE_SQL = /^\s*(?:--.*\n\s*)*(?:select|with)\b|\sfrom\s/i;

// The offset in a JSON string literal of the character at `index` in its value.
function literalOffset(literal, index) {
    const character = /\\(?:u[\da-fA-F]{4}|.)|[^\\]/y;
    character.lastIndex = 1; // after the opening quote
    for (let i = 0; i < index; i++) character.exec(literal);
    return character.lastIndex;
}

function validate(text) {
    if (!/select|from/i.test(text)) return []; // most JSON, without parsing it
    jsonService ??= getLanguageService({});
    const document = TextDocument.create('inmemory://osquery.json', 'json', 0, text);
    const diagnostics = [];
    for (const node of queryNodes(jsonService.parseJSONDocument(document).root)) {
        const literal = text.slice(node.offset, node.offset + node.length);
        let sql;
        try {
            sql = JSON.parse(literal);
        } catch {
            continue; // the JSON validator reports this
        }
        const error = LOOKS_LIKE_SQL.test(sql) && findSyntaxError(sql);
        if (!error) continue;
        const position = (index) => document.positionAt(node.offset + literalOffset(literal, index));
        diagnostics.push({
            message: error.message,
            severity: 1,
            range: { start: position(error.start), end: position(error.end) }
        });
    }
    return diagnostics;
}

module.exports = { validate };
