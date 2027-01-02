import { offset } from './bytes_text.js'
import { h, set_text } from './core.js'
import { add, change, remove, splice, text_of, twin_of } from './edit_ops.js'
import { describe, path_of } from './scan_rows.js'
import { Table } from './table.js'

/** @import { CBOR_Place } from './linker.js' */
/** @import { ScanRow, ScanRows } from './scan_rows.js' */
/** @import { Change, Piece } from './edit_ops.js' */

/** @typedef {{pieces: Piece[], from: CBOR_Place | null, to: CBOR_Place | null}} Step   a change, and what is selected before and after it */

/** @param {ScanRow | undefined} row */
const _place_of = row => row ? {i0: row.i0, end: !!row.start} : null

/** @type {(text: string, title: string, onclick: (ev: MouseEvent) => void, name?: string) => HTMLButtonElement} */
const _button = (text, title, onclick, name = text) => h('button', {type: 'button', textContent: text, title, ariaLabel: name, onclick})
/** One that is off stays where the focus is, so never `disabled`. @type {(button: HTMLElement, is_on: unknown) => void} */
const _set_on = (button, is_on) => { button.ariaDisabled = is_on ? null : 'true' }

/** What a field takes, for the help, and the kind whose color that has. @type {[string, string, string?][]} */
const SYNTAX = [
  ['12, -5', 'integer', 'uint'], ['2.0, 1e3, NaN', 'float', 'float'], ['"text"', 'text', 'text'], ['h\'01ff\'', 'bytes', 'bytes'],
  ['true, false, null, undefined, simple(99)', 'simple values', 'simple'], ['[], {}', 'empty array or map', 'array'],
  ['tag(1)', 'puts the value in a tag, or changes a tag\'s number. An empty field on a tag removes only the tag', 'tag'],
  ['hex: 8101', 'any one item, by its bytes'], ['raw: ff', 'any bytes, unchecked'],
]
/** @type {[string, string][]} */
const KEYS = [
  ['↑ ↓', 'step'], ['←', 'to the container'], ['Enter, F2', 'edit'], ['Ctrl+Enter, Cmd+Enter, Insert', 'add below'],
  ['Shift with those, or with +', 'add after all of an array or map, not in it'], ['Delete, Backspace', 'delete'],
  ['Ctrl+Z, Cmd+Z', 'undo'], ['Ctrl+Shift+Z, Cmd+Shift+Z, Ctrl+Y', 'redo'],
]
/** @param {[string, string, string?][]} list */
const _list = list => h('dl', null, ...list.flatMap(([term, what, kind]) => [h('dt', {className: kind ? `k-${kind}` : '', textContent: term}), h('dd', {textContent: what})]))

const PRESS = ['pointerdown', 'pointercancel']

/** Where the table is wider than its place. @param {Element} el */
const _reveal = el => el.scrollIntoView({block: 'nearest', inline: 'nearest'})

/**
 * `<cbor-edit data-cbor="8201f5">`: a `<cbor-table>` whose entries can be changed. A change replaces only the bytes of its entry, and
 * the counts around it, and fires `cbor-change`, for all that are linked. In a part of other CBOR, it is only a `<cbor-table>`.
 */
