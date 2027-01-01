import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { fumadocsMdx } from 'fumadocs-mdx/vite';
import rehypeRaw from 'rehype-raw';
import { brokenPages } from './broken-pages.ts';
import { dependencyDirectories } from './dependency-directories.ts';
import { downloads } from './downloads.ts';
import { generatedPagesReload } from './generated-pages-reload.ts';
import { readBuildPaths, readPortalIdentity } from './portal-config.ts';
import { prerenderPages } from './prerender-pages.ts';
import { remarkIncludedImages } from './remark-included-images.ts';
import { remarkJsxImages } from './remark-jsx-images.ts';
import { remarkJsxStyles } from './remark-jsx-styles.ts';
import { sharedJsonMagic } from './shared-json-magic.ts';
import { specReload } from './spec-reload.ts';
import { MDX_NODE_TYPES } from './src/lib/mdx-node-types.ts';
import { rehypeKeepCodeMeta } from './src/lib/rehype-code-titles.ts';
import { rehypePageHtml } from './src/lib/rehype-page-html.ts';
import { rehypeWrittenHtml } from './src/lib/rehype-written-html.ts';
import { remarkImageReferences } from './src/lib/remark-image-references.ts';
import { remarkStaticOutputs } from './src/lib/remark-static-outputs.ts';
import { rehypeCodeOptions } from './src/lib/transformer-language.ts';
import { staticFunctionsBase } from './static-functions-base.ts';
import { staticImages } from './static-images.ts';

export default defineConfig(async ({ command, isPreview }) => {
  const [paths, identity] = await Promise.all([readBuildPaths(), readPortalIdentity()]);
  // `vite dev` prerenders nothing, and listing the pages bundles every spec: one that fails would stop it starting.
  const pages = command === 'serve' && !isPreview ? [] : await prerenderPages(paths, identity.siteUrl);
  const publicDir: string | false = paths.staticDir ?? false;
  const portalProjectDirectory = fileURLToPath(new URL('.', import.meta.url));

  return {
    // TanStack Start derives the router's basepath and every asset URL from it.
    base: paths.base,
    publicDir,
    plugins: [
      sharedJsonMagic(portalProjectDirectory),
      brokenPages(),
      generatedPagesReload(),
      downloads(paths.downloadsDir),
      staticFunctionsBase(),
      staticImages(paths.staticDir),
      // `/images/logo.png` is read from the static directory, and a remote image is never fetched for its size.
      fumadocsMdx({
        globalOptions: {
          mdxOptions: {
            remarkImageOptions: { publicDir: publicDir || undefined, external: false },
            // A function, so they run ahead of the preset's own plugins, `remarkImage` among them.
            remarkPlugins: (plugins) => [
              remarkStaticOutputs,
              remarkImageReferences,
              remarkIncludedImages,
              [remarkJsxImages, { publicDir }],
              remarkJsxStyles,
              ...plugins
            ],
            // Shows the HTML of a Markdown page, which MDX drops. Ahead of the preset's own: `rehypeCode` reads
            // the meta the first keeps through `rehype-raw`, where a fence's title is.
            rehypePlugins: (plugins) => [
              rehypeKeepCodeMeta,
              rehypeWrittenHtml,
              [rehypeRaw, { passThrough: MDX_NODE_TYPES }],
              [rehypePageHtml, { base: paths.base }],
              ...plugins
            ],
            rehypeCodeOptions
          }
        }
      }),
      specReload(paths.specDir),
      tailwindcss(),
      tanstackStart({
        // Without a mask path the shell is rendered at "/" and no index.html is written;
        // without an explicit page list only the shell is prerendered.
        spa: { enabled: true, maskPath: '/spa-shell', prerender: { enabled: true } },
        pages,
        // The page list above is complete, and crawling would also follow root-relative links
        // in the rendered pages -- a description linking to "/docs/connect" on the author's
        // own site would fail the whole build with a 404.
        prerender: { crawlLinks: false },
        // Modules named *.server.* read the specification off disk; a client import ships
        // that code to the browser, where it throws before React can hydrate and leaves every
        // page inert. Fail the build rather than mocking the import.
        importProtection: {
          behavior: 'error',
          // Added to the plugin's own rule for *.server.* files, so the library entry points
          // that read files are refused by name wherever they are imported from.
          client: { specifiers: ['fumadocs-openapi/server', 'fumadocs-core/search/server'] }
        }
      }),
      react()
    ],
    // Only the fumadocs-mdx macro's output imports it, so Vite would find it on the first visit and reload the page.
    optimizeDeps: {
      include: ['fumadocs-mdx/runtime/macro'],
      // `portal serve` pre-bundles the dependencies with these plugins alone, not the ones above.
      rolldownOptions: { plugins: [sharedJsonMagic(portalProjectDirectory)] }
    },
    // The prerender pass fetches every page from a preview server on `localhost`. Where that
    // listens on `::1` alone, a connect that stalls under load falls back to 127.0.0.1 and is
    // refused, failing the build; binding IPv4 leaves the fetch a single address to reach.
    preview: { host: '127.0.0.1' },
    server: {
      fs: {
        allow: [
          searchForWorkspaceRoot(portalProjectDirectory),
          ...dependencyDirectories(portalProjectDirectory),
          ...(paths.staticDir === null ? [] : [paths.staticDir])
        ]
      }
    },
    resolve: {
      tsconfigPaths: true,
      alias: [
        { find: 'tslib', replacement: 'tslib/tslib.es6.js' },
        // Anchored, so `shiki/core` and the per-language modules the replacement itself
        // imports still resolve to the real package. See `src/lib/shiki-bundle.ts`.
        { find: /^shiki$/, replacement: fileURLToPath(new URL('./src/lib/shiki-bundle.ts', import.meta.url)) }
      ]
    }
  };
});
