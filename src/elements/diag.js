import { h } from './core.js'
import { DiagCore } from './diag_core.js'
import { linked, linked_css } from './linked.js'

/**
 * `<cbor-diag data-cbor="8201f5">`: CBOR in diagnostic notation, in colors. Fires `cbor-select` and `cbor-hover`.
 */
export class Diag extends /* @__PURE__ */ linked(DiagCore) {
  static styles = [...DiagCore.styles, linked_css, `
    span[data-i] { cursor: pointer; }
    .hover { background: var(--_within); box-shadow: 0 1.5px var(--_focus); }
    .hover.selected { background: var(--_selected); }
    .k-space.hover { box-shadow: none; }
  `]

  constructor() {
    super()
    /** @type {{[what: string]: unknown}} what is marked */
    this._marked = {}
    /** @type {HTMLElement[]} */
    this._spans = []
    /** The first and last of them for the item at an offset. @type {Map<number, [first: number, last: number]>} */
    this._range = new Map
    this._said = h('span', {id: 'said', role: 'status'})
    this._root.append(this._said)
    this._label = 'CBOR in diagnostic notation. Left and right arrows select an entry.'
    Object.assign(this._pre, {
      onclick: (/** @type {MouseEvent} */ ev) => this._clicked(ev),
      onkeydown: (/** @type {KeyboardEvent} */ ev) => this._step(ev),
      onpointerover: (/** @type {PointerEvent} */ ev) => this._link.point(this._place(ev)),
      onpointerleave: () => this._link.point(null),
    })
  }

  _on_bytes() {
    this._said.textContent = ''
    super._on_bytes()
  }

  _update() {
    super._update()
    this._mark('selection')
    this._mark('hover')
  }

  _fill() {
    super._fill()
    this._marked = {}
    this._spans = /** @type {HTMLElement[]} */ ([...this._pre.children])
    this._range = new Map
    for (let [at, {dataset: {i}}] of this._spans.entries()) {
      if (undefined === i) continue
      let range = this._range.get(Number(i))
      if (range) range[1] = at
      else this._range.set(Number(i), [at, at])
    }
  }

  /** Marks what is selected, with all in it, or what is under the pointer. @param {'selection' | 'hover'} what */
  _mark(what) {
    let link = this._link, row = link._row(what)
    if (this._marked[what] === row) return
    this._marked[what] = row
    let names = 'hover' === what ? ['hover'] : ['selected', 'within']
    for (let span of this._pre.querySelectorAll(names.map(name => `.${name}`).join())) span.classList.remove(...names)
    let box = row?.start ?? row, range = box && this._range.get(box.i0)
    if (!row || !box || !range) return
    let [first, last] = range
    if (box.z && undefined === box.i_end) last = this._spans.length - 1 // the rest is in it
    for (let n = first; n <= last; n++) {
      let span = this._spans[n], is_own = row.start ? n === last
        : span.dataset.i === `${box.i0}` && !/^[,:\s]*$/.test(span.textContent ?? '') // what is between items is only within
      span.classList.add(names['hover' === what || is_own ? 0 : 1])
    }
    if ('selection' === what && link._group.by !== link) this._scroll_to(this._pre, this._spans[row.start ? last : first])
  }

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
}
