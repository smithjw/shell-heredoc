# Change Log

All notable changes to the "shell-heredoc" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added

- `NODE` is accepted as a tag for JavaScript heredocs, with highlighting and validation. Thanks [@AdrieanKhisbe](https://github.com/AdrieanKhisbe) for [#12](https://github.com/smithjw/shell-heredoc/pull/12)!
- `JXA` is accepted as a tag for JavaScript, `MOBILECONFIG` for XML and `SH` for shell.
- Highlighting for `RUBY` / `RB`, `PERL` / `PL`, `SWIFT` and `INI` / `CONF` heredocs.
- Highlighting for heredocs with any other tag, such as `EOF`, when the command that runs them gives the language away: `osascript`, `python3`, `node`, `ruby`, `perl`, `swift`, `bash`, `sh` or `zsh`.
- Highlighting for `TOML` and `GRAPHQL` heredocs, using bundled grammars from [textmate/toml.tmbundle](https://github.com/textmate/toml.tmbundle) and [graphql/graphiql](https://github.com/graphql/graphiql) (MIT).

### Changed

- Highlighting shell scripts takes less time: heredocs are now looked for with two patterns instead of one per language.
- Unquoted heredocs are validated as the shell would expand them: `{"n": $COUNT}` is accepted, and `\\`, `\$` and `` \` `` are unescaped first. Quoted heredocs (`<<'JSON'`) are still validated exactly as written.
- Diagnostics are cleared when a script is closed.
- Open scripts are validated again as soon as a `shellHeredoc` setting changes, instead of at the next edit.

### Fixed

- Text that only looks like a heredoc, such as `<<JSON` in a comment, a string or another heredoc's body, or the here-string `<<< JSON`, no longer turns off validation for the rest of the file. Neither does a heredoc that is never closed.
- `<<JSON_DATA` is no longer mistaken for `<<JSON`.
- YAML local tags, such as CloudFormation's `!Ref` and `!Sub`, are no longer flagged.
- Opening or editing several scripts in quick succession validates all of them, not just the last one. Scripts already open when the extension starts are validated too.
- Errors in `<<-` heredocs are underlined in the right place when lines are indented with tabs.
- Highlighting stops at the closing delimiter even when the embedded code leaves a string, bracket or comment open.
- Heredocs followed by another command, such as `cat <<JSON && next`, are highlighted. So are ones with a redirect followed by a pipe.
- Heredocs with arguments or a second redirect after the tag, such as `python3 - <<'PY' "$1"` and `cat <<JSON > out 2>&1`, are highlighted. So is `<<\JSON`.
- `<<JSON` in the text of another heredoc no longer starts JSON highlighting.
- `<<JSON` at the end of a quoted string, as in `echo "a <<JSON"`, no longer starts JSON highlighting.

## [0.3.1]

### Added

- JavaScript validation for `JS` / `JAVASCRIPT` heredocs, using a bundled copy of acorn.
- `shellHeredoc.validate.javascript` setting to toggle it.
- Mocha test suite and a post-build smoke test that validates the bundled extension.
- Syntax highlighting for `APPLESCRIPT` and `OSA` heredocs. Thanks [@mjec](https://github.com/mjec) for [#3](https://github.com/smithjw/shell-heredoc/pull/3)!
- The AppleScript grammar is bundled (from [idleberg/vscode-applescript](https://github.com/idleberg/vscode-applescript), MIT), so no separate AppleScript extension is needed.

### Changed

- Python validation now parses in-process with a bundled copy of pyright. No system `python3` is required.
- The extension is now fully bundled: the published vsix ships only `dist/` and needs no `node_modules`.
- The bundle is minified and ships pyright's English messages only, cutting the vsix from ~620 KB to ~236 KB. Python syntax errors are now always in English, like the other validators.

### Fixed

- Python validation produced no diagnostics at all; it now reports syntax errors correctly.
- Unterminated heredocs no longer cause a quadratic scan that could freeze the editor.
- `<<-` heredocs have their leading tabs stripped before validation, matching bash.
- An invalid `shellHeredoc.maxBytes` value now falls back to the default instead of disabling the size guard.
- The packaged vsix no longer includes the repository's `.github/` folder.
