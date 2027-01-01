import { html, css } from 'lit'
import { details_of, status_of } from './scan_rows.js'
import { CBORElement, define, theme } from './elements_common.js'

/** @import { ScanRow } from './scan_rows.js' */

const BATCH = 5000 // entries read at a time, before the page may do something else
const MAX_INSIDE = 50000 // read to find the end of a container, which is left out if that is farther
const MAX_STEPS = 40 // of a path, from either end

/**
 * `<cbor-details data-cbor="8201f5" at="1">`: all about one entry of CBOR, the selected one, or else that at an offset: its
 * path, its bytes and its value. Fires `cbor-select` for a step of the path.
 */
export class CBORDetails extends CBORElement {
  /** @type {import('lit').PropertyDeclarations} */
  static properties = {
    at: {type: Number},
  }

  static styles = [theme, css`
    dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: .15rem 1rem; }
    dt { color: var(--_dim); font: var(--_font); }
    dd { margin: 0; max-height: 12rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
    button { font: inherit; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; text-align: start; }
    button:hover { background: var(--_within); box-shadow: 0 1.5px var(--_focus); }
  `]

  constructor() {
    super()
    /** Offset of a byte of the entry to show while none is selected. */
    this.at = 0
  }

  get _place() { return this._link._shared.at.selection ?? {i0: this.at || 0} }

  willUpdate() {
    if (!this._more()) return
    this._link._read(BATCH)
    if (this._more()) setTimeout(() => this.isConnected && this.requestUpdate())
  }

  /** Whether there is more to read: up to the entry, and then to its end. */
  _more() {
    let {_rows: rows, _shared: shared} = this._link, place = this._place, row = shared.row_at(place)
    return !rows.done && (row ? !!row.z && undefined === row.i_end && rows.rows.length - row.at < MAX_INSIDE : place.i0 < rows.u8.length)
  }

  render() {
    let {_rows: rows, _shared: shared} = this._link, place = this._place, row = shared.row_at(place), {u8} = rows
    return html`
      ${this._render_none()}
      ${!row && rows.done && place.i0 < u8.length // not reached, as there is an error before it
        ? html`<p class="error" part="error">${status_of(rows).text}</p>` : ''}
      <dl class="panel" part="list" ?hidden=${!row}>
        ${row && details_of(row, u8).map(([name, text]) => html`<dt>${name}</dt><dd>${'Path' === name ? this._path(row) : text}</dd>`)}
      </dl>`
  }

  /** Each step selects what it leads to. @param {ScanRow} row */
  _path(row) {
    let /** @type {(ScanRow | null)[]} */ rows = []
    for (let /** @type {ScanRow | null} */ r = row.start ?? row; r; r = r.parent) rows.unshift(r)
    if (rows.length > 2*MAX_STEPS) rows.splice(MAX_STEPS, rows.length - 2*MAX_STEPS, null)
    return rows.map(r => r ? html`<button type="button" @click=${() => this._link.select({i0: r.i0})}>${r.step}</button>` : ' … ')
  }
}

define('cbor-details', CBORDetails)
