// scripts/build-grammar.mjs
// Usage: pnpm run build:grammar (or node scripts/build-grammar.mjs)

import fs from 'node:fs';
import path from 'node:path';

const outPath = path.join(process.cwd(), 'syntaxes', 'shell-heredoc-injections.tmLanguage.json');

// Define heredoc tag sets and the injected language scopes
const defs = [
    { tags: ['JSON'], scope: 'source.json' },
    { tags: ['YAML', 'YML'], scope: 'source.yaml' },
    { tags: ['SHELL', 'SH', 'BASH', 'ZSH'], scope: 'source.shell' },
    { tags: ['SQL'], scope: 'source.sql' },
    { tags: ['HTML'], scope: 'text.html.basic' },
    { tags: ['XML', 'PLIST', 'MOBILECONFIG'], scope: 'text.xml' },
    { tags: ['JS', 'JAVASCRIPT', 'NODE', 'JXA'], scope: 'source.js' },
    { tags: ['TS', 'TYPESCRIPT'], scope: 'source.ts' },
    { tags: ['MARKDOWN', 'MD'], scope: 'text.html.markdown' },
    { tags: ['PYTHON', 'PY'], scope: 'source.python' },
    { tags: ['RUBY', 'RB'], scope: 'source.ruby' },
    { tags: ['PERL', 'PL'], scope: 'source.perl' },
    { tags: ['SWIFT'], scope: 'source.swift' },
    { tags: ['INI', 'CONF'], scope: 'source.ini' },
    { tags: ['APPLESCRIPT', 'OSA'], scope: 'source.applescript.shell-heredoc' }
];

// Scopes to approximate shell tokenization on the start line
const beginCaptures = {
    "1": { "name": "keyword.operator.heredoc.shell" },          // << or <<-
    "2": { "name": "punctuation.definition.string.begin.shell" },// opening quote around tag (if any)
    "3": { "name": "entity.name.tag.heredoc.shell" },           // tag
    "4": { "name": "punctuation.definition.string.end.shell" },  // closing quote around tag (if any)
    "5": { "name": "constant.numeric.file-descriptor.shell" },   // optional fd number before redirection (e.g., 2>)
    "6": { "name": "keyword.operator.redirect.shell" },          // redirection operator
    "7": { "name": "punctuation.definition.string.begin.shell" },// opening double quote for redirect target
    "8": { "name": "variable.other.readwrite.shell" },           // last variable inside double quotes (best effort)
    "9": { "name": "punctuation.definition.string.end.shell" },  // closing double quote
    "10": { "name": "punctuation.definition.string.begin.shell" },// opening single quote for redirect target
    "11": { "name": "string.quoted.single.shell" },              // single-quoted target content
    "12": { "name": "punctuation.definition.string.end.shell" }, // closing single quote
    "13": { "name": "variable.other.readwrite.shell" },          // unquoted $VAR or ${VAR}
    "14": { "name": "string.unquoted.filename.shell" },          // unquoted filename/word
    "15": { "name": "keyword.operator.pipe.shell" },             // | or |&
    "16": { "name": "meta.pipeline.command.shell" },             // rest of pipeline command
    "17": { "name": "keyword.operator.list.shell" },             // &&, ||, ; or &
    "18": { "patterns": [{ "include": "source.shell" }] },       // the commands after it
    "19": { "name": "comment.line.number-sign.shell" },          // trailing # comment
    "20": { "patterns": [{ "include": "source.shell" }] }        // any other rest of the line
};

// VS Code tries each pattern in the grammar on every part of every line of every shell
// script, so it has gates in place of a pattern per language. A gate matches the start of
// a heredoc only if one of its rules will highlight it, and that rule takes over from
// there. Its `end` matches as soon as the rule is done, before the closing tag.
const gate = (begin, beginCaptures, rules) => ({ begin, beginCaptures, end: String.raw`(?!\G)|^`, patterns: rules });

// Matches a heredoc's opening line from after the << to the end.
function tagPattern(tagAlt) {
    // (1) << or <<-, matched by the gate
    // (2) optional quote before tag
    // (3) tag
    // (4) optional quote after tag
    // (?!\w) prevents matching JSONx
    // Optional redirection: (5) fd? (6) operator (7..14) target with quoted/unquoted/variable
    // Then optionally one of:
    //   - pipeline: (15) pipe operator (16) rest of pipeline cmd
    //   - command list: (17) operator (18) the rest of the line, highlighted as shell
    // Optional trailing comment: (19)
    // Or, when the rest of the line is anything else, such as arguments: (20). Not when
    // it closes arithmetic, where << is a shift: (( x << SH )).
    // Anchor to end of line to avoid spilling onto next lines.
    const heredoc = String.raw`()\s*(\\?['"]?)(${tagAlt})(['"]?)(?!\w)`;
    const redirect = String.raw`(\d+)?\s*(>>?|<<?|>&|&>|>\||<>&?)\s*(?:(\")(?:(?:[^"\\$]|\\.|(\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*))*)(\")|(')([^']*)(')|(\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*)|([^\t #]+))`;
    const pipeline = String.raw`(\|(?!\|)&?)\s*([^#\n]*?)`;
    const list = String.raw`(&&|\|\||;|&(?!>))(.*)`;
    const known = String.raw`(?:\s*${redirect})?(?:\s*(?:${pipeline}|${list}))?\s*(#.*)?$`;
    return String.raw`${heredoc}(?:${known}|(?!.*\)\))(\s.*)$)`;
}

function tagRule({ tags, scope }) {
    const tagAlt = tags.join('|');

    // While: every line up to one holding just the tag. Unlike an `end` pattern, this
    // is checked before the embedded grammar sees the line, so code that leaves a
    // string or bracket open can't run past the closing delimiter.
    const whilePattern = String.raw`^(?!\s*(?:${tagAlt})\s*$)`;

    return {
        // The lookbehind stops the closing tag from being taken for a new opening one.
        begin: String.raw`\G(?<=<<|<<-)${tagPattern(tagAlt)}`,
        while: whilePattern,
        contentName: scope,
        patterns: [{ include: scope }],
        beginCaptures
    };
}

const knownTags = defs.flatMap(def => def.tags).join('|');
const tagGate = gate(
    String.raw`(<<-?)(?=${tagPattern(knownTags)})`,
    { "1": beginCaptures["1"] },
    defs.map(tagRule)
);

const grammar = {
    scopeName: 'shell.heredoc.injections',
    // Not in quoted strings, unless inside a command substitution: "$(cat <<JSON
    injectionSelector: 'L:source.shell -string.quoted, L:string.quoted meta.scope.subshell, L:string.quoted string.interpolated',
    patterns: [tagGate]
};

// Ensure output directory and write the grammar
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(grammar, null, 2) + '\n');
console.log('Wrote', outPath);
