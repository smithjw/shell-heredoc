// Validates a heredoc body as the text the shell would produce from it, and maps
// the results back to where they are in the document.
const { expansionEnd } = require('./shell');

// What an expansion's value might look like, per validator. The first entry is
// tried everywhere; the others only where it leads to an error, since `$X` can
// stand for a value, for nothing at all, or for a whole `"key": value` pair.
// `n` is unique per variable so that two of them never look like duplicate keys.
const FILLERS = {
    json: [n => `${n}`, n => `"${n}"`, n => `"${n}":0`, () => ''],
    yaml: [n => `x${n}`, () => '', n => `x${n}: 0`],
    xml: [n => `x${n}`, () => '', n => `x${n}="0"`, n => `<x${n}/>`],
    python: [n => `x${n}`, () => ''],
    javascript: [n => `x${n}`, () => ''],
    sql: [n => `x${n}`, () => '']
};
const FILLER_BASE = 7310000;
const FILLER_IN_MESSAGE = /x?(731\d{4})(?!\d)/g;

// Each round revalidates the body once per filler, so bound the work.
const MAX_ROUNDS = 5;

// Splits a body into pieces: { start, end, text } for what reaches the validator,
// or { start, end, id } for an expansion. Offsets refer to the raw body.
function splitBody(raw, { quoted, stripTabs }) {
    const pieces = [];
    const names = new Map(); // variable (or offset, for other expansions) -> id
    let literalStart = 0;
    const cut = (start, end, piece) => {
        if (start > literalStart) pieces.push({ start: literalStart, end: start, text: raw.slice(literalStart, start) });
        if (piece) pieces.push({ start, end, ...piece });
        literalStart = end;
    };

    let unclosed = false; // stop looking after one, or scanning would be quadratic
    let i = 0;
    while (i < raw.length) {
        if (stripTabs && raw[i] === '\t' && (i === 0 || raw[i - 1] === '\n')) {
            let end = i;
            while (raw[end] === '\t') end++;
            cut(i, end);
            i = end;
        } else if (!quoted && raw[i] === '\\' && '\\$`\n'.includes(raw[i + 1] ?? ' ')) {
            // The only escapes the shell processes in a heredoc body.
            cut(i, i + 2, raw[i + 1] === '\n' ? null : { text: raw[i + 1] });
            i += 2;
        } else if (!quoted && !unclosed && (raw[i] === '$' || raw[i] === '`')) {
            const end = expansionEnd(raw, i);
            if (end === null || end < 0) {
                unclosed = end === null;
                i++;
                continue;
            }
            const variable = raw.slice(i, end).match(/^\$\{?(\w+)\}?$/);
            const name = variable ? variable[1] : i;
            if (!names.has(name)) names.set(name, FILLER_BASE + names.size);
            cut(i, end, { id: names.get(name) });
            i = end;
        } else {
            i++;
        }
    }
    cut(raw.length, raw.length);
    return pieces;
}

function lineStartsOf(text) {
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    return starts;
}

// Last index in the sorted `starts` whose value is <= offset.
function indexBefore(starts, offset) {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (starts[mid] <= offset) low = mid;
        else high = mid - 1;
    }
    return low;
}

// Joins the pieces into the text to validate. `fillerOf(piece)` supplies expansions.
function render(pieces, fillerOf) {
    let text = '';
    const starts = [];
    for (const piece of pieces) {
        starts.push(text.length);
        text += piece.text ?? fillerOf(piece);
    }
    const lineStarts = lineStartsOf(text);

    const toOffset = ({ line, character }) => {
        if (line >= lineStarts.length) return text.length;
        const lineEnd = line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : text.length;
        return Math.min(lineStarts[line] + Math.max(character, 0), lineEnd);
    };
    // Raw range of one rendered character. An expansion or escape maps as a whole.
    const rawRange = (offset) => {
        if (offset >= text.length) {
            const end = pieces.length ? pieces[pieces.length - 1].end : 0;
            return { start: end, end };
        }
        const k = indexBefore(starts, offset);
        const piece = pieces[k];
        if (piece.text?.length !== piece.end - piece.start) return { start: piece.start, end: piece.end };
        const start = piece.start + offset - starts[k];
        return { start, end: start + 1 };
    };
    const toRaw = (range) => {
        const from = toOffset(range.start);
        const to = toOffset(range.end);
        const start = rawRange(from).start;
        return { start, end: to > from ? rawRange(to - 1).end : start };
    };
    return { text, toRaw };
}

// Whether `a` and `b` overlap or have only whitespace between them.
function touches(raw, a, b) {
    return raw.slice(Math.min(a.end, b.end), Math.max(a.start, b.start)).trim() === '';
}

// Fewer errors is better. Most validators stop at the first error, so with equal
// counts, getting further into the body is better.
function isBetter(a, b) {
    if (a.length !== b.length) return a.length < b.length;
    return a.length > 0 && a[0].start > b[0].start;
}

// Runs `validate` over a heredoc body and returns [{ message, severity, range }]
// with ranges in document coordinates. `block` comes from findBlocks and `raw`
// from getBlockText.
async function validateBody(raw, block, key, validate) {
    const pieces = splitBody(raw, block);
    const fillers = FILLERS[key];
    const run = async (choices) => {
        const { text, toRaw } = render(pieces, p => fillers[choices.get(p.id) ?? 0](p.id));
        const results = await validate(text);
        return results.filter(r => r.range).map(r => ({ ...r, ...toRaw(r.range) }));
    };

    const expansions = pieces.filter(p => p.id);
    let choices = new Map(); // expansion id -> index into fillers
    let best = await run(choices);
    for (let round = 0; round < MAX_ROUNDS && best.length && expansions.length; round++) {
        const before = best;
        // An error next to an expansion may be down to the filler; if changing those
        // doesn't help, try changing them all.
        const near = expansions.filter(p => before.some(r => touches(raw, p, r)));
        for (const group of [near, expansions]) {
            if (!group.length || best !== before) continue;
            const base = choices;
            for (let f = 0; f < fillers.length; f++) {
                const trial = new Map(base);
                group.forEach(p => trial.set(p.id, f));
                const results = await run(trial);
                if (isBetter(results, best)) {
                    best = results;
                    choices = trial;
                }
            }
        }
        if (best === before) break;
    }
    // A variable can hold any part of a query, so an error in or right after one proves nothing.
    if (key === 'sql') best = best.filter(r => !expansions.some(p => p.start < r.end && touches(raw, p, r)));

    const lineStarts = lineStartsOf(raw);
    const toPosition = (offset) => {
        const line = indexBefore(lineStarts, offset);
        return { line: block.startLine + line, character: offset - lineStarts[line] };
    };
    const sourceOf = new Map(expansions.map(p => [String(p.id), raw.slice(p.start, p.end)]));
    return best.map(r => ({
        // Never show a made-up filler to the user.
        message: r.message.replace(FILLER_IN_MESSAGE, (filler, id) => sourceOf.get(id) ?? filler),
        severity: r.severity,
        range: { start: toPosition(r.start), end: toPosition(r.end) }
    }));
}

module.exports = { validateBody };
