import { createFileRoute, getRouteApi, isNotFound, isRedirect, notFound } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { docs, generated } from '@/lib/source';
import { source } from '@/lib/source.server';
import { PortalLayout } from '@/lib/layout';
import { fullAddress } from '@/lib/base-path';
import { getPageMarkdownUrl, slugsFromSplat } from '@/lib/shared';
import { portal } from '@/lib/portal';
import { absoluteUrl, canonicalLink } from '@/lib/seo';
import { useFumadocsLoader } from 'fumadocs-core/source/client';
import { usePathname } from 'fumadocs-core/framework';
import { DocsBody, DocsDescription, DocsPage, DocsTitle, ViewOptionsPopover } from 'fumadocs-ui/layouts/notebook/page';
import { InlineTOC, type InlineTocProps } from 'fumadocs-ui/components/inline-toc';
import { staticFunctionMiddleware } from '@tanstack/start-static-server-functions';
import { Suspense, use, useMemo, type ReactNode } from 'react';
import { getMDXComponents } from '@/components/mdx';
import { OpenAPIPage } from '@/components/api-page';
import { MarkdownCopyButton } from '@/components/markdown-copy-button';
import { slimOpenAPIPageProps } from '@/lib/openapi-slim';
import { ListedScripts } from '@/components/listed-scripts';
import { BuiltWithApimatic } from '@/components/built-with-apimatic';
import { PageFeedback } from '@/components/page-feedback';

const rootRoute = getRouteApi('__root__');

// Fumadocs places it after the previous and next page cards.
const pageFooter = { children: <BuiltWithApimatic /> };

/**
 * The collections a Markdown page is compiled into, by the loader source it came from. A
 * page's `path` is relative to its own collection's directory, so it is looked up there.
 */
const collections = { docs, generated };

export const Route = createFileRoute('/$')({
  component: Page,
  loader: async ({ params }) => {
    const slugs = slugsFromSplat(params._splat);
    const data = await loadPage(slugs);

    if (data.type === 'docs') {
      await collections[data.collection].getPage(data.path)?.preload();
    }
    return data;
  },
  head: ({ loaderData, params }) => {
    const title = loaderData && loaderData.type !== 'home' ? `${loaderData.title} | ${portal.name}` : portal.name;
    const description = loaderData?.description ?? portal.description;
    const pageUrl = `/${slugsFromSplat(params._splat).join('/')}`;
    const absolute = absoluteUrl(pageUrl);
    return {
      // Without the og:* pair, a documentation link pasted into Slack, Teams or LinkedIn
      // unfurls as a bare URL.
      meta: [
        { title },
        ...(description ? [{ name: 'description', content: description }] : []),
        { property: 'og:title', content: title },
        ...(description ? [{ property: 'og:description', content: description }] : []),
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: portal.name },
        ...(absolute ? [{ property: 'og:url', content: absolute }] : []),
        { name: 'twitter:card', content: 'summary' }
      ],
      links: canonicalLink(pageUrl)
    };
  }
});

const serverLoader = createServerFn({
  method: 'GET'
})
  .validator((slugs: string[]) => slugs)
  .middleware([staticFunctionMiddleware])
  .handler(async ({ data: slugs }) => {
    const page = source.getPage(slugs);

    if (!page) {
      // A project without content/index.md(x) still gets a landing page.
      if (slugs.length === 0) {
        return { type: 'home' as const, title: portal.name, description: portal.description };
      }
      throw notFound();
    }

    if (page.type === 'openapi') {
      return {
        type: 'openapi' as const,
        title: page.data.title,
        description: page.data.description ?? null,
        props: slimOpenAPIPageProps(page.data.getOpenAPIPageProps())
      };
    }

    return {
      type: 'docs' as const,
      collection: page.type,
      title: page.data.title,
      description: page.data.description ?? null,
      path: page.path,
      markdownUrl: getPageMarkdownUrl(page).url
    };
  });

