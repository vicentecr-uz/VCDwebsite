import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectShippedAssets } from '../collect-shipped-assets.mjs';
import { prunePublicOutput } from '../public-site-output.mjs';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-public-output-'));
  roots.add(root);
  const put = async (relative, contents = '') => {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  };
  return { root, put };
}

const site = 'https://example.test';
const roots = new Set();
test.afterEach(async () => {
  await Promise.all([...roots].map((root) => rm(root, { recursive: true, force: true })));
  roots.clear();
});

test('keeps navigation closure, redirect aliases, embedded documents, and transitive generated assets', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<link rel="canonical" href="/private/"><a href="/about/?from=home#top">About</a><a href="https://example.test/work/">Work</a><iframe src="/embed/"></iframe><object data="/object/"></object><script src="_assets/home.js"></script><script src="//example.test/_assets/encoded%20file.js"></script><script>const fake = \'<a href="/script-fake/">fake</a>\';</script><!-- <a href="/comment-fake/">fake</a> -->');
  await put('about/index.html', '<meta property="og:image" content="https://example.test/share-cards/about.png"><a href="/multi/">Continue</a>');
  await put('multi/index.html', '<a href="/unlisted/">Reachable text link</a><a href="../text-linked/">Relative text link</a>');
  await put('unlisted/index.html', 'reachable');
  await put('text-linked/index.html', 'relative reachable');
  await put('work/index.html', '<area href="/about/">');
  await put('embed/index.html', '<a href="/about/">embedded</a>');
  await put('object/index.html', '<meta http-equiv="refresh" content="0;url=/unlisted/"><a href="/unlisted/">Continue</a>');
  await put('cycle-a/index.html', '<a href="/cycle-b/">cycle</a>');
  await put('cycle-b/index.html', '<a href="/cycle-a/">cycle</a>');
  await put('private/index.html', '<meta name="twitter:image" content="/share-cards/private.png"><img src="/images/private-figure.png">');
  await put('private-alias/index.html', '<meta http-equiv="refresh" content="0;url=/private/"><p>real page content</p><a href="/private/">Continue</a>');
  await put('alias/index.html', '<meta http-equiv="refresh" content="0;url=/"><script>location.replace("/")</script><a href="/">Continue</a>');
  await put('external/index.html', '<meta http-equiv="refresh" content="0;url=https://social.example/profile"><a href="https://social.example/profile">Continue</a>');
  await put('404.html', '<a href="/private-from-404/">private</a>');
  await put('private-from-404/index.html', 'private');
  await put('script-fake/index.html', 'script fake');
  await put('comment-fake/index.html', 'comment fake');
  await put('_assets/home.js', 'import "./shared.css"; const p = "./transitive.js"; const preload = "_assets/preload.js";');
  await put('_assets/shared.css', 'body { background: url("/images/shared%20cover.svg"); }');
  await put('_assets/transitive.js', 'const image = "/images/shared%20cover.svg";');
  await put('_assets/preload.js', 'const image = "/images/shared%20cover.svg";');
  await put('_assets/private.js', 'const image = "/images/private-figure.png";');
  await put('share-cards/about.png');
  await put('share-cards/private.png');
  await put('_assets/orphan.css', 'body {}');
  await put('_assets/encoded file.js', 'export const encoded = true;');
  await put('_assets/protocol.js', 'export const protocol = true;');
  await put('outside.txt', 'outside');
  const result = await prunePublicOutput(root, { site, assetsDir: '_assets' });
  assert.ok(result.retainedHtml.includes('index.html'));
  for (const route of ['about/index.html', 'multi/index.html', 'unlisted/index.html', 'text-linked/index.html', 'work/index.html', 'embed/index.html', 'object/index.html', 'alias/index.html', 'external/index.html', '404.html']) assert.ok(result.retainedHtml.includes(route), route);
  for (const route of ['cycle-a/index.html', 'cycle-b/index.html', 'private/index.html', 'private-alias/index.html', 'private-from-404/index.html', 'script-fake/index.html', 'comment-fake/index.html']) assert.ok(result.removedHtml.includes(route), route);
  for (const asset of ['_assets/home.js', '_assets/shared.css', '_assets/transitive.js', '_assets/preload.js', 'share-cards/about.png']) assert.ok(result.retainedAssets.includes(asset), asset);
  for (const asset of ['_assets/private.js', '_assets/orphan.css', '_assets/protocol.js', 'share-cards/private.png']) assert.ok(result.removedAssets.includes(asset), asset);
  assert.ok(result.retainedAssets.includes('_assets/encoded file.js'));

  const media = path.join(root, 'media');
  await put('media/shared cover.svg', 'shared');
  await put('media/private-figure.png', 'private');
  const shipped = await collectShippedAssets(root, media);
  assert.equal(shipped.copied, 1);
  assert.equal(await readFile(path.join(root, 'images/shared cover.svg'), 'utf8'), 'shared');
  await assert.rejects(() => readFile(path.join(root, 'images/private-figure.png')));
});

