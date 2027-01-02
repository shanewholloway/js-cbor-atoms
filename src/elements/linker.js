// What links the elements that show the same CBOR: a `data-cbor` marks a group, which shares the bytes, in memory, and which entry of
// them is selected, or under the pointer. Any element can take part.
import { _u8 } from '../codec_common.js'
import { diag_tags } from '../decode_diag.js'
import { ScanRows, describe, path_of } from './scan_rows.js'
import { bytes_of_text, format_of } from './bytes_text.js'
import { find_near, outward } from './near.js'

/** @import { ScanRow } from './scan_rows.js' */
/** @import { CBOR_TagTable } from '../decode_diag.js' */

/**
 * An entry of CBOR: one item, such as a number, or the start of an array, map, tag or string in chunks.
 * @typedef {{
 *   i0: number, i1: number, i_end?: number, end?: boolean,
 *   kind: string, path: string, text: string,
 * }} CBOR_Entry
 *   Its bytes are from `i0` up to `i1`; of what contains others, that is the header, and its content goes on up to `i_end`.
 *   With `end`, it is where that ends, and `i1` is the end of all of it. `kind` is as `maj` of `scan`, without a 0 after
 *   it; `path` is where it is, as `$["a"][0]`; and `text` is its value, shortened.
 *
 * @typedef {{i0: number, end?: boolean}} CBOR_Place   the entry with the byte at `i0` in its header or value; or its end
 * @typedef {string | Uint8Array | ArrayBuffer | DataView | null | undefined} CBOR_Input   what `cbor` can be set to
 * @typedef {'bytes' | 'selection' | 'hover' | 'read'} CBOR_Change
 * @typedef {{u8?: Uint8Array, error?: string, text?: string, busy?: boolean, spec?: string}} CBOR_Value
 *   `text` is what the bytes were written as, or else undefined; `busy` while they are loading; `spec` the text, as of `data-cbor`, that
 *   they were read from, if they were
 */

const MAX_READ = 100_000 // entries, at once, to find one

/** @type {(row: ScanRow, tags: CBOR_TagTable | null) => CBOR_Entry} */
function _entry_of(row, tags) {
  let {i0, i1, i_end, kind, start} = row
  return {i0, i1, ...start ? {end: true} : z_end(i_end), kind, path: path_of(row), text: describe(row, 80, tags)}
}
/** @type {(i_end: number | undefined) => {i_end?: number}} */
const z_end = i_end => undefined === i_end ? {} : {i_end}


//////////////////////////////////////////////////////
// The CBOR of a group

const IS_LINK = /^link:/i

class Group {
  /** @param {Element} el   with the `data-cbor`, or that is alone; events come out of it */
  constructor(el) {
    this.el = el
    /** @type {Set<Linker>} */
    this.links = new Set
    /** @type {CBOR_Value} */
    this.value = {}
    this.rows = new ScanRows(new Uint8Array(0))
    /** @type {{selection: CBOR_Place | null, hover: CBOR_Place | null}} */
    this.at = {selection: null, hover: null}
    /** @type {Linker | null} whose reader selected it, if someone did */
    this.by = null
    /** @type {Linker | null} whose element the pointer is over, if that is what `hover` says */
    this.over = null
    /** Why its `link:` leads nowhere, or empty while there is no match. @type {string | undefined} */
    this.failed = undefined
    /** @type {AbortController | undefined} */
    this._loading = undefined
    /** What the address of the page gave last, if it was read from that. @type {string | undefined} */
    this._from = undefined
  }

  /** @type {(what: CBOR_Change, but?: Linker) => void} */
  tell(what, but) { for (let link of [...this.links]) if (link !== but) link._tell(what) }

  /**
   * Shows this in all, and then says so by `cbor-change`, but not while it loads.
   * @param {CBOR_Value} value
   * @param {Element | null} [by]   where someone gave it
   * @param {CBOR_Place | null} [place]   what is selected next
   */
  set({u8, error='', text, busy=false, spec}, by, place = null) {
    this._loading?.abort()
    if (by) _times.set(this.el, ++_clock)
    if (!u8?.length) u8 = undefined // no bytes are no CBOR: there is nothing yet
    let old = this.value, link = place && by && _by_element.get(by) || null
    this.value = {u8, error, text, busy, spec}
    if (u8 === old.u8 && error === (old.error ?? '') && text === old.text && busy === !!old.busy) {
      if (place) this.point('selection', place, link)
      return
    }
    this.rows = new ScanRows(u8 ?? new Uint8Array(0))
    if (place) this.read_to(place.i0)
    this.at = {selection: place, hover: null}
    this.by = link
    this.over = null
    this.tell('bytes')
    if (this.links.size && !busy) this.fire('cbor-change', {cbor: u8, error}, by)
  }