export class Edit extends Table {
  // On its styles:
  // - `.editing .value` is also for when that column is hidden
  // - `#edit` and `.tools` are at the edge of what is seen of the table, as `#box` does not scroll; the first on the header, the others
  //   on their row. They hide what is below them
  // - `#far` stays in view while the table does
  // - `#help` is in the top layer, or what scrolls around it would cut it off
  // - the font of `.field` is as large as it has to be, or iOS zooms in
  static styles = [...Table.styles, `
    #edit button, .tools button, .help { color: var(--_fg); background: var(--_panel); border: 1px solid var(--_dim); border-radius: var(--_radius); cursor: pointer; }
    #box button[aria-disabled=true] { color: color-mix(in srgb, var(--_fg) 45%, var(--_panel)); border-color: var(--_line); cursor: default; }
    thead th { height: 1.9rem; }
    #edit { display: flex; gap: .25rem; position: absolute; top: .2rem; right: .25rem; background: var(--_panel); border-radius: var(--_radius); }
    #empty .cell { min-height: 1.6rem; }
    .value:has(.cell) { overflow: visible; }
    .editing .value { display: table-cell !important; }
    .cell { display: flex; align-items: center; gap: .5rem; }
    .text { overflow: hidden; text-overflow: ellipsis; }
    #box { position: relative; }
    .tools { display: flex; gap: .25rem; position: absolute; right: .25rem; padding-left: .5rem; }
    [aria-selected=true] .tools { background: var(--_selected); }
    .cell:has(.tools) { padding-right: 7.5rem; }
    #edit button, .tools button, .help { flex: none; min-width: 1.5rem; height: 1.5rem; padding: 0 .4rem; font: var(--_font); line-height: 1; }
    #edit button { font-size: 1.15rem; }
    .entry { display: flex; gap: .25rem; flex: 1 1 14rem; min-width: 10rem; }
    .field { flex: 1; min-width: 0; font: inherit; color: var(--_fg); background: var(--_panel); border: 1px solid var(--_dim);
      border-radius: var(--_radius); padding: 0 .3rem; }
    .cell .error { flex: 0 1 auto; white-space: normal; font: var(--_font); }
    .note { margin: 0; white-space: normal; font: var(--_font); color: var(--_error); scroll-margin-right: 7.5rem; }
    #far { position: sticky; bottom: 0; background: var(--_panel); }
    #help { position: fixed; inset: auto; margin: 0; padding: .5rem .75rem; box-sizing: border-box; width: min(32rem, 100vw - 8px); overflow: auto;
      color: var(--_fg); background: var(--_panel); border: 1px solid var(--_dim); border-radius: var(--_radius); box-shadow: 0 2px 10px #0004; }
    #help strong { display: block; margin-bottom: .25rem; border-bottom: 1px solid var(--_dim); }
    dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); overflow-wrap: anywhere; gap: .1rem .75rem; align-items: baseline; margin: 0 0 .5rem; }
    dt { font: var(--_mono); } dd { margin: 0; }
    @media (pointer: coarse) {
      #edit button, .tools button, .help { min-width: 2.5rem; height: 2.5rem; }
      thead th { height: 2.9rem; }
      .cell { min-height: 2.5rem; }
      .cell:has(.tools) { padding-right: 9.5rem; }
      .field { height: 2.5rem; font-size: 16px; }
    }
  `]

