const assert = require('assert');
const { contributes } = require('../package.json');
const { TAG_TO_HANDLER } = require('../src/heredoc');
const { fakeDoc, loadExtension } = require('./helpers');
const samples = require('./samples');

const PREFIX = 'shellHeredoc.validate.';
const settings = contributes.configuration.properties;
const keys = Object.keys(settings).filter(s => s.startsWith(PREFIX)).map(s => s.slice(PREFIX.length));

async function validate(tag, body, values = {}) {
    const { published, validateDoc, collection } = loadExtension([], values);
    const doc = fakeDoc([`cat <<${tag}`, ...body, tag].join('\n'));
    await validateDoc(doc, collection);
    return published.get(doc.uri.toString());
}

// A validator is registered in several files. These fail, naming the file, when one is missed.
describe('validators', () => {
    for (const [tag, key] of Object.entries(TAG_TO_HANDLER)) {
        it(`${tag} heredocs can be turned off with a setting`, () => {
            assert.ok(keys.includes(key), `package.json has no ${PREFIX}${key} setting, so users can't turn ${tag} validation off. Add it, with default true.`);
        });
    }

    it('there is a sample for every validator', () => {
        assert.ok(keys.length > 0);
        assert.deepStrictEqual(Object.keys(samples).sort(), [...keys].sort(),
            'The keys in test/samples.js differ from the validate settings in package.json. Without a sample, nothing checks that the validator works in the bundle people install.');
    });

    for (const key of keys) {
        const setting = settings[PREFIX + key];
        const sample = samples[key];

        it(`${key}: the setting is a boolean, on by default`, () => {
            assert.strictEqual(setting.type, 'boolean');
            assert.strictEqual(setting.default, true);
        });
        if (!sample) continue; // reported above

        it(`${key}: reports a syntax error where it is`, async () => {
            assert.ok(sample.errorLine > 0, 'Put the error below the first line: extension.js reports crashed validators on the first one.');
            const found = (await validate(sample.tag, sample.broken)).filter(d => d.message.startsWith(`[heredoc:${key}]`));
            assert.ok(found.length, `Nothing was reported. Is ${key} in HANDLERS (src/extension.js) and ${sample.tag} in TAG_TO_HANDLER (src/heredoc.js)?`);
            // + 1 for the line that opens the heredoc
            assert.strictEqual(found[0].range.at[0], sample.errorLine + 1,
                `Wrong line for "${found[0].message}". Validators return 0-based lines. If it is on the first line, the validator probably threw: it must catch syntax errors and return them.`);
            assert.ok(found[0].range.at.every(Number.isInteger));
        });

        it(`${key}: accepts valid code with a shell expansion in it`, async () => {
            assert.ok(sample.valid.join('\n').includes('$'), 'Use an unquoted $expansion in the valid sample, so that FILLERS in src/body.js is covered.');
            assert.deepStrictEqual((await validate(sample.tag, sample.valid)).map(d => d.message), []);
        });

        it(`${key}: does nothing when its setting is off`, async () => {
            const found = await validate(sample.tag, sample.broken, { [PREFIX + key]: false });
            assert.deepStrictEqual(found.filter(d => d.message.startsWith(`[heredoc:${key}]`)), []);
        });
    }
});
