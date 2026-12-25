# 0026. `bun run check` runs its steps together, once per tree

`bun run check` ran seven steps in sequence, and the pre-push hook repeated all of them on a tree that had usually just passed. `scripts/check.mjs` starts the steps together and reports every result, failures last.

After a pass it stores a fingerprint in `.dev-session/check-passed`: the contents of every tracked and unignored file, the size and modified time of private content and local environment files, the Bun version, and the modified time of `node_modules`. The next run on the same fingerprint returns at once. A commit does not change the fingerprint, so checking, committing and pushing costs one run.

CI never reuses a result, and `bun run check --force` ignores it locally. A change made while the steps run is not recorded as passed. Failures are never stored.
