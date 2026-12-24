import fs from 'fs';
import path from 'path';
import { expect } from 'chai';
import { isSnippet } from '../../src/types/portal/portal-navigation';

/** Fumadocs reads the `files` patterns only as literals, so the docs collection can't call the CLI's own rule. */
describe('the content files the docs collection reads', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'portal-template', 'src', 'lib', 'source.ts'), 'utf8');
  const [docs, meta] = [...source.matchAll(/files: \[([^\]]*)\]/g)].map(([, list]) =>
    [...list.matchAll(/'([^']*)'/g)].map(([, pattern]) => pattern)
  );

  const reads = (patterns: string[], file: string): boolean => {
    const matches = (pattern: string) => path.posix.matchesGlob(file, pattern);
    const isLeftOut = patterns.some((pattern) => pattern.startsWith('!') && matches(pattern.slice(1)));
    return !isLeftOut && patterns.some((pattern) => !pattern.startsWith('!') && matches(pattern));
  };

  const folders = ['', 'guides/', '_snippets/', 'guides/_parts/', '_snippets/deep/', 'set_up/', '(group)/'];
  const isKept = (file: string) => file.split('/').some(isSnippet);

  it('are the pages the CLI takes for pages', () => {
    const files = folders.flatMap((folder) =>
      ['index.md', 'set_up.mdx', '_index.md', '_note.mdx'].map((name) => folder + name)
    );

    expect(files.filter((file) => reads(docs, file))).to.deep.equal(files.filter((file) => !isKept(file)));
  });

  it('are the nav.json files the CLI checks', () => {
    const files = folders.map((folder) => `${folder}nav.json`);

    expect(files.filter((file) => reads(meta, file))).to.deep.equal(files.filter((file) => !isKept(file)));
  });
});
