// What the elements share: their colors, and how they take bytes.
import { LitElement, css, html, nothing } from 'lit'
import { bytes_of_text } from './bytes_text.js'
import { CBORLink } from './link.js'

// Each `--cbor-*` variable has a default here, under a name of its own: if `:host` set the variable itself, that would
// hide what the page sets on an ancestor. `light-dark` follows the `color-scheme` that the element inherits.
export const theme = css`
  :host {
    --_bg: var(--cbor-bg, light-dark(#fff, #16181d));
    --_fg: var(--cbor-fg, light-dark(#1b1e24, #e6e9ef));
    --_panel: var(--cbor-panel, light-dark(#f5f6f8, #1e2127));
    --_line: var(--cbor-line, light-dark(#d9dce2, #343943));
    --_dim: var(--cbor-dim, light-dark(#565d6a, #a3abb9));
    --_selected: var(--cbor-selected, light-dark(#cfe0ff, #263d69));
    --_within: var(--cbor-within, light-dark(#eaf1ff, #222e47));
    --_number: var(--cbor-number, light-dark(#1a56a7, #82b4ff));
    --_text: var(--cbor-text, light-dark(#19672b, #7fd08f));
    --_bytes: var(--cbor-bytes, light-dark(#7a5000, #e0b060));
    --_container: var(--cbor-container, light-dark(#7a3bb5, #cb9cf5));
    --_simple: var(--cbor-simple, light-dark(#a8326e, #f291bd));
    --_error: var(--cbor-error, light-dark(#b3261e, #ff8f85));
    --_focus: var(--cbor-focus, var(--_number));
    --_radius: var(--cbor-radius, 4px);
    --_font: var(--cbor-font, 14px/1.45 system-ui, sans-serif);
    --_mono: var(--cbor-mono, 13px/1.45 ui-monospace, monospace);
    display: block;
    color: var(--_fg);
    font: var(--_font);
  }
  :host([hidden]), [hidden] { display: none !important; }
  * { box-sizing: border-box; }
  :focus-visible { outline: 2px solid var(--_focus); outline-offset: 1px; }
  button, select, input { font: inherit; }
  .panel {
    margin: 0; padding: .5rem; background: var(--_panel);
    border: 1px solid var(--_line); border-radius: var(--_radius); font: var(--_mono);
  }
  .error, .none { margin: 0; color: var(--_error); }
  .none { color: var(--_dim); }
  .within { background: var(--_within); }
  .selected { background: var(--_selected); }

  /* by the kinds of ScanRow, and of iter_diag */
  .k-uint, .k-nint, .k-float, .k-number { color: var(--_number); }
  .k-text { color: var(--_text); }
  .k-bytes, .k-embed { color: var(--_bytes); }
  .k-array, .k-map, .k-tag { color: var(--_container); }
  .k-simple, .k-literal { color: var(--_simple); }
  .k-encoding, .k-comment { color: var(--_dim); }
  .k-error { color: var(--_error); font-weight: 600; }
  .first { font-weight: bold; } /* byte of a header */
`

/** @type {Uint8Array} */
const EMPTY = new Uint8Array(0)

/**
 * An element that shows the CBOR of the nearest `data-cbor`, its own first. All that show the same share what is selected, and what is under the pointer.
 */
export class CBORElement extends LitElement {
  // accessors of our own: the link has them
  /** @type {import('lit').PropertyDeclarations} */
  static properties = {
    cbor: {attribute: false, noAccessor: true},
    selection: {attribute: false, noAccessor: true},
    hover: {attribute: false, noAccessor: true},
  }

  constructor() {
    super()
    this._link = new CBORLink(this, what => this._on_link(what))
  }

  connectedCallback() {
    super.connectedCallback()
    this._link.connect()
    this.requestUpdate() // go on reading, if it was removed before the end
  }
  disconnectedCallback() {
    super.disconnectedCallback()
    this._link.disconnect()
  }

