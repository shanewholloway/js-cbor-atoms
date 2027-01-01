// <site-snippet src="./examples/snippets/name.js">: an example to edit and run, and its size when bundled.
//
// Nothing runs, and neither Rollup nor terser is loaded, until a click. The first click for a size gives that of every
// snippet on the page. An edit takes it away, until the next click.
import { LitElement, css, html, nothing } from 'lit'
import { Diag } from 'cbor-atoms/elements/diag.js'
import { Hex } from 'cbor-atoms/elements/hex.js'
import { create_editor } from './editor.js'
import { run } from './run.js'
import { load_tools, resolve, shake, source_of } from './shake.js'

customElements.define('cbor-hex', Hex)
customElements.define('cbor-diag', Diag)

const MAX_BYTES = 4096 // shown, and in a link
const bytes_text = n => `${n.toLocaleString('en')} byte${1 === n ? '' : 's'}`

const snippets = new Set() // on the page
let sizes_on = false
let queue = Promise.resolve() // one at a time, as each blocks the page for a moment

class SiteSnippet extends LitElement {
  static properties = {
    src: {},
    code: { state: true },
    results: { state: true },
    running: { state: true },
    ran: { state: true }, // the code that `results` are of
    size: { state: true }, // of `shake`; or its error; null while waiting for the first
  }

  #source // as it was loaded
  #loading
  #stop
  #editor

  connectedCallback() {
    super.connectedCallback()
    snippets.add(this)
  }
  disconnectedCallback() {
    super.disconnectedCallback()
    snippets.delete(this)
    this.#stop?.abort()
  }

  willUpdate(changed) {
    if (changed.has('src') && this.src) this.#load()
  }
  updated(changed) {
    if (!changed.has('code')) return
    let { code } = this
    if (this.#editor) this.#editor.code = code
    else this.#editor = create_editor(this.renderRoot.querySelector('.editor'), {
      code, label: `Code of ${this.src.split('/').at(-1)}`,
      on_change: code => { if (code !== this.code) this.#edit(code) },
      on_run: () => this.#run(),
    })
  }

  get url() { return resolve(this.src, document.baseURI) }

