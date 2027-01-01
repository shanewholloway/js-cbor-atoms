import { html, css, unsafeCSS } from 'lit'
import { hex2, offset, plural } from './bytes_text.js'
import { describe, path_of } from './scan_rows.js'
import { CBORElement, define, theme } from './elements_common.js'

/** @import { ScanRows } from './scan_rows.js' */

const WINDOW = 4096 // bytes shown at a time, a multiple of the longest row
/** What each color stands for. @type {Record<string, string>} */
const KINDS = {
  uint: 'unsigned integer', nint: 'negative integer', float: 'float', text: 'text string', bytes: 'byte string',
  simple: 'simple value', literal: 'simple value',
}
const BATCH = 5000 // elements read at a time, before the page may do something else

/** How many times 4 bytes a row may have. */
const FOURS = [1, 2, 3, 4, 8, 12, 16]
/**
 * As many bytes in a row as fit, each 3ch wide, after an offset of `digits`. There is an offset before each 4 bytes, and
 * only those at the start of a row are shown.
 * @type {(digits: number) => string}
 */
const rows_css = digits => FOURS.map((n, i) => {
  let from = (/** @type {number} */ n) => `${digits + 2 + 12*n}ch`, window = `.digits-${digits}`, next = FOURS[i+1]
  return `@container bytes (${i ? `${from(n)} <= ` : ''}width${next ? ` < ${from(next)}` : ''}) {
    ${window} { --columns: ${4*n}; grid-template-columns: ${digits + 2}ch repeat(${n}, 12ch); }
    ${window} > i:not(:nth-of-type(${n}n+1)) { display: none; } }`
}).join('\n')

/**
 * `<cbor-hex data-cbor="8201f5">`: bytes in hex, colored by the kind of CBOR they are. Fires `cbor-select` and `cbor-hover`.
 */
export class CBORHex extends CBORElement {
  static styles = [theme, css`
    /* never narrower than 4 bytes, with room for a scrollbar */
    .panel { position: relative; container: bytes / inline-size; min-width: calc(20ch + 2rem); max-height: var(--cbor-max-height, 21rem); overflow: auto;
      scrollbar-gutter: stable; /* or Chrome chooses the length of rows before there is a scrollbar */ }
    .panel:has(.digits-8) { min-width: calc(24ch + 2rem); }
    #window { display: grid; line-height: 1.6; }
    ${unsafeCSS(rows_css(4) + rows_css(8))}
    i { font-style: normal; color: var(--_dim); user-select: none; }
    /* as high as the line, so that the outline has no gaps */
    b { display: inline-block; width: 3ch; text-align: center; font-weight: normal; cursor: pointer; }
    .unread { color: var(--_dim); cursor: default; }
    .hover { box-shadow: inset 0 var(--t, 0) var(--_line-on), inset 0 var(--b, 0) var(--_line-on), inset var(--l, 0) 0 var(--_line-on), inset var(--r, 0) 0 var(--_line-on);
      --_line-on: var(--_focus); }
    .hover:not(.selected) { background: var(--_within); }
    .top { --t: 1.5px; } .bottom { --b: -1.5px; } .left { --l: 1.5px; } .right { --r: -1.5px; }
    /* in the top layer, or what scrolls around it would cut it off */
    #tip { position: fixed; inset: auto; margin: 0; padding: .4rem .6rem; max-width: min(30rem, 90vw); pointer-events: none;
      color: var(--_fg); background: var(--_panel); border: 1px solid var(--_line); border-radius: var(--_radius);
      box-shadow: 0 2px 10px #0004; font: var(--_font); overflow-wrap: anywhere; }
    #tip div { font: var(--_mono); } #tip small { display: block; font-size: .85em; color: var(--_dim); }
    button { display: block; }
    #said { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  `]

  constructor() {
    super()
    this._from = 0 // where the window starts
    this._said = ''
    /** @type {{rows: ScanRows, from: number, i1: number} | null} what the window shows */
    this._shown = null
    /** @type {HTMLElement[]} the bytes in the window */
    this._cells = []
    /** @type {HTMLElement[]} those with an outline */
    this._outlined = []
    /** @type {unknown} the selection that is shown */
    this._seen = null
  }