// The condition `staticFunctionMiddleware` itself uses to answer from the prerendered cache
// instead of calling the handler.
const answeredFromStaticCache = process.env.NODE_ENV === 'production' && typeof document !== 'undefined';

/**
 * An unknown URL has no prerendered response, and the middleware fetches one without checking
 * the status, so `.json()` throws on whatever the host returns for a missing file and the
 * error boundary renders in place of the not-found page. Only the cache path is rewritten,
 * where a failed fetch can only mean the page does not exist; everywhere else -- the prerender
 * pass, `portal serve` -- a real failure still surfaces.
 */
async function loadPage(slugs: string[]) {
  try {
    return await serverLoader({ data: slugs });
  } catch (error) {
    if (!answeredFromStaticCache || isNotFound(error) || isRedirect(error)) throw error;
    // A missing page is the ordinary reason to land here, but a network failure or a host
    // answering with its own error page fails the same way, so the cause is named rather
    // than assumed.
    console.error('Falling back to the not-found page; loading this page failed with:', error);
    throw notFound();
  }
}

function Content({
  collection,
  path,
  markdownUrl
}: Readonly<{ collection: keyof typeof collections; path: string; markdownUrl: string }>) {
  const page = collections[collection].getPage(path);
  if (!page) throw new Error(`unknown page: ${path}`);

  const { toc } = use(page.load());
  const PageBody = page.body;
  // Given the page's headings, so an author's `<InlineTOC />` lists them rather than crashing the
  // page for want of `items`. Memoized, or each render would remount it and close it again.
  const components = useMemo(
    () => getMDXComponents({ InlineTOC: (props: Partial<InlineTocProps>) => <InlineTOC items={toc} {...props} /> }),
    [toc]
  );
  const pathname = usePathname();
  // Named, or the popover reads `window.location.href` and sends the reader's query and hash on.
  const pageUrl = fullAddress(pathname);

  return (
    <DocsPage toc={toc} full={page.full} footer={pageFooter}>
      <DocsTitle>{page.title}</DocsTitle>
      <DocsDescription>{page.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b -mt-4 pb-6">
        {/* Keyed so a new page starts at "Copy Markdown", not at the last page's result. */}
        <MarkdownCopyButton key={markdownUrl} markdownUrl={markdownUrl} />
        {/* Sends the reader to an external AI vendor, so a portal published under someone
            else's brand can turn it off. */}
        {portal.pageActions ? <ViewOptionsPopover markdownUrl={markdownUrl} pageUrl={pageUrl} /> : null}
      </div>
      <DocsBody>
        <PageBody components={components} />
      </DocsBody>
      <PageFeedback />
    </DocsPage>
  );
}

function Home({ title, description }: Readonly<{ title: string; description: string | null }>) {
  return (
    <DocsPage footer={pageFooter}>
      <DocsTitle>{title}</DocsTitle>
      {description ? <DocsDescription>{description}</DocsDescription> : null}
      <DocsBody>
        <p>Use the navigation to browse the API reference and guides.</p>
      </DocsBody>
      <PageFeedback />
    </DocsPage>
  );
}

function Page() {
  const page = useFumadocsLoader(Route.useLoaderData());
  const { pageTree } = useFumadocsLoader(rootRoute.useLoaderData());
  let content: ReactNode;

  if (page.type === 'home') {
    content = <Home title={page.title} description={page.description} />;
  } else if (page.type === 'openapi') {
    content = (
      <DocsPage full footer={pageFooter}>
        <DocsTitle>{page.title}</DocsTitle>
        <DocsBody>
          <OpenAPIPage {...page.props} />
        </DocsBody>
        <PageFeedback />
      </DocsPage>
    );
  } else {
    content = <Content collection={page.collection} path={page.path} markdownUrl={page.markdownUrl} />;
  }

  return (
    <PortalLayout tree={pageTree}>
      {/* One boundary for every page's content: React hydrates it last, and ListedScripts with it, never before it. */}
      <Suspense>
        {content}
        <ListedScripts />
      </Suspense>
    </PortalLayout>
  );
}