  async #load() {
    let { url } = this
    this.#loading = source_of(url)
    try {
      let text = await this.#loading
      if (url !== this.url) return // changed since
      this.#edit(this.#source = text.trimEnd())
    } catch (err) { this.results = [{ error: err.message }] }
  }

  #edit(code) {
    this.code = code
    this.size = undefined // it was of other code
  }

  #reset() {
    this.#stop?.abort()
    this.results = this.ran = undefined
    this.#edit(this.#source)
  }

  async #run() {
    this.#stop?.abort()
    let { signal } = this.#stop = new AbortController
    this.ran = this.code
    this.results = []
    this.running = true
    await run(this.code, { url: this.url, signal,
      on_result: z => { if (!signal.aborted) this.results = [...this.results, z] } })
    if (signal === this.#stop.signal) this.running = false
  }

  #halt() {
    this.#stop.abort()
    this.results = [...this.results, { error: 'Stopped' }]
  }

  #show_sizes() {
    let is_first = !sizes_on
    sizes_on = true
    this.#measure()
    if (is_first) for (let z of snippets) if (z !== this) z.#measure()
  }

  #measure() {
    if (undefined === this.code) return
    this.size ??= null
    return queue = queue.then(async () => {
      let { code } = this, size
      try { size = await shake(code, this.url) }
      catch (err) {
        size = err
        // the tools failed, not the code: offer the button again
        await load_tools().catch(() => sizes_on = false)
      }
      if (code === this.code) this.size = size
    })
  }

  //////////////////////////////////////////////////////
  // View

  render() {
    let { code, size, running } = this, name = this.src?.split('/').at(-1)
    let is_loaded = undefined !== code
    return html`
      <div class="bar">
        <span class="name">${name}</span>
        ${running
          ? html`<button @click=${this.#halt}>Stop</button>`
          : html`<button class="run" ?disabled=${!is_loaded} title="Ctrl or ⌘ + Enter" @click=${this.#run}>Run</button>`}
        <button ?disabled=${!is_loaded || code === this.#source && !this.results} @click=${this.#reset}>Reset</button>
        <span class="size" role="status">${this.#render_size()}</span>
      </div>
      <div class="editor"></div>
      <div class="results ${this.results && this.ran !== code && is_loaded ? 'stale' : ''}" aria-live="polite">
        ${this.results?.map(z => this.#render_result(z))}
        ${this.results && !running && !this.results.length ? html`<p class="dim">Nothing is exported, so there is no result</p>` : nothing}
        ${running ? html`<p class="dim">Running…</p>` : nothing}
      </div>
      ${size?.code ? this.#render_left(size) : nothing}`
  }

  #render_size() {
    let { size } = this
    if (undefined === size || !sizes_on && size instanceof Error)
      return html`<button ?disabled=${undefined === this.code} title="Loads Rollup and terser, some 600 kB, and bundles this in the page"
        @click=${this.#show_sizes}>Bundled size</button>${size ? html` <span class="error">${size.message}</span>` : nothing}`
    if (null === size) return html`<span class="dim">Bundling…</span>`
    if (size instanceof Error) return html`<span class="error">No size: ${size.message}</span> ${this.#render_line(size.loc?.line)}`
    return html`<strong>${bytes_text(size.size)}</strong> minified`
  }

  #render_left({ modules, code }) {
    return html`<details>
      <summary>What is in the bundle</summary>
      <p>The size is of all the code above, with its data, and the parts of the library that it uses: bundled by Rollup,
        and minified by terser. It is not compressed; a server that does so sends less.</p>
      ${modules.length ? html`<table>
        <thead><tr><th>Module<th>Exports that are left</tr></thead>
        <tbody>${modules.map(({ name, exports }) => html`<tr><td>${name}</td>
          <td>${exports.filter(z => !z.startsWith('_')).join(', ') || html`<span class="dim">only parts that others use</span>`}</td></tr>`)}</tbody>
      </table>` : html`<p>Nothing of the library is left.</p>`}
      <pre class="min" tabindex="0" aria-label="Minified code">${code}</pre>
    </details>`
  }

  #render_line = line => line
    ? html`<button class="link" @click=${() => this.#editor.go_to(line)}>line ${line}</button>` : nothing

  #render_result({ name, bytes, text, note, log, more, error, line, why }) {
    if (undefined !== error) return html`<p class="error" role="alert">${error} ${this.#render_line(line)}
      ${why ? html`<code>${why}</code>` : nothing}</p>`
    if (undefined !== log) return html`<pre class="log">${log}</pre>${more ? html`<p class="dim">Later lines are not shown</p>` : nothing}`
    if (!bytes) return html`<div class="result"><h4>${name} ${note ? html`<span class="dim">${note}</span>` : nothing}</h4><pre>${text}</pre></div>`

    let is_cut = bytes.length > MAX_BYTES
    return html`<div class="result">
      <h4>${name} <span class="dim">${bytes_text(bytes.length)}</span>
        ${is_cut || !bytes.length ? nothing : html`<a href="./scan.html#${bytes.toHex()}">open in scan</a>`}</h4>
      ${is_cut ? html`<p class="dim">The first ${bytes_text(MAX_BYTES)}:</p>` : nothing}
      <div class="views" data-cbor=${`hex:${bytes.subarray(0, MAX_BYTES).toHex()}`}>
        <cbor-hex></cbor-hex>
        ${is_cut ? nothing : html`<cbor-diag></cbor-diag>`}
      </div>
    </div>`
  }

  static styles = css`
    :host {
      /* the variables of src/elements/, with the same defaults */
      --_bg: var(--cbor-bg, light-dark(#fff, #16181d));
      --_panel: var(--cbor-panel, light-dark(#f5f6f8, #1e2127));
      --_line: var(--cbor-line, light-dark(#d9dce2, #343943));
      --_dim: var(--cbor-dim, light-dark(#565d6a, #a3abb9));
      --_error: var(--cbor-error, light-dark(#b3261e, #ff8f85));
      --_accent: var(--cbor-number, light-dark(#1a56a7, #82b4ff));
      --_radius: var(--cbor-radius, 4px);
      --_mono: var(--cbor-mono, 13px/1.45 ui-monospace, monospace);
      display: block; margin-block: 1rem 2.5rem; border: 1px solid var(--_line); border-radius: var(--_radius); overflow: clip;
      background: var(--_bg); font-size: 14px; line-height: 1.45;
    }
    :host([hidden]) { display: none; }
    * { box-sizing: border-box; }
    .bar { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding: .4rem .6rem;
      border-bottom: 1px solid var(--_line); }
    .name { font: var(--_mono); color: var(--_dim); margin-inline-end: auto; }
    .size { min-height: 1.8rem; display: flex; flex-wrap: wrap; gap: .3rem; align-items: center; }
    button { font: inherit; padding: .1rem .7rem; border: 1px solid var(--_line); border-radius: var(--_radius);
      background: var(--_panel); color: inherit; cursor: pointer; }
    button:hover:enabled { border-color: var(--_accent); }
    button:disabled { opacity: .5; cursor: default; }
    .run { border-color: var(--_accent); color: var(--_accent); font-weight: 600; }
    .link { border: 0; padding: 0; background: none; color: var(--_accent); text-decoration: underline; }
    a { color: var(--_accent); font-weight: 400; }
    :is(button, a, summary, .min):focus-visible { outline: 2px solid var(--_accent); outline-offset: -2px; }

    .editor, pre, table { font: var(--_mono); tab-size: 2; }
    pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .results > * { margin: 0; padding: .5rem .6rem; border-top: 1px solid var(--_line); }
    .results { max-height: 40rem; overflow: auto; container-type: inline-size; }
    .stale { opacity: .5; }
    .result { display: grid; grid-template-columns: minmax(0, 1fr); gap: .4rem; }
    .views { display: grid; grid-template-columns: minmax(0, 1fr); gap: .5rem; }
    @container (min-width: 52rem) { .views { grid-template-columns: 29rem minmax(0, 1fr); } }
    h4 { margin: 0; font: var(--_mono); font-weight: 600; }
    h4 > * { margin-inline-start: .5rem; font-weight: 400; }
    .result p { margin: 0; }
    .dim { color: var(--_dim); }
    .error { color: var(--_error); overflow-wrap: anywhere; }
    .error code { display: block; margin-top: .3rem; font: var(--_mono); color: var(--_dim); }

    details { padding: .4rem .6rem; border-top: 1px solid var(--_line); }
    summary { cursor: pointer; }
    details p { max-width: 45rem; }
    table { border-collapse: collapse; }
    th { text-align: start; color: var(--_dim); font-weight: 400; }
    th, td { padding: .15rem 1rem .15rem 0; vertical-align: top; overflow-wrap: anywhere; }
    .min { max-height: 14rem; overflow: auto; margin-block: .6rem; padding: .5rem; background: var(--_panel); }
  `
}
customElements.define('site-snippet', SiteSnippet)