  willUpdate() {
    let {_rows: rows} = this._link, i0 = this._link._shared.at.selection?.i0
    if (this._shown && this._shown.rows !== rows) { this._from = 0; this._said = '' }
    if (undefined !== i0 && this._seen !== this._link._shared.at.selection && (i0 < this._from || i0 >= this._from + WINDOW))
      this._from = Math.max(0, (Math.min(i0, rows.u8.length) & ~63) - WINDOW/4)
  }

  render() {
    let from = this._from, size = this._u8.length, rest = Math.max(0, size - from - WINDOW)
    return html`
      ${this._render_none()}
      <div class="panel" part="bytes" role="group" tabindex="0" ?hidden=${!size}
        aria-label="Bytes, in hex. Left and right arrows select an element."
        @click=${this._clicked} @keydown=${this._key} @scroll=${this._hide_tip}
        @pointerover=${this._pointed} @pointerleave=${this._left}>
        <button type="button" ?hidden=${!from} @click=${() => this._move(-1)}>… ${plural(from, 'byte')} before</button>
        <div id="window"></div>
        <button type="button" ?hidden=${!rest} @click=${() => this._move(1)}>… ${plural(rest, 'byte')} after</button>
      </div>
      <div id="tip" part="tip" popover="manual" aria-hidden="true"></div>
      <span id="said" role="status">${this._said}</span>`
  }

  // Not by `render`: a template for each byte is slow
  updated() {
    let {_rows: rows} = this._link, from = this._from, to = Math.min(rows.u8.length, from + WINDOW)
    if (rows.i1 < to && !rows.done) {
      this._link._read(BATCH)
      if (rows.i1 < to && !rows.done) setTimeout(() => this.isConnected && this.requestUpdate())
    }
    let pane = /** @type {HTMLElement} */ (this._el('#window')), was = this._shown
    if (was?.rows !== rows || was.from !== from || was.i1 < to && was.i1 < rows.i1 && rows.i1 > from) {
      this._fill(pane, rows, from, to)
      this._shown = {rows, from, i1: rows.i1}
      this._seen = undefined
    }
    this._highlight()
    this._outline()
  }

  /** @type {(pane: HTMLElement, own: ScanRows, from: number, to: number) => void} */
  _fill(pane, own, from, to) {
    this._hide_tip()
    this._cells = []
    this._outlined = []
    let frag = new DocumentFragment, digits = own.u8.length > 0x10000 ? 8 : 4, four = document.createElement('span')
    let add = (/** @type {Node} */ parent, /** @type {string} */ tag, text='') => {
      let el = document.createElement(tag)
      el.textContent = text
      parent.appendChild(el)
      return el
    }
    pane.className = `digits-${digits}`
    for (let i = from; i < to; i++) {
      if (0 === (i - from) % 4) {
        add(frag, 'i', offset(i, digits))
        four = add(frag, 'span')
      }
      let b = add(four, 'b', hex2(own.u8[i])), row = own.at_byte(i)
      b.className = row ? `k-${row.kind}` : 'unread'
      // the first byte of its header, or a break: where one element ends and the next begins
      if (row && i === (row.start ? row.i1-1 : row.i0)) b.classList.add('first')
      b.dataset.i = `${i}`
      this._cells.push(b)
    }
    pane.replaceChildren(frag)
  }

  _highlight() {
    let link = this._link, at = link._shared.at.selection
    if (this._seen === at) return
    this._seen = at
    let row = link._row('selection'), first
    // where something ends, only a break is of its own
    let [i0, i1, i_end] = !row ? [0, 0, 0] : !row.start ? [row.i0, row.i1, row.i_end ?? row.i1]
      : [row.i1 - (undefined === row.start.n ? 1 : 0), row.i1, row.i1]
    let from = row?.start ? row.i0 : i0
    for (let [n, b] of this._cells.entries()) {
      let i = this._from + n, selected = i >= i0 && i < i1, within = !selected && i >= from && i < i_end
      b.classList.toggle('selected', selected)
      b.classList.toggle('within', within)
      if (selected || within && row?.start) first ??= b
    }
    if (first && link._shared.by !== link) this._scroll_to(this._el('.panel'), first)
  }

