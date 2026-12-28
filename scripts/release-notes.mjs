// Prints the CHANGELOG.md section for the version in package.json, and fails if
// there isn't one. CI runs it on every PR; the release workflow uses its output
// as the GitHub release notes.
import fs from 'node:fs';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lines = fs.readFileSync('CHANGELOG.md', 'utf8').split(/\r?\n/);

const start = lines.findIndex(l => l.startsWith(`## [${version}]`));
const next = lines.findIndex((l, i) => i > start && l.startsWith('## '));
const body = start < 0 ? '' : lines.slice(start + 1, next < 0 ? undefined : next).join('\n').trim();

if (!body) {
    console.error(`CHANGELOG.md has no notes under "## [${version}]"`);
    process.exit(1);
}
console.log(body);
