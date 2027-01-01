import { html, css } from 'lit'
import { status_of } from './scan_rows.js'
import { CBORElement, define, theme } from './elements_common.js'
import { CBORInput } from './cbor_input.js'
import { CBORHex } from './cbor_hex.js'
import { CBORDetails } from './cbor_details.js'
import { CBORTable } from './cbor_table.js'

/** @type {{[name: string]: string}} */
const SAMPLES = {
  'Mixed values': 'a8646e616d656a63626f722d61746f6d736573697a657383013901f31b100000000000000065726174696ffb3ff199999999999a626f6bf5646e6f6e65f66372617743010203647768656ec07818313937302d30312d30315430303a30303a30302e3030305a6562795f6964a201636f6e650280',
  // with a dummy signature
  'COSE_Sign1': `d28443a10132a1044231314568656c6c6f5840${'ab'.repeat(64)}`,
  'Indefinite lengths': 'bf61610161629f0203ff61637f657374726561646d696e67ffff',
  'Sequence of items': '01820203a1616104',
  'Truncated': '8301820203',
  'Malformed': '8301a1616b1c02',
}

/**
 * `<cbor-scan>`: a debugger for CBOR. Every element that `scan` reads, where it is, and its value, with the bytes
 * beside it. Fires `change` when someone gives it other bytes, and `cbor-select` and `cbor-hover`.
 */
export class CBORScan extends CBORElement {
  /** @type {import('lit').PropertyDeclarations} */
  static properties = {
    samples: {attribute: false, noAccessor: true},
    sample: {noAccessor: true},
  }

  static styles = [theme, css`
    :host { container-type: inline-size; background: var(--_bg); }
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
    // These find what this element shows, as they are inside it. Made by their class, as their tags may be those of another
    // copy of the library
    this._input = new CBORInput()
    this._input.samples = SAMPLES
    this._hex = new CBORHex()
    this._details = new CBORDetails()
    this._table = new CBORTable()
    for (let [name, el] of Object.entries({input: this._input, hex: this._hex, details: this._details, elements: this._table})) el.part.add(name)
    this.addEventListener('dragover', ev => { if (!ev.defaultPrevented) this._input._dragover(ev) })
    this.addEventListener('dragleave', () => { this._input._dropping = false })
    this.addEventListener('drop', ev => { if (!ev.defaultPrevented) this._input._drop(ev) })
  }

  /**
   * Samples to choose from, by name: bytes, or hex. Null hides the choice.
   * @type {CBORInput['samples']}
   */
  get samples() { return this._input.samples }
  set samples(v) { this._input.samples = v }

  /** The name of the chosen sample; set it to choose one. Empty after any other input. @type {string} */
  get sample() { return this._input.sample }
  /** @param {string | null | undefined} name */
  set sample(name) { this._input.sample = name; this.requestUpdate() }

  /**
   * Reads a file, as from a drop elsewhere on the page. An error is shown, and does not throw.
   * @param {Blob} file
   * @returns {Promise<void>}
   */
  open_file(file) { return this._input.open_file(file) }

  willUpdate() {
    let link = this._link, is_empty = !link.cbor
    for (let el of [this._hex, this._details, this._table]) el.hidden = is_empty
    if (!is_empty && !link._shared.at.selection) link.selection = {i0: 0}
  }

  render() {
    let {text, is_err} = status_of(this._link._rows)
    return html`
      <div id="main">
        <div id="left">
          ${this._input}
          <p id="status" role="status" class=${is_err ? 'error' : ''}>${text}</p>
          ${this._hex}
          ${this._details}
        </div>
        ${this._table}
      </div>`
  }

  /** Also waits for what it is made of. */
  async getUpdateComplete() {
    let done
    do {
      done = await super.getUpdateComplete()
      await Promise.all([this._input, this._hex, this._details, this._table].map(el => el.updateComplete))
    } while (this.isUpdatePending)
    return done
  }
}

define('cbor-scan', CBORScan)
