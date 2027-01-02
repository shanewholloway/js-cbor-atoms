import { h } from './core.js'
import { HexCore, WINDOW } from './hex_core.js'
import { linked, linked_css } from './linked.js'
import { save_button, save_css } from './save.js'
import { describe, path_of } from './scan_rows.js'

/** @import { ScanRow, ScanRows } from './scan_rows.js' */

/** What each color stands for. @type {Record<string, string>} */
const KINDS = {
  uint: 'unsigned integer', nint: 'negative integer', float: 'float', text: 'text string', bytes: 'byte string',
  simple: 'simple value', literal: 'simple value',
}
const BATCH = 5000 // entries read at a time, before the page may do something else

/**
 * `<cbor-hex data-cbor="8201f5">`: bytes in hex, colored by the kind of CBOR they are. Fires `cbor-select` and `cbor-hover`.
 */
export class Hex extends /* @__PURE__ */ linked(HexCore) {
  // On its styles:
  // - `#tip` is in the top layer, or what scrolls around it would cut it off
  // - `.save` is in the padding, as rows then leave room for it, and stays there when they scroll. In a `.side` without width, as
  //   Safari 18 adds the padding to what is wider than its place in the grid, and would scroll sideways
  static styles = [...HexCore.styles, linked_css, save_css, `
    b { cursor: pointer; }
    .unread { cursor: default; }
    .hover { box-shadow: inset 0 var(--t, 0) var(--_line-on), inset 0 var(--b, 0) var(--_line-on), inset var(--l, 0) 0 var(--_line-on), inset var(--r, 0) 0 var(--_line-on);
      --_line-on: var(--_focus); }
    .hover:not(.selected) { background: var(--_within); }
    .top { --t: 1.5px; } .bottom { --b: -1.5px; } .left { --l: 1.5px; } .right { --r: -1.5px; }
    #tip { position: fixed; inset: auto; margin: 0; padding: .4rem .6rem; max-width: min(30rem, 90vw); pointer-events: none;
      color: var(--_fg); background: var(--_panel); border: 1px solid var(--_line); border-radius: var(--_radius);
      box-shadow: 0 2px 10px #0004; font: var(--_font); overflow-wrap: anywhere; }
    :host(:not([inline], [hide-save])) {
      .panel { display: grid; grid-template-columns: minmax(0, 1fr) 0; padding-right: calc(var(--_save) + .75rem); }
      .side { grid-area: 1 / 2 / span 3; position: sticky; top: -.25rem; margin: -.25rem 0; height: var(--_save); }
      .save { position: absolute; left: .5rem; }
    }
    .panel > button { justify-self: start; }
    :host([inline]) .save { width: 1.6em; height: 1.6em; margin: -.3em 0; font-size: 1em; vertical-align: middle; }
    :host([inline]:not([show-save])) .save { display: none; }
    #tip div { font: var(--_mono); } #tip small { display: block; font-size: .85em; color: var(--_dim); }
  `]

  constructor() {
    super()
    /** @type {ScanRows | null} of what it shows */
    this._shown = null
    /** @type {HTMLElement[]} those with an outline */
    this._outlined = []
    /** @type {unknown} the selection that is shown */
    this._seen = null
    this._read_to = 0 // up to where the window has its colors
    this._tip = h('div', {id: 'tip', part: 'tip', popover: 'manual', ariaHidden: 'true'})
    this._said = h('span', {id: 'said', role: 'status'})
    this._panel.append(h('span', {className: 'side'}, save_button(this)))
    this._root.append(this._tip, this._said)
    this._on_key = (/** @type {KeyboardEvent} */ ev) => { if ('Escape' === ev.key) this._hide_tip() }
    this._label = 'Bytes, in hex. Left and right arrows select an entry.'
    Object.assign(this._panel, {
      onclick: (/** @type {MouseEvent} */ ev) => this._clicked(ev),
      onkeydown: (/** @type {KeyboardEvent} */ ev) => { if (ev.target === this._panel) this._step(ev) }, // not for a button in it
      onscroll: () => this._hide_tip(),
      onpointerover: (/** @type {PointerEvent} */ ev) => this._pointed(ev),
      onpointerleave: () => this._left(),
    })
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this._hide_tip()
  }

  _on_bytes() {
    let rows = this._link._rows
    if (this._shown === rows) return this.requestUpdate() // as after it was moved in the page
    this._shown = rows
    this._said.textContent = ''
    super._on_bytes()
  }

