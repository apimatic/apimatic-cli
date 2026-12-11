import { once } from 'node:events';

export const terminal = {
  /** Whether a question can be asked at all: a terminal is attached, so a CI job or a pipe never waits on one. */
  isInteractive(): boolean {
    return Boolean(process.stdin.isTTY);
  },

  /** Clack leaves stdin in raw mode, which swallows CTRL+C until it is released. */
  releaseInput(): void {
    if (process.platform !== 'darwin' && terminal.isInteractive()) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
  },

  /** Settles on the first signal that asks a serving command to stop. */
  async interrupted(): Promise<void> {
    await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')]);
  }
};
