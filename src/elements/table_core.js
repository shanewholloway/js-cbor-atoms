import { hex_of, offset } from './bytes_text.js'
import { Core, base_css, h, kinds_css } from './core.js'
import { ScanRows, describe } from './scan_rows.js'

/** @import { ScanRow } from './scan_rows.js' */
/** @import { CBOR_TagTable } from '../decode_diag.js' */

const BATCH = 2000 // entries shown at a time
const COLUMNS = ['Offset', 'Length', 'Bytes', 'Role', 'Value']

/** A column is hidden by `hide-length`, by `hide="length role"`, and by an `only` that names others, but not it. */
const hide_css = () => {
  let names = COLUMNS.map(name => name.toLowerCase()), any = `:is(${names.map(name => `[only~=${name}]`)})`
  let hidden = (/** @type {string} */ name) => `:host(:is([hide-${name}], [hide~=${name}], ${any}:not([only~=${name}])))`
  return names.map(name => `${hidden(name)} .${name} { display: none; }`).join('\n') + `${hidden('value')} table { width: auto; }`
}

/**
 * A table of every entry of CBOR: where it is, its bytes, its role and its value. Only shows its own `data-cbor`: `Table` of
 * table.js adds the rest.
 */
export class TableCore extends Core {
  static observedAttributes = ['data-cbor', 'hide-ends']
  // In its styles, `.value` takes what the other columns leave, as they are only as wide as what is in them
  static styles = [base_css, kinds_css, `
    #scroll { overflow-x: auto; }
    table { border-collapse: collapse; width: 100%; font: var(--_mono); }
    th { text-align: left; font: var(--_font); font-weight: 600; color: var(--_dim); }
    th, td { padding: .15rem .4rem; border-bottom: 1px solid var(--_line); white-space: pre; }
    .offset, .length { text-align: right; }
    .value { width: 100%; max-width: 30rem; overflow: hidden; text-overflow: ellipsis; }
    ${/* @__PURE__ */ hide_css()}
    tr.end, .dim { color: var(--_dim); }
    .hide_ends tr.end { display: none; }
  `]

  constructor() {
    super()
    this._hide_ends = false
    /** @type {CBOR_TagTable | null} */
    this._tags = null
    this._max = BATCH // rows shown
    /** @type {HTMLTableRowElement[]} by the index of their entry */
    this._trs = []
    /** @type {ScanRows | null} whose rows are there */
    this._shown = null
    /** @type {ScanRows | null} */
    this._own = null
    this._body = h('tbody')
    this._table = h('table', {ariaLabel: 'Entries'},
      h('thead', null, h('tr', null, ...COLUMNS.map(name => h('th', {className: name.toLowerCase(), textContent: name})))), this._body)
    this._scroll = h('div', {id: 'scroll'}, this._table)
    this._button = h('button', {type: 'button', textContent: 'Show more', onclick: () => this._more()})
    this._root.append(this._scroll, this._button)
  }

  /** Leaves out the rows that show where arrays, maps, tags and strings in chunks end. @type {boolean} */
  get hide_ends() { return this._hide_ends }
  set hide_ends(v) {
    this._hide_ends = v
    this.requestUpdate()
  }

  /** Descriptions by tag number, as for `diag`. None by default. @type {CBOR_TagTable | null} */
  get tags() { return this._tags }
  /** @param {CBOR_TagTable | null | undefined} v */
  set tags(v) {
    this._tags = v ?? null
    this._redo()
  }

  /** @type {Core['_option']} */
  _option(_name, v) { return null !== v }

  /** The entries read so far. */
  get _rows() { return this._own ??= new ScanRows(this._u8) }
  /** @param {number} max */
  _read(max) { this._rows.read(max) }

  _on_bytes() {
    this._own = null
    this.requestUpdate()
  }
  _redo() {
    this._shown = null
    super._redo()
  }
  _more() {
    this._max += BATCH
    this.requestUpdate()
  }

  _update() {
    super._update()
    let model = this._rows, {rows} = model
    if (this._shown !== model) this._clear()
    if (!model.done && rows.length < this._max) this._read(this._max - rows.length)
    let frag = new DocumentFragment
    for (let i = this._trs.length; i < Math.min(rows.length, this._max); i++) frag.append(this._trs[i] = this._tr_of(rows[i]))
    this._body.append(frag)
    this._body.className = this.hide_ends ? 'hide_ends' : ''
    this._scroll.hidden = !this._u8.length
    this._button.hidden = model.done && rows.length <= this._max
  }

  _clear() {
    this._shown = this._rows
    this._max = BATCH
    this._trs = []
    this._body.replaceChildren()
  }

  /** @param {ScanRow} row */
  _tr_of(row) {
    let {i0, i1, kind, start, role, depth} = row
    let td = (/** @type {string} */ name, /** @type {(Node | string)[]} */ ...children) => h('td', {className: name}, ...children)
    // The row of an end is about the container: here it only has the break, if there is one, so that no offset goes back
    let from = start ? undefined === start.n ? i1 - 1 : i1 : i0
    // as in `<cbor-hex>`: in the color of its kind, with the first byte in bold
    let hex = hex_of(this._rows.u8.subarray(from, i1), 8, ' ')
    let bytes = hex ? [h('span', {className: 'first', textContent: hex.slice(0, 2)}), hex.slice(2)] : []
    let value = td(`value ${start ? '' : `k-${kind}`}`, describe(row, 80, this.tags))
    value.style.paddingLeft = `${.6 + 1.2*Math.min(depth, 30)}rem`
    return h('tr', {className: start ? 'end' : ''}, td('offset dim', offset(from)), td('length dim', from < i1 || !start ? `${i1 - from}` : ''), td(`bytes k-${kind}`, ...bytes),
      td('role dim', start ? '' : role), value)
  }
}
