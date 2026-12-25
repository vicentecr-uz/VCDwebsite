import { z } from 'astro/zod';
import { craftDemo } from './craftDemos';
import { isHomeStageRatio } from './homeStageRatio.mjs';
import { COLUMN_CHILD_TYPES, isContainerId, MAX_COLUMNS, repeatedBlockId } from './blockTree.mjs';
import { projectListError } from './projectLists.mjs';
import { RAIL_SECTION_TYPES } from './projectRail.mjs';
import { standalonePages } from './standalonePages.mjs';

export const CONTENT_SCHEMA_VERSION = 1;
const text = z.string();
const number = z.number();
const object = z.object({}).passthrough();
const strings = z.array(text);
const responsive = <T extends z.ZodType>(value: T) => z.union([value, z.record(text, value)]);
const version = z.literal(CONTENT_SCHEMA_VERSION).optional();
const image = object.extend({ src: text, alt: text.optional(), srcWidth: number.optional(), srcHeight: number.optional() });
const images = z.array(image);
const carousel = object.extend({ type: z.literal('imageCarousel'), items: images });
const gridItems = z.array(z.union([image, carousel]));
const sectionBase = object.extend({
  type: text,
  id: text.optional(),
  sectionId: text.optional(),
  spacing: responsive(text).optional(),
  srcWidth: number.optional(),
  srcHeight: number.optional(),
  maxVh: number.optional(),
  maxHeightVh: number.optional(),
  constrained: responsive(z.union([number, z.boolean(), z.literal('text')])).optional(),
  variants: object.optional(),
  captions: responsive(text).optional(),
  showTitle: responsive(z.boolean()).optional(),
  intro: z.boolean().optional(),
  balance: z.boolean().optional(),
  mobileInset: z.boolean().optional(),
  outline: z.boolean().optional(),
  rounded: z.boolean().optional(),
  scrollPinned: z.boolean().optional(),
  matchHeight: z.boolean().optional(),
});
const imageFields = { src: text, alt: text.optional() };
const shared = {
  heroImage: imageFields,
  image: imageFields,
  imageGrid: { items: gridItems, columns: responsive(number).optional(), gap: z.record(text, z.enum(['half', 'full'])).optional() },
  bodyText: { paragraphs: strings },
  sectionTitle: { title: text, level: number.optional() },
  video: { src: text, title: text.optional() },
};
const modern: Record<string, z.ZodRawShape> = {
  ...shared,
  sidenotes: { items: z.array(object.extend({ paragraph: text, continuation: text.optional(), note: text })) },
  imageCarousel: { items: images, visible: strings.optional() },
  interactiveDemo: { demo: text.refine((id) => Boolean(craftDemo(id)), 'unsupported craft demo'), sample: object.optional() },
  signup: { label: text.optional(), placeholder: text.optional() },
  award: { src: text.optional(), href: text.optional(), alt: text.optional() },
  divider: {},
  quote: { paragraphs: strings },
  projectDetails: { rows: z.array(object.extend({ label: text, value: text })) },
  pressQuoteTicker: { items: z.array(object.extend({ quote: text, logoSrc: text, logoAlt: text, href: text })) },
  redditCommentCarousel: { items: z.array(object.extend({ author: text, paragraphs: strings, score: z.union([number, text]) })) },
  placeholder: { label: text.optional() },
  projectGrid: { variant: z.enum(['home', 'play']).optional() },
  productHero: { title: text, tagline: text, links: z.array(object.extend({ label: text, href: text })) },
  benefitCards: {
    items: z.array(object.extend({
      title: text,
      description: text,
      icon: z.enum(['text-cursor', 'sliders-horizontal', 'blocks', 'arrow-right-left']).optional(),
    })),
  },
  codeBlock: { options: z.array(object.extend({ label: text.optional(), lang: text, code: text })).min(1), maxLines: number.optional() },
  sabiExample: { example: z.enum(['compare', 'affixes', 'direction', 'fade']) },
  homeBio: { summary: strings, paragraphs: strings },
  projectList: {
    title: text,
    grid: z.enum(['home', 'play']),
    projects: strings.refine((slugs) => !projectListError(slugs), 'A project can appear in a list only once.').optional(),
    display: z.enum(['carousel', 'list']).optional(),
  },
  columns: { columns: z.array(object.extend({ id: text.refine(isContainerId, 'Use letters, digits, hyphens or underscores.'), blocks: z.array(sectionBase) })).min(1).max(MAX_COLUMNS) },
};
const legacy: Record<string, z.ZodRawShape> = {
  ...shared,
  tagline: { text: text.optional(), prefix: text.optional(), linkLabel: text.optional(), linkHref: text.optional() },
  prose: { paragraphs: strings, heading: text.optional() },
  mediaGrid: { items: z.array(image.extend({ style: z.enum(['caption', 'detail', 'cell']) })) },
  constrainedCaptionImage: { ...imageFields, caption: text.optional() },
  systemGrid: { items: images },
  researchGrid: { columns: z.array(images) },
  tripleGrid: { items: images },
  detailGrid: { items: images },
  referenceGrid: { items: images },
  processGrid: { items: images },
  moodboard: { items: images },
  captionedImage: { ...imageFields, caption: text.optional() },
  hoverSwap: { baseSrc: text, baseAlt: text.optional(), topSrc: text, topAlt: text.optional() },
  contextGrid: { items: images },
  layoutSplit: { leftSrc: text, leftAlt: text.optional(), items: images },
  sketchModels: { setupSrc: text, setupAlt: text.optional(), items: images },
  finalHero: imageFields,
};
const rail: Record<string, z.ZodRawShape> = Object.fromEntries(RAIL_SECTION_TYPES.map((type) => [type, {}]));
const sectionSchemas = Object.fromEntries<Record<string, z.ZodType>>(Object.entries({ modern, legacy, rail }).map(([stack, types]) => [
  stack, Object.fromEntries(Object.entries(types).map(([type, fields]) => [type, sectionBase.extend(fields)])),
])) as Record<'modern' | 'legacy' | 'rail', Record<string, z.ZodType>>;
const stylesExamples = object.extend({
  hero: text,
  detail: text,
  referenceProject: object.extend({ title: text, href: text }),
  pressQuotes: z.array(object.extend({ quote: text, logoSrc: text, logoAlt: text, href: text, name: text.optional() })),
  redditComments: z.array(object.extend({ author: text, paragraphs: strings, score: z.union([number, text]), avatarSrc: text.optional(), href: text.optional(), theme: z.enum(['light', 'dark']).optional() })),
  projectCards: z.array(object.extend({ title: text, subtitle: text.optional(), image: text, hoverImage: text.optional(), bg: text, dark: z.boolean(), href: text })),
  awardHref: text,
  projectDetails: z.array(object.extend({ label: text, value: text })),
  video: object.extend({ src: text, alt: text }),
  aboutBody: text,
});
export type StylesExamples = z.infer<typeof stylesExamples>;