  /** @type {(name: string, detail: object, by?: Element | null) => void} */
  fire(name, detail, by = null) {
    // as `target` is for a listener: not a part of an element that the group knows nothing of
    for (let root; by && (root = by.getRootNode()) instanceof ShadowRoot && !root.contains(this.el);) by = root.host
    this.el.dispatchEvent(new CustomEvent(name, {detail: {...detail, by}, bubbles: true, composed: true}))
  }

  /** @param {CBOR_Input} v */
  write(v) {
    if (_is_part(this.el)) return
    _times.set(this.el, ++_clock)
    if ('string' === typeof v) this.read(v, null, true)
    else this.set({u8: null == v ? undefined : _u8(v)})
  }

  /** Its `link:` leads nowhere. That takes what was there away once, and not again each time that it is looked at. @param {string} why */
  fail(why) {
    if (why === this.failed) return
    this.failed = why
    this.set({error: why})
    this.tell('read') // as `cbor_link` is another, also if there was nothing before
    if (TOO_MANY === why) reportError(new Error(why)) // as if thrown, but what comes next still runs
  }

  /** Takes what `data-cbor` says now. */
  load() {
    let spec = this.el.getAttribute('data-cbor')?.trim() ?? '', is_link = IS_LINK.test(spec)
    if (undefined !== this.failed) {
      this.failed = undefined
      this.tell('read')
    }
    if (_is_part(this.el)) {
      // what gets that tag may be something else, with nothing to say that
      if (!_by_element.has(this.el)) customElements.whenDefined(this.el.localName).then(_find_later)
    } else if (_is_source(this.el) && (!spec || is_link)) this.set({error: spec ? 'A link can\'t have a link:' : 'The link has no data-cbor'})
    else if (!is_link) this.read(spec, null, true) // else _resolve says what there is
  }

  /**
   * Any text that `data-cbor` takes, but `link:`; and `#` and `?name` only with `is_address`.
   * @type {(spec: string, by?: Element | null, is_address?: boolean) => void}
   */
  read(spec, by, is_address) {
    if (_is_part(this.el)) return
    let from = spec = spec.trim(), from_address = is_address && ('#' === spec || '?' === spec[0])
    if (from_address) {
      _watch_address()
      let text = _in_address(spec)
      if (undefined === text) return
      from = this._from = text
    }

    if (/^(url|data|blob):/i.test(from)) {
      // who makes a link to the page should not choose what it asks others for
      if (from_address && !/^data:/i.test(from)) this.set({error: 'An address can\'t name another to load', text: from, spec}, by)
      else this._fetch(from, by)
      return
    }
    let {text, format} = format_of(from)
    try { this.set({u8: bytes_of_text(text, format), spec}, by) }
    catch (err) { this.set({error: /** @type {Error} */ (err).message, text, spec}, by) }
  }

  /** `url:` and a URL, which may be relative to `document.baseURI`, as `fetch` does; or one that is `data:` or `blob:`. @type {(spec: string, by?: Element | null) => Promise<void>} */
  async _fetch(spec, by) {
    this.set({busy: true, spec}, by)
    let {signal} = this._loading = new AbortController, /** @type {CBOR_Value} */ value
    try {
      let response = await fetch(spec.replace(/^url:/i, ''), {signal})
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      value = {u8: new Uint8Array(await response.arrayBuffer())}
    } catch (err) { value = {error: `Can't load ${spec.length > 80 ? spec.slice(0, 80) + '…' : spec}: ${/** @type {Error} */ (err).message}`} }
    if (!signal.aborted) this.set({...value, spec}, by)
  }

  /** Reads the entries up to the byte at `i`, as there may be nothing else here that does. @param {number} i */
  read_to(i) {
    let {rows} = this
    for (let max = MAX_READ; !rows.done && rows.i1 <= i && max > 0; max -= 1000) rows.read(1000)
  }

  /** @type {(place: CBOR_Place | null) => ScanRow | undefined} */
  row_at(place) {
    let row = place ? this.rows.at_byte(place.i0) : undefined
    return place?.end && row?.end || row
  }

  /** Its element is gone, or shows other CBOR. The browser does not say that the pointer left it. @param {Linker} link */
  leave(link) {
    this.links.delete(link)
    if (this.over === link && this.point('hover', null, null)) this.fire('cbor-hover', {entry: null}, link.el)
  }