  constructor() {
    super()
    /** @type {Step[]} the last one is next, as it is applied then */
    this._past = []
    /** @type {Step[]} */
    this._future = []
    /** @type {ScanRows | undefined} what those are for, and the field */
    this._model = undefined
    /** @type {Uint8Array | undefined} what this element gives, until it is there */
    this._given = undefined
    /** The open field. @type {{row: ScanRow, tr: HTMLElement, input: HTMLInputElement, entry: HTMLElement, why: HTMLElement} | undefined} */
    this._field = undefined
    this._opens = false // whether the selected row gets a field
    this._stale = false // whether all is to be made again once the field is closed
    /** @type {ScanRow | undefined} where the pointer went down, here or in what is linked */
    this._pressed = undefined
    this._on_press = (/** @type {Event} */ ev) => { this._pressed = 'pointerdown' === ev.type ? this._link._row('hover') : undefined } // else a finger only scrolls
    this._in_field = false // whether that was in the field
    /** @type {HTMLElement | undefined} the button whose help is there */
    this._asked = undefined
    this._pinned = false // whether that stays, by a click
    this._timer = 0
    this._ask_off = new AbortController
    this._undo_button = _button('↶', 'Undo: Ctrl+Z', () => this.undo(), 'Undo')
    this._redo_button = _button('↷', 'Redo: Ctrl+Shift+Z', () => this.redo(), 'Redo')
    this._said = h('span', {id: 'said', role: 'status'})
    this._far = h('p', {id: 'far', className: 'note'})
    this._help = h('div', {id: 'help', part: 'help', popover: 'manual', onmousedown: (/** @type {Event} */ ev) => ev.preventDefault(), // the focus stays
      onpointerenter: () => clearTimeout(this._timer), onpointerleave: () => this._hide_soon()},
    h('strong', null, 'What to type'), _list(SYNTAX), h('strong', null, 'Keys'), _list(KEYS))
    this._tools = h('div', {className: 'tools', part: 'tools'}, ...[
      _button('Edit', 'Edit: Enter', () => this._open()),
      this._add_button(),
      _button('×', 'Delete: Delete or Backspace', () => this._remove(), 'Delete'),
    ])
    for (let button of this._tools.children) /** @type {HTMLElement} */ (button).tabIndex = -1 // as the row takes keys
    // No entry, but what stands for one while there is none
    this._empty = h('tr', {id: 'empty', tabIndex: 0, ariaLevel: '1'}, h('td', {colSpan: 5}, h('div', {className: 'cell'}, h('span', {className: 'dim'}, 'empty document'),
      h('div', {className: 'tools', part: 'tools'}, this._add_button()))))
    let box = h('div', {id: 'box'})
    this._scroll.replaceWith(box)
    this._edit = h('div', {id: 'edit', part: 'edit'}, this._undo_button, this._redo_button, this._help_button())
    box.append(this._edit, this._scroll)
    box.after(this._far)
    this._root.append(this._said, this._help)
    this._keys = /** @type {HTMLElement} */ (this._root.getElementById('keys'))
    this._root.addEventListener('keydown', ev => this._undo_key(/** @type {KeyboardEvent} */ (ev)))
    Object.assign(this._body, {
      onclick: (/** @type {MouseEvent} */ ev) => {
        if (!this._in_field && !this._is_for(ev)) this._select(this._row_under(ev)) // also not after selecting text, to beyond the field
        this._in_field = false
      },
      ondblclick: (/** @type {MouseEvent} */ ev) => { if (!this._is_for(ev)) this._open() },
      onpointerdown: (/** @type {PointerEvent} */ ev) => {
        this._in_field = ev.target === this._field?.input
      },
    })
  }

  /** Undoes the last change that was made here, unless there was other CBOR since. */
  undo() {
    this._sync()
    this._replay(this._past, this._future, 'Undone')
  }
  /** Makes the last change that was undone again. */
  redo() {
    this._sync()
    this._replay(this._future, this._past, 'Done again')
  }

  _add_button() { return _button('+', 'Add below: Ctrl+Enter or Insert. With Shift: after all of an array or map', ev => this._add(ev.shiftKey), 'Add') }

  /** Whether an event is for the field, or also for a button in a row. @type {(ev: Event, what?: string) => boolean} */
  _is_for(ev, what = '.entry, .tools') { return !!/** @type {HTMLElement} */ (ev.target).closest(what) }
  /** @param {Element} el */
  _row_at(el) { return this._rows.rows[Number(el.closest('tr')?.dataset.at)] }

  connectedCallback() {
    super.connectedCallback()
    for (let type of PRESS) document.addEventListener(type, this._on_press, true)
  }
  /** The field goes with the element, and what was typed with it. */
  disconnectedCallback() {
    for (let type of PRESS) document.removeEventListener(type, this._on_press, true)
    this._close()
    this._hide_help()
    super.disconnectedCallback()
  }

  /**
   * Lets go of the history and the field, if they are for other CBOR than there is now. Every change begins with this, as what the page did
   * may not be known yet.
   */
  _sync() {
    let {rows, value: {error, busy}} = this._link._group, given = this._given
    if (rows === this._model) return
    this._model = rows
    this._field = this._given = undefined
    if (given && !error && !busy && (given === rows.u8 || !given.length && !rows.u8.length)) return // it is from here
    this._past = []
    this._future = []
    this._opens = false
    this._quiet()
  }