const stageRatio = text.refine(isHomeStageRatio, 'Use a supported stage ratio.');
const stageRatios = object.extend({ desktop: stageRatio.optional(), tablet: stageRatio.optional(), mobile: stageRatio.optional() });
const document = object.extend({
  schemaVersion: version,
  title: text.optional(),
  description: text.optional(),
  sections: z.array(sectionBase),
  examples: stylesExamples.optional(),
  outline: z.array(object).optional(),
  introHeight: number.optional(),
  trailingSpacing: responsive(text).optional(),
  stageRatio: stageRatios.optional(),
});
const stage = object.extend({
  mode: z.enum(['image', 'video', 'sequence']),
  video: text.optional(),
  delay: number.min(0.5).max(4.5).optional(),
});
const listing = object.extend({ image: text, bg: text, dark: z.boolean(), outline: z.boolean().optional(), rounded: z.boolean().optional(), stage: stage.optional(), stageRatio: stageRatios.optional() });
const projectSchema = document.extend({
  title: text,
  slug: text.optional(),
  stack: z.enum(['modern', 'legacy']).optional(),
  layout: z.enum(['case-study', 'writeup', 'standalone']).optional(),
  page: z.enum(standalonePages.map(({ key }) => key) as [string, ...string[]]).optional(),
  status: z.enum(['published', 'draft', 'teaser']).optional(),
  listings: z.record(text, listing).optional(),
  rail: z.array(sectionBase).optional(),
  railTrailingSpacing: responsive(text).optional(),
});
const headerSchema = object.extend({
  schemaVersion: version,
  siteTitle: text,
  logoPath: text,
  menuLinks: z.array(object.extend({ label: text, href: text })),
});

function validate<T>(schema: z.ZodType<T>, input: unknown, file: string, prefix = ''): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.reduce<string>((path, key) => typeof key === 'number'
      ? `${path}[${key}]` : `${path}${path ? '.' : ''}${String(key)}`, prefix);
    throw new Error(`${file}: ${field || '$'}: ${issue.message}`);
  }
  return result.data;
}

function validateSections(sections: Array<z.infer<typeof sectionBase>>, stack: 'modern' | 'legacy' | 'rail', file: string, label = 'sections'): void {
  sections.forEach((section, index) => {
    const schema = Object.hasOwn(sectionSchemas[stack], section.type) ? sectionSchemas[stack][section.type] : undefined;
    if (!schema) throw new Error(`${file}: ${label}[${index}].type: unsupported ${stack} section type "${section.type}"`);
    validate(schema, section, file, `${label}[${index}]`);
    if (stack !== 'modern' || section.type !== 'columns') return;
    (section.columns as Array<{ blocks: Array<z.infer<typeof sectionBase>> }>).forEach((column, columnIndex) => {
      const columnLabel = `${label}[${index}].columns[${columnIndex}].blocks`;
      column.blocks.forEach((block, blockIndex) => {
        if (!COLUMN_CHILD_TYPES.includes(block.type)) throw new Error(`${file}: ${columnLabel}[${blockIndex}].type: "${block.type}" cannot go in a column`);
      });
      validateSections(column.blocks, stack, file, columnLabel);
    });
  });
}

function validateBlockIds(sections: Array<z.infer<typeof sectionBase>>, file: string) {
  if (!sections.some((section) => section.type === 'columns')) return;
  const repeated = repeatedBlockId(sections);
  if (repeated) throw new Error(`${file}: sections: the id "${repeated}" is used more than once`);
}

export function validateProjectDocument(input: unknown, file = 'project document') {
  const project = validate(projectSchema, input, file);
  validateSections(project.sections, project.stack ?? 'modern', file);
  validateBlockIds(project.sections, file);
  if (project.rail) validateSections(project.rail, 'rail', file, 'rail');
  return project;
}

export function validatePageDocument(input: unknown, file = 'page document') {
  const page = validate(document, input, file);
  validateSections(page.sections, 'modern', file);
  validateBlockIds(page.sections, file);
  return page;
}

export function validateHeaderSettings(input: unknown, file = 'header settings') {
  return validate(headerSchema, input, file);
}

export function validateContentVersion(input: unknown, file = 'content schema') {
  // known limit: issue #275
  if (input === undefined) return { schemaVersion: CONTENT_SCHEMA_VERSION };
  return validate(object.extend({ schemaVersion: z.literal(CONTENT_SCHEMA_VERSION) }), input, file);
}
