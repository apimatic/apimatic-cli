import { expect } from 'chai';
import { parseFragment } from 'parse5';
import { renderedUnder, type StandIn } from '../helpers/template-render';
import { attribute, elementsIn } from '../helpers/html-tree';

const fixture = `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FrameworkProvider } from 'fumadocs-core/framework';
import { PageFeedback } from '/portal-template/src/components/page-feedback.tsx';

export function render() {
  return renderToStaticMarkup(
    createElement(
      FrameworkProvider,
      { usePathname: () => '/guides/quickstart', useRouter: () => ({}), useParams: () => ({}) },
      createElement(PageFeedback)
    )
  );
}
`;

/** The generated file `portal.ts` imports, with what the question and the reporting behind it read. */
const identity = (feedback: { question: string } | null): StandIn => ({
  replaces: (id) => id.endsWith('/portal.identity.json'),
  source: `export default ${JSON.stringify({
    feedback,
    analytics: {
      googleTagManager: null,
      googleAnalytics: null,
      googleConsentMode: null,
      keepQueryParams: [],
      events: 'on'
    },
    scripts: []
  })};`
});

describe('the question a page ends with', function () {
  this.timeout(60 * 1000);

  describe('in a portal that asks for feedback', () => {
    const render = renderedUnder<[]>('/', fixture, {
      standIns: [identity({ question: 'Did this page help?' })],
      bundled: ['fumadocs-ui']
    });

    it("asks the portal's question above a Yes and a No, neither chosen, with no thanks yet", () => {
      const markup = render();
      const buttons = elementsIn(parseFragment(markup)).filter((element) => element.tagName === 'button');

      expect(markup).to.include('Did this page help?');
      expect(buttons.map((button) => attribute(button, 'aria-pressed'))).to.deep.equal(['false', 'false']);
      expect(buttons.map((button) => attribute(button, 'disabled'))).to.deep.equal([null, null]);
      expect(markup).to.include('>Yes</button>').and.include('>No</button>');
      expect(markup).to.not.include('Thank you for your feedback!');
    });
  });

  describe('in a portal that asks for none', () => {
    const render = renderedUnder<[]>('/', fixture, { standIns: [identity(null)], bundled: ['fumadocs-ui'] });

    it('renders nothing', () => {
      expect(render()).to.equal('');
    });
  });
});
