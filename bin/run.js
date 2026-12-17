#!/usr/bin/env node

import { createRequire } from 'node:module';
import process from 'node:process';
import semver from 'semver';

const supported = createRequire(import.meta.url)('../package.json').engines.node;

// Checked before oclif loads, because oclif may not load on an older Node, and npm and pnpm only warn about one.
if (semver.satisfies(process.versions.node, supported)) {
  const { handle, run } = await import('@oclif/core');

  // Not `execute()`: it awaits a flush that never settles once the reader has closed the pipe, and Node exits 13.
  await run(process.argv.slice(2), import.meta.url).catch(handle);
} else {
  process.stderr.write(
    `Error: The APIMatic CLI needs Node ${supported}; this is Node ${process.versions.node}. ` +
      'Upgrade Node from https://nodejs.org/en/download and reinstall the CLI.\n'
  );
  process.exitCode = 1;
}
