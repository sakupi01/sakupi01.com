# AGENTS.md

Run `pnpm check` from the repo root before you commit. CI runs the same command.

## Rules and what enforces them

| Rule                                                                                                                                                                            | Enforced by                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The type check never fetches third-party pages. Embeds and link cards are rendered and checked by `astro build`.                                                                | `check:typecheck` in `apps/blog.sakupi01.com/package.json` sets `BLOG_SKIP_REMOTE_FETCH=1`, which drops the fetching remark plugins in `astro.config.mjs`. |
| A CSS property or element name that stylelint does not know yet goes into `ignoreProperties` or `ignoreTypes` in `.stylelintrc.json`, never into a `stylelint-disable` comment. | `reportDisables` on `property-no-unknown` and `selector-type-no-unknown`, run by `pnpm check:style`.                                                       |
| Type errors in the blog's `.astro` files fail the check, like those in `.ts` files.                                                                                             | `check:typecheck` in `apps/blog.sakupi01.com/package.json` runs `astro check`.                                                                             |
| The blog's Worker and Markdown-alternate tests pass before a change is merged.                                                                                                  | `check:test` in `apps/blog.sakupi01.com/package.json`, part of `pnpm check`.                                                                               |
| Check a UI change in a browser, in the state you changed, before you report it done.                                                                                            | Nothing yet (judgment call).                                                                                                                               |
