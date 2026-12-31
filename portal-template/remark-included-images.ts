import path from 'node:path';
import { filePathOf, imgSource } from './remark-jsx-images';
import type { RemarkProcessor } from './src/lib/remark-image-references';

/** An mdast node, as far as an `<include>` and the images of the file it brings in go. */
interface MarkdownNode {
  type: string;
  name?: string | null;
  value?: string;
  url?: string;
  attributes?: { type: string; name?: string; value?: unknown }[];
  children?: MarkdownNode[];
}

interface Include {
  path: string;
  isFromCwd: boolean;
}

/** Has an included file's relative images read from that file's own folder: see `.ai/instructions.md`. */
export function remarkIncludedImages(this: RemarkProcessor) {
  const includes = new WeakMap<MarkdownNode, Include>();
  const note = (node: MarkdownNode, parent?: MarkdownNode) => {
    if (node.name === 'include') {
      const include = includeOf(node);
      includes.set(node, include);
      // `remarkInclude` fills the paragraph instead, unless MDX has taken the tag out of it by then.
      if (parent?.type === 'paragraph') includes.set(parent, include);
    }
    node.children?.forEach((child) => note(child, node));
  };
  // As each file is parsed, since `remarkInclude` empties the tag and keeps nothing of its path.
  (this.data().fromMarkdownExtensions ??= []).push({ transforms: [(tree: MarkdownNode) => note(tree)] });

  return (tree: MarkdownNode, { dirname, cwd }: { dirname?: string; cwd: string }) => {
    if (dirname === undefined) return;
    const visit = (node: MarkdownNode, directory: string) => {
      const include = node.type === 'root' ? includes.get(node) : undefined;
      const own =
        include === undefined
          ? directory
          : path.dirname(path.resolve(include.isFromCwd ? cwd : directory, include.path));
      // Relative, as the page's folder comes with `/` on Windows and the resolved one with `\`.
      const folder = path.relative(dirname, own).replaceAll(path.sep, '/');
      if (folder !== '') moveImage(node, folder);
      node.children?.forEach((child) => visit(child, own));
    };
    visit(tree, dirname);
  };
}

/** Read as `remarkInclude` reads it, which takes no notice of a `cwd={…}`. */
function includeOf(node: MarkdownNode): Include {
  const specifier = textOf(node).trim();
  const section = specifier.lastIndexOf('#');
  return {
    path: section === -1 ? specifier : specifier.slice(0, section),
    isFromCwd:
      node.attributes?.some(({ name, value }) => name === 'cwd' && (value === null || typeof value === 'string')) ??
      false
  };
}

const textOf = (node: MarkdownNode): string => node.value ?? (node.children ?? []).map(textOf).join('');

/** Images alone: a definition may be a link's too, and remark-image-references.ts has written each image's inline. */
function moveImage(node: MarkdownNode, folder: string): void {
  if (node.type === 'image' && node.url !== undefined) node.url = moved(node.url, folder);
  const source = imgSource(node);
  if (source !== undefined) source.attribute.value = moved(source.address, folder);
}

function moved(url: string, folder: string): string {
  const file = filePathOf(url);
  if (file === null || file.startsWith('/')) return url;
  const address = path.posix.join(encodeURI(folder), file) + url.slice(file.length);
  return address.startsWith('.') ? address : `./${address}`;
}
