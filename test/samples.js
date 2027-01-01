// One broken and one valid heredoc per validator, keyed like the settings. Used by
// languages.test.js on src/ and by scripts/smoke.js on the bundle.
//   errorLine  0-based line of the broken body with the first error. Never 0: that is
//              where extension.js reports a validator that crashed.
//   valid      uses an unquoted $expansion, so that FILLERS in src/body.js is covered.
module.exports = {
    json: { tag: 'JSON', broken: ['{', '"a": }'], errorLine: 1, valid: ['{"a": [1, null, $N]}'] },
    yaml: { tag: 'YAML', broken: ['a: 1', 'b: ]'], errorLine: 1, valid: ['a: !Ref B', 'b: [1, $N]'] },
    xml: { tag: 'XML', broken: ['<a>', '<b></a>'], errorLine: 1, valid: ['<a><b c="1"/>$N</a>'] },
    python: { tag: 'PY', broken: ['x = 1', 'def f(:'], errorLine: 1, valid: ['def f(x: int = $N) -> int:', '    return x'] },
    javascript: { tag: 'JS', broken: ['const a = 1;', 'const x = ;'], errorLine: 1, valid: ['const x = await f?.($N);'] }
};