  _on_bytes() {
    this._sync()
    super._on_bytes()
  }

  /** Other `tags` wait for the field to close. */
  _redo() {
    if (this._field) this._stale = true
    else super._redo()
  }

  _clear() {
    let max = this._max
    if (this._body.contains(this._root.activeElement)) this._focus = true
    this._stale = false
    super._clear()
    if (!this._asked?.isConnected) this._hide_help()
    if (this._past.length || this._future.length) this._max = max // as many as before the change
  }

  _update() {
    let has_focus = this._focus || this._body.contains(this._root.activeElement) // before the rows may go
    super._update()
    let tr = this._tr, {read_only} = this._link, is_empty = !read_only && !this._u8.length && !this._link.busy && !this.error && !!this.cbor_link // what is added before a `link:` finds any would be lost
    if (read_only) this._hide_help()
    else this._scroll.hidden = false
    this._edit.hidden = read_only
    // Else only for screen readers, which also read what is hidden if it describes something
    this._keys.hidden = !read_only
    set_text(this._keys, `Keys: ${KEYS.slice(0, read_only ? 2 : undefined).map(([key, what]) => `${key}: ${what}`).join('; ')}`)
    if (is_empty) {
      this._none.hidden = true
      if (!this._empty.isConnected) this._body.append(this._empty)
    } else this._empty.remove()
    _set_on(this._undo_button, this._past.length)
    _set_on(this._redo_button, this._future.length)
    if (has_focus && !tr && !this._root.activeElement) (this._trs[0] ?? this._empty).focus({preventScroll: true})
    if (this._opens) {
      this._opens = false
      if (tr) this._open()
      else this._explain('This is further down than the table shows')
    }
  }

  /** @type {Table['_mark']} */
  _mark(tr, is_selected) {
    super._mark(tr, is_selected)
    if (is_selected) set_text(this._far, '')
    if (tr && (is_selected || tr === this._tr)) this._show_value(tr, is_selected)
  }

  /** What the cell of a value has: only text, or also the buttons of the selected row. @type {(tr: HTMLElement, is_selected: boolean) => void} */
  _show_value(tr, is_selected) {
    if (tr === this._field?.tr) return
    let model = this._shown, cell = tr.querySelector('.value')
    if (!model || !cell) return // all will be made again
    let row = model.rows[Number(tr.dataset.at)], text = describe(row, 80, this.tags)
    if (!is_selected || this._link.read_only) return cell.replaceChildren(text)
    let twin = twin_of(model, row), note = h('span', {className: 'note', textContent: twin ? `same key as at ${offset(twin.i0)}` : ''})
    cell.replaceChildren(h('div', {className: 'cell'}, h('span', {className: 'text', textContent: text}), note, this._tools))
    // What can't be done, as far as that is known without reading more: then a click says why
    for (let [i, fn] of [text_of, add, remove].entries()) {
      let is_on = true
      if (model.done) try { fn(model, row) } catch { is_on = false }
      _set_on(/** @type {HTMLElement} */ (this._tools.children[i]), is_on)
    }
  }

  /** Says why something can't be done: beside the value of the selected row, or below the table if that is not seen. @type {(why: string) => void} */
  _explain(why) {
    if (this._pending) return void this._done.then(() => this._explain(why)) // or it would go with the row
    let cell = this._tr?.querySelector('.cell'), note = cell?.checkVisibility() && cell.querySelector('.note') || this._far
    set_text(note, why)
    set_text(this._said, why)
    _reveal(note)
  }
  _quiet() { for (let el of [this._said, this._far]) set_text(el, '') }

  /**
   * Calls `fn`, for what is to be changed, and shows why it can't be done, if so, by `show`. Does nothing where all can only be read.
   * @template T
   * @param {() => T} fn
   * @param {(why: string) => void} [show]
   * @returns {T | undefined}
   */
  _try(fn, show = why => this._explain(why)) {
    if (!this._link.read_only) try { return fn() }
    catch (err) {
      if (!(err instanceof SyntaxError)) throw err
      show(err.message)
    }
  }

