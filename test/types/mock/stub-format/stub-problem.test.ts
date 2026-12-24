import { expect } from 'chai';
import { problemsByFile } from '../../../../src/types/mock/stub-format/stub-problem.js';

describe('problemsByFile', () => {
  it('puts the problems of a file together, the files in the order they first appear', () => {
    const grouped = problemsByFile([
      { file: 'b.json', path: '', message: 'first' },
      { file: 'a.json', path: '', message: 'second' },
      { file: 'b.json', path: '', message: 'third' }
    ]);

    expect(grouped).to.deep.equal([
      { file: 'b.json', lines: ['first', 'third'] },
      { file: 'a.json', lines: ['second'] }
    ]);
  });

  for (const [stub, path, line] of [
    [undefined, '', 'broken'],
    [undefined, '/0', '/0: broken'],
    ['two', '', '[two] broken'],
    ['two', '/1/request/path', '[two] /1/request/path: broken']
  ] as const) {
    it(`writes '${line}', each known part in its place and the file left to the heading`, () => {
      const grouped = problemsByFile([{ file: 'a.json', stub, path, message: 'broken' }]);

      expect(grouped).to.deep.equal([{ file: 'a.json', lines: [line] }]);
    });
  }

  it('answers no file for no problem', () => {
    expect(problemsByFile([])).to.deep.equal([]);
  });
});
