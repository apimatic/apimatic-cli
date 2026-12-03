import { useEffect, useRef } from 'react';

/** The customer's HTML in a shadow root, so its styles and the portal's leave each other alone. */
export function ShadowHtml({ id, html }: Readonly<{ id: string; html: string }>) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (host.current !== null && host.current.shadowRoot === null) {
      host.current.attachShadow({ mode: 'open' }).innerHTML = html;
    }
  }, [html]);
  return (
    <div id={id} ref={host}>
      {/* Server only: the parser consumes it, so a template rendered in the browser fails hydration (React #418). */}
      {import.meta.env.SSR ? (
        <template {...{ shadowrootmode: 'open' }} dangerouslySetInnerHTML={{ __html: html }} />
      ) : null}
    </div>
  );
}
