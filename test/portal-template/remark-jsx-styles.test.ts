import { expect } from 'chai';
import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { remarkJsxStyles } from '../../portal-template/remark-jsx-styles';

describe('the inline styles of the .mdx content pages', () => {
  const processor = remark().use(remarkMdx);

  /** Stands in for the file MDX hands a step, which fails the build at a place in the page. */
  const file = {
    fail: (reason: string, place?: unknown): never => {
      throw Object.assign(new Error(reason), { place });
    }
  };

  /** The page once the step has run, written back as MDX. */
  const transformed = (mdx: string): string => {
    const tree = processor.parse(mdx);
    remarkJsxStyles()(tree, file);
    return processor.stringify(tree);
  };

  // React takes an object for `style`, and throws on the text when the page renders.
  it('writes a style given as text as the object React takes, keeping the other attributes', () => {
    expect(transformed('<div style="margin: 8px 0; -webkit-line-clamp: 2" class="box">Styled</div>\n')).to.equal(
      '<div style={{"margin":"8px 0","WebkitLineClamp":"2"}} class="box">Styled</div>\n'
    );
  });

  it('writes it on a tag inside a line of text, and on a component', () => {
    expect(
      transformed('Inline <span style="color: red">red</span> here.\n\n<Card style="--gap: 12px">\n  Body\n</Card>\n')
    ).to.equal(
      'Inline <span style={{"color":"red"}}>red</span> here.\n\n<Card style={{"--gap":"12px"}}>\n  Body\n</Card>\n'
    );
  });

  // In the browser React sets each property by assignment, which refuses a value with `!important`.
  it('writes a value without its !important, so the style is the same after a page change', () => {
    expect(transformed('<p style="color: red !important; margin: 0 ! IMPORTANT">Red</p>\n')).to.equal(
      '<p style={{"color":"red","margin":"0"}}>Red</p>\n'
    );
  });

  it('writes a style with nothing in it as an object with nothing in it', () => {
    expect(transformed('<div style="">Plain</div>\n')).to.equal('<div style={{}}>Plain</div>\n');
  });

  it('leaves a style given as an object as written, and a tag without one', () => {
    const mdx = '<div style={{ margin: 8 }}>Styled</div>\n\n<div class="box">Plain</div>\n\n<Card title="Style" />\n';

    expect(transformed(mdx)).to.equal(mdx);
  });

  // The step runs on every page of the author's; in a `.md` page a tag is raw HTML, whose style MDX reads itself.
  it("leaves a .md page's style as written", () => {
    const markdown = remark();
    const tree = markdown.parse('<div style="margin: 8px 0">Styled</div>\n');
    remarkJsxStyles()(tree, file);

    expect(markdown.stringify(tree)).to.equal('<div style="margin: 8px 0">Styled</div>\n');
  });

  // MDX compiles this program, not the text the tests above read.
  it('gives MDX the program of the object', () => {
    const tree = processor.parse('<div style="margin: 8px 0" />\n');
    remarkJsxStyles()(tree, file);
    const [styled] = tree.children as unknown as [{ attributes: [{ value: { data: { estree: unknown } } }] }];

    expect(styled.attributes[0].value.data.estree).to.deep.equal({
      type: 'Program',
      sourceType: 'module',
      body: [
        {
          type: 'ExpressionStatement',
          expression: {
            type: 'ObjectExpression',
            properties: [
              {
                type: 'Property',
                kind: 'init',
                method: false,
                shorthand: false,
                computed: false,
                key: { type: 'Literal', value: 'margin' },
                value: { type: 'Literal', value: '8px 0' }
              }
            ]
          }
        }
      ]
    });
  });

  it('fails the build at the tag for a style that is not CSS, with what is wrong', () => {
    const tree = processor.parse('Intro.\n\n<div style="color">Styled</div>\n');

    expect(() => remarkJsxStyles()(tree, file))
      .to.throw('The style "color" is not valid CSS: property missing \':\'.')
      .with.nested.property('place.start.line', 3);
  });

  // A component may take any text for its `style`, such as the name of a look.
  it('leaves a style that is not CSS as written on a component, in a line of text too', () => {
    const mdx = '<Btn style="outline">Go</Btn>\n\nPress <ui.Btn style="ghost" /> to go.\n';

    expect(transformed(mdx)).to.equal(mdx);
  });
});
