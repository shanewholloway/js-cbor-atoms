import { html, css } from 'lit'
import { I } from '../codec_common.js'
import { r_any_std, scan } from '../decoder_core.js'
import { iter_diag, diag_tags } from '../decode_diag.js'
import { CBORElement, define, theme } from './elements_common.js'

/** @import { CBOR_TagTable, CBOR_DiagToken } from '../decode_diag.js' */

const ITEMS = 5000 // shown at first, so that large input does not freeze the page
const MAX_TEXT = 10000 // characters shown of one string

const _r_parts = /* @__PURE__ */ r_any_std.with({map: I, tag: I, text: I, bytes: I})

/**
 * Where each item in `u8` starts, what showing it costs, and any embedded CBOR. Ends early at malformed input.
 * @param {Uint8Array} u8
 * @returns {Generator<{i0: number, cost: number, embedded?: Uint8Array}, void, unknown>}
 */
function * _parts(u8) {
  let i = 0, in_tag_24 = false
  try {
    while (i < u8.length) for (let {maj, i0, i1, z, v, n} of scan(_r_parts, u8, i)) {
      if (i0 >= i) { // else the end of a container
        let cost = 1 + (z ? 0 : Math.min(v?.length ?? 0, MAX_TEXT) / 100)
        yield {i0, cost, embedded: in_tag_24 && 'bytes' === maj ? v : undefined}
        in_tag_24 = 'tag0' === maj && 24 === n
      }
      i = i1
    }
  } catch (err) {
    if (undefined === /** @type {any} */ (err).i0) throw err // else iter_diag shows it
  }
}

/**
 * Where to cut `u8`, to show some `max` items: before an item, or at its end if all fit. Embedded CBOR stays whole.
 * @param {Uint8Array} u8
 * @param {number} max
 */
function _cut(u8, max) {
  for (let {i0, cost, embedded} of _parts(u8)) {
    max -= cost
    let todo = embedded ? [embedded] : [], z
    while (max >= 0 && (z = todo.pop()))
      for (let part of _parts(z)) {
        if (part.embedded) todo.push(part.embedded)
        if ((max -= part.cost) < 0) break
      }
    if (max < 0) return i0
  }
  return u8.length
}

/**
 * `<cbor-diag data-cbor="8201f5">`: CBOR in diagnostic notation, in colors. Fires `cbor-select` and `cbor-hover`.
 */
export class CBORDiag extends CBORElement {
  /** @type {import('lit').PropertyDeclarations} */
  static properties = {
    width: {type: Number},
    max_bytes: {type: Number, attribute: 'max-bytes'},
    tags: {attribute: false},
  }

  static styles = [theme, css`
    pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: var(--cbor-max-height, none); overflow: auto; }
    span[data-i] { cursor: pointer; }
    .hover { background: var(--_within); box-shadow: 0 1.5px var(--_focus); }
    .hover.selected { background: var(--_selected); }
    .k-space.hover { box-shadow: none; }
    .k-tag, .k-embed { font-weight: 600; }
    button { margin-top: .5rem; }
  `]

  constructor() {
    super()
    /** Columns that an array or map must fit in to stay on one line. */
    this.width = 80
    /** Byte strings longer than this are shortened. */
    this.max_bytes = 64
    /** Descriptions by tag number, as for `diag`. @type {CBOR_TagTable | null} */
    this.tags = diag_tags
    this._items = ITEMS
    this._to = 0
    this._stale = true // the notation is to be made again
    /** @type {{[what: string]: unknown}} what is marked */
    this._marked = {}
    /** @type {HTMLElement[]} */
    this._spans = []
    /** The first and last of them for the item at an offset. @type {Map<number, [first: number, last: number]>} */
    this._range = new Map
  }

  /** @type {CBORElement['_on_link']} */
  _on_link(what) {
    if ('bytes' === what) { this._items = ITEMS; this._stale = true }
    super._on_link(what)
  }