  /** @type {(what: 'selection' | 'hover', place: CBOR_Place | null, by: Linker | null) => boolean} */
  point(what, place, by) {
    if (place) this.read_to(place.i0)
    if ('hover' === what) this.over = place && by
    let old = this.at[what]
    if (old?.i0 === place?.i0 && !old?.end === !place?.end) return false
    this.at[what] = place && {i0: place.i0, end: !!place.end}
    if ('selection' === what) this.by = by
    this.tell(what)
    return true
  }
}


//////////////////////////////////////////////////////
// Finding the group

/** @type {WeakMap<Element, Group>} */
const _groups = /* @__PURE__ */ new WeakMap
/** @type {WeakMap<Element, Linker>} */
const _by_element = /* @__PURE__ */ new WeakMap
/** Of the elements that are in a page. @type {Set<Linker>} */
const _links = /* @__PURE__ */ new Set
/** @type {WeakSet<Node>} */
const _watched = /* @__PURE__ */ new WeakSet
/** When each of these came to the page, as far as that is watched, or was given CBOR, by `_clock`. @type {WeakMap<Node, number>} */
const _times = /* @__PURE__ */ new WeakMap
let _clock = 0

/**
 * Whether it may become a `<cbor-link at>`, and has no CBOR of its own. What is in that would else show all of the CBOR around it first.
 * @param {Element} el
 */
function _is_late(el) {
  let spec = el.getAttribute('data-cbor')
  return (null === spec || IS_LINK.test(spec.trim())) && el.matches('[at]:not(:defined, [is])')
}
/** Whether it always marks a group. @param {Element} el */
const _is_source = el => _by_element.get(el)?.is_source ?? _is_late(el)
/** Whether it has a part of other CBOR, which only link.js sets. @param {Element} el */
function _is_part(el) {
  let link = _by_element.get(el)
  return link ? 'at' === link.is_source && el.hasAttribute('at') : _is_late(el)
}

/**
 * What marks the group that `el` is in: itself or an element around it, also out of shadow roots.
 * @type {(el: Element, but?: Element | null) => Element}   `but` is no source here
 */
function _mark_of(el, but) {
  let alone = el
  for (let /** @type {Node | null} */ at = el, was = at; at; was = at, at = outward(at)) if (at instanceof Element) {
    let link = _by_element.get(at)
    if (at.hasAttribute('data-cbor') || at !== but && _is_source(at)) return at
    if (link && was instanceof ShadowRoot) alone = at // `el` is a part of it
  }
  return alone
}

/**
 * The same, but follows `link:`, twice at most. With `failed`, that leads nowhere, and `at` is where it began.
 * @param {Element} el
 * @param {Element | null} [but]   as of _mark_of
 * @returns {{at: Element, failed?: string, first?: Element}}   with `first`, by a `link:` there
 */
function _resolve(el, but) {
  let first = _mark_of(el, but), at = first
  for (let n = 0; ; n++) {
    let spec = at.getAttribute('data-cbor')?.trim() ?? ''
    if (!IS_LINK.test(spec) || at !== but && _is_source(at)) return {at, first: n ? first : undefined}
    if (2 === n) return {at: first, first, failed: TOO_MANY}
    let found
    try { found = find_near(at, spec.slice(5)) }
    catch { return {at: first, first, failed: `Not a selector: ${spec.slice(5)}`} }
    if (!found) return {at: first, first, failed: ''}
    let next = _mark_of(found)
    if (next === at) return {at: found, first} // inside what links to it
    at = next
  }
}
const TOO_MANY = 'More than two link: to follow'

/** @param {Element} el */
function _group_of(el) {
  let group = _groups.get(el)
  if (!group) {
    _groups.set(el, group = new Group(el))
    _observer_().observe(el, _ATTR) // also while it is not in the page
    group.load()
  }
  return group
}

/** @type {MutationObserver | undefined} */
let _observer
const _observer_ = () => _observer ??= new MutationObserver(_on_mutations)
const _ATTR = {attributes: true, attributeFilter: ['data-cbor']}

/** What was done to the page before this, so that the last one that was set wins. */
const _catch_up = () => { if (_observer) _on_mutations(_observer.takeRecords()) }

/** Follows `data-cbor`, and what comes and goes, in the document or a shadow root. @param {Node} root */
function _watch(root) {
  if (!_watched.has(root)) _observer_().observe(root, {..._ATTR, subtree: true, childList: true})
  _watched.add(root)
}

