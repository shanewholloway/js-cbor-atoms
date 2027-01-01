import { Core, h } from './core.js'
import { linked } from './linked.js'

/**
 * `<cbor-link data-cbor="8201f5">`: CBOR for the elements in it, or that have a `data-cbor="link:…"` to it, and where a script finds it.
 * Shows nothing itself. It needs a `data-cbor`, and never shares that of a group around it.
 */
export class Link extends /* @__PURE__ */ linked(Core, true) {
  static styles = [':host { display: contents; } :host([hidden]) { display: none; }']

  constructor() {
    super()
    this._complained = ''
    this._none.replaceWith(h('slot'))
  }

  _update() {
    let {error} = this
    if (error === this._complained) return
    this._complained = error
    if (/^(link:.*|)$/is.test(this.getAttribute('data-cbor')?.trim() ?? '') && error) console.error(`cbor-link: ${error}`, this)
  }
}