  /** @param {Map<PropertyKey, unknown>} changed */
  willUpdate(changed) {
    if (changed.size) this._stale = true // an option
    if (this._stale) this._to = _cut(this._u8, this._items)
  }

  render() {
    let rest = this._u8.length - this._to
    return html`
      ${this._render_none()}
      <pre class="panel" part="notation" role="group" tabindex="0" ?hidden=${!this._u8.length}
        aria-label="CBOR in diagnostic notation. Left and right arrows select an element."
        @click=${this._clicked} @keydown=${this._step} @pointerover=${this._pointed} @pointerleave=${() => this._link.point(null)}></pre>
      <button type="button" ?hidden=${!rest} @click=${this._more}>Show more: ${rest} bytes are left</button>`
  }

  // Not by `render`: thousands of parts in a template are slow
  updated() {
    if (this._stale) this._fill()
    this._stale = false
    this._mark('selection')
    this._mark('hover')
  }

  _fill() {
    let frag = new DocumentFragment
    this._spans = []
    this._range = new Map
    for (let [kind, text, i0] of this._tokens()) {
      if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}… /${text.length} characters/`
      let span = document.createElement('span'), at = this._spans.push(span) - 1
      span.className = `k-${kind}`
      span.textContent = text
      frag.append(span)
      if (undefined === i0) continue
      span.dataset.i = `${i0}`
      let range = this._range.get(i0)
      if (range) range[1] = at
      else this._range.set(i0, [at, at])
    }
    this._el('pre').replaceChildren(frag)
    this._marked = {}
  }

  /** Marks what is selected, with all in it, or what is under the pointer. @param {'selection' | 'hover'} what */
  _mark(what) {
    let link = this._link, row = link._row(what)
    if (this._marked[what] === row) return
    this._marked[what] = row
    let names = 'hover' === what ? ['hover'] : ['selected', 'within']
    for (let span of this.renderRoot.querySelectorAll(names.map(name => `.${name}`).join())) span.classList.remove(...names)
    let box = row?.start ?? row, range = box && this._range.get(box.i0)
    if (!row || !box || !range) return
    let [first, last] = range
    if (box.z && undefined === box.i_end) last = this._spans.length - 1 // the rest is in it
    for (let n = first; n <= last; n++) {
      let span = this._spans[n], is_own = row.start ? n === last
        : span.dataset.i === `${box.i0}` && !/^[,:\s]*$/.test(span.textContent ?? '') // what is between items is only within
      span.classList.add(names['hover' === what || is_own ? 0 : 1])
    }
    if ('selection' === what && link._shared.by !== link) this._scroll_to(this._el('pre'), this._spans[row.start ? last : first])
  }

  /** @type {(selector: string) => any} */
  _el(selector) { return this.renderRoot.querySelector(selector) }

  /** @param {Event} ev */
  _place(ev) {
    let {i} = /** @type {HTMLElement} */ (ev.target).dataset
    return undefined === i ? null : {i0: Number(i)}
  }
  /** @param {MouseEvent} ev */
  _clicked(ev) {
    let place = this._place(ev)
    if (place && !getSelection()?.toString()) this._link.select(place)
  }
  /** @param {PointerEvent} ev */
  _pointed(ev) { this._link.point(this._place(ev)) }

  /** @returns {Generator<CBOR_DiagToken, void, unknown>} */
  * _tokens() {
    let u8 = this._u8, to = this._to
    let opts = {tags: this.tags ?? undefined, width: this.width || 80, max_bytes: this.max_bytes ?? 64}
    for (let token of iter_diag(u8.subarray(0, to), opts))
      // where it was cut inside an item, that reads as truncated
      yield to < u8.length && 'error' === token[0] ? ['comment', '…'] : token
  }

  _more() {
    this._items *= 2
    this._stale = true
    this.requestUpdate()
  }
}

define('cbor-diag', CBORDiag)
