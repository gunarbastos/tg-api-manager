# Agent instructions

These instructions apply to the entire repository.

## Scope discipline

- Implement only capabilities explicitly accepted in the product scope or task.
- Postman and Requestly are interface references, not implicit feature lists.
- Do not add dependencies without the project owner's explicit approval.
- Keep direct dependency versions exact and review updates deliberately.
- Prefer existing platform capabilities and repository code over new packages.

## Imported data

- Every saved request is a TGAM request. Apply the same editing, validation,
  execution and per-format export rules regardless of how it was created.
- Map imported information to user-visible TGAM fields. Report conversion
  losses in review. Do not persist source documents, adapter state, hidden
  fields or merge baselines. Any additional information that users cannot
  reach in the UI requires explicit owner approval before storage.
- The approved exception is one namespaced external ID per record for
  destination-scoped matching and optional record-ID export. Never use its
  prefix to select request behavior. Upgraded originals are read-only
  references. Keep undo separate from matching.

## UI copy and feedback

Assume the user works with APIs every day. Review every new string in context,
including prototypes, empty states, settings and dialogs. What decision,
action or outcome would be unclear without it? If none, omit it.

- **Make the control clear first.** Fix the label, units, grouping or placement
  before adding prose. Preserve accessible names. Skip explanatory subtitles,
  routine helper text, disclaimers, reassurances and API tutorials. A field
  labeled “Timeout (ms)” needs no caption explaining what a timeout is.
  State a non-obvious TGAM consequence briefly where it affects a choice.
- **Default to silence.** Let visible results speak for themselves. Routine
  saves, copies and deliberate cancellations need no acknowledgement. A toast
  can help when a slow background action finishes out of sight.
- **Keep state in context.** Show progress and connection state where they
  belong. An HTTP 4xx or 5xx is a test result. Keep the response inspectable.
  Reserve a persistent banner for an ongoing condition with a useful local
  action, such as loading blocked images.
- **Use a toast for recoverable failures** that need no immediate decision.
  Let it expire without moving focus. Place it bottom right in the workspace
  or top right in dialogs. Mark the affected field or item for validation
  errors. For script failures, mark the run failed and retain available
  diagnostics and any response.
- **Interrupt only when necessary.** Use an error dialog when TGAM cannot
  complete the operation and the user must know now. Never bury a blocking
  failure in a status bar or a disappearing toast. Put essential warnings
  in the decision dialog when the user is about to discard unsaved edits,
  send to a changed destination or make a similarly consequential choice.
  Name the impact, group affected items in one review and offer specific
  actions, including a way to cancel.
- Respect prior choices and configured permissions. For repeatable optional
  warnings, pair a narrowly scoped “Don’t ask again” with a way to restore
  that warning in Settings. Never ask twice for the same decision.
- Reuse the localized feedback helpers in `apps/web/src/feedback.ts`. Give
  the concrete cause and next action when known. Avoid repeating the same
  message across a label, toast, banner and dialog.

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
