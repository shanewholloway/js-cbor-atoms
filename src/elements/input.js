import { h } from './core.js'
import { InputCore } from './input_core.js'
import { linked } from './linked.js'

/**
 * `<cbor-input>`: takes CBOR as hex, base64 or a file, for all that it is linked with. And from a `<select slot="samples">` inside it, whose
 * options have any text that `data-cbor` takes but `link:`, `#` and `?name`.
 */
export class Input extends /* @__PURE__ */ linked(InputCore) {
  constructor() {
    super()
    this._giving = false
    /** @type {HTMLSelectElement | undefined} that had its start */
    this._started = undefined
    this._slot = h('slot', {name: 'samples', onchange: () => this._chosen(), onslotchange: () => this._slotted()})
    this._options = new MutationObserver(() => this._chosen(true))
    this._file.before(this._slot)
  }

  /** Of the page. @returns {HTMLSelectElement | undefined} */
  get _select() {
    return /** @type {HTMLSelectElement | undefined} */ (this._slot.assignedElements({flatten: true}).find(el => 'select' === el.localName))
  }

  /** Its options may come later, as while the page loads. */
  _slotted() {
    let select = this._select
    this._options.disconnect()
    if (select) this._options.observe(select, {childList: true, subtree: true})
    this._chosen(true)
  }

  /** At the start, only if there is nothing else. */
  _chosen(is_start = false) {
    let select = this._started = this._select, {u8, error, busy, text} = this._link._group.value
    if (select?.value && !(is_start && (u8 || error || busy || text))) this._link._group.read(select.value, is_start ? null : this)
    this._unchoose()
  }
  /** What is chosen is what there is, or nothing. */
  _unchoose() {
    let select = this._started
    if (select && select.value.trim() !== (this._link._group.value.spec ?? '')) select.value = ''
  }

  get _written() { return this._link._group.value.text }

  /** For all that show it. @type {InputCore['_give']} */
  _give({cbor: u8, error, text}) {
    this._giving = true
    this._link.give({u8, error, text})
    this._giving = false
    this._reset()
  }

  _on_bytes() {
    this._unchoose()
    if (!this._giving) super._on_bytes()
  }
}