/** @param {MutationRecord[]} records */
function _on_mutations(records) {
  let /** @type {Set<Element>} */ changed = new Set
  for (let {type, target, addedNodes} of records) {
    if ('attributes' === type) changed.add(/** @type {Element} */ (target))
    for (let node of 'attributes' === type ? [target] : addedNodes) _times.set(node, ++_clock)
  }
  let load = (/** @type {boolean} */ is_marked) => { for (let el of changed) if (is_marked === el.hasAttribute('data-cbor')) _groups.get(el)?.load() }
  load(true)
  // what is around an element changes only as it is added or removed itself
  if (records.length) for (let link of [..._links]) if (changed.size || link._is_far) link._find()
  load(false) // those that were in it have left
}

let _is_waiting = false
/** Once all that is added now is there: what is around or linked to may only now be one of these. */
function _find_later() {
  if (_is_waiting) return
  _is_waiting = true
  queueMicrotask(() => {
    _is_waiting = false
    for (let link of [..._links]) link._find()
  })
}

/** What `#` or `?name` stands for now, or undefined if that is a place on the page. @type {(spec: string) => string | undefined} */
function _in_address(spec) {
  if ('#' !== spec) return new URLSearchParams(location.search).get(spec.slice(1))?.replaceAll(' ', '+') ?? '' // as base64 has +
  let text = location.hash.slice(1)
  if (text && document.getElementById(text)) return
  try { return decodeURIComponent(text) }
  catch { return text } // bad text, and shown as such
}

