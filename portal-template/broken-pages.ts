import type { Plugin } from 'vite';

/**
 * Keeps the preview running when a page doesn't compile. fumadocs-mdx 15.6 leaves that failure unhandled as well as
 * answering the request with it, which ends the process; 16.1 doesn't, and needs Node 22.15.
 */
export function brokenPages(): Plugin {
  return {
    name: 'apimatic:broken-pages',
    apply: 'serve',
    configureServer(server) {
      const report = (reason: unknown) => {
        server.config.logger.error(reason instanceof Error ? reason.stack ?? reason.message : String(reason));
      };
      process.on('unhandledRejection', report);
      server.httpServer?.once('close', () => process.off('unhandledRejection', report));
    }
  };
}
