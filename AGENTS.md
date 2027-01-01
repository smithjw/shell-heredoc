# AGENTS

- Users install nothing but the extension, so it can't rely on other programs, libraries or extensions. Prefer small, pure JavaScript parsers.
- To add a validator, start with its `shellHeredoc.validate.<key>` setting in `package.json` and run `pnpm test`. Each failure names what to change next.
- Before you finish, run `pnpm test`, `pnpm run build` and `pnpm run smoke`. Only the last one tests the bundle that users get.
- When a mistake needs a rule, add a test or a build check for it, not a line here.
