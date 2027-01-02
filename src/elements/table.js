import { h } from './core.js'
import { linked, linked_css } from './linked.js'
import { save_button, save_css } from './save.js'
import { TableCore } from './table_core.js'

/** @import { ScanRow } from './scan_rows.js' */

const MAX_ROWS = 20000 // to show one that is selected elsewhere

/**
 * `<cbor-table data-cbor="8201f5">`: a table of every entry of CBOR: where it is, its bytes, its role and its value. Fires
 * `cbor-select` and `cbor-hover`.
 */
export class Table extends /* @__PURE__ */ linked(TableCore) {
  static styles = [...TableCore.styles, linked_css, save_css, `
    .bar { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; position: relative; min-height: var(--_save); padding-right: calc(var(--_save) + .25rem); }
    .save { position: absolute; top: 0; right: 0; }
    tbody tr { cursor: pointer; }
    tbody tr:focus-visible { outline-offset: -2px; }
    tr[aria-selected=true] { background: var(--_selected); }
    tr.hover { box-shadow: inset 0 0 0 1.5px var(--_focus); }
    tr.hover:not([aria-selected=true]) { background: var(--_within); }
  `]

  constructor() {
    super()
    /** @type {HTMLElement | undefined} the one marked as selected */
    this._tr = undefined
    /** @type {HTMLElement | undefined} the one under the pointer, here or elsewhere */
    this._over = undefined
    this._focus = false // whether the selected row gets the focus
    this._check = h('input', {type: 'checkbox', onchange: () => { this.hide_ends = !this._check.checked }})
    this._bar = h('div', {className: 'bar', part: 'bar'}, h('label', null, this._check, ' Show where arrays, maps, tags and strings in chunks end'),
      h('span', {id: 'keys'}, 'Keys: ↑ ↓ to step, ← to the container'), save_button(this))
    this._scroll.before(this._bar)
    this._table.role = 'treegrid'
    this._table.setAttribute('aria-describedby', 'keys')
    Object.assign(this._body, {
      onclick: (/** @type {MouseEvent} */ ev) => this._select(this._row_under(ev)),
      onkeydown: (/** @type {KeyboardEvent} */ ev) => this._key(ev),
      onpointerover: (/** @type {PointerEvent} */ ev) => this._pointed(ev),
      onpointerleave: () => this._link.point(null),
    })
  }

  get _rows() { return this._link._rows }
  /** @param {number} max */
  _read(max) { this._link._read(max) }

  /** The selected row that is in the table. @param {'selection' | 'hover'} what */
  _row_of(what) {
    let row = this._link._row(what)
    return this.hide_ends && row?.start || row
  }

  _update() {
    let at = this._row_of('selection')?.at ?? 0
    if (this._shown !== this._rows) this._clear()
    if (at >= this._max && at < MAX_ROWS) this._max = at + 1
    super._update()
    this._bar.hidden = !this._u8.length
    this._check.checked = !this.hide_ends

    let over = this._trs[this._row_of('hover')?.at ?? -1]
    if (over !== this._over) {
      this._over?.classList.remove('hover')
      over?.classList.add('hover')
      this._over = over
    }

    let tr = this._trs[this._row_of('selection')?.at ?? -1], is_focus = this._focus
    this._focus = false
    if (tr !== this._tr) {
      this._mark(this._tr, false)
      this._mark(tr, true)
      this._tr = tr
      if (this._link._group.by) tr?.scrollIntoView({block: 'nearest'}) // someone did it, here or elsewhere
    }
    if (is_focus) tr?.focus({preventScroll: true})
    if (!tr && this._trs[0]) this._trs[0].tabIndex = 0 // where the keys begin
  }

  _clear() {
    super._clear()
    this._tr = this._over = undefined
  }

  /** @type {(tr: HTMLElement | undefined, is_selected: boolean) => void} */
  _mark(tr, is_selected) { if (tr) Object.assign(tr, {ariaSelected: `${is_selected}`, tabIndex: is_selected ? 0 : -1}) }

  /** @param {ScanRow} row */
  _tr_of(row) {
    let tr = super._tr_of(row)
    tr.dataset.at = `${row.at}`
    tr.ariaLevel = `${row.depth + 1}`
    this._mark(tr, false)
    return tr
  }

  /** @param {ScanRow | null | undefined} row */
  _select(row) {
    if (!row) return
    this._focus = true
    this._link.select({i0: row.i0, end: !!row.start})
    this.requestUpdate()
  }

  /** @param {Event} ev */
  _row_under(ev) {
    let tr = /** @type {HTMLElement} */ (ev.target).closest('tr')
    return tr ? this._rows.rows[Number(tr.dataset.at)] : undefined
  }
  /** @param {PointerEvent} ev */
  _pointed(ev) {
    let row = this._row_under(ev)
    this._link.point(row ? {i0: row.i0, end: !!row.start} : null)
  }

  /** @param {KeyboardEvent} ev */
  _key(ev) {
    let {rows} = this._rows, row = this._row_of('selection'), to
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
    let step = {ArrowDown: 1, ArrowUp: -1}[ev.key]
    if (step) {
      let at = row ? row.at + step : 0
      while (this.hide_ends && rows[at]?.start) at += step
      to = at < this._trs.length ? rows[at] : undefined
    } else if ('ArrowLeft' === ev.key) to = row?.start ?? row?.parent
    else return
    ev.preventDefault()
    this._select(to)
  }
}
