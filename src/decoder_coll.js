import { bind_rval, core_ops, _cbor_err } from './decoder_core.js'

/** @import { CBOR_Entry, CBOR_ReadEntry, CBOR_ReadOp } from './decoder_core.js' */

/**
 * @typedef {(v: any, brk: boolean) => any} CBOR_Builder
 *   Collects the children of one item. Called with each child value; returns
 *   the builder for the next child, usually itself, until complete, then the
 *   finished value: anything but a function, `undefined` included. `brk` is true
 *   for the break that ends an indefinite-length array or map: `v` is then not
 *   a child, and the item must be completed. `decode_one` rejects any other
 *   break, so builders for definite lengths and tags can ignore `brk`.
 *
 *   An operation of `bind_rval` opens an item by setting `e.v` to its builder;
 *   any function there is taken to be one. If the builder accepts a break, the
 *   operation must also set `e.indef = true`, as `bldr` does, or `decode_one`
 *   rejects the break.
 * @typedef {{op: 'doc', w: number, v: any}} CBOR_Document
 *   A decoded document, `w` bytes wide: the next one starts `w` bytes later.
 */


//////////////////////////////////////////////////////
// Builders: called with each child value; return a builder until complete.

/**
 * Create a handler for `arr` or `map` from what to do for each length form.
 * @template T
 * @param {(_?: any) => T} create makes the empty container
 * @param {(z: T) => any} finish converts the filled container to the value
 * @param {(z: T, n: number | bigint) => CBOR_Builder} as_definite for a count above 0
 * @param {(z: T) => CBOR_Builder} as_indefinite completes at the break
 * @returns {CBOR_ReadOp} replaces the count in `e.v` with the value when it is 0,
 *   else with its builder
 */
const bldr = (create, finish, as_definite, as_indefinite) =>
  e => {
    let z = create(), count = e.v
    e.v = 0===count ? finish(z)
      : count ? as_definite(z, count)
      : (e.indef=true, as_indefinite(z))
    return e
  }

/**
 * Create an `arr` handler, which appends each item to a new container.
 * @template T
 * @param {(_?: any) => T} create makes the empty container
 * @param {(z: T, v: any) => void} append
 * @param {(z: T) => any} [finish] converts the filled container to the value;
 *   by default the container itself
 */
const bldr_arr = (create, append, finish=(z=>z)) =>
  bldr(create, finish,

    // definite array closure
    (z, count) =>
      /** @type {CBOR_Builder} */
      function arr_n(v) {
        append(z, v)
        return --count ? arr_n
          : finish(z)
      },

    // indefinite array closure
    (z) => /** @type {CBOR_Builder} */ function arr_all(v,brk) {
        return brk ? finish(z)
          : (append(z, v), arr_all)
      },
  );

/**
 * Create a `map` handler, which appends each pair to a new container.
 * @template T
 * @param {(_?: any) => T} create makes the empty container
 * @param {(z: T, k: any, v: any) => void} append
 * @param {(z: T) => any} [finish] converts the filled container to the value;
 *   by default the container itself
 */
const bldr_map = (create, append, finish=(z=>z)) =>
  bldr(create, finish,

    // definite map (pairs) closure
    (z, count) =>
      /** @type {CBOR_Builder} */
      function map_n(k) {
        return /** @type {CBOR_Builder} */ v => {
          append(z,k,v)
          return --count ? map_n
            : finish(z)
        }
      },

    // indefinite map (pairs) closure
    (z) =>
      /** @type {CBOR_Builder} */
      function map_all(k,brk) {
        return brk ? finish(z)
          : /** @type {CBOR_Builder} */ (v,brk) => {
              return brk ? _cbor_err() // mismatched
                : (append(z,k,v), map_all)
          }
      },
  );

/**
 * Default `arr` handler: collects items into an Array.
 * @type {CBOR_ReadOp}
 */
const arr = /* @__PURE__ */ bldr_arr(Array, (z,v)=>z.push(v))

/**
 * Alternative `arr` handler: collects items into a Set, which drops duplicates;
 * arrays, maps and byte strings are compared by identity, so are never duplicates.
 *
 *     bind_rval({__proto__: core_ops, arr: set, map, tag})
 *
 * @type {CBOR_ReadOp}
 */
const set = /* @__PURE__ */ bldr_arr(_=>new Set, (z,v)=>z.add(v))

/**
 * Default `map` handler: collects pairs into a Map, in input order. The last
 * of any duplicate keys wins; array, map and byte string keys are compared by
 * identity, so are never duplicates.
 * @type {CBOR_ReadOp}
 */
const map = /* @__PURE__ */ bldr_map(_=>new Map, (z,k,v)=>z.set(k,v))

/**
 * Alternative `map` handler: collects pairs into a null-prototype object. Keys
 * become property names, so 1 and '1' collide, and integer-like keys move to
 * the front.
 *
 *     bind_rval({__proto__: core_ops, arr, map: obj, tag}) // as rval_obj
 *
 * @type {CBOR_ReadOp}
 */
const obj = /* @__PURE__ */ bldr_map(
  _=>/** @type {any} */ ({__proto__:null}),
  (z,k,v)=>z[k]=v)

/**
 * Default `tag` handler: builds `['tag', n, value]`. Tags are not interpreted.
 * @type {CBOR_ReadOp}
 */
const tag = e => {
  let n = e.v
  e.v = /** @type {CBOR_Builder} */ body => ['tag', n, body]
  return e
}

/** Entry reader for documents, with maps as Map. */
const rval_map = /* @__PURE__ */ bind_rval({
  __proto__: core_ops, arr, map, tag });

/** Entry reader for documents, with maps as null-prototype objects. */
const rval_obj = /* @__PURE__ */ bind_rval({
  __proto__: core_ops, arr, map:obj, tag });


export {
  bldr, bldr_arr, bldr_map,

  arr, set,
  map, obj,
  tag,

  rval_map, rval_map as rval,
  rval_obj,
}
