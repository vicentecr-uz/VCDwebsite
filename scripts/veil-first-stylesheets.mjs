import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';

const find = (node, test, found = []) => {
  if (test(node)) found.push(node);
  for (const child of node.childNodes ?? []) find(child, test, found);
  return found;
};

const attr = (node, name) => node.attrs?.find((entry) => entry.name === name)?.value;

export function moveStylesheetsAfterVeil(html) {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const head = find(document, (node) => node.tagName === 'head')[0];
  const overlay = find(document, (node) => node.tagName === 'div' && attr(node, 'id') === 'transition-overlay')[0];
  if (!head || !overlay?.sourceCodeLocation?.endTag) return html;
  const links = find(head, (node) => node.tagName === 'link' && attr(node, 'rel') === 'stylesheet');
  if (!links.length) return html;
  const insertAt = overlay.sourceCodeLocation.endTag.endOffset;
  let result = '';
  let cursor = 0;
  for (const { sourceCodeLocation: { startOffset, endOffset } } of links) {
    result += html.slice(cursor, startOffset);
    cursor = endOffset;
  }
  const moved = links.map(({ sourceCodeLocation: { startOffset, endOffset } }) => html.slice(startOffset, endOffset)).join('');
  return result + html.slice(cursor, insertAt) + moved + html.slice(insertAt);
}

export const veilFirstStylesheets = () => ({
  name: 'veil-first-stylesheets',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const root = fileURLToPath(dir);
      for (const entry of await readdir(root, { recursive: true })) {
        if (!entry.endsWith('.html')) continue;
        const file = path.join(root, entry);
        const html = await readFile(file, 'utf8');
        const next = moveStylesheetsAfterVeil(html);
        if (next !== html) await writeFile(file, next);
      }
    },
  },
});
