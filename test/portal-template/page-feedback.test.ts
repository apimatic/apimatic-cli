import { expect } from 'chai';
import { parseFragment } from 'parse5';
import { renderedUnder, type StandIn } from '../helpers/template-render';
import { attribute, elementsIn } from '../helpers/html-tree';
import {
  type Answer,
  detailsOf,
  hasDetails,
  rated,
  REASONS,
  savedRating,
  saveRating,
  withReason
} from '../../portal-template/src/lib/page-feedback';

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
const identity = (feedback: { question: string; maxLength: number } | null): StandIn => ({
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

describe('the reasons a reader is offered', () => {
  // A report counts answers by these IDs. They are plain text here, apart from the module, so a rename or a new
  // reason is a change made in this list on purpose.
  it('are exactly these, under these IDs and headings', () => {
    const offered = Object.entries(REASONS).map(([rating, { heading, reasons }]) => [
      rating,
      heading,
      reasons.map(({ id, text }) => [id, text])
    ]);

    expect(offered).to.deep.equal([
      [
        'yes',
        'What did you like?',
        [
          ['worked', 'It worked as described'],
          ['clear', 'Clear and easy to follow'],
          ['code_samples', 'The code samples helped'],
          ['found_quickly', 'Found what I needed quickly'],
          ['other', 'Something else']
        ]
      ],
      [
        'no',
        'What could be improved?',
        [
          ['incorrect', 'Something is wrong or out of date'],
          ['missing', 'Information is missing'],
          ['unclear', 'Hard to follow'],
          ['code_failed', "A code sample didn't work"],
          ['other', 'Something else']
        ]
      ]
    ]);
  });
});

describe("a reader's answer before Submit", () => {
  const at = new Date('2026-12-21T09:00:00.000Z');
  const typed = (answer: Answer, comment: string): Answer => ({ ...answer, comment });

  it('starts at the first click with no reason and no comment box, and nothing for Submit to send', () => {
    const answer = rated(null, 'yes');

    expect(answer).to.deep.equal({ rating: 'yes', reason: null, comment: null });
    expect(hasDetails(answer)).to.be.false;
  });

  it('opens the comment box with the first reason, and keeps what is typed when another is picked', () => {
    const picked = withReason(rated(null, 'yes'), 'clear');

    expect(picked).to.deep.equal({ rating: 'yes', reason: 'clear', comment: '' });
    expect(withReason(typed(picked, 'Thanks'), 'worked')).to.deep.equal({
      rating: 'yes',
      reason: 'worked',
      comment: 'Thanks'
    });
  });

  // The other answer has other reasons, so the one picked no longer applies.
  it('drops the reason and keeps the comment when the reader changes the answer', () => {
    const before = typed(withReason(rated(null, 'yes'), 'clear'), 'Not what I expected');

    expect(rated(before, 'no')).to.deep.equal({ rating: 'no', reason: null, comment: 'Not what I expected' });
  });

  it('stays as it is for a second click on the same answer', () => {
    const before = typed(withReason(rated(null, 'no'), 'unclear'), 'Where is the token?');

    expect(rated(before, 'no')).to.equal(before);
  });

  it('has something to send with a reason, or with a comment that is more than spaces', () => {
    const bare = rated(withReason(rated(null, 'yes'), 'clear'), 'no');

    expect(hasDetails(withReason(rated(null, 'yes'), 'clear'))).to.be.true;
    expect(hasDetails(bare)).to.be.false;
    expect(hasDetails(typed(bare, '   '))).to.be.false;
    expect(hasDetails(typed(bare, ' Too long. '))).to.be.true;
  });

  it('is reported with the final rating, the reason by its ID and the comment trimmed', () => {
    const answer = typed(withReason(rated(null, 'no'), 'code_failed'), '  The Python sample throws.  ');

    expect(detailsOf(answer, at)).to.deep.equal({
      rating: 'no',
      reason: 'code_failed',
      comment: 'The Python sample throws.',
      submitted_at: '2026-12-21T09:00:00.000Z'
    });
  });

  it('is reported with an empty reason after a change of answer, and an empty comment where none was typed', () => {
    const changed = rated(typed(withReason(rated(null, 'yes'), 'clear'), 'Outdated'), 'no');

    expect(detailsOf(changed, at)).to.deep.equal({
      rating: 'no',
      reason: '',
      comment: 'Outdated',
      submitted_at: '2026-12-21T09:00:00.000Z'
    });
    expect(detailsOf(withReason(rated(null, 'yes'), 'worked'), at).comment).to.equal('');
  });
});

describe("a page's rating in the browser tab", () => {
  const SESSION = 'sessionStorage';
  let before: PropertyDescriptor | undefined;
  let kept: Map<string, string>;

  /** What the tab answers a script that asks for its storage. */
  const tabGives = (get: () => unknown) => Object.defineProperty(globalThis, SESSION, { get, configurable: true });

  beforeEach(() => {
    before = Object.getOwnPropertyDescriptor(globalThis, SESSION);
    kept = new Map();
    const storage = {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value)
    };
    tabGives(() => storage);
  });

  afterEach(() => {
    if (before === undefined) delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    else Object.defineProperty(globalThis, SESSION, before);
  });

  it('is none on a page the tab has not rated', () => {
    expect(savedRating('/guides/quickstart')).to.be.null;
  });

  it('is read back on the page it was saved for, and on no other', () => {
    saveRating('/guides/quickstart', 'yes');

    expect(savedRating('/guides/quickstart')).to.equal('yes');
    expect(savedRating('/guides/quickstart/advanced')).to.be.null;
    expect(savedRating('/guides')).to.be.null;
  });

  it('is the last one saved, after a change of answer', () => {
    saveRating('/guides/quickstart', 'yes');
    saveRating('/guides/quickstart', 'no');

    expect(savedRating('/guides/quickstart')).to.equal('no');
  });

  // A static host serves `/guides/quickstart/` where the portal's own links say `/guides/quickstart`.
  it('is the same with a slash at the end of the address, the home page included', () => {
    saveRating('/guides/quickstart', 'no');
    saveRating('/', 'yes');

    expect(savedRating('/guides/quickstart/')).to.equal('no');
    expect(savedRating('/')).to.equal('yes');
    expect(savedRating('/docs/')).to.be.null;
  });

  it('is all the tab keeps: one entry a page, under a name of the portal, holding yes or no', () => {
    saveRating('/guides/quickstart', 'yes');
    saveRating('/api/pets/listPets/', 'no');

    expect([...kept]).to.deep.equal([
      ['apimatic.portal.feedback:/guides/quickstart', 'yes'],
      ['apimatic.portal.feedback:/api/pets/listPets', 'no']
    ]);
  });

  it('is none where the entry holds anything but yes or no', () => {
    kept.set('apimatic.portal.feedback:/guides/quickstart', 'maybe');

    expect(savedRating('/guides/quickstart')).to.be.null;
  });

  // A browser set to block site data throws at the first touch of `sessionStorage`.
  it('is none, and saving it throws nothing, in a tab that refuses its storage', () => {
    tabGives(() => {
      throw new Error('The operation is insecure.');
    });

    expect(() => saveRating('/guides/quickstart', 'yes')).to.not.throw();
    expect(savedRating('/guides/quickstart')).to.be.null;
  });

  it('is left unsaved, with no error, in a tab whose storage is full, and one kept before is still read', () => {
    kept.set('apimatic.portal.feedback:/guides/quickstart', 'yes');
    tabGives(() => ({
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: () => {
        throw new Error('The quota has been exceeded.');
      }
    }));

    expect(() => saveRating('/guides/components', 'no')).to.not.throw();
    expect(savedRating('/guides/components')).to.be.null;
    expect(savedRating('/guides/quickstart')).to.equal('yes');
  });
});

describe('the question a page ends with', function () {
  this.timeout(60 * 1000);

  describe('in a portal that asks for feedback', () => {
    const render = renderedUnder<[]>('/', fixture, {
      standIns: [identity({ question: 'Did this page help?', maxLength: 255 })],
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
