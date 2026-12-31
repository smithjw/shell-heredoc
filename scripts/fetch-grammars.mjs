// Vendors the grammars VS Code doesn't have, so those heredocs highlight without a
// separate extension installed. Nothing is fetched when building or running the extension.
// To update one: change its commit, run `node scripts/fetch-grammars.mjs`, commit the output.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { XMLParser } from 'fast-xml-parser';

const SOURCES = [
    {
        name: 'applescript',
        repo: 'idleberg/vscode-applescript',
        commit: 'fcaf4ba0d7d157f3b70448b389225edac6ec61e2',
        file: 'syntaxes/applescript.tmLanguage',
        license: 'LICENSE'
    },
    {
        name: 'toml',
        repo: 'textmate/toml.tmbundle',
        commit: 'e82b64c1e86396220786846201e9aa3f0a2d9ca2',
        file: 'Syntaxes/TOML.tmLanguage',
        license: 'README.mdown'
    },
    {
        name: 'graphql',
        repo: 'graphql/graphiql',
        commit: '2aa6e30e7dd5bbafa51a0964dfc7ee1c37735d9b',
        file: 'packages/vscode-graphql-syntax/grammars/graphql.json',
        license: 'packages/vscode-graphql-syntax/LICENSE',
        // JavaScript inside `${...}`. In a heredoc that is a shell variable, and including
        // it would have VS Code load the JSX and TSX grammars too.
        drop: 'native-interpolation'
    }
];

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'syntaxes');

async function get({ repo, commit }, file) {
    const res = await fetch(`https://raw.githubusercontent.com/${repo}/${commit}/${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.text();
}

// Converts fast-xml-parser preserveOrder nodes for a plist value into plain JS.
function value(node) {
    const tag = Object.keys(node).find(k => k !== ':@');
    const all = node[tag];
    // Drop the whitespace between elements; string content is read from `all`.
    const kids = tag === 'dict' || tag === 'array' ? all.filter(k => !('#text' in k)) : all;
    const text = () => kids.map(k => k['#text'] ?? '').join('');
    switch (tag) {
        case 'dict': {
            const out = {};
            for (let i = 0; i < kids.length; i += 2) {
                out[String(kids[i].key.map(k => k['#text'] ?? '').join(''))] = value(kids[i + 1]);
            }
            return out;
        }
        case 'array': return kids.map(value);
        case 'string': return text();
        case 'integer': return Number(text());
        case 'true': return true;
        case 'false': return false;
        default: throw new Error(`Unsupported plist element <${tag}>`);
    }
}

function parsePlist(xml) {
    const doc = new XMLParser({ preserveOrder: true, parseTagValue: false, trimValues: false })
        .parse(xml);
    const plist = doc.find(n => n.plist).plist.filter(n => !('#text' in n));
    return value(plist[0]);
}

for (const source of SOURCES) {
    const { name, repo, commit, file, drop } = source;
    const text = await get(source, file);
    const grammar = file.endsWith('.json') ? JSON.parse(text) : parsePlist(text);

    const orig = `source.${name}`;
    if (grammar.scopeName !== orig) throw new Error(`${name}: unexpected scopeName ${grammar.scopeName}`);
    if (drop) grammar.repository[drop] = { patterns: [] };
    // Own scope name so we never clash with an installed extension for the language.
    const scopeName = `${orig}.shell-heredoc`;
    const json = JSON.stringify({ ...grammar, scopeName }, null, 2)
        .replaceAll(`"include": "${orig}`, `"include": "${scopeName}`);

    fs.writeFileSync(path.join(outDir, `${name}.tmLanguage.json`), json + '\n');
    // The TextMate bundles keep their licence at the end of the readme.
    const license = (await get(source, source.license)).replace(/^[^]*^# License\n+/m, '');
    fs.writeFileSync(
        path.join(outDir, `${name}.LICENSE`),
        `Vendored from https://github.com/${repo}/blob/${commit}/${file}\n\n${license.trimEnd()}\n`
    );
    console.log('Wrote', name, 'grammar from', repo, commit);
}