test('fails closed when the root page is absent', async () => {
  const { root, put } = await fixture();
  await put('about/index.html', 'about');
  await assert.rejects(() => prunePublicOutput(root, { site }), /missing root index\.html/);
});

test('rejects symlinks without touching their outside target', async () => {
  const { root, put } = await fixture();
  const outside = await mkdtemp(path.join(os.tmpdir(), 'vcd-public-output-target-'));
  roots.add(outside);
  const target = path.join(outside, 'target.txt');
  await writeFile(target, 'keep this exact byte string');
  await put('index.html', 'home');
  await symlink(target, path.join(root, 'linked.txt'));
  await assert.rejects(() => prunePublicOutput(root, { site }), /symlink is not allowed in dist/);
  assert.equal(await readFile(target, 'utf8'), 'keep this exact byte string');
});

test('retains only technical external redirects and reachable internal aliases', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="/about/">About</a>');
  await put('about/index.html', 'about');
  await put('social/index.html', '<meta http-equiv="refresh" content="0; url=https://social.example/"><a href="https://social.example/">Continue</a>');
  await put('home-alias/index.html', '<meta http-equiv="refresh" content="0;url=/"><a href="/">Continue</a>');
  await put('private-alias/index.html', '<meta http-equiv="refresh" content="0;url=/private/"><a href="/private/">Continue</a>');
  await put('private/index.html', 'private');
  await put('bodyful/index.html', '<meta http-equiv="refresh" content="0;url=https://social.example/"><p>Keep me</p><a href="https://social.example/">Continue</a>');
  const result = await prunePublicOutput(root, { site });
  assert.ok(result.retainedHtml.includes('social/index.html'));
  assert.ok(result.retainedHtml.includes('home-alias/index.html'));
  assert.ok(result.removedHtml.includes('private-alias/index.html'));
  assert.ok(result.removedHtml.includes('bodyful/index.html'));
});

test('retains reachable Astro island component and renderer assets through their module graph', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="/editor/">Editor</a>');
  await put('editor/index.html', '<astro-island component-url="/_astro/EditorSelect.js" renderer-url="/_astro/client.js" ssr></astro-island>');
  await put('draft/index.html', '<astro-island component-url="/_astro/UnreachableIsland.js" renderer-url="/_astro/unreachable-client.js"></astro-island>');
  await put('_astro/EditorSelect.js', 'import "./shared.js";');
  await put('_astro/client.js', 'export const renderer = true;');
  await put('_astro/shared.js', 'export const shared = true;');
  await put('_astro/UnreachableIsland.js', 'export const draft = true;');
  await put('_astro/unreachable-client.js', 'export const draftRenderer = true;');

  const result = await prunePublicOutput(root, { site });

  for (const asset of ['_astro/EditorSelect.js', '_astro/client.js', '_astro/shared.js']) assert.ok(result.retainedAssets.includes(asset), asset);
  for (const asset of ['_astro/UnreachableIsland.js', '_astro/unreachable-client.js']) assert.ok(result.removedAssets.includes(asset), asset);
  assert.ok(result.removedHtml.includes('draft/index.html'));
});

