import fs from 'node:fs';
import { createRequire } from 'node:module';
import { expect } from 'chai';

/** An installed module's code, as the portal's build bundles it. */
const installed = (specifier: string) => fs.readFileSync(createRequire(import.meta.url).resolve(specifier), 'utf8');

// `search.tsx` hands the dialog served URLs, right only while it navigates by href and the router strips
// the base once: a failure here is an upgrade that changed one of them, which only a browser would show.
describe('search navigation under a base', () => {
  it("has Fumadocs' search dialog navigate to a result by its URL", () => {
    expect(installed('fumadocs-ui/components/dialog/search')).to.contain('router.push(item.url)');
  });

  it("has Fumadocs' TanStack adapter push by href", () => {
    expect(installed('fumadocs-core/framework/tanstack')).to.contain('router.navigate({ href: url })');
  });

  it('has the router strip the base from an href once, from a page starting like the base too', async () => {
    // Its ES module build: the CommonJS one warns of a circular require when loaded.
    const { createMemoryHistory, createRootRoute, createRoute, createRouter } = await import('@tanstack/react-router');
    const root = createRootRoute();
    const router = createRouter({
      routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: '$' })]),
      basepath: '/api',
      history: createMemoryHistory({ initialEntries: ['/api/'] })
    });
    // Under Node, navigate does nothing; in a browser it passes its href to buildLocation, whose type leaves href out.
    const options = { href: '/api/api/calc/Calculate' } as Parameters<typeof router.buildLocation>[0];
    const location = router.buildLocation(options);
    // The browser then pushes the public href and reads it back, which strips the base a second time.
    router.history.push(location.publicHref);

    expect(location.pathname).to.equal('/api/calc/Calculate');
    expect(location.publicHref).to.equal('/api/api/calc/Calculate');
    expect(router.parseLocation(router.history.location).pathname).to.equal('/api/calc/Calculate');
  });
});
