import { html, css } from 'lit'
import { hex_of, offset } from './bytes_text.js'
import { describe } from './scan_rows.js'
import { CBORElement, define, theme } from './elements_common.js'

/** @import { ScanRow, ScanRows } from './scan_rows.js' */

const BATCH = 2000 // entries shown at a time
const MAX_ROWS = 20000 // to show one that is selected elsewhere

/**
 * `<cbor-table data-cbor="8201f5">`: a table of every entry of CBOR: where it is, its bytes, its role and its value. Fires
 * `cbor-select` and `cbor-hover`.
 */
export class CBORTable extends CBORElement {
  /** @type {import('lit').PropertyDeclarations} */
  static properties = {
    hide_ends: {type: Boolean, attribute: 'hide-ends'},
  }

  static styles = [theme, css`
    .bar { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; }
    #scroll { overflow-x: auto; }
    table { border-collapse: collapse; width: 100%; font: var(--_mono); }
    th { text-align: left; font: var(--_font); font-weight: 600; color: var(--_dim); }
    th, td { padding: .15rem .4rem; border-bottom: 1px solid var(--_line); white-space: pre; }
    .offset, .length { text-align: right; }
    /* takes what the others leave, as they are only as wide as what is in them */
    .element { width: 100%; max-width: 30rem; overflow: hidden; text-overflow: ellipsis; }
    :host([hide-offset]) .offset, :host([hide-length]) .length, :host([hide-bytes]) .bytes, :host([hide-role]) .role,
    :host([hide-element]) .element { display: none; }
    :host([hide-element]) table { width: auto; }
    tbody tr { cursor: pointer; }
    tbody tr:focus-visible { outline-offset: -2px; }
    tr.end, .dim { color: var(--_dim); }
    .hide_ends tr.end { display: none; }
    tr[aria-selected=true] { background: var(--_selected); }
    tr.hover { box-shadow: inset 0 0 0 1.5px var(--_focus); }
    tr.hover:not([aria-selected=true]) { background: var(--_within); }
  `]

  constructor() {
    super()
    /** Leaves out the rows that show where arrays, maps, tags and strings in chunks end. */
    this.hide_ends = false
    this._max = BATCH // rows shown
    /** @type {HTMLTableRowElement[]} by the index of their entry */
    this._trs = []
    /** @type {HTMLElement | undefined} the one marked as selected */
    this._tr = undefined
    /** @type {HTMLElement | undefined} the one under the pointer, here or elsewhere */
    this._over = undefined
    /** @type {ScanRows | null} whose rows are there */
    this._shown = null
    this._focus = false // whether the selected row gets the focus
  }

  /** The selected row that is in the table. @param {'selection' | 'hover'} what */
  _row_of(what) {
    let row = this._link._row(what)
    return this.hide_ends && row?.start || row
  }

  willUpdate() {
    let {_rows: {rows, done}, _rows: model} = this._link, at = this._row_of('selection')?.at ?? 0
    if (this._shown !== model) this._max = BATCH
    if (at >= this._max && at < MAX_ROWS) this._max = at + 1
    if (!done && rows.length < this._max) this._link._read(this._max - rows.length)
  }

  render() {
    let {_rows: {rows, done}} = this._link
    return html`
      ${this._render_none()}
      <div class="bar" part="bar" ?hidden=${!this._u8.length}>
        <label><input type="checkbox" .checked=${!this.hide_ends} @change=${this._toggle}>
          Show where arrays, maps, tags and strings in chunks end</label>
        <span id="keys">Keys: ↑ ↓ to step, ← to the container</span>
      </div>
      <div id="scroll" ?hidden=${!this._u8.length}><table role="treegrid" aria-label="Elements" aria-describedby="keys">
        <thead><tr><th class="offset">Offset</th><th class="length">Length</th><th class="bytes">Bytes</th><th class="role">Role</th><th class="element">Element</th></tr></thead>
        <tbody class=${this.hide_ends ? 'hide_ends' : ''} @click=${this._clicked} @keydown=${this._key}
          @pointerover=${this._pointed} @pointerleave=${() => this._link.point(null)}></tbody>
      </table></div>
      <button type="button" ?hidden=${done && rows.length <= this._max} @click=${this._more}>Show more</button>`
  }

  // Rows are added here, and not by `render`, which would go over all of them at each change
  updated() {
    let model = this._link._rows, {rows} = model, body = /** @type {HTMLElement} */ (this.renderRoot.querySelector('tbody'))
    if (this._shown !== model) {
      this._shown = model
      this._trs = []
      this._tr = this._over = undefined
      body.replaceChildren()
    }
    let frag = new DocumentFragment
    for (let i = this._trs.length; i < Math.min(rows.length, this._max); i++) frag.append(this._trs[i] = this._tr_of(rows[i]))
    body.append(frag)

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
      if (this._link._shared.by) tr?.scrollIntoView({block: 'nearest'}) // someone did it, here or elsewhere
    }
    if (is_focus) tr?.focus({preventScroll: true})
    if (!tr && this._trs[0]) this._trs[0].tabIndex = 0 // where the keys begin
  }

  /** @type {(tr: HTMLElement | undefined, is_selected: boolean) => void} */
  _mark(tr, is_selected) {
    tr?.setAttribute('aria-selected', `${is_selected}`)
    if (tr) tr.tabIndex = is_selected ? 0 : -1
  }

  /** @param {ScanRow} row */
  _tr_of(row) {
    let {i0, i1, kind, start, role, depth} = row, tr = document.createElement('tr')
    let add = (/** @type {string} */ text, /** @type {string} */ name) => {
      let td = document.createElement('td')
      td.className = name
      td.textContent = text
      tr.append(td)
      return td
    }
    add(offset(i0), 'offset dim')
    add(`${i1 - i0}`, 'length dim')
    // as in `<cbor-hex>`: in the color of its kind, with the first byte in bold
    let bytes = add(start ? '' : hex_of(this._link._rows.u8.subarray(i0, i1), 8, ' '), `bytes k-${kind}`), rest = /** @type {Text | null} */ (bytes.firstChild)
    if (rest?.length) {
      let first = document.createElement('span')
      first.className = 'first'
      rest.splitText(2)
      rest.replaceWith(first)
      first.append(rest)
    }
    add(start ? '' : role, 'role dim')
    add(describe(row, 80), `element ${start ? '' : `k-${kind}`}`).style.paddingLeft = `${.6 + 1.2*Math.min(depth, 30)}rem`
    if (start) tr.className = 'end'
    tr.dataset.at = `${row.at}`
    tr.setAttribute('aria-level', `${depth+1}`)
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
    return tr ? this._link._rows.rows[Number(tr.dataset.at)] : undefined
  }
  /** @param {MouseEvent} ev */
  _clicked(ev) { this._select(this._row_under(ev)) }
  /** @param {PointerEvent} ev */
  _pointed(ev) {
    let row = this._row_under(ev)
    this._link.point(row ? {i0: row.i0, end: !!row.start} : null)
  }

  /** @param {KeyboardEvent} ev */
  _key(ev) {
    let {rows} = this._link._rows, row = this._row_of('selection'), to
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

  /** @param {Event} ev */
  _toggle(ev) { this.hide_ends = !(/** @type {HTMLInputElement} */ (ev.target).checked) }

  _more() {
    this._max += BATCH
    this.requestUpdate()
  }
}

define('cbor-table', CBORTable)
