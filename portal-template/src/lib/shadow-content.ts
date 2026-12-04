// Nothing of the page's styles reaches inside but the font and the text colour; first in the root, so a `:host` rule
// of the customer's wins. The wrapper's mode decides how the browser draws an unstyled control.
const STARTING_STYLES =
  '<style>:host { all: initial; display: block; font-family: var(--portal-font); color: var(--portal-foreground); } ' +
  ':host > [data-theme="dark"] { color-scheme: dark; } :host > [data-theme="light"] { color-scheme: light; }</style>';

/**
 * What a header or footer's shadow root holds: our starting styles, then the customer's HTML in a wrapper that carries
 * the portal's colour mode as `.dark` or `.light` and `data-theme`. The prerendered wrapper says light; the script
 * after it copies the mode the theme script has put on `<html>` before the page is first drawn, then removes itself.
 */
export function shadowContent(hostId: string, html: string): string {
  // `document.currentScript` is null for a script in a shadow root, so it finds its way by the host's id.
  const setMode =
    `var r=document.getElementById(${JSON.stringify(hostId)}).shadowRoot,w=r.querySelector("[data-theme]"),` +
    `m=document.documentElement.classList.contains("dark")?"dark":"light";w.className=m;w.dataset.theme=m;` +
    `r.querySelector("script[data-portal-mode]").remove();`;
  return (
    `${STARTING_STYLES}<div class="light" data-theme="light" style="display: contents">${html}</div>` +
    `<script data-portal-mode>${setMode}</script>`
  );
}
