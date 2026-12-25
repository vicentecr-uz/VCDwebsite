import { parseArgs } from 'node:util';

const STEPS = ['typecheck', 'lint', 'lint:comments', 'lint:unused', 'lint:test-slicing', 'tokens:check', 'test:unit'];
const NEEDS_QUIET = new Set(['test:unit', 'lint:test-slicing']);

async function runStep(name) {
  const started = performance.now();
  const run = Bun.spawn([process.execPath, 'run', '--silent', name], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
  return { name, code, output: (stdout + stderr).trim(), seconds: ((performance.now() - started) / 1000).toFixed(1) };
}

async function runTogether(steps) {
  const results = await Promise.all(steps.map(runStep));
  for (const result of results.filter(({ name, code }) => code !== 0 && NEEDS_QUIET.has(name))) {
    const alone = await runStep(result.name);
    const note = `Failed beside the other steps, ${alone.code === 0 ? 'passed' : 'failed again'} alone.`;
    Object.assign(result, alone, { output: alone.code === 0 ? `${note} First output:\n${result.output}` : `${note}\n${alone.output}` });
  }
  return results;
}

async function runInTurn(steps) {
  const results = [];
  for (const name of steps) results.push(await runStep(name));
  return results;
}

const { skip } = parseArgs({ options: { skip: { type: 'string', multiple: true, default: [] } } }).values;
const unknown = skip.filter((name) => !STEPS.includes(name));
if (unknown.length) {
  console.error(`Unknown step: ${unknown.join(', ')}. Steps: ${STEPS.join(', ')}.`);
  process.exit(1);
}
const steps = STEPS.filter((name) => !skip.includes(name));
if (!steps.length) {
  console.error('Every step is skipped, so nothing would be checked.');
  process.exit(1);
}
const results = await (process.env.CI ? runInTurn(steps) : runTogether(steps));
for (const { name, code, output, seconds } of results.sort((a, b) => Number(a.code !== 0) - Number(b.code !== 0))) {
  console.log(`\n── ${name} ${code === 0 ? 'passed' : 'FAILED'} in ${seconds}s\n${output}`);
}
if (results.some(({ code }) => code !== 0)) process.exit(1);
