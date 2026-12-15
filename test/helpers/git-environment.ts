import fs from 'node:fs';
import path from 'node:path';
import { withEnvironment } from './environment.js';

/** An empty global git config in `directory`, so a developer's own `core.hooksPath` cannot move the hooks a test writes; answers the restore. */
export function emptyGlobalGitConfig(directory: string): () => void {
  const file = path.join(directory, 'gitconfig');
  fs.writeFileSync(file, '');
  return withEnvironment('GIT_CONFIG_GLOBAL', file);
}

/** `directory` as the home directory git expands `~` to; answers the restore. */
export function withHome(directory: string): () => void {
  return withEnvironment('HOME', directory);
}
