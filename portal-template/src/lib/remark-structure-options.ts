import type { StructureOptions } from 'fumadocs-core/mdx-plugins';

const SEARCHED_COMPONENTS = new Set(['File', 'TypeTable', 'Callout', 'Card']);

/** Search reads the text inside a component, and the props of these alone: others hold what no reader sees. */
export const remarkStructureOptions: StructureOptions = {
  filterElement: (node) => SEARCHED_COMPONENTS.has(node.name ?? '')
};
