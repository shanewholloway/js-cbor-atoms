// What the full elements add to those of `*_core.js`: a link to all in the group of the nearest `data-cbor`, what is selected
// there, and the names of tags.
import { Linker } from './linker.js'
import { offset } from './bytes_text.js'
import { Core, set_text } from './core.js'

/** @import { CBOR_Change, CBOR_Entry, CBOR_Input, CBOR_Place } from './linker.js' */
/** @import { CBOR_TagTable } from '../decode_diag.js' */

/**
 * What `linked` adds, for the declarations: TypeScript would write all of HTMLElement into each of them.
 * @typedef {{
 *   readonly cbor_link: Element | null,
 *   get selection(): CBOR_Entry | null, set selection(place: CBOR_Place | null),
 *   get hover(): CBOR_Entry | null, set hover(place: CBOR_Place | null),
 *   get tags(): CBOR_TagTable | null, set tags(v: CBOR_TagTable | null | undefined),
 *   disconnectedCallback(): void,
 *   _link: Linker,
 *   _said: HTMLElement,
 *   _on_link(what: CBOR_Change): void,
 *   _step(ev: KeyboardEvent): void,
 *   _scroll_to(panel: HTMLElement, el: HTMLElement): void,
 * }} Linked
 */

/** After those of the core. */
export const linked_css = `
  :host {
    --_selected: var(--cbor-selected, light-dark(#cfe0ff, #263d69));
    --_within: var(--cbor-within, light-dark(#eaf1ff, #222e47));
  }
  .within { background: var(--_within); }
  .selected { background: var(--_selected); }
  #said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
`

/**
 * A class that shows the CBOR of the nearest `data-cbor`, its own or around it, or that its `link:` finds. All that show the same
 * share what is selected, and what is under the pointer.
 * @template {new (...args: any[]) => Core} C
 * @param {C} Base
 * @param {boolean | 'at'} [is_source]   as of `Linker`
 * @returns {(new () => InstanceType<C> & Linked) & Omit<C, 'prototype'>}
 */
export const linked = (Base, is_source) => /** @type {any} */ (class extends Base {
  /** @param {any[]} args */
  constructor(...args) {
    super(...args)
    this._state = this._link = new Linker(this, what => this._on_link(what), is_source)
  }

  connectedCallback() {
    try { super.connectedCallback() }
    finally { this._link.connect() }
  }
  disconnectedCallback() { this._link.disconnect() }

  /** @type {Core['attributeChangedCallback']} */
  attributeChangedCallback(name, old, v) { if ('data-cbor' !== name) super.attributeChangedCallback(name, old, v) } // the link follows that

  /** @param {CBOR_Change} what */
  _on_link(what) {
    if ('bytes' === what) this._on_bytes()
    else this.requestUpdate()
  }

  /**
   * The bytes that are shown, or undefined while there is nothing. Set it, to bytes or to any text that `data-cbor` takes but
   * `link:`, for all that are linked. That leaves `data-cbor` as it is. Changes made inside an array later are not seen. In a part of
   * other CBOR, as of `<cbor-link at>`, it can only be read: to set it throws a TypeError.
   * @type {Uint8Array | undefined}
   */
  get cbor() { return this._link.cbor }
  /** @param {CBOR_Input} v */
  set cbor(v) { this._link.cbor = v }

  /**
   * The element whose CBOR is shown, which may be this one; null while a `link:` finds none. Events come out of it.
   * @type {Element | null}
   */
  get cbor_link() { return this._link.cbor_link }

  /**
   * The selected entry, the same for all that show this CBOR. Set it to a place, as `{i0: 5}`, or null.
   * @type {CBOR_Entry | null}
   */
  get selection() { return this._link.selection }
  /** @param {CBOR_Place | null} place */
  set selection(place) { this._link.selection = place }

  /** The entry under the pointer, in the same way. @type {CBOR_Entry | null} */
  get hover() { return this._link.hover }
  /** @param {CBOR_Place | null} place */
  set hover(place) { this._link.hover = place }

  /** Descriptions by tag number, as for `diag`, here and in the `text` of an entry; null for none. @type {CBOR_TagTable | null} */
  get tags() { return this._link.tags }
  /** @param {CBOR_TagTable | null | undefined} v */
  set tags(v) {
    this._link.tags = v ?? null
    this._redo()
  }

  /** Left and right select the entry before and after, and `_said` says which, for a screen reader. @param {KeyboardEvent} ev */
  _step(ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
    let is_left = 'ArrowLeft' === ev.key
    if (!is_left && 'ArrowRight' !== ev.key) return
    ev.preventDefault()
    let row = this._link._row('selection'), is_break = row?.start && undefined === row.start.n
    let i = !row ? 0 : !is_left ? row.i1 : row.start ? row.i1 - (is_break ? 2 : 1) : row.i0 - 1
    if (i >= 0 && i < this._u8.length) this._link.select({i0: i})
    let z = this._link.selection
    if (z) set_text(/** @type {any} */ (this)._said, `${z.text}, at ${offset(z.i0)}`)
  }

  /** Scrolls `panel`, but not the page, to what someone selected elsewhere. @type {(panel: HTMLElement, el: HTMLElement) => void} */
  _scroll_to(panel, el) {
    if (el.offsetLeft < panel.scrollLeft || el.offsetLeft + 24 > panel.scrollLeft + panel.clientWidth)
      panel.scrollLeft = el.offsetLeft - panel.clientWidth/3
    if (el.offsetTop < panel.scrollTop || el.offsetTop + 24 > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = el.offsetTop - panel.clientHeight/3
  }
})
