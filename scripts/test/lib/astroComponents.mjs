import { plugin } from 'bun';
import { transform } from '@astrojs/compiler';

plugin({
  name: 'astro-components',
  setup(build) {
    build.onLoad({ filter: /\.astro$/ }, async ({ path }) => {
      const { code } = await transform(await Bun.file(path).text(), { filename: path, internalURL: 'astro/compiler-runtime', resultScopedSlot: true });
      return { contents: `const $$createMetadata = () => ({});\n${code.replace(/\s*createMetadata as \$\$createMetadata,?\n/, '\n').replace(/\$\$metadata/g, '$$$$metadataUnused')}`, loader: 'ts' };
    });
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
  },
});

const islands = { name: 'islands', check: () => true, renderToStaticMarkup: async () => ({ html: '' }) };

export async function renderAstro(url, options = {}) {
  const { experimental_AstroContainer: AstroContainer } = await import('astro/container');
  const { default: component } = await import(url.pathname);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: 'islands', renderer: islands });
  return container.renderToString(component, options);
}
