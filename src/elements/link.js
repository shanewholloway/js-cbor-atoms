// What links the elements that show the same CBOR: where it comes from, by `data-cbor`, and which entry of it is
// selected, or under the pointer. Needs no lit, so that any element can take part.
import { _u8 } from '../codec_common.js'
import { ScanRows, describe, path_of } from './scan_rows.js'
import { bytes_of_text } from './bytes_text.js'

/** @import { ScanRow } from './scan_rows.js' */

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
 * @typedef {'bytes' | 'selection' | 'hover' | 'read'} CBOR_Change
 * @typedef {{u8?: Uint8Array, error?: string, text?: string, busy?: boolean}} CBOR_Value
 *   `text` is what the bytes were written as, or else undefined; `busy` while they are loading
 */

const MAX_READ = 100_000 // entries, at once, to find one

/** @type {(row: ScanRow) => CBOR_Entry} */
function _entry_of(row) {
  let {i0, i1, i_end, kind, start} = row
  return {i0, i1, ...start ? {end: true} : z_end(i_end), kind, path: path_of(row), text: describe(row, 80)}
}
/** @type {(i_end: number | undefined) => {i_end?: number}} */
const z_end = i_end => undefined === i_end ? {} : {i_end}


//////////////////////////////////////////////////////
// The CBOR of one source, shared by all that show it

class Shared {
  /**
   * @param {Element} el   where events about it come out: the one with the `data-cbor`, or that has this of its own
   * @param {boolean} [is_source]   whether it is from `data-cbor`
   */
  constructor(el, is_source) {
    this.el = el
    this.source = is_source ? el : null
    /** @type {Set<CBORLink>} */
    this.links = new Set
    /** @type {CBOR_Value} */
    this.value = {}
    this.rows = new ScanRows(new Uint8Array(0))
    /** @type {{selection: CBOR_Place | null, hover: CBOR_Place | null}} */
    this.at = {selection: null, hover: null}
    /** @type {CBORLink | null} whose reader selected it, if someone did */
    this.by = null
    /** @type {AbortController | undefined} */
    this._loading = undefined
    /** @type {string | undefined} what `write` put in `data-cbor`, which needs no loading */
    this._written = undefined
  }

  /** @type {(what: CBOR_Change, but?: CBORLink) => void} */
  tell(what, but) { for (let link of [...this.links]) if (link !== but) link._on_change(what) }

  /**
   * Shows this in all, and then says so by `cbor-change`, but not while it loads.
   * @param {CBOR_Value} value
   * @param {Element} [from]   where someone gave it
   */
  set({u8, error='', text, busy=false}, from) {
    this._loading?.abort()
    if (!u8?.length) u8 = undefined // no bytes are no CBOR: there is nothing yet
    let old = this.value
    if (u8 === old.u8 && error === (old.error ?? '') && text === old.text && busy === !!old.busy) return
    this.value = {u8, error, text, busy}
    this.rows = new ScanRows(u8 ?? new Uint8Array(0))
    this.at = {selection: null, hover: null}
    this.by = null
    this.tell('bytes')
    if (this.links.size && !busy) this.fire('cbor-change', {cbor: u8, error}, from)
  }

  /**
   * For all, by `data-cbor`, whose element has it from now on.
   * @param {string | Uint8Array | ArrayBuffer | DataView | null | undefined} v
   */
  write(v) {
    let u8 = null == v || 'string' === typeof v ? undefined : _u8(v)
    this._written = u8 ? u8.toHex() : /** @type {string | undefined} */ (v) ?? ''
    this.source?.setAttribute('data-cbor', this._written)
    if (u8) this.set({u8})
    else this.load()
  }

  /**
   * From the element where it was done, if someone did, without bubbling; and from the one that all these are linked by,
   * from where it bubbles. So a listener around them hears each only once.
   * @type {(name: string, detail: unknown, from?: Element) => void}
   */
  fire(name, detail, from) {
    if (from && from !== this.el) {
      // `composed` has the hosts around it hear this too, as `<cbor-scan>`; but not one that is to fire it itself
      let /** @type {Node} */ root = from, composed = true
      while ((root = root.getRootNode()) instanceof ShadowRoot) if ((root = root.host) === this.el) composed = false
      from.dispatchEvent(new CustomEvent(name, {detail, composed}))
    }
    this.el.dispatchEvent(new CustomEvent(name, {detail, bubbles: true, composed: true}))
  }

