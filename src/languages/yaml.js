// YAML validator using js-yaml. Provides basic syntax diagnostics.
const yaml = require('js-yaml');

// Local tags (`!Ref`, `!Sub`, `!include`, `!vault`...) mean something only to the
// program reading the file, so accept any of them on any kind of node.
const localTag = { matchByTagPrefix: true, identify: () => false };
const SCHEMA = yaml.CORE_SCHEMA.withTags(
    yaml.defineScalarTag('!', { ...localTag, resolve: source => source }),
    yaml.defineSequenceTag('!', { ...localTag, create: () => [], addItem: () => { } }),
    yaml.defineMappingTag('!', {
        ...localTag,
        create: yaml.mapTag.create,
        addPair: yaml.mapTag.addPair,
        has: yaml.mapTag.has,
        keys: yaml.mapTag.keys,
        get: yaml.mapTag.get
    })
);

function validate(text) {
    try {
        yaml.loadAll(text, () => { }, { schema: SCHEMA });
        return [];
    } catch (e) {
        const line = typeof e.mark?.line === 'number' ? e.mark.line : 0;
        const character = typeof e.mark?.column === 'number' ? e.mark.column : 0;
        return [{
            message: e.message || 'Invalid YAML',
            severity: 1,
            range: {
                start: { line, character },
                end: { line, character: character + 1 }
            }
        }];
    }
}
module.exports = { validate };
