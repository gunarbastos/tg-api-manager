# Contributing

TG API Manager uses a simplified Git flow.

## Branches

- `main` contains published, tested releases.
- `develop` is the integration branch.
- `task/<description>` branches contain one approved unit of work.

Create task branches from current `develop`. Tasks use independent Git
worktrees, Compose projects, ports, PostgreSQL volumes, and development data.
After review, task branches are squash-merged into `develop`. The project owner
normally decides when tested `develop` is released to `main`.

## Dependencies

Do not add or update a dependency without explicit approval. Proposals must
identify the exact version, purpose, license, installation scripts, meaningful
alternatives, and relevant security or maintenance concerns.

Use `npm ci` for normal installation. Do not use automatic dependency updates
or apply `npm audit fix` without reviewing the resulting changes.

## Checks

Before submitting work, run:

```bash
npm run check
```

Formatting is handled by Prettier and Rustfmt. ESLint, strict TypeScript, and
Clippy focus on correctness. The project intentionally does not enforce
arbitrary function length, file length, parameter count, or complexity limits.

## Commits

Keep commits focused and write messages that describe the behavior changed.
Task history is condensed into one reviewed commit when squash-merged into
`develop`.
