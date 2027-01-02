import { h } from './core.js'
import { Help, help_css, line_of, terms_of } from './help.js'
import { linked, linked_css } from './linked.js'
import { save_button, save_css } from './save.js'
import { TableCore } from './table_core.js'

/** @import { ScanRow } from './scan_rows.js' */
/** @import { HelpItem } from './help.js' */

const MAX_ROWS = 20000 // to show one that is selected elsewhere, or by the right arrow
const STEP = 2000 // entries read at a time, to find that
const ENDS = 'Show where arrays, maps, tags and strings in chunks end'
/** @type {HelpItem[]} */
const KEYS = [['↑ ↓', 'step'], ['←', 'to the container, or from an end to its beginning'], ['→', 'to the end of an array, map, tag or string in chunks. While ends are hidden, to what is after it']]

/**
 * `<cbor-table data-cbor="8201f5">`: a table of every entry of CBOR: where it is, its bytes, its role and its value. Fires
 * `cbor-select` and `cbor-hover`.
 */
export class Table extends /* @__PURE__ */ linked(TableCore) {
  // On its styles:
  // - `.bar` is on the header, at the edge of what is seen of the table, as `#box` does not scroll. It hides what is below it
  static styles = [...TableCore.styles, linked_css, save_css, help_css, `
    #box { position: relative; }
    thead th { height: 1.9rem; }
    .bar { display: flex; gap: .25rem; position: absolute; top: .2rem; right: 0; padding-right: .25rem; white-space: nowrap;
      background: var(--_panel); border-radius: var(--_radius); }
    .bar label { display: flex; align-items: center; gap: .25rem; padding: 0 .4rem; cursor: pointer; }
    .bar input { margin: 0; }
    #box button { flex: none; min-width: 1.5rem; height: 1.5rem; padding: 0 .4rem; font: var(--_font); line-height: 1; color: var(--_fg);
      background: var(--_panel); border: 1px solid var(--_dim); border-radius: var(--_radius); cursor: pointer; }
    #box .bar button { font-size: 1.15rem; }
    #box .bar .save { width: auto; padding: 0; font-size: 1rem; }
    @media (pointer: coarse) {
      #box button { min-width: 2.5rem; height: 2.5rem; }
      thead th { height: 2.9rem; }
    }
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
    this._check = h('input', {type: 'checkbox', title: ENDS, onchange: () => { this.hide_ends = !this._check.checked }})
    this._help = new Help(this._root, () => this._on_help(), h('strong', null, 'Keys'), h('dl', null, ...terms_of(KEYS)), h('strong', null, 'Ends'), h('p', null, ENDS))
    this._save_button = save_button(this)
    this._bar = h('div', {className: 'bar', part: 'bar'}, h('label', {title: ENDS}, this._check, 'Ends'), this._help.button(), this._save_button)
    // Only for screen readers, which also read what is hidden if it describes something
    this._keys = h('span', {id: 'keys', hidden: true, textContent: `Keys: ${line_of(KEYS)}`})
    this._box = h('div', {id: 'box'})
    this._scroll.replaceWith(this._box)
    this._box.append(this._bar, this._keys, this._scroll)
    this._table.role = 'treegrid'
    this._table.setAttribute('aria-describedby', 'keys')
    Object.assign(this._body, {
      onclick: (/** @type {MouseEvent} */ ev) => this._select(this._row_under(ev)),
      onkeydown: (/** @type {KeyboardEvent} */ ev) => this._key(ev),
      onpointerover: (/** @type {PointerEvent} */ ev) => this._pointed(ev),
      onpointerleave: () => this._link.point(null),
    })
  }

  disconnectedCallback() {
    this._help.hide()
    super.disconnectedCallback()
  }

  /** After a click on a `?`, and before Escape hides the help. */
  _on_help() {}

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
    this._box.hidden = !this._u8.length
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

  /**
   * The row of the end of `row`, or while ends are hidden, the one after that. Undefined if there is none, or none that can be shown.
   * @param {ScanRow | undefined} row
   */
  _end_of(row) {
    let model = this._rows, {rows} = model, to
    if (!row?.z) return
    for (;;) {
      to = row.end
      while (this.hide_ends && to?.start) to = rows[to.at + 1]
      if (to || model.done || rows.length >= MAX_ROWS) break
      this._read(STEP)
    }
    return to && to.at < Math.max(this._trs.length, MAX_ROWS) ? to : undefined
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
    else if ('ArrowRight' === ev.key) to = this._end_of(row)
    else return
    ev.preventDefault()
    this._select(to)
  }
}