  /** Takes what `data-cbor` says now. */
  load() {
    let spec = this.source?.getAttribute('data-cbor')?.trim() ?? '', from = spec[0], from_address = '#' === spec || '?' === from
    if (from_address) {
      _watch_address()
      if ('#' === spec) {
        spec = location.hash.slice(1)
        if (spec && document.getElementById(spec)) return // a place on the page
        try { spec = decodeURIComponent(spec) } catch {} // then it is bad text, and shown as such
      } else spec = new URLSearchParams(location.search).get(spec.slice(1))?.replaceAll(' ', '+') ?? '' // as base64 has +
    }

    let [, format, text] = /^(hex|b16|base64|b64):([^]*)$/i.exec(spec) ?? [, 'hex', spec]
    if (/^(data|https?):/i.test(spec)) {
      // who makes a link to the page should not choose what it asks others for
      if (from_address && !/^data:/i.test(spec)) return this.set({error: 'An address can\'t name another to load', text: spec})
      return this._fetch(spec)
    }
    try { this.set({u8: bytes_of_text(text, /^b.*64$/i.test(format) ? 'base64' : 'hex')}) }
    catch (err) { this.set({error: /** @type {Error} */ (err).message, text}) }
  }

  /** @param {string} url */
  async _fetch(url) {
    this.set({busy: true})
    let {signal} = this._loading = new AbortController, value
    try {
      let response = await fetch(url, {signal})
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      value = {u8: new Uint8Array(await response.arrayBuffer())}
    } catch (err) { value = {error: `Can't load ${url.length > 80 ? url.slice(0, 80) + '…' : url}: ${/** @type {Error} */ (err).message}`} }
    if (!signal.aborted) this.set(value)
  }

  /** @type {(place: CBOR_Place | null) => ScanRow | undefined} */
  row_at(place) {
    let row = place ? this.rows.at_byte(place.i0) : undefined
    return place?.end && row?.end || row
  }

  /** @type {(what: 'selection' | 'hover', place: CBOR_Place | null, by: CBORLink | null) => boolean} */
  point(what, place, by) {
    let old = this.at[what]
    if (old?.i0 === place?.i0 && !old?.end === !place?.end) return false
    this.at[what] = place && {i0: place.i0, end: !!place.end}
    if ('selection' === what) this.by = by
    this.tell(what)
    return true
  }
}


//////////////////////////////////////////////////////
// Finding the source

/** @type {WeakMap<Element, Shared>} */
const _by_source = /* @__PURE__ */ new WeakMap
/** @type {WeakMap<Element, CBORLink>} */
const _by_element = /* @__PURE__ */ new WeakMap
/** Of the elements that are in a page. @type {Set<CBORLink>} */
const _links = /* @__PURE__ */ new Set
/** @type {WeakSet<Node>} */
const _watched = /* @__PURE__ */ new WeakSet

/** @param {Element} source */
function _shared_of(source) {
  let shared = _by_source.get(source)
  if (!shared) {
    _by_source.set(source, shared = new Shared(source, true))
    shared.load()
  }
  return shared
}

/** Those that have found nothing yet look again. The others stay with what they have. */
const _find_all = () => { for (let link of [..._links]) if (!link._shared.source) link._find() }

/**
 * What `data-cbor` is nearest: on `el` itself, or else around it or beside it, in the smallest element that has one. There,
 * one with data goes before one that is empty. From
 * inside a shadow root it also looks where the host is, so that an element can be made of others.
 * @param {Element} el
 * @returns {Shared | undefined}
 */