  /** @param {number} step */
  _move(step) {
    this._from = Math.max(0, this._from + step*WINDOW)
    this.requestUpdate()
    this._el('.panel').scrollTop = 0
  }

  /** @type {(selector: string) => any} */
  _el(selector) { return this.renderRoot?.querySelector(selector) }

  /** Around what is under the pointer, here or in what is linked: from its header to the end of its content. */
  _outline() {
    for (let b of this._outlined) b.classList.remove('hover', 'top', 'bottom', 'left', 'right')
    this._outlined = []
    let found = this._link._row('hover'), row = found?.start ?? found, from = this._from // its break belongs to it
    if (!row) return
    let {i0} = row, end = this._end_of(row), columns = Number(getComputedStyle(this._el('#window')).getPropertyValue('--columns'))
    for (let i = Math.max(i0, from); i < Math.min(end, from + this._cells.length); i++) {
      let b = this._cells[i - from], column = (i - from) % columns
      b.classList.add('hover')
      b.classList.toggle('top', i - columns < i0)
      b.classList.toggle('bottom', i + columns >= end)
      b.classList.toggle('left', i === i0 || !column)
      b.classList.toggle('right', i === end-1 || columns-1 === column)
      this._outlined.push(b)
    }
  }
  /** @param {import('./scan_rows.js').ScanRow} row */
  _end_of({z, i1, i_end}) { return z ? i_end ?? this._link._rows.i1 : i1 }

  /** Says what is at a byte. @param {PointerEvent} ev */
  _pointed(ev) {
    let cell = /** @type {HTMLElement} */ (ev.target), {i: at} = cell.dataset, {_rows: rows} = this._link
    if (undefined === at) return this._left()
    let found = rows.at_byte(Number(at)), row = found?.start ?? found
    this._link.point(row ? {i0: row.i0} : null)
    if (!row) return rows.done ? this._show_tip(cell, 'unread', 'not read', 'There is an error before it') : this._hide_tip()
    let {kind, i0, i_end, z} = row, end = this._end_of(row)
    this._show_tip(cell, `k-${kind}`, KINDS[kind] ?? kind, describe(row, 80), path_of(row),
      `${end - i0 > 1 ? `bytes ${i0} to ${end-1}, ${end - i0} in all` : `byte ${i0}`}${z && undefined === i_end ? ', and it has no end yet' : ''}`)
  }

  /** @type {(cell: HTMLElement, color: string, title: string, text: string, ...more: string[]) => void} */
  _show_tip(cell, color, title, text, ...more) {
    let tip = this._el('#tip'), box = cell.getBoundingClientRect()
    let add = (/** @type {string} */ tag, /** @type {string} */ text, name='') =>
      Object.assign(document.createElement(tag), {textContent: text, className: name})
    tip.replaceChildren(add('strong', title, color), add('div', text), ...more.map(line => add('small', line)))
    tip.showPopover()
    // below the byte, or above it where there is no room
    let {width, height} = tip.getBoundingClientRect(), {clientWidth, clientHeight} = document.documentElement
    let top = box.bottom + 6
    tip.style.top = `${top + height > clientHeight && box.top > height + 6 ? box.top - height - 6 : top}px`
    tip.style.left = `${Math.max(4, Math.min(box.left, clientWidth - width - 4))}px`
  }

  _hide_tip() { this._el('#tip')?.hidePopover() }
  _left() {
    this._hide_tip()
    this._link.point(null)
  }

  /** @param {MouseEvent} ev */
  _clicked(ev) {
    let i = /** @type {HTMLElement} */ (ev.target).dataset.i
    if (undefined !== i) this._link.select({i0: Number(i)})
  }

  /** @param {KeyboardEvent} ev */
  _key(ev) {
    this._step(ev)
    let {selection: z} = this._link
    if (z && ev.defaultPrevented) this._said = `${z.text}, at ${offset(z.i0)}`
    this.requestUpdate()
  }
}

define('cbor-hex', CBORHex)
