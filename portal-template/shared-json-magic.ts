import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

const MAGIC_PROXY = '@scalar/json-magic/magic-proxy';

// Under npm the sampler has its own json-magic, whose `getRaw` misses fumadocs-openapi's proxies (apimatic-io#2332).
export function sharedJsonMagic(portalProjectDirectory: string): Plugin {
  const fumadocsOpenapi = fs.realpathSync.native(
    path.join(portalProjectDirectory, 'node_modules', 'fumadocs-openapi', 'package.json')
  );
  return {
    name: 'apimatic:shared-json-magic',
    // Vite's own resolver answers before any plugin without it.
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (source !== MAGIC_PROXY || importer === undefined || !isWithinJsonSchema(importer)) return null;
      return this.resolve(source, fumadocsOpenapi, { ...options, skipSelf: true });
    }
  };
}

function isWithinJsonSchema(file: string): boolean {
  return file.split(path.win32.sep).join('/').includes('/node_modules/@fumadocs/json-schema/');
}
