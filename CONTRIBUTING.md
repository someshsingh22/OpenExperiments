# Contributing to OpenExperiments

Thanks for helping. This guide covers code and catalog contributions. To submit a hypothesis or experiment, use the [website](https://openexperiments.pages.dev) or the [MCP server](mcp-server/README.md). Those don't go through GitHub.

## Ways to contribute

| You want to…                           | Do this                                                                                                                                                                                         |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Report a bug                           | Open a [bug report](https://github.com/someshsingh22/OpenExperiments/issues/new?template=bug_report.yml)                                                                                        |
| Suggest a feature                      | Open a [feature request](https://github.com/someshsingh22/OpenExperiments/issues/new?template=feature_request.yml)                                                                              |
| Propose a dataset or research question | Open a [dataset or problem statement](https://github.com/someshsingh22/OpenExperiments/issues/new?template=research_proposal.yml) issue, then a PR editing `src/lib/data/research-catalog.json` |
| Report a vulnerability                 | Use [private vulnerability reporting](https://github.com/someshsingh22/OpenExperiments/security/advisories/new). Don't open a public issue.                                                     |

For anything larger than a small fix, open an issue first so we can agree on the approach before you write code.

## Workflow

1. Fork the repo and branch from `main`. Name the branch `<type>/<short-description>`, e.g. `fix/arena-vote-dedup`.
2. Follow [Local Development](README.md#local-development) to get the app running.
3. Make your change. Read [AGENTS.md](AGENTS.md) first: it lists the hard rules (edge runtime, Drizzle only, no `any`).
4. Run the checks below.
5. Open a PR against `main` and fill in the template.

A maintainer reviews every PR. PRs are squash-merged, so keep each one focused on a single change. For dependent changes, open stacked PRs and say so in the description.

## Checks

CI runs these on every PR. Run them locally first:

```bash
npm run lint
npm run format:check
npx tsc --noEmit
npm test
node scripts/research-catalog.mjs --check
npx @cloudflare/next-on-pages   # production build; catches edge-runtime violations
```

If you touched `mcp-server/`, `mcp-worker/` or `skills/`:

```bash
npm --prefix mcp-server test        # also regenerates content.generated.ts from skills/
npm --prefix mcp-worker run typecheck
```

The pre-commit hook runs ESLint and Prettier on staged files. Fix what it reports. Don't bypass it with `--no-verify`.

### Generated files

Commit generated output alongside its source. CI fails if they drift.

| If you change                        | Run                                 | Commit                                    |
| ------------------------------------ | ----------------------------------- | ----------------------------------------- |
| `src/db/schema.ts`                   | `npx drizzle-kit generate`          | the new file in `drizzle/migrations/`     |
| `src/lib/data/research-catalog.json` | `node scripts/research-catalog.mjs` | `scripts/catalog.sql`, `scripts/seed.sql` |
| `skills/`                            | `npm --prefix mcp-server run build` | `mcp-server/src/content.generated.ts`     |

Never edit migration files by hand.

## Pull requests

**Title.** Use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`. The title becomes the commit message on `main`, and CI checks it.

- Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`, `style`
- Scope is optional. Use the area you changed: `arena`, `db`, `mcp`, `auth`, `datasets`, `security`, …
- Add `!` for breaking API or MCP changes: `feat(mcp)!: rename submit tool`

**Description.** The template asks for:

- a summary and the linked issue (`Closes #123`)
- deployment notes: migrations to apply, new env vars, stacked PRs
- screenshots for UI changes
- what you validated

**Migrations and production.** Maintainers deploy. If your PR adds a migration, say so in the deployment notes. It has to be applied to production D1 before the PR merges.

## Security and privacy

- Never commit secrets, `.env` or `.dev.vars` files, OAuth client files, or personal data.
- CI on fork PRs has no access to repository secrets. Don't add workflows that change that.
- Security fixes go through private vulnerability reporting first.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](README.md#license).
