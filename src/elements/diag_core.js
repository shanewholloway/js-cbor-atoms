import { I } from '../codec_common.js'
import { r_any_std, scan } from '../decoder_core.js'
import { iter_diag } from '../decode_diag.js'
import { Core, base_css, h, inline_css, is_inline, kinds_css, set_label } from './core.js'

/** @import { CBOR_TagTable } from '../decode_diag.js' */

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
 * CBOR in diagnostic notation, in colors. Only shows its own `data-cbor`: `Diag` of diag.js adds the rest.
 */
export class DiagCore extends Core {
  static observedAttributes = ['data-cbor', 'width', 'max-bytes', 'inline']
  static styles = [base_css, kinds_css, `
    pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: var(--cbor-max-height, none); overflow: auto; }
    .k-tag, .k-embed { font-weight: 600; }
    button { margin-top: .5rem; }
  `, inline_css]

  constructor() {
    super()
    this._label = 'CBOR in diagnostic notation'
    this._width = 80
    this._max_bytes = 64
    /** @type {CBOR_TagTable | null} */
    this._tags = null
    this._items = ITEMS
    this._stale = true // the notation is to be made again
    this._pre = h('pre', {className: 'panel', part: 'notation'})
    this._button = h('button', {type: 'button', onclick: () => this._more()})
    this._root.append(this._pre, this._button)
  }

  /** Columns that an array or map must fit in to stay on one line; 80 by default. @type {number} */
  get width() { return this._width }
  /** @param {number | null | undefined} v */
  set width(v) {
    this._width = v || 80
    this._redo()
  }

  /** Byte strings longer than this are shortened; 64 by default. @type {number} */
  get max_bytes() { return this._max_bytes }
  /** @param {number | null | undefined} v */
  set max_bytes(v) {
    this._max_bytes = v ?? 64
    this._redo()
  }

  /** Descriptions by tag number, as for `diag`. None by default. @type {CBOR_TagTable | null} */
  get tags() { return this._tags }
  /** @param {CBOR_TagTable | null | undefined} v */
  set tags(v) {
    this._tags = v ?? null
    this._redo()
  }

  _on_bytes() {
    this._items = ITEMS
    this._redo()
  }
  _redo() {
    this._stale = true
    super._redo()
  }
  _more() {
    this._items *= 2
    this._redo()
  }

  _update() {
    super._update()
    if (this._stale) this._fill()
    this._stale = false
  }

  _fill() {
    let u8 = this._u8, to = _cut(u8, this._items), rest = u8.length - to, frag = new DocumentFragment, one_line = is_inline(this)
    for (let [kind, text, i0] of iter_diag(u8.subarray(0, to), {tags: this.tags ?? undefined, width: one_line ? Infinity : this.width, max_bytes: this.max_bytes})) {
      if (one_line && undefined === i0) { // after an item: on the same line, without the comment that says where it ends
        if ('punct' === kind) text = ', '
        else if ('error' !== kind) continue
      }
      // where it was cut inside an item, that reads as truncated
      if (rest && 'error' === kind) { kind = 'comment'; text = '…' }
      if (text.length > MAX_TEXT) text = `${text.slice(0, MAX_TEXT)}… /${text.length} characters/`
      let span = h('span', {className: `k-${kind}`, textContent: text})
      if (undefined !== i0) span.dataset.i = `${i0}`
      frag.append(span)
    }
    this._pre.replaceChildren(frag)
    set_label(this, this._pre, this._label)
    this._pre.hidden = !u8.length
    this._button.hidden = !rest
    this._button.textContent = `Show more: ${rest} bytes are left`
  }
}
