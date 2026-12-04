import { useEffect, useRef } from 'react';

// Nothing of the page's styles reaches inside but these two. First in the root, so a `:host` rule of the customer's wins.
const STARTING_STYLES =
  '<style>:host { all: initial; display: block; font-family: var(--portal-font); color: var(--portal-foreground); }</style>';

/** The customer's HTML in a shadow root, so its styles and the portal's leave each other alone. */
export function ShadowHtml({ id, html }: Readonly<{ id: string; html: string }>) {
  const host = useRef<HTMLDivElement>(null);
  const content = STARTING_STYLES + html;
  useEffect(() => {
    if (host.current !== null && host.current.shadowRoot === null) {
      host.current.attachShadow({ mode: 'open' }).innerHTML = content;
    }
  }, [content]);
  return (
    <div id={id} ref={host}>
      {/* Server only: the parser consumes it, so a template rendered in the browser fails hydration (React #418). */}
      {import.meta.env.SSR ? (
        <template {...{ shadowrootmode: 'open' }} dangerouslySetInnerHTML={{ __html: content }} />
      ) : null}
    </div>
  );
}
