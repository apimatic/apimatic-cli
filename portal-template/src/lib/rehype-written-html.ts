import { defaultTreeAdapter, parseFragment } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { isSpecialLang } from 'shiki/core';
import { bundledLanguages } from 'shiki/langs';

interface HastNode {
  type: string;
  value?: string;
  children?: HastNode[];
}

/** `text` in place of what some HTML holds from `start` to `end`. */
interface Edit {
  start: number;
  end: number;
  text: string;
}

// React takes a tag's name of these alone, and throws for any other when the page renders.
const TAG_NAME_CHARACTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:_.-';

// The class a code block names its language by, as `rehypeCode` reads it.
const LANGUAGE_CLASS = 'language-';

/**
 * Changes a page's HTML as it is written, ahead of `rehype-raw`, where the build would stop over it or the page would
 * not render. Text in angle brackets that is no tag, such as `<jane@example.com>` or the end of `Map<String, Item>`,
 * is written as the text it is. A pasted code block that names a language the portal does not highlight loses the
 * name, and is shown as plain text.
 */
export function rehypeWrittenHtml() {
  const visit = (node: HastNode): void => {
    if (node.type === 'raw' && node.value !== undefined) {
      node.value = applied(editsIn(parseFragment(node.value, { sourceCodeLocationInfo: true })), node.value);
    }
    node.children?.forEach(visit);
  };
  return (page: HastNode): void => visit(page);
}

function editsIn(parent: DefaultTreeAdapterTypes.ParentNode): Edit[] {
  return parent.childNodes
    .filter((node) => defaultTreeAdapter.isElementNode(node))
    .flatMap((element) => {
      const own = isTagName(element.tagName) ? languageEdits(element, parent) : textEdits(element);
      // What a `<template>` holds is kept apart from its children.
      const inside = element.tagName === 'template' ? contentOf(element) : element;
      return [...own, ...editsIn(inside)];
    });
}

const contentOf = (template: DefaultTreeAdapterTypes.Element): DefaultTreeAdapterTypes.ParentNode =>
  defaultTreeAdapter.getTemplateContent(template as DefaultTreeAdapterTypes.Template);

/** Not a name with a `.`, which is read next as a tag and its classes, nor one that ends in `:`, as an address starts. */
function isTagName(name: string): boolean {
  const isText = name.includes('.') || name.endsWith(':');
  return !isText && [...name].every((character) => TAG_NAME_CHARACTERS.includes(character));
}

/** Its `<` as the text it stands for, so the HTML parser reads no tag there. */
function textEdits(element: DefaultTreeAdapterTypes.Element): Edit[] {
  const start = element.sourceCodeLocation?.startTag?.startOffset;
  return start === undefined ? [] : [{ start, end: start + 1, text: '&lt;' }];
}

/** A `<code>` in a `<pre>`, or alone in its piece of HTML, where the `<pre>` may be the piece before it. */
function languageEdits(element: DefaultTreeAdapterTypes.Element, parent: DefaultTreeAdapterTypes.ParentNode): Edit[] {
  const isCodeBlock = element.tagName === 'code' && (!('tagName' in parent) || parent.tagName === 'pre');
  const written = element.sourceCodeLocation?.attrs?.class;
  const classes = element.attrs.find(({ name }) => name === 'class')?.value;
  if (!isCodeBlock || written === undefined || classes === undefined) {
    return [];
  }
  const names = wordsOf(classes);
  const kept = names.filter((name) => !isUnknownLanguage(name));
  if (kept.length === names.length) {
    return [];
  }
  const text = kept.length > 0 ? `class="${kept.join(' ').replaceAll('"', '&quot;')}"` : '';
  return [{ start: written.startOffset, end: written.endOffset, text }];
}

const wordsOf = (text: string): string[] =>
  text
    .replaceAll('\n', ' ')
    .replaceAll('\t', ' ')
    .split(' ')
    .filter((word) => word !== '');

/** As `rehypeCode` decides it, which fails the build over a language Shiki has no grammar for. */
function isUnknownLanguage(className: string): boolean {
  if (!className.startsWith(LANGUAGE_CLASS)) {
    return false;
  }
  const language = className.slice(LANGUAGE_CLASS.length);
  return !isSpecialLang(language) && !(language in bundledLanguages);
}

/** Each edit once, from the end, so that none moves the place of another: the parser opens some tags a second time. */
function applied(edits: Edit[], html: string): string {
  const byStart = new Map(edits.map((edit) => [edit.start, edit]));
  return [...byStart.values()]
    .sort((left, right) => right.start - left.start)
    .reduce((text, { start, end, text: written }) => text.slice(0, start) + written + text.slice(end), html);
}
