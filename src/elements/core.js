// What all elements share: a shadow root with styles, updates in a microtask, and the CBOR of their own `data-cbor`.
// No module here defines a tag, but for define.js.
import { _u8 } from '../codec_common.js'
import { bytes_of_text, format_of } from './bytes_text.js'

/** @import { CBOR_TagTable } from '../decode_diag.js' */

/**
 * An element with these properties, and then these children. Takes no HTML.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {{[name: string]: unknown} | null} [props]
 * @param {(Node | string)[]} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h(tag, props, ...children) {
  let el = Object.assign(document.createElement(tag), props)
  el.append(...children)
  return el
}

/** Only when it differs: a live region is read aloud again, also for the same text. @type {(el: Element, text: string) => void} */
export const set_text = (el, text) => { if (el.textContent !== text) el.textContent = text }

// Each `--cbor-*` variable has a default here, under a name of its own: if `:host` set the variable itself, that would
// hide what the page sets on an ancestor. `light-dark` follows the `color-scheme` that the element inherits.
export const base_css = `
  :host {
    --_fg: var(--cbor-fg, light-dark(#1b1e24, #e6e9ef));
    --_panel: var(--cbor-panel, light-dark(#f5f6f8, #1e2127));
    --_line: var(--cbor-line, light-dark(#d9dce2, #343943));
    --_dim: var(--cbor-dim, light-dark(#565d6a, #a3abb9));
    --_number: var(--cbor-number, light-dark(#1a56a7, #82b4ff));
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
`

/** A row of controls. */
export const bar_css = `
  .bar { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; }
`

// Comments on CSS are outside of its text, which a bundle has as it is

/** By the kinds of `scan`, and of iter_diag. `first` is for the first byte of a header. */
export const kinds_css = `
  :host {
    --_text: var(--cbor-text, light-dark(#19672b, #7fd08f));
    --_bytes: var(--cbor-bytes, light-dark(#7a5000, #e0b060));
    --_container: var(--cbor-container, light-dark(#7a3bb5, #cb9cf5));
    --_simple: var(--cbor-simple, light-dark(#a8326e, #f291bd));
  }
  .k-uint, .k-nint, .k-float, .k-number { color: var(--_number); }
  .k-text { color: var(--_text); }
  .k-bytes, .k-embed { color: var(--_bytes); }
  .k-array, .k-map, .k-tag { color: var(--_container); }
  .k-simple, .k-literal { color: var(--_simple); }
  .k-encoding, .k-comment { color: var(--_dim); }
  .k-error { color: var(--_error); font-weight: 600; }
  .first { font-weight: bold; }
`

/** For a panel in a sentence. It has the size of the text around it, and wraps with that. */
export const inline_css = `
  :host([inline]) {
    display: inline; font: inherit;
    .panel, .error, .none { display: inline; }
    .panel { padding: .1em .3em; border: 0; font: var(--_mono); font-size: inherit; line-height: inherit; }
  }
`

/** @param {Element} el */
export const is_inline = el => el.hasAttribute('inline')

/**
 * What scrolls, or takes keys, needs the focus and a name. What is inline does not scroll, and only what is linked takes keys. Inline, it
 * is code with a description, as the name of a heading or link around it has nothing of what is in a group.
 * @type {(el: Core, panel: HTMLElement, label: string) => void}
 */
export function set_label(el, panel, label) {
  let inline = is_inline(el), is_text = inline && !('_link' in el)
  Object.assign(panel, {role: inline ? 'code' : 'group', ariaLabel: inline ? null : label, ariaDescription: inline && !is_text ? label : null})
  if (is_text) panel.removeAttribute('tabindex')
  else panel.tabIndex = 0
}

/** One for each text, which all elements share. @type {Map<string, CSSStyleSheet>} */
const _sheets = /* @__PURE__ */ new Map
/** @param {string} css */
function _sheet_of(css) {
  let sheet = _sheets.get(css)
  if (!sheet) {
    _sheets.set(css, sheet = new CSSStyleSheet)
    sheet.replaceSync(css)
  }
  return sheet
}

