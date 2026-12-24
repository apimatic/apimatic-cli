/**
 * Takes a page's search text, heading ids and stored Markdown from its source. fumadocs-mdx 15.6 runs the expressions
 * in the page's text for them, on the server, where one that needs the browser, such as `{window.location.host}`, fails
 * the build. The page's contents list still runs those in a heading.
 */
export function remarkStaticOutputs() {
  return (_tree: unknown, file: { data: Record<string, unknown> }) => {
    file.data.unstable_runtimeOutputs = false;
  };
}
