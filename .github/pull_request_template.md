<!--
Title: Conventional Commits, e.g. `feat(arena): add tie votes` or `fix(security): escape JSON-LD`.
The title becomes the squash-merge commit message on main.
-->

## Summary

<!-- What changes and why. Link the issue: "Closes #123". -->

## Type of change

- [ ] Bug fix
- [ ] Feature
- [ ] Research content (dataset, problem statement, catalog metadata)
- [ ] Refactor, performance, or tooling
- [ ] Docs

## Deployment notes

<!-- Delete what doesn't apply. -->

- **Migration:** `drizzle/migrations/XXXX_name.sql`. Apply to production D1 before merging:
  `npm run wrangler -- d1 migrations apply openexperiments-db --remote`
- **Catalog:** apply `scripts/catalog.sql` to production after merging.
- **New env vars / secrets:** name, purpose, and whether it's set on Cloudflare Pages.
- **Stacked on:** #

## Screenshots

<!-- UI changes: before/after, desktop and mobile. -->

## Validation

<!-- What you ran and what you checked by hand. CI runs lint, format, types, tests and the Pages build. -->

## Checklist

- [ ] Every new non-static page and API route exports `runtime = "edge"`, and uses no Node.js built-ins
- [ ] DB access goes through Drizzle. Schema changes come with a generated migration (`npx drizzle-kit generate`), not edited by hand
- [ ] No `any` and no suppressed TypeScript errors
- [ ] `research-catalog.json` edits are followed by `node scripts/research-catalog.mjs`
- [ ] `skills/` edits are followed by `npm --prefix mcp-server run build`, and the regenerated content is committed
- [ ] Tests added or updated for changed behaviour
- [ ] Docs updated (README, AGENTS.md, mcp-server/README) where behaviour or setup changed
- [ ] No secrets, `.env` files, or personal data committed
