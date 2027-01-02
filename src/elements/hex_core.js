import { I } from '../codec_common.js'
import { r_any_std, scan } from '../decoder_core.js'
import { hex2, offset, plural } from './bytes_text.js'
import { Core, base_css, h, inline_css, kinds_css, set_label } from './core.js'

export const WINDOW = 4096 // bytes shown at a time, a multiple of the longest row

const _r_parts = /* @__PURE__ */ r_any_std.with({map: I, tag: I, text: I, bytes: I})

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
 * Bytes in hex, colored by the kind of CBOR they are. Only shows its own `data-cbor`: `Hex` of hex.js adds the rest.
 */
export class HexCore extends Core {
  static observedAttributes = ['data-cbor', 'inline']
  // On its styles:
  // - `.panel` is never narrower than 4 bytes, with room for a scrollbar. Without `scrollbar-gutter`, Chrome chooses the length of rows
  //   before there is a scrollbar
  // - `b` is as high as the line, so that an outline has no gaps
  // - inline, it wraps after any byte but the last, by a space without width, or a comma after it could begin a line
  static styles = [base_css, kinds_css, `
    .panel { position: relative; container: bytes / inline-size; min-width: calc(20ch + 2rem + var(--_save, 0rem)); max-height: var(--cbor-max-height, 21rem); overflow: auto;
      scrollbar-gutter: stable; }
    .panel:has(.digits-8) { min-width: calc(24ch + 2rem + var(--_save, 0rem)); }
    #window { display: grid; line-height: 1.6; }
    ${/* @__PURE__ */ rows_css(4) + /* @__PURE__ */ rows_css(8)}
    i { font-style: normal; color: var(--_dim); user-select: none; }
    b { display: inline-block; width: 3ch; text-align: center; font-weight: normal; }
    .unread { color: var(--_dim); }
    button { display: block; }
  `, inline_css, `
    :host([inline]) {
      .panel { container: none; padding-inline: 0; }
      #window { display: inline; line-height: inherit; }
      button { display: inline; }
      i { display: none; }
      b { display: inline; padding: 0 .5ch; }
      b:not(:last-child)::after, span:not(:last-child) > b::after { content: '\\200b'; }
    }
  `]

  constructor() {
    super()
    this._label = 'Bytes, in hex'
    this._from = 0 // where the window starts
    this._stale = true // the window is to be filled again
    /** @type {HTMLElement[]} the bytes in the window */
    this._cells = []
    this._window = h('div', {id: 'window'})
    let button = (/** @type {number} */ step) => h('button', {type: 'button', onclick: () => this._move(step)})
    this._before = button(-1)
    this._after = button(1)
    this._panel = h('div', {className: 'panel', part: 'bytes'}, this._before, this._window, this._after)
    this._root.append(this._panel)
  }

  _on_bytes() {
    this._from = 0
    this._redo()
  }
  _redo() {
    this._stale = true
    super._redo()
  }

  /** @param {number} step */
  _move(step) {
    this._from = Math.max(0, this._from + step*WINDOW)
    this._redo()
    this._panel.scrollTop = 0
  }

  _update() {
    super._update()
    if (this._stale) this._fill()
    this._stale = false
  }

  _fill() {
    let u8 = this._u8, from = this._from, rest = Math.max(0, u8.length - from - WINDOW), digits = u8.length > 0x10000 ? 8 : 4
    let frag = new DocumentFragment, four = h('span')
    this._cells = Array.from(u8.subarray(from, from + WINDOW), (byte, n) => {
      if (0 === n % 4) frag.append(h('i', {textContent: offset(from + n, digits)}), four = h('span'))
      let b = h('b', {className: 'unread', textContent: hex2(byte)})
      b.dataset.i = `${from + n}`
      four.append(b)
      return b
    })
    this._color()
    set_label(this, this._panel, this._label)
    this._window.className = `digits-${digits}`
    this._window.replaceChildren(frag)
    this._panel.hidden = !u8.length
    this._before.hidden = !from
    this._before.textContent = `… ${plural(from, 'byte')} before`
    this._after.hidden = !rest
    this._after.textContent = `… ${plural(rest, 'byte')} after`
  }

  /** In the color of its kind. The first byte of an entry is bold, as is a break. What can't be read stays as it is. */
  _color() {
    let u8 = this._u8, from = this._from, to = from + this._cells.length, i = 0
    let mark = (/** @type {number} */ i0, /** @type {number} */ i1, /** @type {string} */ maj) => {
      for (let at = Math.max(i0, from); at < Math.min(i1, to); at++) this._cells[at - from].className = `k-${maj.replace('0', '')}${at === i0 ? ' first' : ''}`
    }
    try {
      while (i < to) for (let {maj, i0, i1} of scan(_r_parts, u8, i)) {
        if (i0 >= i) mark(i0, i1, maj)
        else if (i < i1) mark(i, i1, maj) // the end of what has no length: a break
        i = i1
        if (i >= to) break
      }
    } catch (/** @type {any} */ err) {
      if (undefined === err.i0) throw err // not about the input
      mark(err.i0, Math.max(err.i1, err.i0+1), 'error')
    }
  }
}
