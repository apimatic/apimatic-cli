import { expect } from 'chai';
import { shadowContent } from '../../portal-template/src/lib/shadow-content';

const HTML = '<style>.dark .x { color: white; }</style>\n<nav class="x"><a href="/">Acme</a></nav>\n';

/** The script that sets the mode, run against a page whose `<html>` carries `htmlClass`: what it leaves behind. */
function runModeScript(content: string, htmlClass: string) {
  const source = /<script data-portal-mode>([\s\S]*?)<\/script>/.exec(content)?.[1];
  if (source === undefined) throw new Error('no mode script');
  const wrapper = { className: 'light', dataset: { theme: 'light' } };
  let removed = false;
  const asked: string[] = [];
  const document = {
    documentElement: { classList: { contains: (name: string) => htmlClass.split(' ').includes(name) } },
    getElementById: (id: string) => {
      asked.push(id);
      const shadowRoot = {
        querySelector: (selector: string) =>
          selector === '[data-theme]' ? wrapper : { remove: () => (removed = selector === 'script[data-portal-mode]') }
      };
      return { shadowRoot };
    }
  };
  new Function('document', source)(document);
  return { wrapper, removed, asked };
}

describe('shadowContent', () => {
  const content = shadowContent('portal-header', HTML);

  it('starts with our styles: the reset, the portal font and text colour, and the controls drawn in the mode', () => {
    expect(content.startsWith('<style>:host { all: initial; display: block; ')).to.be.true;
    expect(content).to.contain('font-family: var(--portal-font); color: var(--portal-foreground);');
    expect(content).to.contain(':host > [data-theme="dark"] { color-scheme: dark; }');
    expect(content).to.contain(':host > [data-theme="light"] { color-scheme: light; }');
  });

  // The prerendered page says light, which is what a reader with JavaScript off sees the portal in too.
  it('puts the HTML as given in a light wrapper that takes no box, after our styles and before the script', () => {
    const wrapped = `<div class="light" data-theme="light" style="display: contents">${HTML}</div>`;

    expect(content.indexOf(wrapped)).to.equal(content.indexOf('</style>') + '</style>'.length);
    expect(content.indexOf('<script data-portal-mode>')).to.equal(content.indexOf(wrapped) + wrapped.length);
    expect(content.endsWith('</script>')).to.be.true;
  });

  it('has the script copy the dark mode from the page, by the host it is given, then remove itself', () => {
    const ran = runModeScript(content, 'dark');

    expect(ran.wrapper).to.deep.equal({ className: 'dark', dataset: { theme: 'dark' } });
    expect(ran.asked).to.deep.equal(['portal-header']);
    expect(ran.removed).to.be.true;
  });

  it('has the script leave the light mode in place, and read the footer by its own id', () => {
    const ran = runModeScript(shadowContent('portal-footer', HTML), 'light other');

    expect(ran.wrapper).to.deep.equal({ className: 'light', dataset: { theme: 'light' } });
    expect(ran.asked).to.deep.equal(['portal-footer']);
  });
});
