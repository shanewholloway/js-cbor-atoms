import { Core, base_css, h, set_text } from './core.js'
import { linked } from './linked.js'
import { status_of } from './scan_rows.js'
import { Input } from './input.js'
import { Hex } from './hex.js'
import { Details } from './details.js'
import { Table } from './table.js'

/**
 * `<cbor-scan>`: a debugger for CBOR. Every entry that `scan` reads, where it is, and its value, with the bytes
 * beside it. Takes a `<select slot="samples">`, as `<cbor-input>` does.
 *
 * Define the tags of its `parts` first, by any name: a class without one can't be constructed.
 */
export class Scan extends /* @__PURE__ */ linked(Core) {
  /** What it is made of. */
  static parts = {Input, Hex, Details, Table}
  static observedAttributes = ['hide-save']
  static styles = [base_css, `
    :host { container-type: inline-size; background: var(--cbor-bg, light-dark(#fff, #16181d)); }
    #main { display: grid; grid-template-columns: 34rem minmax(0, 1fr); gap: 1rem; align-items: start; }
    #left { position: sticky; top: 1rem; display: grid; grid-template-columns: minmax(0, 1fr); gap: .75rem; min-width: 0; }
    @container (max-width: 68rem) {
      #main { grid-template-columns: minmax(0, 1fr); }
      #left { position: static; }
    }
    #status { margin: 0; }
  `]

  constructor() {
    super()
    this._none.remove() // the input says so
    // These find what this element shows, as they are inside it
    let {Input, Hex, Details, Table} = /** @type {typeof Scan} */ (this.constructor).parts
    /** @type {import('./input.js').Input} */
    this._input = Object.assign(new Input, {part: 'input'})
    this._input.append(h('slot', {name: 'samples', slot: 'samples'})) // passes it on
    this._hex = Object.assign(new Hex, {part: 'hex'})
    this._details = Object.assign(new Details, {part: 'details'})
    this._table = Object.assign(new Table, {part: 'table'})
    this._table.toggleAttribute('hide-save', true) // as the bytes have one
    this._parts = [this._input, this._hex, this._details, this._table]
    this._status = h('p', {id: 'status', role: 'status'})
    this._root.append(h('div', {id: 'main'}, h('div', {id: 'left'}, this._input, this._status, this._hex, this._details), this._table))
    this.addEventListener('dragover', ev => { if (!ev.defaultPrevented) this._input._dragover(ev) })
    this.addEventListener('dragleave', () => this._input._drag(false))
    this.addEventListener('drop', ev => { if (!ev.defaultPrevented) this._input._drop(ev) })
  }

  /** @type {Core['attributeChangedCallback']} */
  attributeChangedCallback(name, _old, v) { this._hex.toggleAttribute(name, null !== v) }

  /**
   * Reads a file, as from a drop elsewhere on the page. An error is shown, and does not throw.
   * @param {Blob} file
   * @returns {Promise<void>}
   */
  open_file(file) { return this._input.open_file(file) }

  /** The names of tags are for its parts too. */
  _redo() {
    for (let el of this._parts) el.tags = this.tags
    super._redo()
  }
  /** Starts at the first entry. The page can then select another, or none. */
  _on_bytes() {
    let link = this._link
    if (link.cbor && !link._group.at.selection) link.selection = {i0: 0}
    this.requestUpdate()
  }

  _update() {
    let link = this._link, is_empty = !link.cbor
    for (let el of [this._hex, this._details, this._table]) el.hidden = is_empty
    let {text, is_err} = status_of(link._rows)
    set_text(this._status, text)
    this._status.className = is_err ? 'error' : ''
  }

  /** Also waits for what it is made of. @type {Promise<void>} */
  get updateComplete() { return this._settle() }
  async _settle() {
    do {
      await this._done
      await Promise.all(this._parts.map(el => el.updateComplete))
    } while (this._pending)
  }
}
