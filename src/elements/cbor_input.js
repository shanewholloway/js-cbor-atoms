import { html, css } from 'lit'
import { bytes_of_text, hex_of, plural } from './bytes_text.js'
import { CBORElement, define, theme, value_of } from './elements_common.js'

const MAX_SHOWN = 0x10000 // a textarea is slow with megabytes of text

/**
 * `<cbor-input>`: takes CBOR as hex, base64, a file, or one of `samples`, for itself and all that it is linked with. Fires
 * `change`.
 */
export class CBORInput extends CBORElement {
  /** @type {import('lit').PropertyDeclarations} */
  static properties = {
    samples: {attribute: false},
    sample: {noAccessor: true},
    _dropping: {state: true},
  }

  static styles = [theme, css`
    textarea.panel {
      display: block; width: 100%; height: 6.5rem; resize: vertical; color: inherit; border-color: var(--_dim);
    }
    textarea::placeholder { color: var(--_dim); opacity: 1; }
    .dropping { outline: 2px dashed var(--_focus); }
    .bar { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; margin: .75rem 0 0; }
    .error { margin-top: .5rem; }
    input { max-width: 15rem; }
  `]

  constructor() {
    super()
    /**
     * Samples to choose from, by name: bytes, or hex. None by default, which hides the choice.
     * @type {{[name: string]: Uint8Array | string} | null}
     */
    this.samples = null
    this._dropping = false
    this._sample = ''
    this._default = '' // the sample while there is nothing else
    this._giving = false
    /** @type {import('./bytes_text.js').BytesFormat} */
    this._format = 'auto'
    this._keep_file = false // whether the file chooser shows what was opened
    this._opening = 0 // counts the files, as an earlier one may take longer to read
    this.addEventListener('dragover', this._dragover)
    this.addEventListener('dragleave', () => { this._dropping = false })
    this.addEventListener('drop', this._drop)
  }

  /** The name of the chosen sample; set it to choose one. Empty after any other input. @type {string} */
  get sample() { return this._sample }
  /** @param {string | null | undefined} name */
  set sample(name) {
    let v = name && Object.hasOwn(this.samples ?? {}, name) ? this.samples?.[name] : undefined
    this._default = undefined === v ? '' : name ?? ''
    if (undefined === v) this._sample = ''
    else this._give({u8: 'string' === typeof v ? bytes_of_text(v) : v}, this._default)
    this.requestUpdate()
  }

  /**
   * For all that show it.
   * @param {import('./link.js').CBOR_Value} value
   * @param {string} [sample]
   */
  _give(value, sample='') {
    this._giving = true
    this._link.give(value)
    this._giving = false
    this._reset(sample)
  }
  _reset(sample='') {
    this._opening++
    this._keep_file = false
    this._sample = sample
    this.requestUpdate()
  }

  /** @type {CBORElement['_on_link']} */
  _on_link(what) {
    if ('bytes' !== what || this._giving) return
    this._format = 'auto'
    let {cbor, error, busy} = this._link
    if (this._default && !cbor && !error && !busy) this.sample = this._default
    else this._reset()
  }

  /**
   * Reads a file, as from a drop elsewhere on the page. An error is shown, and does not throw.
   * @param {Blob} file
   * @returns {Promise<void>}
   */
  async open_file(file) {
    let nth = ++this._opening, u8, error = ''
    try { u8 = new Uint8Array(await file.arrayBuffer()) }
    catch (err) { error = `Can't read the file: ${/** @type {Error} */ (err).message}` } // as for a folder
    if (nth !== this._opening) return // something else was given since
    this._format = 'auto'
    this._give({u8, error})
    this._keep_file = file === this._el('input')?.files[0]
    this._changed()
  }

  /** In the box: what someone wrote, or else hex. */
  get _text() { return this._link._shared.value.text ?? (this._u8.length <= MAX_SHOWN ? hex_of(this._u8, Infinity, ' ') : '') }

  _changed() { this.dispatchEvent(new Event('change', {bubbles: true, composed: true})) }

  render() {
    let names = Object.keys(this.samples ?? {}), size = this._u8.length, {error} = this, text = this._text
    return html`
      <textarea class="panel ${this._dropping ? 'dropping' : ''}" part="text" spellcheck="false" autocomplete="off"
        aria-label="CBOR, as hex or base64" aria-invalid=${error ? 'true' : 'false'} aria-describedby="error"
        placeholder=${size && !text ? `${plural(size, 'byte')}, too many to show as text`
          : 'Paste CBOR as hex or base64, or drop a file. In hex, # starts a comment.'}
        .value=${text} @input=${this._typed}></textarea>
      <p class="error" part="error" id="error" role="alert" ?hidden=${!error}>${error}</p>
      <div class="bar" part="bar">
        <label>Format <select id="format" @change=${this._typed}>
          <option value="auto">auto</option><option value="hex">hex</option><option value="base64">base64</option>
        </select></label>
        <label ?hidden=${!names.length}>Sample <select id="sample" @change=${this._chosen}>
          <option value="">choose…</option>${names.map(name => html`<option value=${name}>${name}</option>`)}
        </select></label>
        <input type="file" aria-label="Open a file" @change=${this._file}>
      </div>`
  }

  updated() {
    if (!this._keep_file) this._el('input').value = ''
    // after their options are there
    this._el('#format').value = this._format
    this._el('#sample').value = this._sample
  }

  /** @type {(selector: string) => any} */
  _el(selector) { return this.renderRoot?.querySelector(selector) }

  _typed() {
    this._format = this._el('#format').value
    let {value: text} = this._el('textarea')
    this._give(text ? value_of(text, this._format) : {})
    this._changed()
  }

  _chosen() {
    let name = this._el('#sample').value
    if (!name) return
    this.sample = name
    this._changed()
  }

  _file() {
    let file = this._el('input').files[0]
    if (file) this.open_file(file)
  }

  /** @param {DragEvent} ev */
  _dragover(ev) {
    if (!ev.dataTransfer?.types.includes('Files')) return // text goes where it is dropped
    ev.preventDefault()
    this._dropping = true
  }

  /** @param {DragEvent} ev */
  _drop(ev) {
    this._dropping = false
    let file = ev.dataTransfer?.files[0]
    if (!file) return
    ev.preventDefault()
    this.open_file(file)
  }
}

define('cbor-input', CBORInput)
