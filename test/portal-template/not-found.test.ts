import { expect } from 'chai';
import { parseFragment } from 'parse5';
import { renderedUnder, type StandIn } from '../helpers/template-render';
import { apimaticLinks, attribute, childElements, elementsIn } from '../helpers/html-tree';

// The 404 page is a copy of the SPA shell, which prerenders nothing of it, so a build can't show where its badge is.
const fixture = `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FrameworkProvider } from 'fumadocs-core/framework';
import { NotFound } from '/portal-template/src/components/not-found.tsx';

export function render() {
  return renderToStaticMarkup(
    createElement(
      FrameworkProvider,
      { usePathname: () => '/no-such-page', useRouter: () => ({}), useParams: () => ({}) },
      createElement(NotFound)
    )
  );
}
`;

/** The one router hook the page reads, for a page rendered without a router. */
const noRouter: StandIn = {
  replaces: (id, importer) => id === '@tanstack/react-router' && !!importer?.endsWith('/components/not-found.tsx'),
  source: 'export const useRouterState = () => null;'
};

/** The generated file `portal.ts` imports, with what the page's layout reads. */
const identity = (whiteLabel: boolean): StandIn => ({
  replaces: (id) => id.endsWith('/portal.identity.json'),
  source: `export default ${JSON.stringify({
    name: 'Calc',
    logo: null,
    links: [],
    colorMode: 'both',
    showLogoAndName: true,
    whiteLabel,
    analytics: {
      googleTagManager: null,
      googleAnalytics: null,
      googleConsentMode: null,
      keepQueryParams: [],
      events: 'off'
    },
    scripts: []
  })};`
});

/** The elements that follow the page's content, `#nd-page`, in the layout. */
function afterContent(markup: string) {
  const content = elementsIn(parseFragment(markup)).find((element) => attribute(element, 'id') === 'nd-page');
  expect(content, markup).to.not.be.undefined;
  const siblings = childElements(content!.parentNode!);
  return siblings.slice(siblings.indexOf(content!) + 1);
}

describe('the not-found page', function () {
  this.timeout(60 * 1000);

  describe('in a portal that shows "Built with APIMatic"', () => {
    const render = renderedUnder<[]>('/', fixture, {
      standIns: [noRouter, identity(false)],
      bundled: ['fumadocs-ui', '@tanstack/react-router']
    });

    it('ends its content with the badge, with the space a docs page leaves below it', () => {
      const [badge] = afterContent(render());

      expect(badge).to.not.be.undefined;
      expect(apimaticLinks(badge)).to.have.length(1);
      expect(attribute(badge, 'class')?.split(' ')).to.include('mb-6');
    });
  });

  describe('in a white-labelled portal', () => {
    const render = renderedUnder<[]>('/', fixture, {
      standIns: [noRouter, identity(true)],
      bundled: ['fumadocs-ui', '@tanstack/react-router']
    });

    it('ends with its content: no badge, and no space for one', () => {
      expect(afterContent(render())).to.deep.equal([]);
    });
  });
});
