import { useEffect, useRef } from 'react';
import { setMode, shadowContent } from '@/lib/shadow-content';

/** The customer's HTML in a shadow root, so its styles and the portal's leave each other alone. */
export function ShadowHtml({ id, html }: Readonly<{ id: string; html: string }>) {
  const host = useRef<HTMLDivElement>(null);
  const content = shadowContent(id, html);
  // What the root holds, the server's at first: compared with `innerHTML`, which the parser rewrites, it never matches.
  const shown = useRef(content);
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    // A save of the file under `portal serve` arrives as new HTML for a root already there.
    if (element.shadowRoot === null) element.attachShadow({ mode: 'open' }).innerHTML = content;
    else if (shown.current !== content) element.shadowRoot.innerHTML = content;
    shown.current = content;
    // Set here too: a mount in the browser runs no script from `innerHTML`, and the reader may flip the switch.
    setMode(id);
    const watcher = new MutationObserver(() => setMode(id));
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => watcher.disconnect();
  }, [content, id]);
  return (
    <div id={id} ref={host}>
      {/* Server only: the parser consumes it, so a template rendered in the browser fails hydration (React #418). */}
      {import.meta.env.SSR ? (
        <template {...{ shadowrootmode: 'open' }} dangerouslySetInnerHTML={{ __html: content }} />
      ) : null}
    </div>
  );
}
