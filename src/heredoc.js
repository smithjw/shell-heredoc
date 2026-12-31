const { scan, isQuoting } = require('./shell');

// Registry mapping heredoc tag (exact, uppercase) to validator key.
// Extend here to support new validator handlers.
const TAG_TO_HANDLER = {
    JSON: 'json',
    YAML: 'yaml',
    YML: 'yaml',
    XML: 'xml',
    PLIST: 'xml',
    MOBILECONFIG: 'xml',
    PYTHON: 'python',
    PY: 'python',
    JS: 'javascript',
    JAVASCRIPT: 'javascript',
    NODE: 'javascript',
    JXA: 'javascript'
};

// Finds the next line at or after a position whose normalized text equals a
// delimiter. Positions only move forward, so a whole scan stays linear.
class LineIndex {
    constructor(lines, normalize) {
        this.entries = new Map();
        lines.forEach((line, n) => {
            const key = normalize(line);
            if (key === null) return;
            const entry = this.entries.get(key);
            if (entry) entry.lines.push(n);
            else this.entries.set(key, { lines: [n], next: 0 });
        });
    }

    find(text, from) {
        const entry = this.entries.get(text);
        if (!entry) return -1;
        while (entry.next < entry.lines.length && entry.lines[entry.next] < from) entry.next++;
        return entry.lines[entry.next] ?? -1;
    }
}

function collectBlocks(lines, lineLocal) {
    const text = lines.join('\n');
    const lineStarts = [];
    let offset = 0;
    for (const line of lines) {
        lineStarts.push(offset);
        offset += line.length + 1;
    }

    const exact = new LineIndex(lines, l => l);
    const tabbed = new LineIndex(lines, l => (l[0] === '\t' ? l.replace(/^\t+/, '') : null));
    const loose = new LineIndex(lines, l => (l.trim() === l ? null : l.trim()));
    const earliest = (...found) => Math.min(...found.map(n => (n < 0 ? Infinity : n)));

    // The line that ends a heredoc whose body starts at `from`. The shell needs an
    // exact match (after leading tabs for <<-). Only when there is none, accept one
    // with stray whitespace, so a badly indented delimiter doesn't turn validation off.
    const findCloser = ({ tag, stripTabs }, from) => {
        const strict = earliest(exact.find(tag, from), stripTabs ? tabbed.find(tag, from) : -1);
        return strict < Infinity ? strict : loose.find(tag.trim(), from);
    };

    const blocks = [];
    let pending = [];
    let lineNo = 0;
    const { stack } = scan(text, {
        stack: [{ type: 'cmd', cases: 0 }],
        lineLocal,
        onHeredoc: (heredoc) => pending.push(heredoc),
        onNewline: (next) => {
            if (!pending.length) return next;
            while (lineStarts[lineNo] < next) lineNo++;
            for (const heredoc of pending) {
                const endLine = findCloser(heredoc, lineNo);
                // Never closed: carry on after the opener rather than giving up on
                // every later heredoc in the file.
                if (endLine < 0) continue;
                if (Object.hasOwn(TAG_TO_HANDLER, heredoc.tag)) {
                    blocks.push({ ...heredoc, startLine: lineNo, endLine }); // body: [startLine, endLine)
                }
                lineNo = endLine + 1;
            }
            pending = [];
            return lineNo < lines.length ? lineStarts[lineNo] : text.length;
        }
    });
    return { blocks, balanced: !stack.some(isQuoting) };
}

function findBlocks(doc) {
    const lines = [];
    for (let i = 0; i < doc.lineCount; i++) lines.push(doc.lineAt(i).text);
    const { blocks, balanced } = collectBlocks(lines, false);
    // A quote left open at the end of the file (a script being edited, or syntax the
    // lexer doesn't know) could have hidden any number of heredocs. Scan again with
    // quotes confined to one line, so the damage is too.
    return balanced ? blocks : collectBlocks(lines, true).blocks;
}

// Assemble a block's raw body text, exactly as written in the document.
function getBlockText(doc, block) {
    const lines = [];
    for (let ln = block.startLine; ln < block.endLine; ln++) lines.push(doc.lineAt(ln).text);
    return lines.join('\n');
}

module.exports = { findBlocks, getBlockText, TAG_TO_HANDLER };