/** Reads the address again if it gives other text than last time: else what was done to the CBOR since then stays. @param {Group} group */
function _reload(group) {
  let spec = group.el.getAttribute('data-cbor')?.trim() ?? ''
  if (/^(#$|\?)/.test(spec) && _in_address(spec) !== group._from) group.load()
}

let _watches_address = false
function _watch_address() {
  if (_watches_address) return
  _watches_address = true
  addEventListener('popstate', () => new Set([..._links].map(link => link._group)).forEach(_reload)) // also when only what is after the # changes
}


//////////////////////////////////////////////////////

/**
 * The part of one element in this: the CBOR of its group, and what is selected there. Any custom element can have one:
 *
 *     class MyTree extends HTMLElement {
 *       link = new Linker(this, () => this.draw())
 *       connectedCallback() { this.link.connect() }
 *       disconnectedCallback() { this.link.disconnect() }
 *       draw() { let {cbor, selection} = this.link; ... }
 *     }
 *
 * `select` and `point` are for what someone does: they fire `cbor-select` and `cbor-hover`, from the element that marks the
 * group. To set `selection` or `hover` does the same without an event.
 */
export class Linker {
  /**
   * @param {Element} el
   * @param {(what: CBOR_Change) => void} on_change   'read' is when more entries are known, so there may be an `i_end`
   * @param {boolean | 'at'} [is_source]   whether it always marks a group, also without a `data-cbor`, as `<cbor-link>` does. That has
   *   'at', as with that attribute it has a part of other CBOR, found by another Linker of it, without this
   */
  constructor(el, on_change, is_source = false) {
    this.el = el
    this.is_source = is_source
    this._on_change = on_change
    /** Descriptions by tag number, for the `text` of its entries; null for none. @type {CBOR_TagTable | null} */
    this.tags = diag_tags
    /** @type {Group | null} while it is in a page */
    this._joined = null
    this._is_far = false // whether by a `link:`, so by what may be anywhere
    /** What was set while it was not in a page, and when. @type {{group: Group, v: CBOR_Input, time: number} | undefined} */
    this._early = undefined
    this._but = is_source ? null : el
    if (!_by_element.get(el)?.is_source) _by_element.set(el, this)
    let group = _groups.get(el)
    if (is_source && group && !group.value.u8) group.load() // others found it first
  }

  /** Once the element is in a page: finds the CBOR, and follows it. */
  connect() {
    for (let /** @type {Node} */ root = this.el; (root = root.getRootNode()); root = root.host) {
      _watch(root)
      if (!(root instanceof ShadowRoot)) break
    }
    _catch_up()
    let early = this._early, is_last = true
    // Whether its group was there before, and has had nothing since
    for (let /** @type {Node | null} */ at = early ? _resolve(this.el, this._but).at : null; at; at = outward(at)) if ((_times.get(at) ?? 0) > (early?.time ?? 0)) is_last = false
    _links.add(this)
    let group = this._find(true), {u8, error, busy} = group.value
    this._early = undefined
    if (early && early.group !== group && (is_last || !u8 && !error && !busy)) group.write(early.v)
    _find_later()
  }
  /** Once it is out of the page. */
  disconnect() {
    let group = this._joined
    _links.delete(this)
    this._joined = null
    group?.leave(this)
  }

  /** Finds its group, as of now. @returns {Group} */
  _find(is_new = false) {
    let {at, first, failed} = _resolve(this.el, this._but), group = _group_of(at)
    if (undefined !== failed) group.fail(failed)
    else if (first) _group_of(first).failed = undefined
    if (!_links.has(this)) return group
    this._is_far = !!first
    if (group !== this._joined) {
      let old = this._joined
      this._joined = group
      old?.leave(this)
      if (!group.links.size) _reload(group) // that changed while nobody was here
      group.links.add(this)
      is_new = true
    }
    if (is_new) this._tell('bytes')
    return group
  }

  /** An error there is for its own page to see, and does not keep others from hearing of it. @param {CBOR_Change} what */
  _tell(what) {
    try { this._on_change(what) }
    catch (err) { reportError(err) }
  }

  /** @type {Group} */
  get _group() {
    _catch_up()
    return this._joined ?? this._find()
  }

  /** The element whose CBOR this is, which may be its own; null while a `link:` finds none. @type {Element | null} */
  get cbor_link() {
    let {el, failed} = this._group
    return undefined === failed ? el : null
  }

  /**
   * What there is to show; or undefined while there is nothing. Set it, to bytes or to any text that `data-cbor` takes but `link:`, for
   * all in the group. That leaves `data-cbor` as it is. A part of other CBOR, as of `<cbor-link at>`, can only be read.
   * @type {Uint8Array | undefined}
   */
  get cbor() { return this._group.value.u8 }
  /**
   * @param {CBOR_Input} v
   * @throws {TypeError} for anything else, and for a part
   */
  set cbor(v) {
    let group = this._group
    // But not for what was set before the tag was defined, as nobody is there to catch it: that element is in the page, but not linked yet
    if (this.read_only && (_links.has(this) || !this.el.isConnected)) throw new TypeError // a part can only be read
    group.write(v)
    if (_links.has(this)) return
    _watch(document) // for what comes after this
    this._early = null == v || '' === v ? undefined : {group, v, time: _clock}
  }

  /** Why there is nothing, if that is an error, or empty. Bad CBOR is not one: it has `cbor`. */
  get error() { return this._group.value.error ?? '' }
  /** Whether it is loading. */
  get busy() { return !!this._group.value.busy }

  /** Whether it can only be read, as a part of other CBOR, which `give` leaves as it is. */
  get read_only() { return _is_part(this._group.el) }

  /**
   * Changes the CBOR for all that show it, as someone did here. Then nothing is selected, or what is at `place`, which fires no
   * `cbor-select`.
   * @param {CBOR_Value} value
   * @param {CBOR_Place | null} [place]
   */
  give(value, place) { if (!this.read_only) this._group.set(value, this.el, place) }

  /** @type {(what: 'selection' | 'hover') => CBOR_Entry | null} */
  _entry(what) {
    let row = this._row(what)
    return row ? _entry_of(row, this.tags) : null
  }
  /**
   * The selected entry, if there is one. Takes any place, as `{i0: 5}`, and null for none.
   * @type {CBOR_Entry | null}
   */
  get selection() { return this._entry('selection') }
  /** @param {CBOR_Place | null} place */
  set selection(place) { this._group.point('selection', place, null) }

  /** The entry under the pointer, in the same way. @type {CBOR_Entry | null} */
  get hover() { return this._entry('hover') }
  /** @param {CBOR_Place | null} place */
  set hover(place) { this._group.point('hover', place, null) }

  /** Someone selected an entry. @param {CBOR_Place | null} place */
  select(place) { this._by_someone('selection', 'cbor-select', place) }
  /** Someone points at an entry, or no longer. @param {CBOR_Place | null} place */
  point(place) { this._by_someone('hover', 'cbor-hover', place) }

  /** @type {(what: 'selection' | 'hover', name: string, place: CBOR_Place | null) => void} */
  _by_someone(what, name, place) {
    let group = this._group
    if (place) group.read_to(place.i0)
    if (place && !group.row_at(place)) return
    if (group.point(what, place, this) || 'selection' === what) group.fire(name, {entry: this._entry(what)}, this.el)
  }

  // For the elements here

  get _rows() { return this._group.rows }
  /** @type {(what: 'selection' | 'hover') => ScanRow | undefined} */
  _row(what) {
    let group = this._group
    return group.row_at(group.at[what])
  }
  /** @param {number} max */
  _read(max) {
    let group = this._group
    group.rows.read(max)
    group.tell('read', this)
  }
}
