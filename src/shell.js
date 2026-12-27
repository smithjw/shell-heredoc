// A small shell lexer: just enough quoting, comment and nesting awareness to
// tell a real heredoc operator from text that merely looks like one.
//
// Frames describe what the scanner is inside of:
//   cmd    top level, (...), $(...) and `...`; the only place `<<` is an operator
//   dq     "..."
//   sq     '...'
//   ansi   $'...'
//   brace  ${...}
//   arith  ((...)) and $((...)), where `<<` is a shift
const isQuoting = (frame) => frame.type !== 'cmd';

const PATTERN_EXPANSION = /\$\{!?[\w@*#?$-]+(?:\[[^\]]{0,200}\])?[#%/^,]/y;
const CASE_HEADER = /case\s.{0,500}?\sin(?!\S)/y;
const ESAC = /esac(?!\w)/y;

function matchAt(re, text, i) {
    re.lastIndex = i;
    return re.test(text);
}

// If an expansion that nests ($(...), $((...)), ${...} or `...`) starts at `i`,
// returns its frame and the length of its opener.
function openExpansion(text, i, parent) {
    if (text[i] === '`') return { frame: { type: 'cmd', close: '`', cases: 0 }, length: 1 };
    if (text[i] !== '$') return null;
    if (text.startsWith('((', i + 1)) return { frame: { type: 'arith', depth: 0 }, length: 3 };
    if (text[i + 1] === '(') return { frame: { type: 'cmd', close: ')', cases: 0 }, length: 2 };
    if (text[i + 1] === '{') {
        // In "${x:-it's}" the apostrophe is literal, but in "${x#'a'}" it quotes.
        const literalQuotes = Boolean(parent && (parent.type === 'dq' || parent.literalQuotes));
        return {
            frame: { type: 'brace', literalQuotes: literalQuotes && !matchAt(PATTERN_EXPANSION, text, i) },
            length: 2
        };
    }
    return null;
}

// Reads the delimiter word of a heredoc starting at `i`.
function readDelimiter(text, i) {
    while (text[i] === ' ' || text[i] === '\t') i++;
    let tag = '';
    let quoted = false;
    while (i < text.length && !/[\s;|&()<>]/.test(text[i])) {
        const ch = text[i];
        if (ch === '\\') {
            quoted = true;
            tag += text[i + 1] ?? '';
            i += 2;
        } else if (ch === "'" || ch === '"') {
            const end = text.indexOf(ch, i + 1);
            if (end < 0) return null;
            quoted = true;
            tag += text.slice(i + 1, end);
            i = end + 1;
        } else {
            tag += ch;
            i++;
        }
    }
    return (tag || quoted) && !tag.includes('\n') ? { tag, quoted, end: i } : null;
}

// Scans `text` from `i`, starting inside `stack`, until the text or the stack ends.
//   onHeredoc({ tag, quoted, stripTabs }) is called for each heredoc operator.
//   onNewline(offset) is called at each newline that ends a command line, and
//     returns the offset to resume from (this is where heredoc bodies are skipped).
//   lineLocal closes quotes at the end of the line they started on.
// Returns { end, stack }.
function scan(text, { start = 0, stack, onHeredoc, onNewline, lineLocal = false }) {
    let i = start;
    while (i < text.length && stack.length) {
        const top = stack[stack.length - 1];
        const ch = text[i];

        if (ch === '\n') {
            if (lineLocal) {
                const open = stack.findIndex(isQuoting);
                if (open >= 0) stack.length = open;
            }
            i++;
            if (onNewline && !isQuoting(stack[stack.length - 1])) i = onNewline(i);
            continue;
        }
        if (top.type === 'sq') {
            if (ch === "'") stack.pop();
            i++;
            continue;
        }
        if (ch === '\\') {
            // An escaped newline continues the line, except where lineLocal must see it.
            i += lineLocal && isQuoting(top) && text[i + 1] === '\n' ? 1 : 2;
            continue;
        }
        if (top.type === 'ansi') {
            if (ch === "'") stack.pop();
            i++;
            continue;
        }
        if (ch === top.close && !(ch === ')' && top.cases > 0)) {
            stack.pop();
            i++;
            continue;
        }
        const expansion = openExpansion(text, i, top);
        if (expansion) {
            stack.push(expansion.frame);
            i += expansion.length;
            continue;
        }
        if (ch === '"') {
            if (top.type === 'dq') stack.pop();
            else stack.push({ type: 'dq' });
            i++;
            continue;
        }
        if (top.type === 'dq') {
            i++;
            continue;
        }
        if (!top.literalQuotes) {
            if (ch === "'") {
                stack.push({ type: 'sq' });
                i++;
                continue;
            }
            if (ch === '$' && text[i + 1] === "'") {
                stack.push({ type: 'ansi' });
                i += 2;
                continue;
            }
        }
        if (top.type === 'brace') {
            if (ch === '}') stack.pop();
            i++;
            continue;
        }
        if (top.type === 'arith') {
            if (ch === '(') top.depth++;
            else if (ch === ')' && top.depth > 0) top.depth--;
            else if (ch === ')') {
                stack.pop();
                // A lone `)` means this was `((cmd) ...)`, nested subshells, after all.
                if (text[i + 1] === ')') i++;
                else stack.push({ type: 'cmd', close: ')', cases: 0 });
            }
            i++;
            continue;
        }

        // Command context.
        const wordStart = i === 0 || /[\s;|&()<>`]/.test(text[i - 1]);
        if (wordStart && ch === '#') {
            const eol = text.indexOf('\n', i);
            const lineEnd = eol < 0 ? text.length : eol;
            const tick = top.close === '`' ? text.slice(i, lineEnd).indexOf('`') : -1;
            i = tick >= 0 ? i + tick : lineEnd;
        } else if (wordStart && ch === 'c' && matchAt(CASE_HEADER, text, i)) {
            top.cases++; // the `)` after each pattern does not close a $(...)
            i += 4;
        } else if (wordStart && ch === 'e' && top.cases > 0 && matchAt(ESAC, text, i)) {
            top.cases--;
            i += 4;
        } else if (wordStart && text.startsWith('((', i)) {
            stack.push({ type: 'arith', depth: 0 });
            i += 2;
        } else if (ch === '(') {
            stack.push({ type: 'cmd', close: ')', cases: 0 });
            i++;
        } else if (text.startsWith('<<<', i)) {
            i += 3; // here-string
        } else if (text.startsWith('<<', i)) {
            const stripTabs = text[i + 2] === '-';
            const word = readDelimiter(text, i + (stripTabs ? 3 : 2));
            if (word && onHeredoc) onHeredoc({ tag: word.tag, quoted: word.quoted, stripTabs });
            i = word ? word.end : i + 2;
        } else {
            i++;
        }
    }
    return { end: Math.min(i, text.length), stack };
}

const SIMPLE_VARIABLE = /\$(?:[A-Za-z_]\w*|[0-9@*#?$!-])/y;

// Returns the end offset of the shell expansion starting at `i` in an unquoted
// heredoc body, -1 if it is just a stray `$`, or null if the expansion is unclosed.
function expansionEnd(text, i) {
    // Heredoc bodies expand like double-quoted text.
    const expansion = openExpansion(text, i, { type: 'dq' });
    if (expansion) {
        const { end, stack } = scan(text, { start: i + expansion.length, stack: [expansion.frame] });
        return stack.length ? null : end;
    }
    return matchAt(SIMPLE_VARIABLE, text, i) ? SIMPLE_VARIABLE.lastIndex : -1;
}

module.exports = { scan, isQuoting, expansionEnd };
