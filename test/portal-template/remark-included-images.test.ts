import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'chai';
import { remarkInclude } from 'fumadocs-core/mdx-plugins/remark-include';
import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { remarkIncludedImages } from '../../portal-template/remark-included-images';
import { remarkImageReferences } from '../../portal-template/src/lib/remark-image-references';

describe('the images of included files', () => {
  let project: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'included-images-'));
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  const write = (file: string, contents: string) => {
    const target = path.join(project, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };

  /** `content/guides/setup.mdx` as the later steps receive it, written back as MDX: run in the order the build runs them. */
  const transformed = async (mdx: string): Promise<string> => {
    const processor = remark().use(remarkMdx).use(remarkInclude).use(remarkImageReferences).use(remarkIncludedImages);
    // With `/` on every platform, as the build hands it.
    const file = { path: path.join(project, 'content/guides/setup.mdx').split(path.sep).join('/'), cwd: project };
    const tree = await processor.run(processor.parse(mdx), file);
    return processor.stringify(tree).trim();
  };

  it('are read from the folder of the file, a Markdown image and an <img> alike', async () => {
    write('content/_snippets/note.mdx', '![a](./a.png?v=2 "Title")\n\n<img src=" b.png#top " />\n');

    expect(await transformed('<include>../_snippets/note.mdx</include>\n')).to.equal(
      '![a](../_snippets/a.png?v=2 "Title")\n\n<img src="../_snippets/b.png#top" />'
    );
  });

  it('are left as written when the file is in the page’s own folder, and in the page itself', async () => {
    write('content/guides/_note.mdx', '![a](./a.png)\n\n<img src="b.png" />\n');

    expect(await transformed('![c](./c.png)\n\n<include>./_note.mdx</include>\n')).to.equal(
      '![c](./c.png)\n\n![a](./a.png)\n\n<img src="b.png" />'
    );
  });

  it('are read from a folder below the page’s, its name encoded', async () => {
    write('content/guides/100% my parts/note.mdx', '![a](a%20b.png)\n');

    expect(await transformed('<include>100% my parts/note.mdx</include>\n')).to.equal(
      '![a](./100%25%20my%20parts/a%20b.png)'
    );
  });

  it('are read from the right folder through nested includes, and after them', async () => {
    write('content/_snippets/note.mdx', '<include>deep/step.mdx</include>\n\n![after](./after.png)\n');
    write('content/_snippets/deep/step.mdx', '![step](./step.png)\n\n![up](../up.png)\n');

    expect(await transformed('<include>../_snippets/note.mdx</include>\n\n![page](./page.png)\n')).to.equal(
      '![step](../_snippets/deep/step.png)\n\n![up](../_snippets/up.png)\n\n' +
        '![after](../_snippets/after.png)\n\n![page](./page.png)'
    );
  });

  it('are read from the folder of a file included in part, in a sentence or from the project’s folder', async () => {
    write('content/_snippets/parts.mdx', '![no](./no.png)\n\n## Install\n\n![a](./a.png)\n\n## Next\n');

    expect(await transformed('<include>../_snippets/parts.mdx#install</include>\n')).to.equal(
      '## Install\n\n![a](../_snippets/a.png)'
    );
    expect(await transformed('<include cwd>content/_snippets/parts.mdx#install</include>\n')).to.equal(
      '## Install\n\n![a](../_snippets/a.png)'
    );
    expect(await transformed('See <include>../_snippets/parts.mdx#install</include> here.\n')).to.contain(
      '![a](../_snippets/a.png)'
    );
  });

  it('are read from the folder of a file included in part by a name with a `/`', async () => {
    write('content/_snippets/parts.mdx', '<section id="cli/install">\n\n![a](./a.png)\n\n</section>\n');

    expect(await transformed('<include>../_snippets/parts.mdx#cli/install</include>\n')).to.equal(
      '![a](../_snippets/a.png)'
    );
  });

  it('are read from the folder of a file whose path starts at the page, though its tag has a `cwd={…}`', async () => {
    write('content/_snippets/note.mdx', '![a](./a.png)\n');

    expect(await transformed('<include cwd={true}>../_snippets/note.mdx</include>\n')).to.equal(
      '![a](../_snippets/a.png)'
    );
  });

  it('are left as written when they name no file, or one in the static directory', async () => {
    const images = [
      '![a](/images/a.png)',
      '![b](https://example.com/b.png)',
      '![c](data:image/png;base64,AAAA)',
      '<img src="//cdn.example.com/d.png" />',
      '<img src="" />',
      '<img src={logo} />',
      '<Img src="./e.png" />'
    ].join('\n\n');
    write('content/_snippets/note.mdx', images + '\n');

    expect(await transformed('<include>../_snippets/note.mdx</include>\n')).to.equal(images);
  });

  it('are found by the labels of their own file, and its links are left as written', async () => {
    write(
      'content/_snippets/note.mdx',
      '![a][d]\n\n[a link][d]\n\n## Install\n\n![b][d]\n\n## Labels\n\n[d]: ./snippet.png\n'
    );

    const whole = await transformed('<include>../_snippets/note.mdx</include>\n\n![p][d]\n\n[d]: ./page.png\n');
    expect(whole).to.contain('![a](../_snippets/snippet.png)').and.contain('![p](./page.png)');
    expect(whole).to.contain('[a link][d]').and.contain('[d]: ./snippet.png');

    expect(await transformed('<include>../_snippets/note.mdx#install</include>\n')).to.equal(
      '## Install\n\n![b](../_snippets/snippet.png)'
    );
  });

  it('leave a file shown as code as it is', async () => {
    write('content/_snippets/note.mdx', '![a](./a.png)\n');

    expect(await transformed('<include lang="md">../_snippets/note.mdx</include>\n')).to.equal(
      '```md\n![a](./a.png)\n```'
    );
  });
});