  /** Opens the field of the selected row, once that is shown. */
  _open() {
    this._sync()
    if (this._pending) {
      this._opens = true
      return
    }
    let row = this._row_of('selection'), tr = this._tr
    if (!row || !tr) return
    if (this._field?.tr === tr) return this._field.input.focus() // it waits there, with text that is no value
    this._close()
    this._try(() => {
      let text = text_of(this._rows, row)
      let why = h('span', {id: 'why', className: 'error', part: 'error', role: 'alert'})
      let input = h('input', {className: 'field', value: text ?? '', placeholder: undefined === text ? 'Too long to show as text' : '12, "text", h\'01ff\', true, [], hex: 8101', spellcheck: false, autocomplete: 'off',
        ariaLabel: `${row.start ? 'End' : 'key' === row.role ? 'Key' : 'Value'} of ${path_of(row)}`,
        onkeydown: (/** @type {KeyboardEvent} */ ev) => this._field_key(ev),
        onblur: (/** @type {FocusEvent} */ ev) => this._leave(ev)})
      let help = this._help_button(), entry = h('span', {className: 'entry'}, input, help)
      help.addEventListener('keydown', ev => { if ('Enter' !== ev.key) this._field_key(ev) }) // that presses it
      help.addEventListener('blur', ev => this._leave(ev))
      input.setAttribute('part', 'field')
      input.setAttribute('aria-describedby', 'why')
      this._field = {row, tr, input, entry, why}
      this._pressed = undefined
      set_text(this._far, '')
      tr.classList.add('editing')
      tr.querySelector('.value')?.replaceChildren(h('div', {className: 'cell'}, entry, why))
      _reveal(entry)
      input.focus()
      input.select()
    })
  }

  /** Takes the field away, and what was typed with it. */
  _close() {
    let field = this._field
    this._field = undefined // first, as the browser may say that the focus left it
    if (!field) return
    field.tr.classList.remove('editing')
    this._show_value(field.tr, field.tr === this._tr)
    if (!this._asked?.isConnected) this._hide_help()
    if (this._stale) this._redo()
  }

  /** As `_close`, by a key. */
  _give_up() {
    this._sync()
    this._close()
    this._focus_row()
  }

  /** Once it is there again, if it has to be made. */
  _focus_row() {
    this._tr?.focus({preventScroll: true})
    this._focus = this._pending
  }

  /** @param {KeyboardEvent} ev */
  _field_key(ev) {
    this._pressed = undefined // so the focus will leave by a key
    if (ev.isComposing || 'Enter' !== ev.key && 'Escape' !== ev.key) return
    ev.preventDefault()
    if ('Escape' === ev.key) this._give_up()
    else if (!ev.repeat) this._take() // not by the key that opened it, still held
  }

  /** @param {FocusEvent} ev */
  _leave(ev) {
    let to = ev.relatedTarget, here = to instanceof Element && this._body.contains(to) ? this._row_at(to) : undefined, pressed = this._pressed
    if (this._field?.entry.contains(/** @type {Node | null} */ (to))) return
    // Later, as the field may be going with its element, which closes it. It still has the focus if only the window lost that
    queueMicrotask(() => { if (!this._field?.entry.contains(this._root.activeElement)) this._take({next: pressed ?? here, is_click: !!pressed, is_here: !!here}) })
  }

