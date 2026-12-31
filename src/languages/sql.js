// Finds SQLite syntax errors with the SQLite that is part of VS Code itself, from 1.101
// (June 2025). Earlier versions have none, and there every query passes.
let database; // opened for the first query; null when there is no SQLite

function open() {
    if (database === undefined) {
        try {
            const { DatabaseSync } = require('node:sqlite');
            database = new DatabaseSync(':memory:');
        } catch {
            database = null;
        }
    }
    return database;
}

// The messages for a syntax error. Others, such as "no such table", are about a schema.
const SYNTAX_ERROR = /^(?:near "([^]*)": syntax error|unrecognized token: "([^]*)"|incomplete input)$/;

function syntaxErrorIn(db, sql) {
    try {
        // Only prepared, never run. The EXPLAIN is a must: Node 22 can crash after preparing
        // SQL with no statement in it, such as a lone comment. With EXPLAIN, that is an error.
        db.prepare(`EXPLAIN ${sql}`);
        return null;
    } catch (err) {
        return SYNTAX_ERROR.exec(err.message);
    }
}

// Returns the first syntax error as { message, start, end }, with offsets into `sql`, or null.
function findSyntaxError(sql) {
    if (!sql.trim() || /^\s*explain\b/i.test(sql)) return null;
    const db = open();
    const error = db && syntaxErrorIn(db, sql);
    if (!error) return null;
    const [message, unexpected, unrecognized] = error;
    const token = unexpected || unrecognized;
    const last = sql.trimEnd().length;
    if (!token) return { message, start: last - 1, end: last };

    // SQLite names the token but not its position, and it may occur many times. SQL cut off
    // after the right one has the same error; cut off any earlier, it doesn't yet.
    const starts = [];
    for (let i = sql.indexOf(token); i >= 0; i = sql.indexOf(token, i + 1)) starts.push(i);
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (syntaxErrorIn(db, sql.slice(0, starts[mid] + token.length))?.[0] === message) high = mid;
        else low = mid + 1;
    }
    const start = starts[low] ?? 0;
    return { message, start, end: start + token.length };
}

module.exports = { findSyntaxError };
