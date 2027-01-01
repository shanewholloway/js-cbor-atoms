import { Core, base_css, h } from './core.js'
import { linked, linked_css } from './linked.js'
import { details_of, status_of } from './scan_rows.js'

/** @import { ScanRow } from './scan_rows.js' */

const BATCH = 5000 // entries read at a time, before the page may do something else
const MAX_INSIDE = 50000 // read to find the end of a container, which is left out if that is farther
const MAX_STEPS = 40 // of a path, from either end

/**
 * `<cbor-details data-cbor="8201f5" at="1">`: all about one entry of CBOR, the selected one, or else that at an offset: its
 * path, its bytes and its value. Fires `cbor-select` for a step of the path.
 */
export class Details extends /* @__PURE__ */ linked(Core) {
  static observedAttributes = ['at']
  static styles = [base_css, linked_css, `
    dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: .15rem 1rem; }
    dt { color: var(--_dim); font: var(--_font); }
    dd { margin: 0; max-height: 12rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
    button { font: inherit; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; text-align: start; }
    button:hover { background: var(--_within); box-shadow: 0 1.5px var(--_focus); }
  `]

  constructor() {
    super()
    /** @type {number | null | undefined} */
    this._at = 0
    /** What is in the list, by all that it depends on. @type {unknown[]} */
    this._listed = []
    this._unreached = h('p', {className: 'error', part: 'error'})
    this._list = h('dl', {className: 'panel', part: 'list'})
    this._root.append(this._unreached, this._list)
  }

  /** Offset of a byte of the entry to show while none is selected. @type {number} */
  get at() { return this._at || 0 }
  /** @param {number | null | undefined} v */
  set at(v) {
    this._at = v
    this.requestUpdate()
  }

  get _place() { return this._link._group.at.selection ?? {i0: this.at} }

  /** Whether there is more to read: up to the entry, and then to its end. */
  _more() {
    let {_rows: rows, _group: group} = this._link, place = this._place, row = group.row_at(place)
    return !rows.done && (row ? !!row.z && undefined === row.i_end && rows.rows.length - row.at < MAX_INSIDE : place.i0 < rows.u8.length)
  }

  _update() {
    super._update()
    if (this._more()) {
      this._link._read(BATCH)
      if (this._more()) setTimeout(() => this.requestUpdate())
    }
    let {_rows: rows, _group: group} = this._link, place = this._place, row = group.row_at(place)
    let is_error = !row && rows.done && place.i0 < rows.u8.length // not reached, as there is an error before it
    this._unreached.hidden = !is_error
    this._unreached.textContent = is_error ? status_of(rows).text : ''
    this._list.hidden = !row
    this._fill(row)
  }

  /** Only when there is something else to show, as someone may have selected text in it. @param {ScanRow | undefined} row */
  _fill(row) {
    let now = [row, row?.i_end, this.tags]
    if (now.every((v, i) => v === this._listed[i])) return
    this._listed = now
    let steps = () => [...this._list.querySelectorAll('button')], at = steps().indexOf(/** @type {HTMLButtonElement} */ (this._root.activeElement))
    this._list.replaceChildren(...row ? details_of(row, this._u8, this.tags).flatMap(([name, text]) =>
      [h('dt', null, name), h('dd', null, ...'Path' === name ? this._path(row) : [text])]) : [])
    steps()[at]?.focus() // the step that led here
  }

  /** Each step selects what it leads to. @param {ScanRow} row */
  _path(row) {
    let /** @type {(ScanRow | null)[]} */ rows = []
    for (let /** @type {ScanRow | null} */ r = row.start ?? row; r; r = r.parent) rows.unshift(r)
    if (rows.length > 2*MAX_STEPS) rows.splice(MAX_STEPS, rows.length - 2*MAX_STEPS, null)
    return rows.map(r => r ? h('button', {type: 'button', onclick: () => this._link.select({i0: r.i0})}, r.step) : ' … ')
  }
}
