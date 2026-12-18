import { expect } from 'chai';
import { DirectoryPath } from '../../../src/types/file/directoryPath.js';
import { FileName } from '../../../src/types/file/fileName.js';
import { FilePath } from '../../../src/types/file/filePath.js';
import { decideMcp, recordedBy, shippedBy } from '../../../src/types/plugin/mcp-decision.js';
import { McpRead } from '../../../src/types/plugin/mcp-read.js';
import { McpServersFile } from '../../../src/types/plugin/mcp-servers-file.js';

describe('decideMcp', () => {
  const path = new FilePath(new DirectoryPath('acme', 'src', 'plugin-resources', 'mcp'), new FileName('mcp.json'));
  const file = McpServersFile.from([
    { name: 'acme-docs', type: 'http', url: 'https://docs.acme.com/mcp', kind: ['docs'], description: 'Guides.' }
  ]);
  const findings = [{ field: null, problem: 'is not valid JSON' }];
  const missing = McpRead.missing(path);
  const invalid = McpRead.invalid(path, findings);
  const valid = McpRead.valid(path, file);
  const inTerminal = { interactive: true, selfHosted: false };
  const inPipeline = { interactive: false, selfHosted: false };
  const selfHosted = { interactive: true, selfHosted: true };

  describe('with the switch on', () => {
    it('ships a file it can use, with or without a terminal', () => {
      expect(decideMcp('on', valid, inTerminal)).to.deep.equal({ kind: 'ships', file });
      expect(decideMcp('on', valid, inPipeline)).to.deep.equal({ kind: 'ships', file });
    });

    it('has no file to ship when it is not there', () => {
      expect(decideMcp('on', missing, inTerminal)).to.deep.equal({ kind: 'missing', path });
    });

    it('carries what is wrong with a file it cannot use', () => {
      expect(decideMcp('on', invalid, inPipeline)).to.deep.equal({ kind: 'invalid', path, findings });
    });

    // That engine reads no resources: a file it would never open is not a reason to stop the run.
    it('leaves the servers out on a self-hosted engine, whatever the file', () => {
      expect(decideMcp('on', valid, selfHosted)).to.deep.equal({ kind: 'leftOut' });
      expect(decideMcp('on', missing, selfHosted)).to.deep.equal({ kind: 'leftOut' });
      expect(decideMcp('on', invalid, selfHosted)).to.deep.equal({ kind: 'leftOut' });
    });
  });

  describe('for a project that was never asked', () => {
    it('asks in a terminal, whatever the file', () => {
      expect(decideMcp('unasked', missing, inTerminal)).to.deep.equal({ kind: 'asks' });
      expect(decideMcp('unasked', valid, inTerminal)).to.deep.equal({ kind: 'asks' });
    });

    it('leaves a file out, and says so, where there is no terminal to ask in', () => {
      expect(decideMcp('unasked', valid, inPipeline)).to.deep.equal({ kind: 'ignored', path });
      expect(decideMcp('unasked', invalid, inPipeline)).to.deep.equal({ kind: 'ignored', path });
    });

    it('has nothing to say without a file', () => {
      expect(decideMcp('unasked', missing, inPipeline)).to.deep.equal({ kind: 'none' });
    });

    it('is not asked on a self-hosted engine, and is told nothing of a file', () => {
      expect(decideMcp('unasked', valid, selfHosted)).to.deep.equal({ kind: 'none' });
    });
  });

  describe('with the switch off', () => {
    it('leaves a file out and says so', () => {
      expect(decideMcp('off', valid, inTerminal)).to.deep.equal({ kind: 'ignored', path });
    });

    it('has nothing to say without a file, or on a self-hosted engine', () => {
      expect(decideMcp('off', missing, inTerminal)).to.deep.equal({ kind: 'none' });
      expect(decideMcp('off', valid, selfHosted)).to.deep.equal({ kind: 'none' });
    });
  });

  describe('shippedBy', () => {
    it('is the file of a switch that is on, or of a yes', () => {
      expect(shippedBy({ kind: 'ships', file })).to.equal(file);
      expect(shippedBy({ kind: 'added', file })).to.equal(file);
    });

    it('is nothing for a no, a yes given up on, or a file left out', () => {
      expect(shippedBy({ kind: 'declined' })).to.be.undefined;
      expect(shippedBy({ kind: 'deferred' })).to.be.undefined;
      expect(shippedBy({ kind: 'ignored', path })).to.be.undefined;
      expect(shippedBy({ kind: 'leftOut' })).to.be.undefined;
      expect(shippedBy({ kind: 'none' })).to.be.undefined;
    });
  });

  describe('recordedBy', () => {
    it('is the servers of a yes, and off for a no', () => {
      expect(recordedBy({ kind: 'added', file })).to.equal(1);
      expect(recordedBy({ kind: 'declined' })).to.equal('off');
    });

    it('is nothing where the run wrote no answer', () => {
      expect(recordedBy({ kind: 'deferred' })).to.be.undefined;
      expect(recordedBy({ kind: 'ships', file })).to.be.undefined;
      expect(recordedBy({ kind: 'none' })).to.be.undefined;
    });
  });
});
