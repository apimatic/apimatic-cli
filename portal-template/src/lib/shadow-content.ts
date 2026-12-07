// First in the root, so a `:host` rule of the customer's wins.
const STARTING_STYLES =
  '<style>:host { all: initial; display: block; font-family: var(--portal-font); color: var(--portal-foreground); } ' +
  ':host > [data-theme="dark"] { color-scheme: dark; } :host > [data-theme="light"] { color-scheme: light; }</style>';

/** The starting styles, the customer's HTML in the mode wrapper, and a script that sets its mode before first paint. */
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
