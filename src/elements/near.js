/** One step out: what contains a node, or the host of a shadow root. @type {(node: Node) => Node | null} */
export const outward = node => node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)

/**
 * What `data-cbor="link:selector"` finds from `el`: the first match in `el`, or else in the closest element around it that has one
 * or is one, also out of shadow roots. Never `el` itself.
 * @param {Element} el
 * @param {string} selector
 * @returns {Element | null}
 * @throws {DOMException} SyntaxError, for a bad selector
 */
export function find_near(el, selector) {
  for (let /** @type {Node | null} */ at = el; at; at = outward(at)) {
    if (at !== el && at instanceof Element && at.matches(selector)) return at
    for (let found of /** @type {ParentNode} */ (/** @type {unknown} */ (at)).querySelectorAll(selector)) if (found !== el) return found
  }
  return null
}