test('retains assets a bundle names after a string that holds the other quote', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<script type="module" src="/_astro/stage.js"></script>');
  await put('_astro/stage.js', `const arrow="data:image/svg+xml,%3csvg%20xmlns='http://www.w3.org/2000/svg'%3e%3c/svg%3e",hand="/_astro/pointing.svg",open='/_astro/open.svg',quote=/["']/;`);
  await put('_astro/pointing.svg', '<svg/>');
  await put('_astro/open.svg', '<svg/>');
  await put('_astro/orphan.svg', '<svg/>');
  const result = await prunePublicOutput(root, { site });
  for (const asset of ['_astro/stage.js', '_astro/pointing.svg', '_astro/open.svg']) assert.ok(result.retainedAssets.includes(asset), asset);
  assert.deepEqual(result.removedAssets, ['_astro/orphan.svg']);
});

test('ships the unlinked owner-only analytics page with its assets', async () => {
  const { root, put } = await fixture();
  await put('index.html', 'home');
  await put('analytics/index.html', '<script src="/_astro/analytics.js"></script>');
  await put('_astro/analytics.js', 'export const optOut = true;');

  const result = await prunePublicOutput(root, { site });

  assert.ok(result.retainedHtml.includes('analytics/index.html'));
  assert.ok(result.retainedAssets.includes('_astro/analytics.js'));
});

test('ships registered Sabi docs linked from the Sabi subdomain', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="https://sabi.vicentecr.uz/">Sabi</a>');
  await put('sabi/index.html', '<a href="/introduction">Introduction</a>');
  await put('sabi/introduction/index.html', '<a href="/vue-nuxt">Vue and Nuxt</a>');
  await put('sabi/vue-nuxt/index.html', '<script src="/_astro/guide.js"></script>');
  await put('sabi/unrelated/index.html', 'unrelated');
  await put('_astro/guide.js', 'export {};');

  const result = await prunePublicOutput(root, { site: 'https://vicentecr.uz' });

  assert.ok(result.retainedHtml.includes('sabi/introduction/index.html'));
  assert.ok(result.retainedHtml.includes('sabi/vue-nuxt/index.html'));
  assert.ok(result.retainedAssets.includes('_astro/guide.js'));
  assert.ok(result.removedHtml.includes('sabi/unrelated/index.html'));
});

test('omits hidden Sabi routes and their assets even when the portfolio links to them', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="/sabi/">Sabi</a><a href="/about/">About</a>');
  await put('about/index.html', 'about');
  await put('sabi/index.html', '<script src="/_astro/sabi.js"></script>');
  await put('sabi/introduction/index.html', 'introduction');
  await put('_astro/sabi.js', 'export {};');

  const result = await prunePublicOutput(root, { site: 'https://vicentecr.uz', hiddenRoutes: ['/sabi/', '/sabi/introduction/'] });

  assert.deepEqual(result.retainedHtml.sort(), ['about/index.html', 'index.html']);
  assert.deepEqual(result.removedHtml.sort(), ['sabi/index.html', 'sabi/introduction/index.html']);
  assert.deepEqual(result.removedAssets, ['_astro/sabi.js']);
});

test('ships Public pages at their URL, noindexed unless navigation reaches them', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="/listed/">Listed</a>');
  await put('listed/index.html', '<html><head></head><body>listed</body></html>');
  await put('write-up/index.html', '<html><head lang="en"><title>Write-up</title></head><body><a href="/old/">Old</a><img src="/_astro/figure.js"></body></html>');
  await put('old/index.html', 'old');
  await put('_astro/figure.js', 'export {};');

  const result = await prunePublicOutput(root, { site, publicRoutes: ['/write-up/', '/listed/', '/missing/'] });

  assert.deepEqual(result.linkOnlyHtml, ['write-up/index.html']);
  assert.ok(result.retainedHtml.includes('write-up/index.html'));
  assert.ok(result.removedHtml.includes('old/index.html'));
  assert.ok(result.retainedAssets.includes('_astro/figure.js'));
  assert.match(await readFile(path.join(root, 'write-up/index.html'), 'utf8'), /^<html><head lang="en"><meta name="robots" content="noindex"><title>/);
  assert.doesNotMatch(await readFile(path.join(root, 'listed/index.html'), 'utf8'), /noindex/);
});

