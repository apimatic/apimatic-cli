import { createRootRoute, HeadContent, Outlet, Scripts, useMatch, useRouter } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { useEffect } from 'react';
import { staticFunctionMiddleware } from '@tanstack/start-static-server-functions';
import { source } from '@/lib/source.server';
import appCss from '@/styles/app.css?url';
import { RootProvider } from 'fumadocs-ui/provider/tanstack';
import written from '../../portal.frame.json';
import SearchDialog from '@/components/search';
import { ShadowHtml } from '@/components/shadow-html';
import { withBasePath } from '@/lib/base-path';
import { portal } from '@/lib/portal';
import { analytics } from '@/lib/portal-analytics';
import type { Frame } from '@/lib/portal-types';

// The CLI writes `portal.frame.json` when it prepares the build, as it does `portal.identity.json`.
const frame = written as Frame;

// The sidebar tree is the same on every page. Loaded here, once, it is written to a single
// cache file instead of being repeated in every page's own loader payload.
const loadPageTree = createServerFn({ method: 'GET' })
  .middleware([staticFunctionMiddleware])
  .handler(async () => ({ pageTree: await source.serializePageTree(source.getPageTree()) }));

// Without one the browser tab shows the blank-document icon on every page.
const iconLinks = portal.favicon
  ? [
      {
        rel: 'icon',
        href: withBasePath(portal.favicon.url),
        ...(portal.favicon.type ? { type: portal.favicon.type } : {})
      }
    ]
  : [];

// A portal fixed to one mode keeps to it whatever the visitor's system prefers, and offers no
// way out: the layout hides the switch, and the `D` hotkey is turned off here.
const theme =
  portal.colorMode === 'both'
    ? undefined
    : { forcedTheme: portal.colorMode, defaultTheme: portal.colorMode, enableSystem: false, hotKey: false as const };

export const Route = createRootRoute({
  loader: () => loadPageTree(),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: portal.name },
      ...(portal.description ? [{ name: 'description', content: portal.description }] : []),
      ...(portal.seo.googleSiteVerification
        ? [{ name: 'google-site-verification', content: portal.seo.googleSiteVerification }]
        : [])
    ],
    links: [{ rel: 'stylesheet', href: appCss }, ...iconLinks]
  }),
  component: RootComponent
});

function RootComponent() {
  const router = useRouter();
  // The page a sign-in returns to only sends the reader back where they were, so it carries neither part.
  const framed = useMatch({ from: '/oauth/callback', shouldThrow: false }) === undefined;
  useEffect(() => {
    // A prerendered page mounts idle with no `onRendered` to come; `portal serve` mounts pending, and one follows.
    if (router.state.status === 'idle') analytics.reportPageView();
    return router.subscribe('onRendered', () => analytics.reportPageView());
  }, [router]);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="flex flex-col min-h-screen">
        <RootProvider search={{ SearchDialog }} theme={theme}>
          {/* Fumadocs' own skip link cannot be seen when it has focus, and with a header it comes after it. */}
          {framed ? (
            <a
              href="#nd-page"
              className="fixed -top-24 left-2 z-60 rounded-md border bg-fd-background px-3 py-2 text-sm font-medium text-fd-foreground shadow-lg outline-none focus:top-2 focus-visible:ring-2 focus-visible:ring-fd-ring"
            >
              Skip to content
            </a>
          ) : null}
          {framed && frame.header !== null ? <ShadowHtml id="portal-header" html={frame.header} /> : null}
          <Outlet />
          {framed && frame.footer !== null ? <ShadowHtml id="portal-footer" html={frame.footer} /> : null}
        </RootProvider>
        <Scripts />
      </body>
    </html>
  );
}