  /** @param {import('./link.js').CBOR_Change} _what */
  _on_link(_what) { this.requestUpdate() }

  get _u8() { return this._link.cbor ?? EMPTY }

  /**
   * The bytes that are shown, or undefined while there is nothing. Set it, to bytes or to any text that `data-cbor` takes, to
   * have that in `data-cbor`, and in all that are linked by it. Changes made inside an array later are not seen.
   * @type {Uint8Array | undefined}
   */
  get cbor() { return this._link.cbor }
  /**
   * @param {string | Uint8Array | ArrayBuffer | DataView | null | undefined} v
   * @throws {Error} when it shows what another element has: write to `cbor_link` then
   */
  set cbor(v) { this._link.cbor = v }

  /**
   * The element whose `data-cbor` is shown, which may be this one; or null if there is none. Once found, it stays, until this
   * element is added or removed, or this is set to null, to look for the nearest again.
   * @type {Element | null}
   */
  get cbor_link() { return this._link.source }
  /** @param {null | undefined} v */
  set cbor_link(v) {
    if (null != v) throw new TypeError() // it is found, not chosen
    this._link.clear()
  }

  /** Why there is nothing to show, or empty. Bad CBOR is not an error here: it is shown in place. */
  get error() { return this._link.error }

  /**
   * The selected entry, the same for all that show this CBOR. Set it to a place, as `{i0: 5}`, or null.
   * @type {import('./link.js').CBOR_Entry | null}
   */
  get selection() { return this._link.selection }
  /** @param {import('./link.js').CBOR_Place | null} place */
  set selection(place) { this._link.selection = place }

  /** The entry under the pointer, in the same way. @type {import('./link.js').CBOR_Entry | null} */
  get hover() { return this._link.hover }
  /** @param {import('./link.js').CBOR_Place | null} place */
  set hover(place) { this._link.hover = place }

  /** In place of the CBOR, while there is none. */
  _render_none() {
    let {cbor, error, busy} = this._link
    return cbor ? nothing : error ? html`<p class="error" part="error" role="alert">${error}</p>`
      : html`<p class="none" part="none">${busy ? 'Loading…' : 'No CBOR yet'}</p>`
  }

  /** Left and right select the entry before and after. @param {KeyboardEvent} ev */
  _step(ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
    let is_left = 'ArrowLeft' === ev.key
    if (!is_left && 'ArrowRight' !== ev.key) return
    ev.preventDefault()
    let row = this._link._row('selection'), is_break = row?.start && undefined === row.start.n
    let i = !row ? 0 : !is_left ? row.i1 : row.start ? row.i1 - (is_break ? 2 : 1) : row.i0 - 1
    if (i >= 0 && i < this._u8.length) this._link.select({i0: i})
  }

  /** Scrolls `panel`, but not the page, to what someone selected elsewhere. @type {(panel: HTMLElement, el: HTMLElement) => void} */
  _scroll_to(panel, el) {
    if (el.offsetLeft < panel.scrollLeft || el.offsetLeft + 24 > panel.scrollLeft + panel.clientWidth)
      panel.scrollLeft = el.offsetLeft - panel.clientWidth/3
    if (el.offsetTop < panel.scrollTop || el.offsetTop + 24 > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = el.offsetTop - panel.clientHeight/3
  }
}

/**
 * Of text that someone wrote.
 * @param {string} text
 * @param {import('./bytes_text.js').BytesFormat} [format]
 * @returns {import('./link.js').CBOR_Value}
 */
export function value_of(text, format) {
  try { return {u8: bytes_of_text(text, format), text} }
  catch (err) { return {error: /** @type {Error} */ (err).message, text} }
}

/**
 * Defines a tag, or if another copy of the library already did, the same with `-2` after it: a class without a tag
 * can't be constructed.
 * @param {string} tag
 * @param {CustomElementConstructor} cls
 */
export function define(tag, cls) {
  while (customElements.get(tag)) tag += '-2'
  customElements.define(tag, cls)
}