  /**
   * Makes the change that is in the field, if it is one.
   * @param {{next?: ScanRow, is_click?: boolean, is_here?: boolean}} [left]   if the focus went elsewhere by itself: to the entry `next`,
   *   in this table if `is_here`. By a click, that is lost, as what was clicked is replaced
   */
  _take(left) {
    if (!this._field) return // also as the element may be out of the page, where there is other CBOR
    this._sync()
    let field = this._field
    if (!field) return
    let {row, input, why} = field
    let z = this._try(() => change(this._rows, row, input.value), text => {
      input.ariaInvalid = 'true'
      set_text(why, text)
      _reveal(why)
      this._place_help() // as the row may be higher now
    })
    if (!z) return
    if (!z.pieces.length) {
      let is_lost = left?.is_click && left.is_here && this._stale // the rows are replaced also without a change
      this._close()
      if (is_lost) this._select(left?.next)
      if (!left) this._focus_row()
      return
    }
    let to = left?.next !== row ? _place_of(left?.next) : null
    if (to) {
      let [{i, n, u8}] = z.pieces
      if (to.i0 >= i + n) to.i0 += u8.length - n
      else if (to.i0 > i) to = null // it was inside what was replaced
    }
    this._do(to && !left?.is_click ? {...z, at: to} : z, `Changed ${path_of(row)}`, !left || left.is_here)
    if (to && left?.is_click) this._link.select(to)
  }

  /** @param {boolean} [is_after]   after all of an array or map, not in it */
  _add(is_after) {
    this._sync()
    let row = this._row_of('selection')
    if (!row && !this._empty.isConnected) return
    let z = this._try(() => add(this._rows, row, is_after))
    if (!z) return
    this._opens = true
    this._do(z, 'Added', true)
  }

  _remove() {
    this._sync()
    let row = this._row_of('selection')
    if (!row) return
    let z = this._try(() => remove(this._rows, row))
    if (z) this._do(z, `Deleted ${path_of(row)}`, true)
  }

  /** @type {(z: Change, said: string, is_focus?: boolean) => void} */
  _do({pieces, at}, said, is_focus) {
    this._future = []
    this._apply({pieces, from: _place_of(this._row_of('selection')), to: at}, this._past, said, is_focus)
  }

  /** @type {(from: Step[], to: Step[], said: string) => void} */
  _replay(from, to, said) {
    let step = from.pop()
    if (step) this._apply(step, to, `${said}, ${from.length} more`)
  }

  /**
   * Makes a change, and keeps its reverse in `list`.
   * @param {Step} step
   * @param {Step[]} list
   * @param {string} said   for people
   * @param {boolean} [is_focus]   whether the row gets the focus, also if that is not on what goes away now
   */
  _apply({pieces, from, to}, list, said, is_focus) {
    let {u8, back} = splice(this._u8, pieces), active = this._root.activeElement
    this._focus = is_focus || this._body.contains(active)
    list.push({pieces: back, from: to, to: from})
    this._given = u8
    this._quiet()
    set_text(this._said, said)
    this._link.give({u8}, to) // last, as the page may give other CBOR when it hears of this
    this._sync() // not done yet while it is not in the page
  }

  /** It shows the help while it is pointed at or has the focus by a key, and keeps it after a click. */
  _help_button() {
    let button = _button('?', '', () => {
      this._show_help(button)
      this._pinned = true
      this._to_field()
    }, 'Help')
    button.className = 'help'
    button.setAttribute('aria-describedby', 'help')
    return Object.assign(button, {
      onmousedown: (/** @type {Event} */ ev) => ev.preventDefault(), // the focus stays, as in the field
      // Once the pointer rests here, and only if it moved: a field may open right below it
      onpointermove: (/** @type {PointerEvent} */ ev) => {
        if ('touch' === ev.pointerType) return
        clearTimeout(this._timer)
        this._timer = setTimeout(() => { if (button.checkVisibility()) this._show_help(button) }, 150) // it may be gone with its field
      },
      onpointerleave: () => this._hide_soon(),
      onfocus: () => { if (button.matches(':focus-visible')) this._show_help(button) },
      onblur: () => this._hide_soon(),
    })
  }

  /** If the help is that of the field, the focus goes back there. */
  _to_field() { if (this._field?.entry.contains(/** @type {Node} */ (this._asked))) this._field.input.focus() }

