import type { Document } from 'fumadocs-openapi';
import { isJsonObject } from './json';
import { OPERATION_METHODS, UNDOCUMENTED_METHODS } from './openapi-methods';

type Json = Record<string, unknown>;

/**
 * Leaves out the operations marked `x-internal: true`. Filtering the document rather than the
 * generated pages is what keeps one out of everything built from it: no page, no sidebar row,
 * no emptied tag folder, and no trace of it or its tag in another page's payload. Returns the
 * very document it was given when nothing is left out, and modifies nothing it was given.
 */
export function withoutInternalOperations(document: Document): Document {
  const root = document as unknown as Json;
  const paths = pathItemsShown(root, root.paths);
  const webhooks = pathItemsShown(root, root.webhooks);
  if (paths === root.paths && webhooks === root.webhooks) {
    return document;
  }
  const shown: Json = { ...root };
  if (paths !== root.paths) shown.paths = paths;
  if (webhooks !== root.webhooks) shown.webhooks = webhooks;
  withoutEmptiedTags(root, shown);
  return shown as unknown as Document;
}

/** Leaves out the methods the portal has no pages for, which Fumadocs would write, and each tag they alone used. */
export function withoutUndocumentedMethods(document: Document): Document {
  const root = document as unknown as Json;
  const shown: Json = { ...root };
  for (const field of ['paths', 'webhooks']) {
    const items = root[field];
    if (isJsonObject(items)) {
      shown[field] = Object.fromEntries(Object.entries(items).map(([key, item]) => [key, documentedMethods(item)]));
    }
  }
  withoutEmptiedTags(root, shown);
  return shown as unknown as Document;
}

function documentedMethods(item: unknown): unknown {
  return isJsonObject(item)
    ? Object.fromEntries(Object.entries(item).filter(([field]) => !UNDOCUMENTED_METHODS.includes(field)))
    : item;
}

/** The map as given when nothing in it is hidden, else a copy without what is. */
function pathItemsShown(root: Json, items: unknown): unknown {
  if (!isJsonObject(items)) {
    return items;
  }
  let changed = false;
  const kept: Json = {};
  for (const [key, item] of Object.entries(items)) {
    const shown = pathItemShown(root, item);
    if (shown !== item) changed = true;
    if (shown !== undefined) kept[key] = shown;
  }
  return changed ? kept : items;
}

/**
 * The path item as given when none of its operations is hidden, a copy without them when some
 * are, or undefined when none is left. A path item that is a reference into the document is
 * followed, and inlined only when something in it is hidden: another path may share it.
 */
function pathItemShown(root: Json, item: unknown): unknown {
  const resolved = resolvePathItem(root, item);
  if (resolved === undefined) {
    return item;
  }
  // A whole path can be marked internal, as a single operation can.
  if (isInternal(resolved)) {
    return undefined;
  }
  if (!operationsOf(resolved).some(isInternal)) {
    return item;
  }
  const copy = withoutInternal(resolved);
  return holdsOperation(copy) ? copy : undefined;
}

function withoutInternal(item: Json): Json {
  const isShown = (operation: unknown) => !isJsonObject(operation) || !isInternal(operation);
  const copy: Json = { ...item };
  for (const method of OPERATION_METHODS) {
    if (!isShown(copy[method])) delete copy[method];
  }
  if (isJsonObject(item.additionalOperations)) {
    const additional = Object.fromEntries(
      Object.entries(item.additionalOperations).filter(([, operation]) => isShown(operation))
    );
    if (Object.keys(additional).length > 0) copy.additionalOperations = additional;
    else delete copy.additionalOperations;
  }
  return copy;
}

function holdsOperation(item: Json): boolean {
  return OPERATION_METHODS.some((method) => isJsonObject(item[method])) || isJsonObject(item.additionalOperations);
}

function operationsOf(item: Json): Json[] {
  const additional = isJsonObject(item.additionalOperations) ? Object.values(item.additionalOperations) : [];
  return [...OPERATION_METHODS.map((method) => item[method]), ...additional].filter(isJsonObject);
}

/**
 * The path item as it reads once every `#/` reference is followed, the fields written beside
 * each one winning over what it points to, as OpenAPI 3.1 has it and Fumadocs reads it: a
 * split specification reaches a path item through a component that is itself a reference into
 * the bundled files. Undefined for anything that is no object. A reference that cannot be
 * followed is left in place, with what was found on the way.
 */
