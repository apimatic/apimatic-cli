import { renderToReadableStream } from 'react-dom/server';
import {
  RouterServer,
  createSsrStreamResponse,
  defineHandlerCallback,
  getSsrStatus,
  transformReadableStreamWithRouter
} from '@tanstack/react-router/ssr/server';
import { createStartHandler } from '@tanstack/react-start/server';

// TanStack's own handler starts streaming before every Suspense boundary resolves, leaving placeholders in prerendered pages.
// The boundaries wait only on local modules (a page's content, the playground's chunk), so the wait needs no timeout.
const renderWhenAllReady = defineHandlerCallback(async ({ request, router, responseHeaders }) => {
  const stream = await renderToReadableStream(<RouterServer router={router} />, {
    signal: request.signal,
    nonce: router.options.ssr?.nonce,
    progressiveChunkSize: Number.POSITIVE_INFINITY
  });
  await stream.allReady;
  const body = transformReadableStreamWithRouter(router, stream, {
    signal: request.signal,
    rendererSafePoint: 'script-close'
  });
  return createSsrStreamResponse(
    router,
    new Response(body, { status: getSsrStatus(router), headers: responseHeaders })
  );
});

export default { fetch: createStartHandler(renderWhenAllReady) };
