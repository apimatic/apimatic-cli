import { FilePath } from '../types/file/filePath.js';
import { execa } from 'execa';
import os from 'os';
import { spawn } from 'child_process';
import open from 'open';
import { UrlPath } from '../types/file/urlPath.js';
import isInCi from 'is-in-ci';
import { DirectoryPath } from '../types/file/directoryPath.js';

export class LauncherService {
  public async openFolderInIde(directoryPath: DirectoryPath, fileToOpen: FilePath): Promise<boolean> {
    if (isInCi) return false;
    try {
      const args = [directoryPath.toString(), fileToOpen.toString()];
      await execa('code', args);
      return true;
    } catch {
      return false;
    }
  }

  public async openDirectory(directoryPath: DirectoryPath): Promise<void> {
    await this.openPath(directoryPath.toString());
  }

  public async openDirectoryInEditorOrFileExplorer(directoryPath: DirectoryPath, fileToOpen: FilePath): Promise<void> {
    if (isInCi) return;
    if (!(await this.openFolderInIde(directoryPath, fileToOpen))) {
      await this.openDirectory(directoryPath);
    }
  }

  private async openPath(targetPath: string): Promise<void> {
    // Determine the command and args without using the shell
    let command: string;
    let args: string[];

    switch (os.platform()) {
      case 'win32':
        command = 'cmd';
        args = ['/c', 'start', '', targetPath];
        break;
      case 'darwin':
        command = 'open';
        args = [targetPath];
        break;
      default:
        command = 'xdg-open';
        args = [targetPath];
        break;
    }

    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true });
      child.unref(); // Let it run without blocking
    } catch {
      // Silently ignore errors
    }
  }

  public openUrlInBrowser(url: UrlPath) {
    if (isInCi) return;
    return this.openUrlInBrowserEvenInCi(url);
  }

  // Browser login is the user's own request, so a CI variable in their shell does not stop it.
  public openUrlInBrowserEvenInCi(url: UrlPath) {
    try {
      return open(url.toString());
    } catch {
      // Silently ignore errors
    }
  }
}
