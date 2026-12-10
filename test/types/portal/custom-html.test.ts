import { expect } from 'chai';
import { SiteAddress } from '../../../src/types/portal/config/site-address';
import { HtmlProblem, parseCustomHtml, parseStylesheet } from '../../../src/types/portal/custom-html';
import { underBase } from '../../../portal-template/src/lib/base-path';

describe('parseCustomHtml', () => {
  // A portal with no `site.url`, served at the root of its host.
  const parse = (contents: string) => parseCustomHtml(contents, null).shown;

  const shown = (contents: string): string => {
    const parsed = parse(contents);
    expect(parsed.isOk(), `refused: ${contents}`).to.be.true;
    return parsed._unsafeUnwrap().html;
  };

  const refused = (contents: string): HtmlProblem[] => parse(contents)._unsafeUnwrapErr();

  describe('the HTML it shows', () => {
    it('is the HTML as written, a <style> block and character references included', () => {
      const html = [
        '<style>',
        '  :host{--brand:#0b1f3a;--empty:;}',
        '  .menu > li::after { content: "</div> & <b>"; }',
        '  @media (min-width: 40rem) { .menu { display: flex } }',
        '  .card { &:hover { color: var(--brand)!important } }  /* nested */',
        '</style>',
        '<nav class="menu" data-label="a &quot;b&quot;">x &amp; y &lt;b&gt; z&nbsp;</nav>',
        ''
      ].join('\n');

      expect(shown(html)).to.equal(html);
    });

    it('has a named character reference as the character it names', () => {
      expect(shown('<p>&copy; Acme</p>')).to.equal(`<p>${String.fromCharCode(0xa9)} Acme</p>`);
    });

    it('has every tag left open closed, a <style> block and a comment included', () => {
      expect(shown('<div class="menu"><ul><li>One<li>Two')).to.equal(
        '<div class="menu"><ul><li>One</li><li>Two</li></ul></div>'
      );
      expect(shown('<p>Acme</p><style>p { color: red }')).to.equal('<p>Acme</p><style>p { color: red }</style>');
      expect(shown('<p>Acme</p><!-- note')).to.equal('<p>Acme</p><!-- note-->');
    });

    // The part sits in the shadow root's mode wrapper, a `div`, which a stray `</div>` would close.
    it('leaves out an end tag that closes nothing it opened', () => {
      expect(shown('<nav>Acme</nav></div></div><p>(c)</p>')).to.equal('<nav>Acme</nav><p>(c)</p>');
    });
  });

  describe('what it leaves out', () => {
    it("leaves out a <link> to another host's stylesheet, and one that is no stylesheet, each with its line", () => {
      const parsed = parse(
        [
          '<link rel="preconnect" href="https://fonts.googleapis.com">',
          '<link href="https://fonts.googleapis.com/css2?family=Inter&display=swap" rel="stylesheet">',
          '<style>.bar { font-family: Inter, system-ui, sans-serif; }</style>',
          '<nav class="bar">Acme<link rel="icon" href="/favicon.png"></nav>',
          '<template><link rel="alternate stylesheet" href="/css/dark.css"></template>'
        ].join('\n')
      )._unsafeUnwrap();

      expect(parsed.html).to.equal(
        '\n\n<style>.bar { font-family: Inter, system-ui, sans-serif; }</style>\n<nav class="bar">Acme</nav>\n' +
          '<template></template>'
      );
      expect(parsed.notices).to.deep.equal([
        { kind: 'linkDropped', line: 1 },
        { kind: 'linkDropped', line: 2 },
        { kind: 'linkDropped', line: 4 },
        { kind: 'linkDropped', line: 5 }
      ]);
    });

    it('leaves out every @import, in any case, each with its line in the file, and the rest of the block as it was', () => {
      const parsed = parse(
        [
          '<link rel="stylesheet" href="https://acme.com/css/site.css"><nav class="bar">Acme</nav>',
          '<p>(c)</p><style>@import url(https://fonts.googleapis.com/css2?family=Inter);',
          '@IMPORT "/css/site.css" screen;',
          '/* @import "kept.css"; */',
          '.bar { font-family: Inter, sans-serif; } .bar::before { content: "@import" }',
          '</style>',
          '<template><style>@import "/css/menu.css";</style></template>',
          '<svg><style>.icon { fill: currentColor } @import "/icons.css"; a > b {}</style></svg>'
        ].join('\n')
      )._unsafeUnwrap();

      expect(parsed.html).to.equal(
        [
          '<nav class="bar">Acme</nav>',
          '<p>(c)</p><style>/* @import "kept.css"; */',
          '.bar { font-family: Inter, sans-serif; } .bar::before { content: "@import" }',
          '</style>',
          '<template><style></style></template>',
          '<svg><style>.icon { fill: currentColor } a &gt; b {}</style></svg>'
        ].join('\n')
      );
      expect(parsed.notices).to.deep.equal([
        { kind: 'linkDropped', line: 1 },
        { kind: 'importDropped', line: 2 },
        { kind: 'importDropped', line: 3 },
        { kind: 'importDropped', line: 7 },
        { kind: 'importDropped', line: 8 }
      ]);
    });

    // The customer's CSS is theirs to aim: no rule is rewritten, and each that reaches nothing is spoken of.
    it('shows the rules on :root, html and body as written, with a warning for each that starts at the page', () => {
      const html = [
        '<style>',
        ':root { --brand: blue }',
        'body { font-family: Inter, sans-serif }',
        'html, body { height: 100%; overflow-x: hidden }',
        'html.dark .bar, .bar:hover { color: white }',
        'body > .bar { padding: 8px }',
        'HTML BODY .menu { display: none }',
        '@media (prefers-color-scheme: dark) { :root[data-theme="dark"] { --brand: navy } }',
        '</style>',
        '<nav class="bar">Acme</nav>'
      ].join('\n');
      const parsed = parse(html)._unsafeUnwrap();

      expect(parsed.html).to.equal(html);
      expect(parsed.notices).to.deep.equal([
        { kind: 'pageSelector', line: 2, selector: ':root', darkMode: false },
        { kind: 'pageSelector', line: 3, selector: 'body', darkMode: false },
        { kind: 'pageSelector', line: 4, selector: 'html, body', darkMode: false },
        { kind: 'pageSelector', line: 5, selector: 'html.dark .bar', darkMode: true },
        { kind: 'pageSelector', line: 6, selector: 'body > .bar', darkMode: false },
        { kind: 'pageSelector', line: 7, selector: 'HTML BODY .menu', darkMode: false },
        { kind: 'pageSelector', line: 8, selector: ':root[data-theme="dark"]', darkMode: false }
      ]);
    });

    it('names only the selectors that start at the page, of a list that holds others, each whole', () => {
      const html = '<style>html, body, div, html:not(.a, .b) .x, .x body, h1 { margin: 0 }</style>';
      const parsed = parse(html)._unsafeUnwrap();

      expect(parsed.html).to.equal(html);
      expect(parsed.notices).to.deep.equal([
        { kind: 'pageSelector', line: 1, selector: 'html, body, html:not(.a, .b) .x', darkMode: false }
      ]);
    });

    // The wrapper carries `.dark` in dark mode, so a rule for the page's `.dark` is told to start with it.
    it('tells a selector for the dark page from one that only holds the word, and words a rule of both twice', () => {
      const html = [
        '<style>',
        'html.dark .bar, :root.dark { color: white }',
        'html .dark-banner, html.darker, :root:not(.dark) .bar, body [class=".dark"] { color: black }',
        'html.dark .bar, body .x { color: red }',
        '</style>'
      ].join('\n');
      const parsed = parse(html)._unsafeUnwrap();

      expect(parsed.notices).to.deep.equal([
        { kind: 'pageSelector', line: 2, selector: 'html.dark .bar, :root.dark', darkMode: true },
        {
          kind: 'pageSelector',
          line: 3,
          selector: 'html .dark-banner, html.darker, :root:not(.dark) .bar, body [class=".dark"]',
          darkMode: false
        },
        { kind: 'pageSelector', line: 4, selector: 'body .x', darkMode: false },
        { kind: 'pageSelector', line: 4, selector: 'html.dark .bar', darkMode: true }
      ]);
    });

    it('has no warning for a selector that does not start at the page, nor for keyframes', () => {
      const html =
        '<style>.html-card, html-card, body-text, :root-x, [data-x="body"], :host, #body, .a\\:html, .x body, ' +
        ':is(html, body) .x { color: red }\n' +
        '@keyframes spin { from { opacity: 0 } 50% { opacity: 1 } }</style>';
      const parsed = parse(html)._unsafeUnwrap();

      expect(parsed.html).to.equal(html);
      expect(parsed.notices).to.be.empty;
    });

    it('leaves out nothing from a file without a <link> or an @import', () => {
      expect(parse('<style>.bar { color: red }</style><nav>Acme</nav>')._unsafeUnwrap().notices).to.be.empty;
    });

    // A minified stylesheet holds many rules on one line.
    it('gives one notice for two <link>s on a line, and one for two rules of the same selector on a line', () => {
      expect(
        parse(
          '<link href="/a.css"><link href="/b.css">\n<style>html { a: b } html { c: d } body { e: f }</style>'
        )._unsafeUnwrap().notices
      ).to.deep.equal([
        { kind: 'linkDropped', line: 1 },
        { kind: 'pageSelector', line: 2, selector: 'html', darkMode: false },
        { kind: 'pageSelector', line: 2, selector: 'body', darkMode: false }
      ]);
    });

    // Fixed first: what is refused is reported alone, and the file is not shown.
    it('reports only the <script> of a file that also holds a <link> and an @import', () => {
      expect(
        refused('<link rel="stylesheet" href="/site.css">\n<style>@import "/x.css";</style>\n<script>menu()</script>')
      ).to.deep.equal([{ kind: 'script', line: 3, loadsFile: false }]);
    });
  });

  describe('what it refuses, each with the line it is written on', () => {
    it('refuses a <script>, in an inline SVG and a <template> as well', () => {
      expect(refused('<nav>\n  <a href="/">Home</a>\n<script>menu()</script>\n</nav>')).to.deep.equal([
        { kind: 'script', line: 3, loadsFile: false }
      ]);
      expect(refused('<svg viewBox="0 0 1 1">\n<script>draw()</script>\n</svg>')).to.deep.equal([
        { kind: 'script', line: 2, loadsFile: false }
      ]);
      expect(refused('<template>\n\n<script>later()</script></template>')).to.deep.equal([
        { kind: 'script', line: 3, loadsFile: false }
      ]);
    });

    // A script file already, which `portal.scripts` loads instead.
    it('tells a <script> that loads a file from one that holds its code', () => {
      expect(
        refused('<script src="https://acme.com/js/menu.js"></script>\n<script src="/js/nav.js" defer></script>')
      ).to.deep.equal([
        { kind: 'script', line: 1, loadsFile: true },
        { kind: 'script', line: 2, loadsFile: true }
      ]);
    });

    it('refuses an on... attribute in any case, on the line of the attribute', () => {
      expect(refused('<button\n  type="button"\n  OnClick="toggle()">Menu</button>')).to.deep.equal([
        { kind: 'eventAttribute', line: 3, attribute: 'onclick' }
      ]);
      expect(refused('<img src="/logo.svg" onerror="retry()">')).to.deep.equal([
        { kind: 'eventAttribute', line: 1, attribute: 'onerror' }
      ]);
    });

    // A browser takes only `on` and letters for a handler; a custom element names its own attributes.
    it('takes no attribute that only starts with on for a handler', () => {
      const html = '<my-menu only-icons="yes" online-status="up" on-open="x" on1="y">Menu</my-menu>';

      expect(shown(html)).to.equal(html);
    });

    it('refuses an <iframe> srcdoc, whose page runs its scripts', () => {
      expect(refused('<p>Status</p>\n<iframe\n  srcdoc="<script>track()</script>"></iframe>')).to.deep.equal([
        { kind: 'srcdoc', line: 3 }
      ]);
    });

    it('refuses a javascript: address, as a browser reads one', () => {
      expect(
        refused(
          [
            '<a href=" JavaScript:go()">a</a>',
            '<a href="&#106;avascript:go()">b</a>',
            '<a href="java\tscript:go()">c</a>',
            '<svg><a xlink:href="javascript:go()"><text>d</text></a></svg>',
            '<form action="javascript:void(0)"><button formaction="javascript:send()">e</button></form>',
            '<iframe src="javascript:draw()"></iframe>',
            '<object data="javascript:draw()"></object>'
          ].join('\n')
        )
      ).to.deep.equal([
        { kind: 'javascriptAddress', line: 1, attribute: 'href' },
        { kind: 'javascriptAddress', line: 2, attribute: 'href' },
        { kind: 'javascriptAddress', line: 3, attribute: 'href' },
        { kind: 'javascriptAddress', line: 4, attribute: 'xlink:href' },
        { kind: 'javascriptAddress', line: 5, attribute: 'action' },
        { kind: 'javascriptAddress', line: 5, attribute: 'formaction' },
        { kind: 'javascriptAddress', line: 6, attribute: 'src' },
        { kind: 'javascriptAddress', line: 7, attribute: 'data' }
      ]);
    });

    // Two scripts on a line are one thing to fix there.
    it('reports two <script>s on one line once, and each of two on two lines', () => {
      expect(refused('<script>a()</script><script>b()</script>\n<script>c()</script>')).to.deep.equal([
        { kind: 'script', line: 1, loadsFile: false },
        { kind: 'script', line: 2, loadsFile: false }
      ]);
    });

    it('refuses the tags of a whole page, written anywhere', () => {
      const page = [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="utf-8">',
        '  <title>Acme</title>',
        '  <base href="/">',
        '</head>',
        '<body class="home">',
        '<nav>Acme</nav>',
        '</body>',
        '</html>'
      ].join('\n');

      expect(refused(page)).to.deep.equal([
        { kind: 'pageTag', line: 2, tag: 'html' },
        { kind: 'pageTag', line: 3, tag: 'head' },
        { kind: 'pageTag', line: 4, tag: 'meta' },
        { kind: 'pageTag', line: 5, tag: 'title' },
        { kind: 'pageTag', line: 6, tag: 'base' },
        { kind: 'pageTag', line: 8, tag: 'body' }
      ]);
      expect(refused('<nav>Acme</nav>\r\n<body>\r\n<p>(c)</p>')).to.deep.equal([
        { kind: 'pageTag', line: 2, tag: 'body' }
      ]);
    });

    // SVG has a `<title>` of its own, which names the drawing: a logo exported from a design tool holds one.
    it('takes no <title> of an inline SVG or of MathML for a tag of a page, and shows it', () => {
      const logo = '<svg viewBox="0 0 24 24" role="img"><title>Acme</title><rect width="24" height="24"></rect></svg>';
      const sum = '<math><title>Sum</title><mi>x</mi></math>';

      expect(shown(logo)).to.equal(logo);
      expect(shown(sum)).to.equal(sum);
    });

    // A `<head>` or a `<body>` ends a drawing, and an `<html>` does not: it is an element of the drawing.
    it('refuses a <head> and a <body> written in an inline SVG or a <template>, and shows an <html> in an SVG', () => {
      expect(refused('<svg>\n<head>\n<body>\n<p>x</p></svg>')).to.deep.equal([
        { kind: 'pageTag', line: 2, tag: 'head' },
        { kind: 'pageTag', line: 3, tag: 'body' }
      ]);
      expect(refused('<template>\n<html>\n<head>\n<body><p>x</p></template>')).to.deep.equal([
        { kind: 'pageTag', line: 2, tag: 'html' },
        { kind: 'pageTag', line: 3, tag: 'head' },
        { kind: 'pageTag', line: 4, tag: 'body' }
      ]);
      expect(shown('<svg><html lang="en"><text>x</text></html></svg>')).to.equal(
        '<svg><html lang="en"><text>x</text></html></svg>'
      );
    });

    it('refuses a tag of a page that a browser reads as HTML inside an inline SVG', () => {
      expect(refused('<svg>\n<foreignObject>\n<title>Acme</title></foreignObject></svg>')).to.deep.equal([
        { kind: 'pageTag', line: 3, tag: 'title' }
      ]);
      // A `<meta>` is not SVG's: it ends the drawing, and is read as the page's.
      expect(refused('<svg>\n<meta charset="utf-8">\n<title>Acme</title></svg>')).to.deep.equal([
        { kind: 'pageTag', line: 2, tag: 'meta' },
        { kind: 'pageTag', line: 3, tag: 'title' }
      ]);
    });

    // A form inside a form is left out by every browser, and `xlink:href` is an address in an SVG alone.
    it('drops a <form> written inside a <form>, and shows an xlink:href outside an SVG as written', () => {
      expect(
        shown('<form action="/search"><form action="b/c" onsubmit="send()"><input name="q"></form></form>')
      ).to.equal('<form action="/search"><input name="q"></form>');
      expect(shown('<p xlink:href="icons/home">Home</p>')).to.equal('<p xlink:href="icons/home">Home</p>');
    });

    // Written back out with an end tag, which no browser takes as one: the rest of the page would be text.
    it('refuses a <plaintext>', () => {
      expect(refused('<p>(c) Acme</p>\n<plaintext>Terms')).to.deep.equal([{ kind: 'plaintext', line: 2 }]);
    });

    it("refuses CSS it cannot read, with postcss's reason, on its line in the file", () => {
      expect(
        refused(['<nav>Acme</nav>', '<style>', '.bar {', '  color: red', '  background: blue }', '</style>'].join('\n'))
      ).to.deep.equal([{ kind: 'unreadableCss', line: 4, reason: 'Missed semicolon' }]);
      expect(refused('<p>(c)</p>\n<p>Acme</p><style>.a { color: red } }\n.b { color: blue }</style>')).to.deep.equal([
        { kind: 'unreadableCss', line: 2, reason: 'Unexpected }' }
      ]);
    });

    // The marks that once hid a block from browsers without `<style>`, which CSS reads past.
    it('reads a block written between <!-- and -->, and shows it without them', () => {
      expect(shown('<style>\n<!--\n.bar { color: red }\n-->\n</style>')).to.equal(
        '<style>\n\n.bar { color: red }\n</style>'
      );
      expect(refused('<style><!--\n.bar { color red }\n--></style>')).to.deep.equal([
        { kind: 'unreadableCss', line: 2, reason: 'Unknown word color' }
      ]);
    });

    it('refuses CSS it cannot read in a <template> and an inline SVG as well, one answer for each block', () => {
      expect(
        refused(
          [
            '<style>.a { color: red; // note',
            '}</style><style>.b { color: blue }</style>',
            '<template><style>.c { content: "x }</style></template>',
            '<svg><style>.d { fill: red</style></svg>'
          ].join('\n')
        )
      ).to.deep.equal([
        { kind: 'unreadableCss', line: 1, reason: 'Unknown word //' },
        { kind: 'unreadableCss', line: 3, reason: 'Unclosed string' },
        { kind: 'unreadableCss', line: 4, reason: 'Unclosed block' }
      ]);
    });

    it('refuses everything in one answer, in the order written', () => {
      expect(
        refused(
          '<body>\n<button onclick="open()">Menu</button>\n<style>.a { color red }</style>\n<script>menu()</script>'
        )
      ).to.deep.equal([
        { kind: 'pageTag', line: 1, tag: 'body' },
        { kind: 'eventAttribute', line: 2, attribute: 'onclick' },
        { kind: 'unreadableCss', line: 3, reason: 'Unknown word color' },
        { kind: 'script', line: 4, loadsFile: false }
      ]);
    });

    it('accepts <script> as text in a comment or a <textarea>, and javascript: in a title or inside a path', () => {
      const html = [
        '<style>/* <script> and <body> */ .a::before { content: "onclick" }</style>',
        '<textarea><script>not run</script></textarea>',
        '<p title="javascript: the language" data-href="javascript:x()">onclick and javascript:x()</p>',
        '<a href="/guides/javascript:basics">Guide</a>'
      ].join('\n');

      expect(shown(html)).to.contain('<a href="/guides/javascript:basics">Guide</a>');
    });

    // Each would be read from the address of the page it is on.
    it('refuses a link or a form whose address has neither a scheme nor a leading slash, as a browser reads one', () => {
      expect(
        refused(
          [
            '<a href="pricing.html">Pricing</a>',
            '<a href=" ../guides/ ">Guides</a> <a href="./">Here</a>',
            '<form action="search"><button formaction="send">Send</button></form>',
            '<a href="www.example.com">Acme</a>',
            '<svg><a xlink:href="icons/home"><text>Home</text></a></svg>'
          ].join('\n')
        )
      ).to.deep.equal([
        { kind: 'relativeAddress', line: 1, address: 'pricing.html' },
        { kind: 'relativeAddress', line: 2, address: '../guides/' },
        { kind: 'relativeAddress', line: 2, address: './' },
        { kind: 'relativeAddress', line: 3, address: 'search' },
        { kind: 'relativeAddress', line: 3, address: 'send' },
        { kind: 'relativeAddress', line: 4, address: 'www.example.com' },
        { kind: 'relativeAddress', line: 5, address: 'icons/home' }
      ]);
    });

    // Written as `brand.logo` names an image, from `src`, it is an address with no leading slash like any other.
    it('refuses an address that names the static folder as it refuses any other with no leading slash', () => {
      expect(
        refused(
          [
            '<img src="static/images/logo.png" alt="Acme">',
            '<style>',
            '.bar { background: url("static/bar.png") }',
            '</style>'
          ].join('\n')
        )
      ).to.deep.equal([
        { kind: 'relativeAddress', line: 1, address: 'static/images/logo.png' },
        { kind: 'relativeAddress', line: 3, address: 'static/bar.png' }
      ]);
    });

    it('names the line an address is written on when its attribute runs over several', () => {
      expect(
        refused(
          '<img alt="Acme" srcset="/a.png 1x,\n  images/b.png 2x">\n<p style="color: red;\n  mask: url(m.png)">x</p>'
        )
      ).to.deep.equal([
        { kind: 'relativeAddress', line: 2, address: 'images/b.png' },
        { kind: 'relativeAddress', line: 4, address: 'm.png' }
      ]);
    });

    it('refuses no address that reads the same from every page, nor one of a <link> it leaves out', () => {
      const html = [
        '<a href="">Reload</a><a href="#top">Top</a><a href="?tab=sdk">SDK</a>',
        '<a href="https://example.com/pricing">Pricing</a><a href="//cdn.example.com/x">CDN</a>',
        '<a href="mailto:hi@example.com">Mail</a><a href="tel:+15550100">Call</a><a href="data:text/plain,x">Data</a>',
        '<a href="/guides/intro">Intro</a><form action="/search"></form>',
        '<link rel="preconnect" href="fonts.example.com">'
      ].join('\n');

      expect(parse(html).isOk()).to.be.true;
    });
  });

  describe('the links it puts under the path the portal is served at', () => {
    const under = (site: string, contents: string): string =>
      parseCustomHtml(contents, SiteAddress.parse(site, 'portal.site.url')._unsafeUnwrap()).shown._unsafeUnwrap().html;

    // The template puts a page's own links under its base by a rule of its own; a change to one has to reach the other.
    it('puts under the path the addresses the template puts under its base, and no others', () => {
      const written = [
        '/',
        '/guides/intro',
        '/guides/intro#install',
        '/search?q=x',
        '//cdn.example.com/x',
        'https://example.com/x',
        'mailto:hi@example.com',
        '#top',
        '?tab=sdk',
        ''
      ];

      for (const address of written) {
        expect(under('https://example.com/docs', `<a href="${address}">x</a>`), address).to.equal(
          `<a href="${underBase(address, '/docs/')}">x</a>`
        );
      }
    });

    it('puts a link or a form into the portal under the path, in a <template> and an inline SVG as well', () => {
      expect(
        under(
          'https://example.com/docs',
          [
            '<a href="/guides/intro">Intro</a><a href="/">Home</a><a href=" /pricing ">Pricing</a>',
            '<form action="/search"><button formaction="/send">Send</button></form>',
            '<template><a href="/later">Later</a></template>',
            '<svg><a xlink:href="/icons"><text>Icons</text></a><a href="/svg2">x</a></svg>'
          ].join('\n')
        )
      ).to.equal(
        [
          '<a href="/docs/guides/intro">Intro</a><a href="/docs/">Home</a><a href="/docs/pricing">Pricing</a>',
          '<form action="/docs/search"><button formaction="/docs/send">Send</button></form>',
          '<template><a href="/docs/later">Later</a></template>',
          '<svg><a xlink:href="/docs/icons"><text>Icons</text></a><a href="/docs/svg2">x</a></svg>'
        ].join('\n')
      );
    });

    it('leaves every other address as written', () => {
      const html =
        '<a href="">Reload</a><a href="#top">Top</a><a href="?tab=sdk">SDK</a>' +
        '<a href="https://example.com/pricing">Pricing</a><a href="//cdn.example.com/x">CDN</a>' +
        '<a href="mailto:hi@example.com">Mail</a><img src="data:image/png;base64,AAAA" alt="Acme">' +
        '<p data-href="/x" title="url(/y)">x</p>';

      expect(under('https://example.com/docs', html)).to.equal(html);
    });

    // Where a link leads is the customer's to check, the path the portal is served at in it as well.
    it('says nothing of where a link leads, even one written with the path the portal is served at', () => {
      const html = '<a href="/docs/guides/intro">Intro</a>\n<form action="/docs/search"></form>';
      const docs = SiteAddress.parse('https://example.com/docs', 'portal.site.url')._unsafeUnwrap();

      expect(parseCustomHtml(html, docs).shown._unsafeUnwrap().notices).to.be.empty;
    });

    it('leaves a link into a portal at the root of its host as written', () => {
      const html = '<a href="/guides/intro">Intro</a><form action="/search"></form>';

      expect(under('https://docs.example.com', html)).to.equal(html);
      expect(shown(html)).to.equal(html);
    });
  });

  describe('the files it loads from static/', () => {
    const docs = SiteAddress.parse('https://example.com/docs', 'portal.site.url')._unsafeUnwrap();
    const html = [
      '<img src="/images/logo.png" alt="Acme"><video poster="/images/poster.jpg"></video>',
      '<picture><source srcset="/images/a.webp 1x, data:image/png;base64,AAA,BBB 2x, /images/b.webp 3x"></picture>',
      '<div style="background: url(\'/images/bg.png\') no-repeat; mask: url(#m)">x</div>',
      '<style>.bar { background: url("/images/bar.png"); } @font-face { src: url(/fonts/x.woff2); }</style>',
      '<iframe src="/status"></iframe>',
      '<object data="/files/chart.svg"></object><my-chart data="1,2,3"></my-chart>'
    ].join('\n');

    it('puts every one under the path: src, poster, each of a srcset, a url() in a style, an <object> data', () => {
      expect(parseCustomHtml(html, docs).shown._unsafeUnwrap().html).to.equal(
        [
          '<img src="/docs/images/logo.png" alt="Acme"><video poster="/docs/images/poster.jpg"></video>',
          '<picture><source srcset="/docs/images/a.webp 1x, data:image/png;base64,AAA,BBB 2x, /docs/images/b.webp 3x">' +
            '</picture>',
          '<div style="background: url(\'/docs/images/bg.png\') no-repeat; mask: url(#m)">x</div>',
          // The `@font-face` has left for the page's stylesheet.
          '<style>.bar { background: url("/docs/images/bar.png"); }</style>',
          '<iframe src="/docs/status"></iframe>',
          // On a custom element `data` is no address, so it is left as written.
          '<object data="/docs/files/chart.svg"></object><my-chart data="1,2,3"></my-chart>'
        ].join('\n')
      );
    });

    // An `<iframe>` shows a page, as a link goes to one, so its address is no file to look up.
    it('lists each with its line, as written, to be looked up, and no <iframe>', () => {
      const parsed = parseCustomHtml(html, docs);

      expect(parsed.files).to.deep.equal([
        { line: 1, address: '/images/logo.png' },
        { line: 1, address: '/images/poster.jpg' },
        { line: 2, address: '/images/a.webp' },
        { line: 2, address: '/images/b.webp' },
        { line: 3, address: '/images/bg.png' },
        { line: 4, address: '/images/bar.png' },
        { line: 4, address: '/fonts/x.woff2' },
        { line: 6, address: '/files/chart.svg' }
      ]);
    });

    // In a drawing only an `<a>` is a link: an `<image>`, a `<use>` and an `<feImage>` load what their `href` names.
    it('lists the href of an SVG <image>, <use> and <feImage> as a file, with no warning for a link', () => {
      const parsed = parseCustomHtml(
        [
          '<svg><image href="/images/photo.png"/><use href="/icons/sprite.svg#menu"/><use href="#local"/></svg>',
          '<svg><filter><feImage xlink:href="/images/noise.png"/></filter><a href="/guides"><text>x</text></a></svg>',
          '<svg><image href="/docs/images/twice.png"/></svg><use href="/no-drawing.svg"></use>'
        ].join('\n'),
        docs
      );

      expect(parsed.files).to.deep.equal([
        { line: 1, address: '/images/photo.png' },
        { line: 1, address: '/icons/sprite.svg#menu' },
        { line: 2, address: '/images/noise.png' },
        { line: 3, address: '/docs/images/twice.png' }
      ]);
      expect(parsed.shown._unsafeUnwrap()).to.deep.include({
        html: [
          '<svg><image href="/docs/images/photo.png"></image><use href="/docs/icons/sprite.svg#menu"></use>' +
            '<use href="#local"></use></svg>',
          '<svg><filter><feImage xlink:href="/docs/images/noise.png"></feImage></filter>' +
            '<a href="/docs/guides"><text>x</text></a></svg>',
          '<svg><image href="/docs/docs/images/twice.png"></image></svg><use href="/docs/no-drawing.svg"></use>'
        ].join('\n'),
        notices: []
      });
    });

    // One run then reports a missing image beside the `<script>`, not after it is removed.
    it('lists them for a file it refuses as well', () => {
      const parsed = parseCustomHtml('<script>menu()</script>\n<img src="/images/none.png" alt="Acme">', null);

      expect(parsed.shown._unsafeUnwrapErr()).to.deep.equal([{ kind: 'script', line: 1, loadsFile: false }]);
      expect(parsed.files).to.deep.equal([{ line: 2, address: '/images/none.png' }]);
    });

    it('refuses one with no leading slash, as it does a link', () => {
      expect(
        refused(
          [
            '<img src="images/logo.png" alt="Acme">',
            '<img srcset="/a.png 1x, images/b.png 2x" alt="Acme">',
            '<p style="background: url(../bg.png)">x</p>',
            '<style>',
            '@font-face {',
            '  src: url("fonts/x.woff2");',
            '}',
            '</style>',
            '<object data="chart.svg"></object>'
          ].join('\n')
        )
      ).to.deep.equal([
        { kind: 'relativeAddress', line: 1, address: 'images/logo.png' },
        { kind: 'relativeAddress', line: 2, address: 'images/b.png' },
        { kind: 'relativeAddress', line: 3, address: '../bg.png' },
        { kind: 'relativeAddress', line: 6, address: 'fonts/x.woff2' },
        { kind: 'relativeAddress', line: 9, address: 'chart.svg' }
      ]);
    });

    // A candidate with no descriptor ends at its comma, which is no part of its address.
    it('reads each address of a srcset without the commas that follow it', () => {
      const { files } = parseCustomHtml('<img srcset="/a.png, /b.png 2x, /c.png,," alt="Acme">', null);

      expect(files.map(({ address }) => address)).to.deep.equal(['/a.png', '/b.png', '/c.png']);
    });

    it('reads a url() that is bare or quoted, in any case, and none from an empty one or one left open', () => {
      const style = [
        'a: url(/bare.png)',
        'b: url( "/double.png" )',
        "c: URL('/single.png')",
        'd: url(  /spaced.png\t)',
        'e: URL(/capital/bare.png)',
        'f: url()',
        'g: url("")'
      ].join('; ');
      const quoted = (css: string) => css.replaceAll('"', '&quot;');

      const { files } = parseCustomHtml(
        `<p style="${quoted(style)}">x</p><p style="${quoted(
          'h: url("/open.png"'
        )}">y</p><p style="i: url(/last.png">z</p>`,
        null
      );

      expect(files.map(({ address }) => address)).to.deep.equal([
        '/bare.png',
        '/double.png',
        '/single.png',
        '/spaced.png',
        '/capital/bare.png'
      ]);
    });

    // `content: "see url(x)"` is text; read as an address with no leading slash, it failed the build.
    it('reads no url() written in a string or a comment, in a style attribute and a <style> block alike', () => {
      const css = [
        'content: "see url(a.png)"',
        "content: 'url(b.png)'",
        'content: "an \\" escaped quote, then url(c.png)"',
        '/* url(d.png) */ background: url(/real.png)'
      ].join('; ');

      for (const html of [`<p style="${css.replaceAll('"', '&quot;')}">x</p>`, `<style>.a { ${css} }</style>`]) {
        const parsed = parseCustomHtml(html, null);

        expect(parsed.shown.isOk(), html).to.be.true;
        expect(parsed.files.map(({ address }) => address)).to.deep.equal(['/real.png']);
      }
    });

    // CSS and HTML take a space, a tab and a line break for white space, and no other character.
    it('takes a non-breaking space for a part of an address, as a browser does', () => {
      const space = String.fromCharCode(0xa0);
      const html = `<p style="background: url(/images/a${space}b.png)">x</p><img srcset="/images/c${space}d.png 2x">`;

      expect(parseCustomHtml(html, docs).shown._unsafeUnwrap().html).to.equal(
        `<p style="background: url(/docs/images/a&nbsp;b.png)">x</p><img srcset="/docs/images/c&nbsp;d.png 2x">`
      );
      expect(parseCustomHtml(html, docs).files.map(({ address }) => address)).to.deep.equal([
        `/images/a${space}b.png`,
        `/images/c${space}d.png`
      ]);
    });

    // A reader with JavaScript off is shown what a `<noscript>` holds.
    it('lists an image and a url() written in a <noscript>, and puts them under the path', () => {
      const parsed = parseCustomHtml(
        '<noscript><img src="/images/a.png" alt="A"><style>p { background: url(/images/b.png) }</style>' +
          'A &amp; B</noscript>',
        docs
      );

      expect(parsed.files.map(({ address }) => address)).to.deep.equal(['/images/a.png', '/images/b.png']);
      expect(parsed.shown._unsafeUnwrap().html).to.equal(
        '<noscript><img src="/docs/images/a.png" alt="A"><style>p { background: url(/docs/images/b.png) }</style>' +
          'A &amp; B</noscript>'
      );
    });

    it('lists a file two addresses on one line load once', () => {
      const { files } = parseCustomHtml(
        '<img src="/a.png" alt="A"><img src="/a.png" alt="B">\n<img src="/a.png" alt="C">',
        null
      );

      expect(files).to.deep.equal([
        { line: 1, address: '/a.png' },
        { line: 2, address: '/a.png' }
      ]);
    });

    it('lists none for an address it leaves as written', () => {
      expect(
        parseCustomHtml(
          '<img src="https://cdn.example.com/x.png" alt="x"><img src="data:image/png;base64,AAAA" alt="y">',
          null
        ).files
      ).to.be.empty;
    });
  });

  // One in a shadow root loads in WebKit alone, so the page declares it.
  describe('its web fonts', () => {
    const docs = SiteAddress.parse('https://example.com/docs', 'portal.site.url')._unsafeUnwrap();

    it('takes each @font-face out of its block, as written, and leaves the rest of the block as it was', () => {
      const parsed = parseCustomHtml(
        [
          '<style>',
          '@font-face { font-family: Acme; src: url(/fonts/acme.woff2) format("woff2"); }',
          '.bar { font-family: Acme, Georgia, serif; }',
          '@FONT-FACE {',
          '  font-family: Brand;',
          '  src: url(https://cdn.example.com/brand.woff2);',
          '}',
          '</style>',
          '<nav class="bar">Acme</nav>'
        ].join('\n'),
        docs
      );
      const shownHtml = parsed.shown._unsafeUnwrap();

      expect(shownHtml.html).to.equal(
        '<style>\n.bar { font-family: Acme, Georgia, serif; }\n</style>\n<nav class="bar">Acme</nav>'
      );
      expect(shownHtml.fontFaces).to.deep.equal([
        '@font-face { font-family: Acme; src: url(/fonts/acme.woff2) format("woff2"); }',
        '@FONT-FACE {\n  font-family: Brand;\n  src: url(https://cdn.example.com/brand.woff2);\n}'
      ]);
      expect(parsed.files).to.deep.equal([{ line: 2, address: '/fonts/acme.woff2' }]);
    });

    it('has none for a file without one', () => {
      expect(parse('<style>.bar { font-family: Georgia, serif; }</style>')._unsafeUnwrap().fontFaces).to.be.empty;
    });
  });

  describe('the stylesheets it links from static/', () => {
    const docs = SiteAddress.parse('https://example.com/docs', 'portal.site.url')._unsafeUnwrap();
    const sheets: Record<string, string> = {
      '/css/site.css': '.bar { color: red }',
      '/css/menu.css': '.menu { gap: 1rem }'
    };
    const cssOf = (address: string): string | null => sheets[address] ?? null;

    // In the link's place, a rule written after the link still wins over the stylesheet's.
    it("shows each stylesheet's CSS in the place of its <link>, in a <template> as well, with no warning", () => {
      const parsed = parseCustomHtml(
        [
          '<style>.bar { color: blue }</style><link rel="stylesheet" href="/css/site.css">',
          '<nav class="bar">Acme</nav><template><link rel="stylesheet" href="/css/menu.css"></template>'
        ].join('\n'),
        docs,
        cssOf
      );

      expect(parsed.shown._unsafeUnwrap()).to.deep.equal({
        html: [
          '<style>.bar { color: blue }</style><style>.bar { color: red }</style>',
          '<nav class="bar">Acme</nav><template><style>.menu { gap: 1rem }</style></template>'
        ].join('\n'),
        notices: [],
        fontFaces: []
      });
      expect(parsed.stylesheets).to.deep.equal([
        { line: 1, address: '/css/site.css' },
        { line: 2, address: '/css/menu.css' }
      ]);
      expect(parsed.files).to.deep.equal(parsed.stylesheets);
    });

    it('takes a <link> for a stylesheet as a browser does: stylesheet among the words of its rel, in any case', () => {
      const parsed = parseCustomHtml(
        [
          '<link rel=" StyleSheet " href="/css/site.css">',
          '<link rel="alternate stylesheet" href="/css/menu.css">',
          '<link href="/css/menu.css">'
        ].join('\n'),
        null,
        cssOf
      );

      expect(parsed.stylesheets).to.deep.equal([{ line: 1, address: '/css/site.css' }]);
      expect(parsed.shown._unsafeUnwrap().notices).to.deep.equal([
        { kind: 'linkDropped', line: 2 },
        { kind: 'linkDropped', line: 3 }
      ]);
    });

    // A plain <style> would apply print rules on screen, and `nav { display: none }` would hide the header.
    it("keeps a link's media on the <style> it becomes, and no other attribute", () => {
      const parsed = parseCustomHtml(
        '<link rel="stylesheet" media="print" href="/css/site.css" title="Print" id="print">',
        null,
        cssOf
      );

      expect(parsed.shown._unsafeUnwrap().html).to.equal('<style media="print">.bar { color: red }</style>');
    });

    // The build says why there is none: the file is missing, or cannot be read or shown.
    it('leaves out a stylesheet it is given no CSS for, with no warning, and still lists it as a file', () => {
      const parsed = parseCustomHtml('<link rel="stylesheet" href="/css/none.css"><p>x</p>', null);

      expect(parsed.shown._unsafeUnwrap()).to.deep.equal({ html: '<p>x</p>', notices: [], fontFaces: [] });
      expect(parsed.files).to.deep.equal([{ line: 1, address: '/css/none.css' }]);
    });

    it('refuses a stylesheet linked with no leading slash, one in the static folder as well', () => {
      expect(
        refused('<link rel="stylesheet" href="css/site.css">\n<link rel="stylesheet" href="static/css/menu.css">')
      ).to.deep.equal([
        { kind: 'relativeAddress', line: 1, address: 'css/site.css' },
        { kind: 'relativeAddress', line: 2, address: 'static/css/menu.css' }
      ]);
    });

    // CSS reads `\/` as `/`, so the string says what it said.
    it('keeps a </style> in the CSS from closing the block it is shown in', () => {
      const parsed = parseCustomHtml(
        '<link rel="stylesheet" href="/css/site.css">',
        null,
        () => '.a::after { content: "</STYLE><b>" }'
      );

      expect(parsed.shown._unsafeUnwrap().html).to.equal('<style>.a::after { content: "<\\/STYLE><b>" }</style>');
    });
  });
});