function resolvePathItem(root: Json, item: unknown, seen = new Set<string>()): Json | undefined {
  if (!isJsonObject(item)) {
    return undefined;
  }
  const { $ref, ...siblings } = item;
  if (typeof $ref !== 'string' || seen.has($ref)) {
    return item;
  }
  seen.add($ref);
  const target = resolvePathItem(root, resolveLocal(root, $ref), seen);
  return target === undefined ? item : { ...target, ...siblings };
}

function isInternal(node: Json): boolean {
  return node['x-internal'] === true;
}

// Every page's payload carries the document's tags, so a hidden section's name would still reach the reader.
function withoutEmptiedTags(root: Json, shown: Json): void {
  const kept = tagsUsed(shown);
  const emptied = new Set([...tagsUsed(root)].filter((name) => !kept.has(name)));
  if (emptied.size === 0) {
    return;
  }
  let gone = new Set<string>();
  if (Array.isArray(shown.tags)) {
    gone = tagsThatGo(shown.tags, emptied, kept);
    shown.tags = shown.tags.filter((tag) => !isNamedIn(tag, gone));
  }
  // A tag stands for its operations here, so one kept in `tags` only as a group goes all the same.
  const dropped = new Set([...emptied, ...gone]);
  if (Array.isArray(shown['x-tagGroups'])) {
    shown['x-tagGroups'] = (shown['x-tagGroups'] as unknown[]).flatMap((group) => {
      if (!isJsonObject(group) || !Array.isArray(group.tags)) return [group];
      const tags = group.tags.filter((name) => typeof name !== 'string' || !dropped.has(name));
      return tags.length > 0 ? [{ ...group, tags }] : [];
    });
  }
}

/** The names in `tags` that go: those only removed operations carried, and groups left holding none of the rest. */
function tagsThatGo(tags: unknown[], emptied: Set<string>, kept: Set<string>): Set<string> {
  const groups = new Set(tags.flatMap(parentOf).filter((name) => !kept.has(name)));
  const names = tags.map(nameOf).filter((name): name is string => name !== undefined);
  // Grown up from the tags that stay regardless, so a cycle of groups holds nothing up on its own.
  const staying = new Set(names.filter((name) => !emptied.has(name) && !groups.has(name)));
  let size = -1;
  while (staying.size !== size) {
    size = staying.size;
    for (const tag of tags) {
      const name = nameOf(tag);
      if (name === undefined || staying.has(name)) parentOf(tag).forEach((parent) => staying.add(parent));
    }
  }
  return new Set(names.filter((name) => !staying.has(name)));
}

function nameOf(tag: unknown): string | undefined {
  return isJsonObject(tag) && typeof tag.name === 'string' ? tag.name : undefined;
}

function isNamedIn(tag: unknown, names: Set<string>): boolean {
  const name = nameOf(tag);
  return name !== undefined && names.has(name);
}

function parentOf(tag: unknown): string[] {
  return isJsonObject(tag) && typeof tag.parent === 'string' ? [tag.parent] : [];
}

function tagsUsed(document: Json): Set<string> {
  const tags = [document.paths, document.webhooks]
    .flatMap((items) => (isJsonObject(items) ? Object.values(items) : []))
    .flatMap((item) => operationsOf(resolvePathItem(document, item) ?? {}))
    .flatMap((operation): unknown[] => (Array.isArray(operation.tags) ? operation.tags : []));
  return new Set(tags.filter((tag): tag is string => typeof tag === 'string'));
}

/** A JSON pointer into the document itself, such as `#/components/pathItems/Pets`. */
function resolveLocal(root: Json, ref: string): unknown {
  if (!ref.startsWith('#/')) {
    return undefined;
  }
  let node: unknown = root;
  for (const token of ref.slice(2).split('/')) {
    if (!isJsonObject(node)) return undefined;
    let key: string;
    try {
      key = decodeURIComponent(token);
    } catch {
      // A stray `%`: no key of the document is spelt that way, so the reference leads nowhere.
      return undefined;
    }
    node = node[key.replaceAll('~1', '/').replaceAll('~0', '~')];
  }
  return node;
}
