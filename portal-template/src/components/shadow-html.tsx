import { useEffect, useRef } from 'react';
import { shadowContent } from '@/lib/shadow-content';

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
    const wrapper = element.shadowRoot?.querySelector<HTMLElement>('[data-theme]');
    if (!wrapper) return;
    // Set here too: a mount in the browser runs no script from `innerHTML`, and the reader may flip the switch.
    const follow = () => {
      const mode = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
      wrapper.className = mode;
      wrapper.dataset.theme = mode;
    };
    follow();
    const watcher = new MutationObserver(follow);
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => watcher.disconnect();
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
