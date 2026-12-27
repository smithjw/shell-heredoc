// Minimal stand-in for a vscode TextDocument: just what src/ touches.
function fakeDoc(text, props = {}) {
    const lines = text.split('\n');
    return {
        languageId: 'shellscript',
        version: 1,
        uri: { toString: () => 'file:///test.sh' },
        lineCount: lines.length,
        lineAt: (i) => ({ text: lines[i] }),
        ...props
    };
}

module.exports = { fakeDoc };
