import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ok } from 'neverthrow';
import sinon from 'sinon';
import { SDK_ARCHIVE_NAME, SdkGenerationService } from '../../src/infrastructure/services/sdk-generation-service.js';
import { ZipService } from '../../src/infrastructure/zip-service.js';
import { SdkGeneratePrompts } from '../../src/prompts/sdk/generate.js';
import { DirectoryPath } from '../../src/types/file/directoryPath.js';
import { FileName } from '../../src/types/file/fileName.js';
import { FilePath } from '../../src/types/file/filePath.js';

export type Files = Record<string, string>;

export function writeFiles(directory: string, files: Files): void {
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(directory, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
}

/**
 * A project with a spec at `root`, and a generation service that answers as the engine does: an
 * archive whose `sdk.zip` holds whatever `generates` was last given. The stubs last until `sinon.restore()`.
 */
export function stubSdkGeneration(root: string): {
  generates: (files: Files) => Promise<void>;
  generateSdk: sinon.SinonStub;
  /** Every entry of the spec archive the service was last handed, which is gone once the run ends. */
  uploaded: () => string[];
} {
  writeFiles(root, { 'src/spec/openapi.json': '{}' });
  sinon.stub(SdkGeneratePrompts.prototype, 'generateSdk').callsFake((fn) => fn);
  const generateSdk = sinon.stub(SdkGenerationService.prototype, 'generateSdk');
  let uploaded: string[] = [];
  return {
    generateSdk,
    uploaded: () => uploaded,
    generates: async (files) => {
      const scratch = new DirectoryPath(fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-generated-')));
      try {
        writeFiles(scratch.join('sdk').toString(), files);
        const zipService = new ZipService();
        const sdk = new FilePath(scratch.join('outputs'), new FileName(SDK_ARCHIVE_NAME));
        fs.mkdirSync(scratch.join('outputs').toString());
        (await zipService.archive(scratch.join('sdk'), sdk))._unsafeUnwrap();
        const answer = new FilePath(scratch, new FileName('answer.zip'));
        (await zipService.archive(scratch.join('outputs'), answer))._unsafeUnwrap();
        const bytes = new Uint8Array(fs.readFileSync(answer.toString()));
        generateSdk.callsFake((spec: FilePath) => {
          uploaded = new AdmZip(spec.toString()).getEntries().map((entry) => entry.entryName);
          return Promise.resolve(ok(bytes));
        });
      } finally {
        fs.rmSync(scratch.toString(), { recursive: true, force: true });
      }
    }
  };
}
