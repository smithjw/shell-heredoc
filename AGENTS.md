# AGENTS

Guidance for AI coding agents working in this repository.

Guidelines:
- Keep edits minimal and focused; prefer pure JS dependencies for validation.
- Avoid introducing external runtime requirements for validators (no system interpreters, no subprocesses).
- For Python heredoc validation, we use `@zzzen/pyright-internal` to parse code in-process; for JavaScript we use `acorn`.
- Follow existing patterns in `src/extension.js` and `src/languages/*` for new languages.

Bundling model:
- Everything `require()`d from `src/` is bundled by esbuild into `dist/extension.js`. The vsix ships only `dist/` — no `node_modules`.
- Runtime libs therefore live in `devDependencies` (they are build-time inputs to the bundle), and `dependencies` is empty. Do NOT add a validator lib to esbuild's `--external` list or it will fail to load at runtime.
- The esbuild config lives in `scripts/build.mjs`. It minifies and strips pyright's non-English message translations (~1.7 MB); the smoke test asserts Python errors stay English under `LANG=ja`.
- Only `vscode` and node builtins are external. `vscode-json-languageservice` needs `--main-fields=module,main` so esbuild follows its ESM build (the UMD `main` uses conditional requires esbuild can't inline).
- `pnpm run smoke` loads the built bundle (not `src/`) and asserts json/python/javascript diagnostics come back — this is the canary for a dependency failing to inline. It runs before `package`/`publish`.

Adding a new language validator:
1. Create `src/languages/<name>.js` exporting `validate(text)` → array of `{ message, severity, range:{start:{line,character},end:{line,character}} }` (0-based lines). Return `[]` when valid.
2. Add the heredoc tag(s) → validator key in `TAG_TO_HANDLER` (`src/heredoc.js`).
3. Add the key → validate function in `HANDLERS` (`src/extension.js`).
4. Add a `shellHeredoc.validate.<key>` boolean setting (default true) in `package.json`.
5. Add the highlighting scope mapping in `scripts/build-grammar.mjs` if the tag isn't already highlighted. Add each new tag to `CASES` in `test/grammar.test.js`.
6. Add tests under `test/` and a broken block to `scripts/smoke.js`.

Error-handling convention: let a validator throw only for unexpected/internal failures (e.g. a bundled parser API breaking) — `extension.js` turns a throw into a visible diagnostic so the breakage isn't silent. Catch and translate the parser's *normal* syntax errors into the diagnostic shape above.

Common Tasks:
- Build: `pnpm run build`
- Test: `pnpm test`
- Smoke-test the bundle: `pnpm run smoke`
- Package: `pnpm run package`
- Release: see below. `pnpm run publish` is a manual fallback that needs a Marketplace token.

Releasing:
1. In a PR, bump `version` in `package.json` and add a matching `## [x.y.z]` section to `CHANGELOG.md` (CI fails without it).
2. Merge it. `.github/workflows/release.yml` tests, packages, publishes to the Marketplace, then creates the `vx.y.z` tag and GitHub release. Don't create the tag by hand: an existing tag means "already released".
- Publishing uses Marketplace Trusted Publishing (OIDC), so there is no token. The policy is tied to the filename `release.yml` and the `marketplace` environment.
- If a run fails partway, use "Re-run failed jobs"; an already published version is skipped.

Notes:
- Large heredocs are skipped based on `shellHeredoc.maxBytes`.
- Toggle validators via settings under `Shell Heredoc`.
- `src/shell.js` is a small shell lexer used to find real heredoc operators (not ones in comments, strings or other heredocs) and the extent of `$...` expansions.
- `src/body.js` turns a raw body into the text the shell would produce (tabs stripped for `<<-`, escapes and expansions processed when the delimiter is unquoted) and maps diagnostics back to the document. A new validator key needs an entry in its `FILLERS`.
