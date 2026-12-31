// Composed as in docs/atoms.md and docs/reading_atoms.md, without tricks such as keys that
// are encoded once. Writes the common bytes, and reads them as plain objects: only with the
// fields in this order, as it writes them. Any other key throws TypeError.
import {
  flat_bytes, h_arr2, h_arr3, h_map2, h_map, array, map, int, float, text, bytes, bool, v_null,
  tag_dt_str, tag_uri, tag_typed_array,
} from '../../src/encoder.js'
import {
  cbor_cursor, r_end, rh_arr, rh_map, r_tag, r_array, r_map, r_int, r_float, r_text, r_bytes, r_bool, r_skip, r_peek,
  rtag_dt_str, rtag_uri, r_any,
} from '../../src/decoder.js'

export const both = (enc, rdr) => ({
  encode: v => flat_bytes(enc(v)),
  decode: u8 => {
    let c = cbor_cursor(u8), v = rdr(c)
    r_end(c)
    return v
  },
})
export const list_of = (enc, rdr) => /* @__PURE__ */ both(z => array(z, enc), c => r_array(c, rdr))

const record = v => [
  h_map(7),
  text('id'), int(v.id),
  text('name'), text(v.name),
  text('ok'), bool(v.ok),
  text('score'), float(v.score),
  text('tags'), array(v.tags, t => 'string' === typeof t ? text(t) : int(t)),
  text('pos'), h_map2, text('x'), int(v.pos.x), text('y'), int(v.pos.y),
  text('none'), v_null,
]
const r_text_or_int = c => 3 === r_peek(c) ? r_text(c) : r_int(c)
/** The readers of what has keys, with `key(c, name)` to read each key. */
export const r_keyed = key => {
  const r_pos = c => (rh_map(c, 2), {x: (key(c, 'x'), r_int(c)), y: (key(c, 'y'), r_int(c))})
  const r_record = c => (rh_map(c, 7), {
    id: (key(c, 'id'), r_int(c)),
    name: (key(c, 'name'), r_text(c)),
    ok: (key(c, 'ok'), r_bool(c)),
    score: (key(c, 'score'), r_float(c)),
    tags: (key(c, 'tags'), r_array(c, r_text_or_int)),
    pos: (key(c, 'pos'), r_pos(c)),
    none: (key(c, 'none'), r_skip(c), null),
  })
  const r_nest = c => 5 === r_peek(c)
    ? (rh_map(c, 2), {n: (key(c, 'n'), r_int(c)), v: (key(c, 'v'), r_nest(c))})
    : rh_arr(c) ? [r_int(c), r_nest(c)] : []
  return {r_record, r_nest}
}
const {r_record, r_nest} = /* @__PURE__ */ r_keyed((c, name) => { if (name !== r_text(c)) throw new TypeError() })

const nest = v => !Array.isArray(v) ? [h_map2, text('n'), int(v.n), text('v'), nest(v.v)]
  : v.length ? [h_arr2, int(v[0]), nest(v[1])] : array(v, int)

export const small = /* @__PURE__ */ both(record, r_record)
export const records = /* @__PURE__ */ list_of(record, r_record)
export const ints = /* @__PURE__ */ list_of(int, r_int)
export const floats = /* @__PURE__ */ list_of(float, r_float)
export const text_short = /* @__PURE__ */ list_of(text, r_text)
export const text_long = text_short
export const bytes_ = /* @__PURE__ */ list_of(bytes, r_bytes)
export { bytes_ as bytes }
export const nested = /* @__PURE__ */ list_of(nest, r_nest)
export const dates = /* @__PURE__ */ list_of(d => tag_dt_str(d), c => (r_tag(c, 0), rtag_dt_str(r_text(c))))
export const tags = /* @__PURE__ */ list_of(
  ([url, f32, u16]) => [h_arr3, tag_uri(url), tag_typed_array(f32), tag_typed_array(u16)],
  c => (rh_arr(c, 3), [(r_tag(c, 32), rtag_uri(r_text(c))), r_any(c), r_any(c)]))
export const int_maps = /* @__PURE__ */ list_of(
  v => map(v, int, x => 'string' === typeof x ? text(x) : 'number' === typeof x ? int(x) : bool(x)),
  c => r_map(c, r_int, (c, k) => 2 === k ? r_text(c) : -1 === k ? r_bool(c) : r_int(c)))