test('writes robots.txt that keeps linked noindexed pages from crawlers that ignore the meta tag, without naming link-only pages', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="/listed/">Listed</a><a href="/yc/">YC</a><a href="/demo/">Demo</a>');
  await put('listed/index.html', '<html><head></head><body>listed</body></html>');
  await put('yc/index.html', '<html><head><meta name="robots" content="noindex"></head><a href="/yc/deck/">Deck</a></html>');
  await put('yc/deck/index.html', '<html><head></head><body>deck</body></html>');
  await put('demo/index.html', '<html><head><meta name="ROBOTS" content="noindex,nofollow"></head></html>');
  await put('write-up/index.html', '<html><head></head><body>write-up</body></html>');

  const result = await prunePublicOutput(root, { site, publicRoutes: ['/write-up/'] });

  assert.deepEqual(result.disallowRoutes, ['/demo/', '/yc/']);
  assert.match(await readFile(path.join(root, 'write-up/index.html'), 'utf8'), /<meta name="robots" content="noindex">/);
  assert.equal(await readFile(path.join(root, 'robots.txt'), 'utf8'), [
    'User-agent: Googlebot', 'User-agent: Bingbot', 'Allow: /', '',
    'User-agent: *', 'Disallow: /demo/$', 'Disallow: /demo$', 'Disallow: /yc/$', 'Disallow: /yc$', '',
    'Sitemap: https://example.test/sitemap.xml', '',
  ].join('\n'));
});

test('writes a sitemap of indexable pages only', async () => {
  const { root, put } = await fixture();
  await put('index.html', '<a href="/listed/">Listed</a><a href="/hidden/">Hidden</a><a href="/elsewhere/">Elsewhere</a><a href="/alias/">Alias</a>');
  await put('listed/index.html', '<html><head><link rel="canonical" href="https://example.test/listed/"></head><a href="/listed/a&b/">Child</a></html>');
  await put('listed/a&b/index.html', '<html><head></head></html>');
  await put('hidden/index.html', '<html><head><meta name="robots" content="noindex"></head></html>');
  await put('elsewhere/index.html', '<html><head><link rel="canonical" href="https://sub.example.test/"></head></html>');
  await put('alias/index.html', '<html><head><meta http-equiv="refresh" content="0;url=/listed/"></head><body><a href="/listed/">Continue</a></body></html>');
  await put('404.html', '<html><head></head></html>');
  await put('orphan/index.html', '<html><head></head></html>');
  await put('write-up/index.html', '<html><head></head></html>');

  const result = await prunePublicOutput(root, { site, publicRoutes: ['/write-up/'] });

  assert.deepEqual(result.sitemapRoutes, ['/', '/listed/', '/listed/a&b/']);
  assert.equal(await readFile(path.join(root, 'sitemap.xml'), 'utf8'), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url><loc>https://example.test/</loc></url>',
    '  <url><loc>https://example.test/listed/</loc></url>',
    '  <url><loc>https://example.test/listed/a&amp;b/</loc></url>',
    '</urlset>', '',
  ].join('\n'));
});

test('link-only articles keep their embedded noindex demos without publishing other routes', async () => {
  const { root, put } = await fixture();
  await put('index.html', 'Home');
  await put('article/index.html', '<div data-interactive-demo="example"><iframe src="/preview/example"></iframe><iframe src="/preview/other"></iframe></div><iframe src="/preview/unused"></iframe>');
  const meta = '<meta name="robots" content="noindex,nofollow">';
  await put('preview/example/index.html', meta + '<script src="/_astro/example.js"></script><a href="/old">Old</a>');
  await put('_astro/example.js', 'export {};');
  await put('preview/other/index.html', 'Other');
  await put('preview/unused/index.html', meta);
  await put('old/index.html', 'Old');
  const result = await prunePublicOutput(root, { site, publicRoutes: ['/article/'] });
  assert.deepEqual(result.linkOnlyHtml, ['article/index.html', 'preview/example/index.html']);
  assert.ok(result.retainedAssets.includes('_astro/example.js'));
  for (const file of ['preview/other/index.html', 'preview/unused/index.html', 'old/index.html']) assert.ok(result.removedHtml.includes(file));
  for (const file of ['robots.txt', 'sitemap.xml']) assert.doesNotMatch(await readFile(path.join(root, file), 'utf8'), /preview|article/);
});