  _update() {
    let link = this._link, at = link._group.at.selection, size = this._u8.length
    if (at && this._seen !== at && (at.i0 < this._from || at.i0 >= this._from + WINDOW)) {
      this._from = Math.max(0, (Math.min(at.i0, size) & ~63) - WINDOW/4)
      this._stale = true
    }
    let rows = link._rows, to = Math.min(size, this._from + WINDOW)
    if (rows.i1 < to && !rows.done) {
      link._read(BATCH)
      if (rows.i1 < to && !rows.done) setTimeout(() => this.requestUpdate())
    }
    super._update()
    if (this._read_to < to && this._read_to < rows.i1 && rows.i1 > this._from) this._color()
    this._highlight()
    this._outline()
  }

  _fill() {
    this._hide_tip()
    super._fill()
    this._outlined = []
  }

  /** By the rows, as the link has them anyway. */
  _color() {
    let rows = this._link._rows
    for (let [n, b] of this._cells.entries()) {
      let i = this._from + n, row = rows.at_byte(i)
      b.className = row ? `k-${row.kind}` : 'unread'
      // the first byte of its header, or a break: where one entry ends and the next begins
      if (row && i === (row.start ? row.i1-1 : row.i0)) b.classList.add('first')
    }
    this._read_to = rows.i1
    this._seen = undefined
  }

  _highlight() {
    let link = this._link, at = link._group.at.selection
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
    if (first && link._group.by !== link) this._scroll_to(this._panel, first)
  }

  /** Around what is under the pointer, here or in what is linked: from its header to the end of its content. */
  _outline() {
    for (let b of this._outlined) b.classList.remove('hover', 'top', 'bottom', 'left', 'right')
    this._outlined = []
    let found = this._link._row('hover'), row = found?.start ?? found, from = this._from // its break belongs to it
    if (!row) return
    let {i0} = row, end = this._end_of(row), columns = Number(getComputedStyle(this._window).getPropertyValue('--columns')) || Infinity // none inline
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
  /** @param {ScanRow} row */
  _end_of({z, i1, i_end}) { return z ? i_end ?? this._link._rows.i1 : i1 }

  /** Says what is at a byte. @param {PointerEvent} ev */
  _pointed(ev) {
    let cell = /** @type {HTMLElement} */ (ev.target), {i: at} = cell.dataset, {_rows: rows} = this._link
    if (undefined === at) return this._left()
    let found = rows.at_byte(Number(at)), row = found?.start ?? found
    this._link.point(row ? {i0: row.i0} : null)
    if (!row) return rows.done ? this._show_tip(cell, 'unread', 'not read', 'There is an error before it') : this._hide_tip()
    let {kind, i0, i_end, z} = row, end = this._end_of(row)
    this._show_tip(cell, `k-${kind}`, KINDS[kind] ?? kind, describe(row, 80, this.tags), path_of(row),
      `${end - i0 > 1 ? `bytes ${i0} to ${end-1}, ${end - i0} in all` : `byte ${i0}`}${z && undefined === i_end ? ', and it has no end yet' : ''}`)
  }

  /** @type {(cell: HTMLElement, color: string, title: string, text: string, ...more: string[]) => void} */
  _show_tip(cell, color, title, text, ...more) {
    let tip = this._tip, box = cell.getBoundingClientRect()
    tip.replaceChildren(h('strong', {className: color}, title), h('div', null, text), ...more.map(line => h('small', null, line)))
    tip.showPopover()
    document.addEventListener('keydown', this._on_key, true) // the focus may be anywhere
    // below the byte, or above it where there is no room
    let {width, height} = tip.getBoundingClientRect(), {clientWidth, clientHeight} = document.documentElement
    let top = box.bottom + 6
    tip.style.top = `${top + height > clientHeight && box.top > height + 6 ? box.top - height - 6 : top}px`
    tip.style.left = `${Math.max(4, Math.min(box.left, clientWidth - width - 4))}px`
  }

  _hide_tip() {
    this._tip.hidePopover()
    document.removeEventListener('keydown', this._on_key, true)
  }
  _left() {
    this._hide_tip()
    this._link.point(null)
  }

  /** @param {MouseEvent} ev */
  _clicked(ev) {
    let {i} = /** @type {HTMLElement} */ (ev.target).dataset
    if (undefined !== i) this._link.select({i0: Number(i)})
  }
}
