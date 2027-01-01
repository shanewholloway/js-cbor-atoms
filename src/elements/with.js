/** @import { Core } from './core.js' */
/** @import { CBOR_TagTable } from '../decode_diag.js' */

/** @typedef {new () => Core} ElementClass   one of the elements, `-core` or not, or a class that extends one */

/**
 * @template {ElementClass} C
 * @typedef {(new () => InstanceType<C> & {value: any}) & Omit<C, 'prototype'>} WithValue
 *   the same with a `value`: set it to have that encoded and shown; to read it decodes what is shown, each time anew. It is
 *   undefined while there is nothing, and for what can't be decoded
 */

/**
 * Subclasses of `classes`, by the same names, with an encoder, a decoder and the names of tags of your own. The classes stay as they
 * are, and their subclasses have no tag until `define` gives them one:
 *
 *     const my = elements_with({Hex, Diag}, {encode, decode, tags: my_tags})
 *     my.define({Hex: 'cbor-hex', Diag: 'my-diag'})
 *     document.querySelector('my-diag').value = {a: 1}
 *
 * `Scan` is made of those in `classes`, where they are, and else of the original ones.
 *
 * @template {{[name: string]: ElementClass}} T
 * @param {T} classes
 * @param {{
 *   encode?: (value: any) => Uint8Array,
 *   decode?: (u8: Uint8Array) => any,
 *   tags?: CBOR_TagTable | null,
 * }} [options]
 *   Without `encode`, to set a `value` throws a TypeError, and without `decode`, to read it. `tags` are as for `diag`, null for none.
 * @returns {{[K in keyof T]: WithValue<T[K]>} & {define(tags: {[K in keyof T]?: string}): void}}
 *   `define` defines a tag for each class that is named. It throws as customElements.define does, such as for one that is taken.
 */
export function elements_with(classes, {encode, decode, tags} = {}) {
  /** @type {{[name: string]: any}} */
  let bound = {}
  for (let [name, Base] of Object.entries(classes)) bound[name] = class extends /** @type {new () => any} */ (Base) {
    constructor() {
      super()
      if (undefined !== tags) this.tags = tags
    }
    /** @type {any} */
    get value() {
      if (!decode) throw new TypeError() // there is no decoder
      let {cbor} = this
      try { return cbor && decode(cbor) }
      catch {} // the element shows where it is bad
    }
    set value(v) {
      if (!encode) throw new TypeError() // there is no encoder
      this.cbor = encode(v)
    }
  }
  for (let cls of Object.values(bound)) if (cls.parts) cls.parts = Object.fromEntries(Object.entries(cls.parts).map(([name, part]) => [name, bound[name] ?? part]))

  /** @type {any} */
  let out = {...bound, define(/** @type {{[name: string]: string}} */ names) {
    // parts before what is made of them, which may be in the page already
    let list = Object.entries(names).sort(([a], [b]) => Number(!!bound[a]?.parts) - Number(!!bound[b]?.parts))
    for (let [name, tag] of list) customElements.define(tag, bound[name])
  }}
  return out
}
