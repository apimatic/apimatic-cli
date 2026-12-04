import { expect } from 'chai';
import { CustomHtml, HtmlProblem } from '../../../src/types/portal/custom-html';

describe('CustomHtml', () => {
  const shown = (contents: string): string => {
    const parsed = CustomHtml.parse(contents);
    expect(parsed.isOk(), `refused: ${contents}`).to.be.true;
    return parsed._unsafeUnwrap().toString();
  };

  const refused = (contents: string): HtmlProblem[] => CustomHtml.parse(contents)._unsafeUnwrapErr();

  describe('the HTML it shows', () => {
    it('is the HTML as written, a <style> block and character references included', () => {
      const html = [
        '<style>',
        '  .menu > li::after { content: "</div> & <b>"; }',
        '  @media (min-width: 40rem) { .menu { display: flex } }',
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
    it("leaves out every <link>, a font service's and a site stylesheet alike, each with its line", () => {
      const parsed = CustomHtml.parse(
        [
          '<link rel="preconnect" href="https://fonts.googleapis.com">',
          '<link href="https://fonts.googleapis.com/css2?family=Inter&display=swap" rel="stylesheet">',
          '<style>.bar { font-family: Inter, system-ui, sans-serif; }</style>',
          '<nav class="bar">Acme<link rel="stylesheet" href="/css/site.css"></nav>',
          '<template><link rel="stylesheet" href="/css/menu.css"></template>'
        ].join('\n')
      )._unsafeUnwrap();

      expect(parsed.toString()).to.equal(
        '\n\n<style>.bar { font-family: Inter, system-ui, sans-serif; }</style>\n<nav class="bar">Acme</nav>\n' +
          '<template></template>'
      );
      expect(parsed.changes()).to.deep.equal([
        { kind: 'linkDropped', line: 1 },
        { kind: 'linkDropped', line: 2 },
        { kind: 'linkDropped', line: 4 },
        { kind: 'linkDropped', line: 5 }
      ]);
    });

    it('leaves out nothing from a file without a <link>', () => {
      expect(CustomHtml.parse('<nav>Acme</nav>')._unsafeUnwrap().changes()).to.be.empty;
    });

    // Fixed first: what is refused is reported alone, and the file is not shown.
    it('answers what it refuses alone, with a <link> beside it', () => {
      expect(refused('<link rel="stylesheet" href="/site.css">\n<script>menu()</script>')).to.deep.equal([
        { kind: 'script', line: 2 }
      ]);
    });
  });

  describe('what it refuses, each with the line it is written on', () => {
    it('refuses a <script>, in an inline SVG and a <template> as well', () => {
      expect(refused('<nav>\n  <a href="/">Home</a>\n<script>menu()</script>\n</nav>')).to.deep.equal([
        { kind: 'script', line: 3 }
      ]);
      expect(refused('<svg viewBox="0 0 1 1">\n<script>draw()</script>\n</svg>')).to.deep.equal([
        { kind: 'script', line: 2 }
      ]);
      expect(refused('<template>\n\n<script>later()</script></template>')).to.deep.equal([{ kind: 'script', line: 3 }]);
    });

    it('refuses an on... attribute in any case, on the line of the attribute', () => {
      expect(refused('<button\n  type="button"\n  OnClick="toggle()">Menu</button>')).to.deep.equal([
        { kind: 'eventAttribute', line: 3, attribute: 'onclick' }
      ]);
      expect(refused('<img src="/logo.svg" onerror="retry()">')).to.deep.equal([
        { kind: 'eventAttribute', line: 1, attribute: 'onerror' }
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
            '<iframe src="javascript:draw()"></iframe>'
          ].join('\n')
        )
      ).to.deep.equal([
        { kind: 'javascriptAddress', line: 1, attribute: 'href' },
        { kind: 'javascriptAddress', line: 2, attribute: 'href' },
        { kind: 'javascriptAddress', line: 3, attribute: 'href' },
        { kind: 'javascriptAddress', line: 4, attribute: 'xlink:href' },
        { kind: 'javascriptAddress', line: 5, attribute: 'action' },
        { kind: 'javascriptAddress', line: 5, attribute: 'formaction' },
        { kind: 'javascriptAddress', line: 6, attribute: 'src' }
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

    // Written back out with an end tag, which no browser takes as one: the rest of the page would be text.
    it('refuses a <plaintext>', () => {
      expect(refused('<p>(c) Acme</p>\n<plaintext>Terms')).to.deep.equal([{ kind: 'plaintext', line: 2 }]);
    });

    it('refuses everything in one answer, in the order written', () => {
      expect(refused('<body>\n<button onclick="open()">Menu</button>\n<script>menu()</script>')).to.deep.equal([
        { kind: 'pageTag', line: 1, tag: 'body' },
        { kind: 'eventAttribute', line: 2, attribute: 'onclick' },
        { kind: 'script', line: 3 }
      ]);
    });

    it('takes no text for a tag, and no attribute that holds no address for an address', () => {
      const html = [
        '<style>/* <script> and <body> */ .a::before { content: "onclick" }</style>',
        '<textarea><script>not run</script></textarea>',
        '<p title="javascript: the language" data-href="javascript:x()">onclick and javascript:x()</p>',
        '<a href="/guides/javascript:basics">Guide</a>'
      ].join('\n');

      expect(shown(html)).to.contain('<a href="/guides/javascript:basics">Guide</a>');
    });
  });
});
