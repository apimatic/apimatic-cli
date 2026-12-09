// First in the root, so a `:host` rule of the customer's wins.
const STARTING_STYLES =
  '<style>:host { all: initial; display: block; font-family: var(--portal-font); color: var(--portal-foreground); } ' +
  ':host > [data-theme="dark"] { color-scheme: dark; } :host > [data-theme="light"] { color-scheme: light; }</style>';

// Written into the root as text, so it reads nothing of this module; `document.currentScript` is null in a shadow root.
export function setMode(hostId: string): void {
  const root = document.getElementById(hostId)?.shadowRoot;
  const wrapper = root?.querySelector<HTMLElement>('[data-theme]');
  if (!root || !wrapper) return;
  const mode = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  wrapper.className = mode;
  wrapper.dataset.theme = mode;
  root.querySelector('script[data-portal-mode]')?.remove();
}

/** The starting styles, the customer's HTML in the mode wrapper, and a script that sets its mode before first paint. */
export function shadowContent(hostId: string, html: string): string {
  return (
    `${STARTING_STYLES}<div class="light" data-theme="light" style="display: contents">${html}</div>` +
    `<script data-portal-mode>(${setMode.toString()})(${JSON.stringify(hostId)})</script>`
  );
}
