import { Core, h } from './core.js'
import { linked } from './linked.js'
import { Linker } from './linker.js'
import { ScanRows } from './scan_rows.js'

/** @import { CBOR_Change, CBOR_Place, CBOR_Value } from './linker.js' */
/** @import { ScanRow } from './scan_rows.js' */
/** @typedef {{u8: Uint8Array, i0: number, i1: number}} Range   where a part is, in `u8` */

const BATCH = 50_000 // entries read at a time, before the page may do something else

/** The next rows, which are not kept: they take many times the memory of the bytes. @param {ScanRows} model */
function _next_rows(model) {
  model.read(BATCH)
  let {rows} = model
  model.rows = []
  model._owners = []
  return rows
}

/**
 * The first row that `test` is true for, unless it is null for one before that.
 * @param {ScanRows} model
 * @param {(row: ScanRow) => boolean | null} test
 * @returns {Generator<void, ScanRow | undefined, void>}
 */
function * _first_row(model, test) {
  for (;;) {
    for (let row of _next_rows(model)) {
      let is_it = test(row)
      if (is_it) return row
      if (null === is_it) return
    }
    if (model.done) return
    yield
  }
}

/** Whether the path `rest` goes on with all of `step`: `item 2` is no step of `item 20`. @type {(rest: string, step: string) => boolean} */
const _has_step = (rest, step) => rest.startsWith(step) && /^($|[.[])/.test(rest.slice(step.length))

/**
 * Where the entry is that begins at `at`, an offset or a path, with all in it; or else `size` bytes from there, which may be past the end.
 * Undefined if there is none. One that has an error in it goes on to the end, so that the error is in it too. Yields between batches, as
 * `u8` may be large.
 * @param {Uint8Array} u8
 * @param {string} at
 * @param {number | null} size
 * @returns {Generator<void, [i0: number, i1: number] | undefined, void>}
 */
function * _find_part(u8, at, size) {
  let i = /^\d+$/.test(at) ? Number(at) : undefined, rest = at, i0 = 0, from = 0, to = u8.length
  for (;;) { // from `from` up to `to`: in all of it, and then in a byte string
    if (i && i >= to) return
    let model = new ScanRows(u8.subarray(from, to)), /** @type {ScanRow | null} */ box = null
    let row = yield * _first_row(model, undefined !== i ? row => !row.start && from + row.i1 > i : row => {
      if (row.start) return row.start === box && null // the end of what has no such step
      if (row.parent !== box || !_has_step(rest, row.step)) return false
      rest = rest.slice(row.step.length)
      box = row
      return !rest || !row.z
    })
    if (!row) return

    i0 = from + row.i0
    if (undefined === i ? !rest : i === i0) {
      if (null === size) while (row.z && undefined === row.i_end && !model.done) {
        yield
        _next_rows(model)
      }
      if ('error' !== row.kind && !(row.z && undefined === row.i_end)) to = from + (row.i_end ?? row.i1)
      break
    }
    if ('bytes' !== row.kind || row.z) return
    to = from + row.i1
    from = to - row.v.length
    if (undefined !== i) {
      if (i < from) return // in its header
    } else {
      if (!_has_step(rest, '.cbor')) return
      rest = '$' + rest.slice(5)
      i0 = from
      if ('$' === rest) break // all that is in it
    }
  }
  return [i0, null === size ? to : i0 + size]
}

/**
 * A place in the part as one in the whole, or the other way around; null if it is not in both.
 * @type {(place: CBOR_Place | null, range: Range, is_out: boolean) => CBOR_Place | null}
 */
function _place_in(place, {u8, i0, i1}, is_out) {
  if (!place) return null
  let i = is_out ? i0 + place.i0 : place.i0
  // The error where CBOR is cut off is at its end, and the same in both only if they end together
  return i >= i0 && (i < i1 || i === i1 && i1 === u8.length) ? {i0: is_out ? i : i - i0, end: place.end} : null
}

/**
 * `<cbor-link data-cbor="8201f5">`: CBOR for the elements in it, or that have a `data-cbor="link:…"` to it, and where a script finds it.
 * Shows nothing itself. It needs a `data-cbor`, and never shares that of a group around it.
 *
 * `<cbor-link at="$[1]">`: for these, a part of the CBOR around it, or that its own `link:` finds, as if that were all. It is only to
 * look at: to set its `cbor` throws a TypeError, and what someone gives it is ignored. What is selected or under the pointer in the part is
 * so in all of it, and the other way around.
 */
export class Link extends /* @__PURE__ */ linked(Core, 'at') {
  static observedAttributes = ['at', 'bytelength']
  static styles = [':host { display: contents; } :host([hidden]) { display: none; }']

  constructor() {
    super()
    this._complained = ''
    this._none.replaceWith(h('slot'))
    /** To what it has a part of. Connected only with `at`. */
    this._whole = new Linker(this, what => 'bytes' === what ? this._look() : this._pass(what, false))
    this._is_part = false
    /** @type {Range | undefined} */
    this._range = undefined
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    this._timer = undefined
    this._is_setting = false
  }

  /** Where the part begins, as the attribute: the offset of an entry, or its path, such as `$[2].cbor["a"]`. Null for no part. @type {string | null} */
  get at() { return this.getAttribute('at') }
  /** @param {string | number | null | undefined} v */
  set at(v) { this._set_attribute('at', v) }

  /** How many bytes the part has, as the attribute. Null for the whole entry. @type {number | null} */
  get byteLength() {
    let v = this.getAttribute('bytelength')?.trim() ?? ''
    return /^\d+$/.test(v) ? Number(v) : null
  }
  /** @param {number | null | undefined} v */
  set byteLength(v) { this._set_attribute('bytelength', v) }

  /** @type {(name: string, v: string | number | null | undefined) => void} */
  _set_attribute(name, v) {
    if (null == v) this.removeAttribute(name)
    else this.setAttribute(name, `${v}`)
  }

  /** @type {Core['attributeChangedCallback']} */
  attributeChangedCallback(_name, old, v) { if (old !== v) this._follow() }

  connectedCallback() {
    this._follow() // first, so that the part is no change
    super.connectedCallback()
  }
  disconnectedCallback() {
    super.disconnectedCallback()
    this._unfollow()
  }

  /** As `at` is there or not. */
  _follow() {
    let was_part = this._is_part
    this._is_part = null !== this.at
    if (this._is_part) {
      if (this._whole._joined) this._look()
      else if (this.isConnected) this._whole.connect()
    } else if (was_part) {
      this._unfollow()
      this._range = undefined
      this._link._group.load()
    }
  }
  _unfollow() {
    clearTimeout(this._timer)
    this._whole.disconnect()
  }

  /** Whether there is nothing else that this could be a part of, or only parts of itself. */
  _is_alone() {
    let seen = new Set, /** @type {Element | undefined} */ el = this
    while (el instanceof Link && !seen.has(el)) {
      seen.add(el)
      el = el._whole._joined?.el
    }
    return !!el && seen.has(el)
  }

  /** Finds the part, in what there is now. */
  _look() {
    clearTimeout(this._timer)
    let part = this._link._group // first, as this follows all that was done to the page before, and may look too
    let {u8, busy} = this._whole._joined?.value ?? {}
    if (this._is_alone()) return this._show({error: part.failed ?? 'With at, a link needs other CBOR, around it or by link:'})
    if (!u8) return this._show({busy})
    let steps = _find_part(u8, this.at?.trim() ?? '', this.byteLength)
    let go = () => {
      let {done, value: found} = steps.next()
      if (!done) {
        this._timer = setTimeout(go)
        this._show({busy: true})
      } else if (found) this._show({u8: u8.subarray(...found)}, {u8, i0: found[0], i1: found[1]})
      else this._show({})
    }
    go()
  }

  /** @type {(value: CBOR_Value, range?: Range) => void} */
  _show(value, range) {
    let old = this._range, whole = this._whole._joined
    let is_same = range && old && range.u8 === old.u8 && range.i0 === old.i0 && range.i1 === old.i1 // as after it was moved in the page
    if (!is_same) {
      this._range = range
      this._is_setting = true // what an element in it selects at the start gives way to what is selected in the whole
      this._link._group.set(value)
      this._is_setting = false
      if (whole && whole.over === this._whole) whole.point('hover', null, null) // what the pointer was over is gone
    }
    for (let what of /** @type {const} */ (['selection', 'hover'])) this._pass(what, !is_same && !whole?.at[what])
  }

  /** @type {(what: CBOR_Change) => void} */
  _on_link(what) {
    super._on_link(what)
    if (this._is_part && !this._is_setting) this._pass(what, true)
  }

  /**
   * What is selected or under the pointer in the part is so in the whole, or the other way around. That fires no event there.
   * @type {(what: CBOR_Change, is_out: boolean) => void}
   */
  _pass(what, is_out) {
    let part = this._link._group, whole = this._whole._joined, range = this._range
    // not while the whole has changed, and the part is yet to follow
    if ('selection' !== what && 'hover' !== what || !whole || !range || range.u8 !== whole.value.u8) return
    let [from, to] = is_out ? [part, whole] : [whole, part], place = from.at[what], old = _place_in(to.at[what], range, !is_out)
    if (place?.i0 === old?.i0 && !place?.end === !old?.end) return // as when it came from there
    let by = 'selection' === what ? from.by : is_out && from.over // the pointer is over no element in the part, if it is over one around it
    to.point(what, _place_in(place, range, is_out), by ? is_out ? this._whole : this._link : null)
  }

  _update() {
    let {error} = this
    if (error === this._complained) return
    this._complained = error
    if ((this._is_part || /^(link:.*|)$/is.test(this.getAttribute('data-cbor')?.trim() ?? '')) && error) console.error(`cbor-link: ${error}`, this)
  }
}
