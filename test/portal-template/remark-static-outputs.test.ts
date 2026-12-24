import { expect } from 'chai';
import { remarkHeading, remarkStructure } from 'fumadocs-core/mdx-plugins';
import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { remarkStaticOutputs } from '../../portal-template/src/lib/remark-static-outputs';

describe('what a page gives search', () => {
  /** The code a page exports its search text as, compiled as fumadocs-mdx compiles it. */
  const exportOf = async (markdown: string): Promise<string> => {
    const processor = remark()
      .use(remarkMdx)
      .use(remarkStaticOutputs)
      .use(remarkHeading, { generateToc: false })
      .use(remarkStructure, { exportAs: 'structuredData' });
    const file = { value: markdown, data: { unstable_runtimeOutputs: true } };
    return JSON.stringify(await processor.run(processor.parse(markdown), file));
  };

  it('is its source, the expressions in it as written', async () => {
    const page = await exportOf('## Version {1 + 1}\n\nYou are on {window.location.host}.\n');

    expect(page).to.contain('"value":"You are on {window.location.host}."');
    expect(page).to.contain('"value":"version-1--1"');
  });
});
