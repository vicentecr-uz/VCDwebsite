type Section = Record<string, unknown> | null | undefined;

const DATE_LINE = /<span\b[^>]*\bclass="[^"]*\btext-subtle\b/;
const LEADING_EMPHASIS = /^\s*<span\b[^>]*\bclass="[^"]*\btext-emphasis\b/;
const LEADING_ASSETS = /^(?:\s*<(script|style)\b[^>]*>[\s\S]*?<\/\1>)*\s*/;
const FIRST_TEXT_BLOCK = /<(?:section|div)\b(?=[^>]*\bclass="project-block project-block--text\b)/;

export function hasWriteupTitleBlock(sections: readonly Section[]): boolean {
  const first = sections[0];
  if (first?.type === 'sectionTitle') return true;
  if (first?.type !== 'bodyText' || !Array.isArray(first.paragraphs)) return false;
  const opening = String(first.paragraphs[0] ?? '');
  return DATE_LINE.test(opening) || LEADING_EMPHASIS.test(opening);
}

export function markWriteupTitleBlock(html: string): string {
  return html.replace(FIRST_TEXT_BLOCK, (tag) => `${tag} data-site-title`);
}

export function splitLeadingAssets(html: string): [assets: string, content: string] {
  const { length } = LEADING_ASSETS.exec(html)![0];
  return [html.slice(0, length), html.slice(length)];
}
