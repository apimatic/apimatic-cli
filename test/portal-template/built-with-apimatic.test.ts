import { expect } from 'chai';
import { renderedUnder, type StandIn } from '../helpers/template-render';

const fixture = `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BuiltWithApimatic } from '/portal-template/src/components/built-with-apimatic.tsx';

export function render() {
  return renderToStaticMarkup(createElement(BuiltWithApimatic));
}
`;

/** The words before the link, where the link goes, whether it draws the logo, and what a screen reader calls it. */
interface Shown {
  before: string;
  href: string | null;
  target: string | null;
  rel: string | null;
  hiddenLogo: boolean;
  name: string;
}

function shown(markup: string): Shown {
  const badge = /^<div[^>]*>([^<]*)<a ([^>]*)>(.*)<\/a><\/div>$/s.exec(markup);
  expect(badge, markup).to.not.be.null;
  const [, before, attributes, content] = badge!;
  const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1] ?? null;
  return {
    before: before.trim(),
    href: attribute('href'),
    target: attribute('target'),
    rel: attribute('rel'),
    hiddenLogo: /<svg viewBox="0 0 350 55"[^>]* aria-hidden="true"><path d="[^"]+"><\/path><\/svg>/.test(content),
    name: content
      .replace(/<svg[^>]* aria-hidden="true">.*?<\/svg>/gs, '')
      .replace(/<[^>]+>/g, '')
      .trim()
  };
}

/** The generated file `portal.ts` imports, with the one field the badge reads. */
const identity = (whiteLabel: boolean): StandIn => ({
  replaces: (id) => id.endsWith('/portal.identity.json'),
  source: `export default ${JSON.stringify({ whiteLabel })};`
});

describe('the "Built with APIMatic" badge', function () {
  this.timeout(60 * 1000);

  describe('in a portal that shows it', () => {
    const render = renderedUnder<[]>('/', fixture, { standIns: [identity(false)] });

    // Without noreferrer, so apimatic.io can tell which portal sent the visitor.
    it("links the APIMatic logo after the words, to APIMatic's home page in a new tab, and says so to a screen reader", () => {
      expect(shown(render())).to.deep.equal({
        before: 'Built with',
        href: 'https://www.apimatic.io/',
        target: '_blank',
        rel: 'noopener',
        hiddenLogo: true,
        name: 'APIMatic (opens in a new tab)'
      });
    });
  });

  describe('in a white-labelled portal', () => {
    const render = renderedUnder<[]>('/', fixture, { standIns: [identity(true)] });

    it('renders nothing', () => {
      expect(render()).to.equal('');
    });
  });
});
