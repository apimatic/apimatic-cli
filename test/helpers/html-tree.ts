import { defaultTreeAdapter, DefaultTreeAdapterTypes } from 'parse5';

type Element = DefaultTreeAdapterTypes.Element;

/** The elements directly under `node`, without its text and comments. */
export function childElements(node: DefaultTreeAdapterTypes.ParentNode): Element[] {
  return node.childNodes.filter((child) => defaultTreeAdapter.isElementNode(child));
}

/** Every element under `node`, in the order a page lists them. */
export function elementsIn(node: DefaultTreeAdapterTypes.ParentNode): Element[] {
  return childElements(node).flatMap((element) => [element, ...elementsIn(element)]);
}

export function attribute(element: Element, name: string): string | null {
  return element.attrs.find((attr) => attr.name === name)?.value ?? null;
}

/** The text `node` holds, its elements' included. */
export function textOf(node: DefaultTreeAdapterTypes.ParentNode): string {
  return node.childNodes
    .map((child) => {
      if (defaultTreeAdapter.isTextNode(child)) return child.value;
      return defaultTreeAdapter.isElementNode(child) ? textOf(child) : '';
    })
    .join('');
}

/** The Yes and the No of the feedback question: the buttons so named that are pressed or not, as no other is. */
export function feedbackAnswers(node: DefaultTreeAdapterTypes.ParentNode): Element[] {
  return elementsIn(node).filter(
    (element) =>
      element.tagName === 'button' &&
      attribute(element, 'aria-pressed') !== null &&
      ['Yes', 'No'].includes(textOf(element))
  );
}

/** The links to APIMatic's home page: the "Built with APIMatic" badge's, and nothing else in a test portal. */
export function apimaticLinks(node: DefaultTreeAdapterTypes.ParentNode): Element[] {
  return elementsIn(node).filter(
    (element) => element.tagName === 'a' && attribute(element, 'href') === 'https://www.apimatic.io/'
  );
}
