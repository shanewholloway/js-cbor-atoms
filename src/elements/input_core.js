import { bytes_of_text, hex_of, plural } from './bytes_text.js'
import { Core, base_css, h, set_text } from './core.js'

/** @import { BytesFormat } from './bytes_text.js' */

const MAX_SHOWN = 0x10000 // a textarea is slow with megabytes of text

/**
 * Takes CBOR as hex, base64 or a file, and fires `cbor-change` for what someone gives it. Only for itself: `Input` of input.js adds the rest.
 */
export class InputCore extends Core {
  static styles = [base_css, `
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
    this._none.remove() // the box says so
    this._keep_file = false // whether the file chooser shows what was opened
    this._opening = 0 // counts the files, as an earlier one may take longer to read
    this._area = h('textarea', {className: 'panel', part: 'text', spellcheck: false, autocomplete: 'off', ariaLabel: 'CBOR, as hex or base64',
      oninput: () => this._typed()})
    this._area.setAttribute('aria-describedby', 'error')
    this._message = h('p', {id: 'error', className: 'error', part: 'error', role: 'alert'})
    this._format = h('select', {id: 'format', onchange: () => this._reformat()}, ...['auto', 'hex', 'base64'].map(name => h('option', null, name)))
    this._file = h('input', {type: 'file', ariaLabel: 'Open a file', onchange: () => {
      let file = this._file.files?.[0]
      if (file) this.open_file(file)
    }})
    this._bar = h('div', {className: 'bar', part: 'bar'}, h('label', null, 'Format ', this._format), this._file)
    this._root.append(this._area, this._message, this._bar)
    this.addEventListener('dragover', this._dragover)
    this.addEventListener('dragleave', () => this._drag(false))
    this.addEventListener('drop', this._drop)
  }

  /** What someone gave. @param {Core['_state']} state */
  _give(state) {
    this._state = state
    this._reset()
    let {cbor, error} = this
    this.dispatchEvent(new CustomEvent('cbor-change', {detail: {cbor, error, by: this}, bubbles: true, composed: true}))
  }
  _reset() {
    this._opening++
    this._keep_file = false
    this.requestUpdate()
  }
  _on_bytes() {
    this._format.value = 'auto'
    this._reset()
  }

  /**
   * Reads a file, as from a drop elsewhere on the page. An error is shown, and does not throw.
   * @param {Blob} file
   * @returns {Promise<void>}
   */
  async open_file(file) {
    let nth = ++this._opening, /** @type {Uint8Array | undefined} */ cbor, error = ''
    try { cbor = new Uint8Array(await file.arrayBuffer()) }
    catch (err) { error = `Can't read the file: ${/** @type {Error} */ (err).message}` } // as for a folder
    if (nth !== this._opening) return // something else was given since
    this._format.value = 'auto'
    this._give({cbor: cbor?.length ? cbor : undefined, error})
    this._keep_file = file === this._file.files?.[0]
  }

  /** What someone wrote, as is. */
  get _written() { return this._state.text }

  _update() {
    let u8 = this._u8, {error} = this, text = this._written
      ?? (u8.length > MAX_SHOWN ? '' : 'base64' === this._format.value ? u8.toBase64() : hex_of(u8, Infinity, ' '))
    if (this._area.value !== text) this._area.value = text // else the caret would move
    this._area.ariaInvalid = `${!!error}`
    this._area.placeholder = u8.length && !text ? `${plural(u8.length, 'byte')}, too many to show as text`
      : 'Paste CBOR as hex or base64, or drop a file. In hex, # starts a comment.'
    this._message.hidden = !error
    set_text(this._message, error)
    if (!this._keep_file) this._file.value = ''
  }

  _typed() {
    let {value: text} = this._area, /** @type {Core['_state']} */ state = {}
    if (text) try {
      let cbor = bytes_of_text(text, /** @type {BytesFormat} */ (this._format.value))
      state = {cbor: cbor.length ? cbor : undefined, text} // none, if there is only a comment
    } catch (err) { state = {error: /** @type {Error} */ (err).message, text} }
    this._give(state)
  }

  /** What someone wrote is read again; other bytes stay, and are shown in that format. */
  _reformat() {
    if (undefined === this._written) this.requestUpdate()
    else this._typed()
  }

  /** @param {boolean} is_over */
  _drag(is_over) { this._area.classList.toggle('dropping', is_over) }

  /** @param {DragEvent} ev */
  _dragover(ev) {
    if (!ev.dataTransfer?.types.includes('Files')) return // text goes where it is dropped
    ev.preventDefault()
    this._drag(true)
  }

  /** @param {DragEvent} ev */
  _drop(ev) {
    this._drag(false)
    let file = ev.dataTransfer?.files[0]
    if (!file) return
    ev.preventDefault()
    this.open_file(file)
  }
}
