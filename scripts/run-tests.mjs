import { availableParallelism } from 'node:os';

// known limit: issue #375
const QUARANTINED = [
  'caption-lifecycle',
  'caption-shadow-layout',
  'image-replacement-lifecycle',
  'image-upload',

  'video-upload-save',

  'crop-demo-panel',
  'crop-inheritance-editor',

  'dev-block-delete-history',
  'dev-text-editing',
  'dev-text-format-placement',

  'header-current-page',
  'header-resize',
  'header-settings-ssr',
  'section-nav-lifecycle',

  'project-details-editor',
  'reddit-board-height-history',
  'select-open-highlight',

  'surface-faint-ink',
];
const GIT_INTEGRATION = ['branch-sync', 'branch-sync-content', 'dev-branch-update', 'publish-content-repo', 'publish-cross-branch', 'publish-styles'];
const BUILD_OUTPUT = ['craft-demo-build', 'production-media-output'];
// known limit: issue #375
const LOCAL_ONLY = {
  'inspector-hoist-contract': 'reads @aiforui/lapse, an optional dependency from a credentialed registry that CI installs without',

  'not-found-spinner': 'issue #375',
};

const skipped = new Set([...QUARANTINED, ...GIT_INTEGRATION, ...(process.argv.includes('--unit') ? BUILD_OUTPUT : []), ...(process.env.CI ? Object.keys(LOCAL_ONLY) : [])]);
const files = [...new Bun.Glob('scripts/test/*.{test,spec}.{ts,tsx,mjs,js}').scanSync()]
  .filter((file) => !skipped.has(file.slice('scripts/test/'.length).replace(/\.(test|spec)\.\w+$/, '')))
  .sort();

const failed = [];
const queue = [...files];
const worker = async () => {
  for (let file = queue.shift(); file; file = queue.shift()) {
    const run = Bun.spawn([process.execPath, 'test', file], { stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
    if (code !== 0) failed.push({ file, output: stdout + stderr });
  }
};
await Promise.all(Array.from({ length: Math.min(availableParallelism(), 8) }, worker));

for (const { file, output } of failed) console.error(`\n── ${file}\n${output}`);
console.log(`${files.length - failed.length}/${files.length} test files passed, each in its own process.`);
if (failed.length) process.exit(1);