function _near(el) {
  for (;;) {
    let root = el.getRootNode(), near = el.closest('[data-cbor], :has([data-cbor])')
    if (el.isConnected) _watch(root)
    let around = near ?? (root instanceof ShadowRoot ? root : undefined), own = near?.getAttribute('data-cbor')
    // an empty one gives way to one with data inside it
    let source = own ? near : around?.querySelector('[data-cbor]:not([data-cbor=""])')
      ?? ('' === own ? near : around?.querySelector('[data-cbor]'))
    if (source) return _shared_of(source)
    if (!(root instanceof ShadowRoot)) return
    el = root.host
    let host = _by_element.get(el)
    if (host) return host._shared
  }
}

/** @type {MutationObserver | undefined} */
let _observer
const _ATTR = {attributes: true, attributeFilter: ['data-cbor']}

/** Follows changes of `data-cbor` in a tree, and any that come there. @param {Node} root */
function _watch(root) {
  if (_watched.has(root)) return
  _watched.add(root)
  _observer ??= new MutationObserver(_on_mutations)
  _observer.observe(root, {..._ATTR, subtree: true, childList: true})
}

/** @param {MutationRecord[]} records */
function _on_mutations(records) {
  let is_new = false, /** @type {Set<Element>} */ changed = new Set
  for (let {type, target, addedNodes} of records) {
    if ('attributes' === type) changed.add(/** @type {Element} */ (target))
    else is_new ||= [...addedNodes].some(node => node instanceof Element && (node.matches('[data-cbor]') || !!node.querySelector('[data-cbor]')))
  }
  for (let el of changed) {
    let shared = _by_source.get(el), link = _by_element.get(el)
    if (shared && (el.getAttribute('data-cbor') ?? '') !== shared._written) shared.load()
    if (shared) shared._written = undefined
    // its own goes before any other
    if (link && _links.has(link) && el.hasAttribute('data-cbor') !== (link._shared.source === el)) link.clear()
  }
  if (is_new || changed.size) _find_all()
}