  /** @param {HTMLElement} button */
  _show_help(button) {
    clearTimeout(this._timer)
    if (button === this._asked) return
    this._hide_help()
    this._asked = button
    this._help.showPopover()
    this._place_help()
    let {signal} = this._ask_off = new AbortController, options = {signal, capture: true}
    document.addEventListener('keydown', ev => { // the focus may be anywhere. Nothing else is closed by this key
      if ('Escape' !== ev.key || ev.isComposing) return
      if (!button.checkVisibility()) return this._hide_help() // the key is for something else
      ev.preventDefault()
      ev.stopImmediatePropagation()
      this._to_field()
      this._hide_help()
    }, options)
    document.addEventListener('pointerdown', ev => {
      let path = ev.composedPath()
      if (!path.includes(button) && !path.includes(this._help)) this._hide_help()
    }, options)
    // It goes once the button is out of view, also with what is around that, such as a dialog that closes
    let was_seen = false // it may still have to scroll into view, by the focus
    let seen = new IntersectionObserver(list => {
      if (list.at(-1)?.isIntersecting) was_seen = true
      else if (was_seen || !button.checkVisibility()) this._hide_help()
    })
    seen.observe(button)
    signal.addEventListener('abort', () => seen.disconnect())
    for (let type of ['scroll', 'resize']) addEventListener(type, () => this._place_help(), options)
  }

  /** Below the button, or above it where there is more room, and never over it. */
  _place_help() {
    let button = this._asked, {style} = this._help
    if (!button) return
    style.maxHeight = ''
    let {top, bottom, right} = button.getBoundingClientRect(), {width, height} = this._help.getBoundingClientRect()
    let {offsetTop, height: seen} = /** @type {VisualViewport} */ (visualViewport) // without the keyboard of a phone
    let above = top - offsetTop - 8, below = offsetTop + seen - bottom - 8, is_above = height > below && above > below
    let room = Math.max(64, Math.min(height, is_above ? above : below))
    style.maxHeight = `${room}px`
    style.top = `${is_above ? top - 4 - room : bottom + 4}px`
    style.left = `${Math.max(4, Math.min(right, document.documentElement.clientWidth - 4) - width)}px`
  }

  /** Unless the pointer comes to it, or back. */
  _hide_soon() {
    clearTimeout(this._timer)
    this._timer = setTimeout(() => { if (!this._pinned && this._root.activeElement !== this._asked) this._hide_help() }, 300)
  }
  _hide_help() {
    clearTimeout(this._timer)
    this._ask_off.abort()
    this._asked = undefined
    this._pinned = false
    this._help.hidePopover()
  }

  /** @param {KeyboardEvent} ev */
  _undo_key(ev) {
    let key = ev.key.toLowerCase()
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || 'z' !== key && 'y' !== key || this._is_for(ev, '.entry')) return
    let is_redo = 'y' === key || ev.shiftKey
    if (!(is_redo ? this._future : this._past).length) return
    ev.preventDefault()
    if (is_redo) this.redo()
    else this.undo()
  }

  /** @type {Table['_key']} */
  _key(ev) {
    if (this._is_for(ev, '.entry') || 'Enter' === ev.key && this._is_for(ev)) return // that presses the button
    let is_ctrl = ev.ctrlKey || ev.metaKey, act = this._link.read_only || ev.altKey ? undefined
      : (is_ctrl ? 'Enter' : 'Insert') === ev.key ? () => this._add(ev.shiftKey)
      : is_ctrl || ev.shiftKey ? undefined
      : {Enter: () => this._open(), F2: () => this._open(), Delete: () => this._remove(), Backspace: () => this._remove(), // that is the delete key of a Mac
        Escape: this._tr && this._tr === this._field?.tr ? () => this._give_up() : undefined}[ev.key]
    if (!act) return super._key(ev)
    ev.preventDefault()
    if (ev.repeat && 'Enter' === ev.key) return // or it would open and close, and add, over and over
    if (!this._tr && !this._pending) this._select(this._row_under(ev)) // the first has the focus while none is selected
    act()
  }
}