/** @type {Uint8Array} */
const EMPTY = new Uint8Array(0)

const _HTMLElement = /** @type {typeof HTMLElement} */ (globalThis.HTMLElement ?? class {}) // on a server, where it can only be imported

/**
 * Shows the CBOR of its own `data-cbor`, as hex or base64. It is linked with nothing, and loads nothing.
 */
export class Core extends _HTMLElement {
  /** @type {string[]} */
  static styles = [base_css]
  /** @type {string[]} */
  static observedAttributes = ['data-cbor']

  constructor() {
    super()
    /** What was set before the tag was defined, which would hide the accessors. @type {{[name: string]: any} | null} */
    this._early = {...this}
    for (let name in this._early) delete /** @type {any} */ (this)[name]
    /** @type {{cbor?: Uint8Array, error?: string, text?: string, busy?: boolean}} */
    this._state = {}
    this._pending = false
    /** @type {Promise<void>} */
    this._done = Promise.resolve()
    /** @type {ShadowRoot} */
    this._root = this.attachShadow({mode: 'open'})
    this._root.adoptedStyleSheets = /** @type {typeof Core} */ (this.constructor).styles.map(_sheet_of)
    this._none = h('p', {hidden: true})
    this._root.append(this._none)
  }

  connectedCallback() {
    let early = this._early
    this._early = null
    this.requestUpdate()
    Object.assign(this, early) // may throw, for what `cbor` can't be
  }

  /** @type {(name: string, old: string | null, v: string | null) => void} */
  attributeChangedCallback(name, _old, v) {
    if ('inline' === name) return this._redo()
    if ('data-cbor' !== name) return void (/** @type {any} */ (this)[name.replace('-', '_')] = this._option(name, v))
    this.cbor = /** @type {any} */ (v)
  }
  /** What an attribute stands for: a number, unless this is replaced. @type {(name: string, v: string | null) => unknown} */
  _option(_name, v) { return null === v ? null : Number(v) }

  /**
   * The bytes that are shown, or undefined while there is nothing. Set it, to bytes or to any text that `data-cbor` takes.
   * That leaves `data-cbor` as it is. Changes made inside an array later are not seen.
   * @type {Uint8Array | undefined}
   */
  get cbor() { return this._state.cbor }
  /**
   * @param {string | Uint8Array | ArrayBuffer | DataView | null | undefined} v
   * @throws {TypeError} for anything else
   */
  set cbor(v) {
    let /** @type {Uint8Array | undefined} */ cbor, error = ''
    if ('string' === typeof v) try {
      let {text, format} = format_of(v.trim())
      cbor = bytes_of_text(text, format)
    } catch (err) { error = /** @type {Error} */ (err).message }
    else if (null != v) cbor = _u8(v)
    this._state = {cbor: cbor?.length ? cbor : undefined, error}
    this._on_bytes()
  }

  /** Why there is nothing to show, or empty. Bad CBOR is not an error here: it is shown in place. @type {string} */
  get error() { return this._state.error ?? '' }

  get _u8() { return this.cbor ?? EMPTY }

  /** There is other CBOR. */
  _on_bytes() { this._redo() }
  /** All is to be made again, as after another option. */
  _redo() { this.requestUpdate() }

  requestUpdate() {
    if (this._pending) return
    this._pending = true
    this._done = Promise.resolve().then(() => {
      this._pending = false
      if (this.isConnected) this._update() // else once it is
    })
  }
  /** Once the page shows what was set. @type {Promise<void>} */
  get updateComplete() { return this._done }

  /** Shows what there is; here, what is in place of the CBOR while there is none. */
  _update() {
    let {cbor, error, busy} = this._state, name = error ? 'error' : 'none'
    Object.assign(this._none, {hidden: !!cbor, className: name, part: name, role: error ? 'alert' : null})
    set_text(this._none, cbor ? '' : error || (busy ? 'Loading…' : 'No CBOR yet'))
  }
}