describe('parseStylesheet', () => {
  const docs = SiteAddress.parse('https://example.com/docs', 'portal.site.url')._unsafeUnwrap();

  // A browser resolves a stylesheet's addresses against the stylesheet; shown in a page, they would resolve against it.
  it('writes each address into the portal from its root and under the path, resolving one against the stylesheet', () => {
    const parsed = parseStylesheet(
      [
        '.a { background: url(../images/a.png) }',
        '.b { background: url("b.png?v=2#x") }',
        '.c { background: url(/images/c.png), url(https://cdn.example.com/c.png), url(data:image/png;base64,AA==) }'
      ].join('\n'),
      '/css/site.css',
      docs
    );

    expect(parsed.shown._unsafeUnwrap().css).to.equal(
      [
        '.a { background: url(/docs/images/a.png) }',
        '.b { background: url("/docs/css/b.png?v=2#x") }',
        '.c { background: url(/docs/images/c.png), url(https://cdn.example.com/c.png), url(data:image/png;base64,AA==) }'
      ].join('\n')
    );
    expect(parsed.files).to.deep.equal([
      { line: 1, address: '../images/a.png' },
      { line: 2, address: 'b.png?v=2#x' },
      { line: 3, address: '/images/c.png' }
    ]);
  });

  it('moves each @font-face out with its address from the portal root, before the path, which the page adds', () => {
    const parsed = parseStylesheet(
      '@font-face { font-family: Acme; src: url(../fonts/acme.woff2) format("woff2"); }\n.bar { font-family: Acme }',
      '/css/site.css',
      docs
    );

    expect(parsed.shown._unsafeUnwrap()).to.deep.equal({
      css: '.bar { font-family: Acme }',
      notices: [],
      fontFaces: ['@font-face { font-family: Acme; src: url(/fonts/acme.woff2) format("woff2"); }']
    });
    expect(parsed.files).to.deep.equal([{ line: 1, address: '../fonts/acme.woff2' }]);
  });

  it('warns of an @import and a rule on :root, and refuses CSS it cannot read, each with its line in the stylesheet', () => {
    const read = (css: string) => parseStylesheet(css, '/css/site.css', null).shown;

    expect(
      read('.a { color: red }\n@import "/css/more.css";\n:root { --brand: red }')._unsafeUnwrap().notices
    ).to.deep.equal([
      { kind: 'importDropped', line: 2 },
      { kind: 'pageSelector', line: 3, selector: ':root', darkMode: false }
    ]);
    expect(read('.a { color: red }\n.b { color: red')._unsafeUnwrapErr()).to.deep.equal([
      { kind: 'unreadableCss', line: 2, reason: 'Unclosed block' }
    ]);
  });
});
