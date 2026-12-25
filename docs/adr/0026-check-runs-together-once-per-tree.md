# 0026. `bun run check` runs its steps together, once per tree

`bun run check` ran seven steps in sequence, and the pre-push hook repeated all of them on a tree that had usually just passed. `scripts/check.mjs` starts the steps together and reports every result, failures last.

After a pass it stores a fingerprint in `.dev-session/check-passed`: the contents of every tracked and unignored file, the size and modified time of private content and local environment files, the Bun version, and the modified time of `node_modules`. The next run on the same fingerprint returns at once. A commit does not change the fingerprint, so checking, committing and pushing costs one run.

Unit tests can hit their time limit on a busy machine, and one of them briefly creates a folder that `lint:test-slicing` can trip over. When either step fails beside the others it runs again alone, that result counts, and the output says so.

CI runs the steps in turn and neither reads nor writes the fingerprint. Its static checks job passes `--skip <step>` for each step the workflow already runs elsewhere, so a step added to `scripts/check.mjs` runs in CI without a workflow edit. An unknown step name fails the run, and a run with skipped steps never records a pass. `bun run check --force` ignores it locally. Every run replaces the old fingerprint with its own claim and records a pass only if that claim is still there, so neither an earlier pass nor an overlapping run hides a failure, and a change made while the steps run is not recorded as passed. A file edited by hand inside `node_modules` is not noticed; use `--force` after doing that.
