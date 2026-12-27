// Find an element, or make one (with text and class) inside a parent: what every page needs.
export const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T

export function el<K extends keyof HTMLElementTagNameMap>(
  parent: Element | null | undefined,
  tag: K,
  text?: string,
  className?: string,
) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  parent?.append(node)
  return node
}