let _watches_address = false
function _watch_address() {
  if (_watches_address) return
  _watches_address = true
  let reload = () => {
    for (let shared of new Set([..._links].map(link => link._shared)))
      if (/^\s*(#\s*$|\?)/.test(shared.source?.getAttribute('data-cbor') ?? '')) shared.load()
  }
  addEventListener('hashchange', reload)
  addEventListener('popstate', reload)
}


//////////////////////////////////////////////////////

/**
 * The part of one element in this: the CBOR near it, and what is selected there. Any custom element can have one:
 *
 *     class MyTree extends HTMLElement {
 *       link = new CBORLink(this, () => this.draw())
 *       connectedCallback() { this.link.connect() }
 *       disconnectedCallback() { this.link.disconnect() }
 *       draw() { let {cbor, selection} = this.link; ... }
 *     }
 *
 * It looks for the `data-cbor` once, and stays with that element until `clear`, `connect` or `disconnect`.
 *
 * `select` and `point` are for what someone does: they fire `cbor-select` and `cbor-hover`, here and, bubbling, from the
 * element with the `data-cbor`. To set `selection` or `hover` does the same without an event.
 */
export class CBORLink {
  /**
   * @param {Element} el
   * @param {(what: CBOR_Change) => void} on_change   'read' is when more entries are known, so there may be an `i_end`
   */
  constructor(el, on_change) {
    this.el = el
    this._on_change = on_change
    /** Without any `data-cbor`: what someone gives it, as in a `<cbor-input>`. */
    this._own = new Shared(el)
    /** @type {Shared | null} what it has found */
    this._found = null
    _by_element.set(el, this)
  }

  /** Once the element is in a page: finds the CBOR, and follows it. */
  connect() {
    _links.add(this)
    this.clear()
  }
  /** Once it is out of the page. */
  disconnect() {
    _links.delete(this)
    this._leave()
  }

  /** Looks again for the nearest `data-cbor`. */
  clear() {
    this._leave()
    this._shared // finds it
    this._on_change('bytes')
  }
  _leave() {
    this._found?.links.delete(this)
    this._found = null
  }

  /** @type {Shared} */
  get _shared() {
    if (!this._found) this._join(_near(this.el) ?? this._own)
    return /** @type {Shared} */ (this._found)
  }
  /** @param {Shared} shared */
  _join(shared) {
    this._found = shared
    if (!_links.has(this)) return // not in a page: nobody tells it of changes
    shared.links.add(this)
    for (let link of [..._links]) { // those that it is made of go where it goes
      let root = link.el.getRootNode()
      if (link !== this && root instanceof ShadowRoot && root.host === this.el) link._find()
    }
  }
  /** Looks again, and changes only if it finds another. */
  _find() {
    let was = this._found
    if (was === (_near(this.el) ?? this._own)) return
    this.clear()
  }

  /** The element whose `data-cbor` this is, if there is one. @type {Element | null} */
  get source() { return this._shared.source }

  /**
   * What there is to show; or undefined while there is nothing. Set it, to bytes or to any text that `data-cbor` takes, to have
   * that in `data-cbor` of this element, and in all that are linked by it. With nothing, that is empty.
   * @type {Uint8Array | undefined}
   */
  get cbor() { return this._shared.value.u8 }
  /**
   * @param {string | Uint8Array | ArrayBuffer | DataView | null | undefined} v
   * @throws {Error} when it shows what another element has, as that is the one to write to: `source`
   * @throws {TypeError} for anything else
   */
  set cbor(v) {
    let {el, _shared: shared} = this
    if (shared.el !== el) throw new Error() // linked: only reads
    if (!shared.source) { // now it is a source
      if (null != v && 'string' !== typeof v) _u8(v) // or throws, before anything changes
      this._own.set({})
      this._leave()
      shared = _by_source.get(el) ?? new Shared(el, true)
      _by_source.set(el, shared)
      this._join(shared)
    }
    shared.write(v)
    _find_all() // others near it
  }

  /** Why there is nothing, if that is an error, or empty. Bad CBOR is not one: it has `bytes`. */
  get error() { return this._shared.value.error ?? '' }
  /** Whether it is loading. */
  get busy() { return !!this._shared.value.busy }

  /** Changes the CBOR for all that show it, as someone did here. @param {CBOR_Value} value */
  give(value) { this._shared.set(value, this.el) }

  /** @type {(what: 'selection' | 'hover') => CBOR_Entry | null} */
  _entry(what) {
    let row = this._shared.row_at(this._shared.at[what])
    return row ? _entry_of(row) : null
  }
  /**
   * The selected entry, if there is one. Takes any place, as `{i0: 5}`, and null for none.
   * @type {CBOR_Entry | null}
   */
  get selection() { return this._entry('selection') }
  /** @param {CBOR_Place | null} place */
  set selection(place) { this._shared.point('selection', place, null) }

  /** The entry under the pointer, in the same way. @type {CBOR_Entry | null} */
  get hover() { return this._entry('hover') }
  /** @param {CBOR_Place | null} place */
  set hover(place) { this._shared.point('hover', place, null) }

  /** Someone selected an entry. @param {CBOR_Place | null} place */
  select(place) { this._by_someone('selection', 'cbor-select', place) }
  /** Someone points at an entry, or no longer. @param {CBOR_Place | null} place */
  point(place) { this._by_someone('hover', 'cbor-hover', place) }

  /** @type {(what: 'selection' | 'hover', name: string, place: CBOR_Place | null) => void} */
  _by_someone(what, name, place) {
    let {rows} = this._shared
    for (let max = MAX_READ; place && !rows.done && rows.i1 <= place.i0 && max > 0; max -= 1000) rows.read(1000)
    if (place && !this._shared.row_at(place)) return
    if (this._shared.point(what, place, this) || 'selection' === what) this._shared.fire(name, this._entry(what), this.el)
  }

  // For the elements here

  get _rows() { return this._shared.rows }
  /** @type {(what: 'selection' | 'hover') => ScanRow | undefined} */
  _row(what) { return this._shared.row_at(this._shared.at[what]) }
  /** @param {number} max */
  _read(max) {
    this._shared.rows.read(max)
    this._shared.tell('read', this)
  }
}
