const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { listFiles, PackageManager } = require('@vscode/vsce');
const pkg = require('../package.json');

const root = path.join(__dirname, '..');

describe('package', () => {
    it('has no runtime dependencies', () => {
        assert.deepStrictEqual(pkg.dependencies ?? {}, {},
            'Move these to devDependencies. Libraries are bundled into dist/extension.js at build time, and node_modules is not shipped.');
    });

    it('ships only the bundle, grammars, icon and listing files', async () => {
        const files = await listFiles({ cwd: root, packageManager: PackageManager.None });
        const expected = /^(dist|syntaxes|images)\/|^(package\.json|README\.md|CHANGELOG\.md|LICENSE)$/;
        assert.ok(files.includes('package.json'));
        assert.deepStrictEqual(files.filter(f => !expected.test(f)), [], 'These would be published to users. Add them to .vscodeignore.');
    });

    it('has the grammar that scripts/build-grammar.mjs generates', () => {
        const file = path.join('syntaxes', 'shell-heredoc-injections.tmLanguage.json');
        const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'grammar-')); // the script writes under cwd
        try {
            execFileSync(process.execPath, [path.join(root, 'scripts', 'build-grammar.mjs')], { cwd });
            assert.ok(fs.readFileSync(path.join(cwd, file), 'utf8') === fs.readFileSync(path.join(root, file), 'utf8'),
                `${file} is generated. Change scripts/build-grammar.mjs instead of editing it, then run \`pnpm run build\`.`);
        } finally {
            fs.rmSync(cwd, { recursive: true });
        }
    });
});
