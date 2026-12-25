# 0027. `bun run check` runs its steps together

`bun run check` ran seven steps in sequence. `scripts/check.mjs` starts them together and reports every result, failures last. Every run runs every step: a pass is not saved for reuse, because the steps also read files Git ignores, and a fingerprint that misses one reports a failing tree as passed.

Unit tests can hit their time limit on a busy machine, and one of them briefly creates a folder that `lint:test-slicing` can trip over. When either step fails beside the others it runs again alone, that result counts, and the output says so.

CI runs the steps in turn. Its static checks job passes `--skip <step>` for each step the workflow already runs elsewhere, so a step added to `scripts/check.mjs` runs in CI without a workflow edit. An unknown step name, or skipping every step, fails the run.
