# Agent instructions

These instructions apply to the entire repository.

## Scope discipline

- Implement only capabilities explicitly accepted in the product scope or task.
- Postman and Requestly are interface references, not implicit feature lists.
- Do not add dependencies without the project owner's explicit approval.
- Keep direct dependency versions exact and review updates deliberately.
- Prefer existing platform capabilities and repository code over new packages.

## Task workflow

- The approved discussion defines the implementation scope. Start work as
  soon as the owner authorizes implementation and the relevant design
  questions are resolved. Continue independently approved work while
  questions affecting other parts remain open.
- Run Redmine review in parallel. A pending ticket preview, creation or
  edit never blocks authorized engineering. Use the redmine-local skill
  and follow its review rules and status exceptions. Once the
  ticket exists and authorized implementation is underway, mark it
  In Progress when the skill's conditions are satisfied. A ticket alone
  never authorizes implementation or expands the agreed scope.
- Start task branches from `develop` using the `task/<description>` convention.
- Give every task its own Git worktree and Compose project.
- Never share task databases, mutable fixtures, host ports, or Compose volumes.
- Keep unrelated changes out of a task branch.
- Before requesting approval, run `npm run check` and the relevant stack smoke
  test.
- Include a suggested commit message in every QA handoff. Follow the
  project's commit style and include the Redmine ticket number when available.
- Approved task branches are squash-merged into `develop`.
- `develop` reaches `main` only when the owner decides to publish a tested
  release.

## Engineering rules

- Use TypeScript for Node and web code.
- Keep SQL explicit; do not introduce an ORM.
- Schema migrations are ordered SQL files applied by the API before it starts.
- Store shared client/server API contracts under `common/api/`.
- Store project documentation directly under `docs/` until real content
  justifies additional structure.
- Linters should catch probable defects, not impose arbitrary size or complexity
  limits.
- Never commit secrets, `.env` files, build output, or task-local state.
