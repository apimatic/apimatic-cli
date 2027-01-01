import styleToJs from 'style-to-js';

/**
 * A `style` written as text, as the object React takes, read by the parser MDX gives a raw tag's `style` to. Throws
 * for text that is not CSS, as that parser does.
 */
export function styleObject(style: string): Record<string, string> {
  const read: Record<string, string> = styleToJs(style, { reactCompat: true });
  return Object.fromEntries(Object.entries(read).map(([name, value]) => [name, withoutImportant(value)]));
}

/** In the browser React sets a property by assignment, which refuses `!important`: the value would hold on a first load alone. */
function withoutImportant(value: string): string {
  const mark = value.lastIndexOf('!');
  const isImportant = mark !== -1 && value.slice(mark + 1).trim().toLowerCase() === 'important';
  return isImportant ? value.slice(0, mark).trimEnd() : value;
}
