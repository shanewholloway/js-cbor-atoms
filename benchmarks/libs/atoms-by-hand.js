// Composed as in docs/atoms.md and docs/reading_atoms.md, without tricks such as keys that
// are encoded once. Writes the common bytes, and reads them as plain objects: only with the
// fields in this order, as it writes them. Any other key throws TypeError.
import {
  encode_with, wh_arr, wh_map, w_array, w_map, w_int, w_float, w_text, w_bytes, w_bool, w_null,
  tag_dt_str, tag_uri, tag_typed_array,
} from '../../src/encoder.js'
import {
  cbor_cursor, r_end, rh_arr, rh_map, r_tag, r_array, r_map, r_int, r_float, r_text, r_bytes, r_bool, r_skip, r_peek,
  rtag_dt_str, rtag_uri, r_any,
} from '../../src/decoder.js'

export const both = (enc, rdr) => ({
  encode: v => encode_with(enc, v),
  decode: u8 => {
    let c = cbor_cursor(u8), v = rdr(c)
    r_end(c)
    return v
  },
})
export const list_of = (enc, rdr) => /* @__PURE__ */ both((c, z) => w_array(c, z, enc), c => r_array(c, rdr))

const w_text_or_int = (c, v) => 'string' === typeof v ? w_text(c, v) : w_int(c, v)
const w_record = (c, v) => {
  wh_map(c, 7)
  w_text(c, 'id'); w_int(c, v.id)
  w_text(c, 'name'); w_text(c, v.name)
  w_text(c, 'ok'); w_bool(c, v.ok)
  w_text(c, 'score'); w_float(c, v.score)
  w_text(c, 'tags'); w_array(c, v.tags, w_text_or_int)
  w_text(c, 'pos'); wh_map(c, 2)
  w_text(c, 'x'); w_int(c, v.pos.x)
  w_text(c, 'y'); w_int(c, v.pos.y)
  w_text(c, 'none'); w_null(c)
}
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

const w_nest = (c, v) => {
  if (!Array.isArray(v)) {
    wh_map(c, 2)
    w_text(c, 'n'); w_int(c, v.n)
    w_text(c, 'v'); w_nest(c, v.v)
  } else if (v.length) {
    wh_arr(c, 2)
    w_int(c, v[0]); w_nest(c, v[1])
  } else wh_arr(c, 0)
}

export const small = /* @__PURE__ */ both(w_record, r_record)
export const records = /* @__PURE__ */ list_of(w_record, r_record)
export const ints = /* @__PURE__ */ list_of(w_int, r_int)
export const floats = /* @__PURE__ */ list_of(w_float, r_float)
export const text_short = /* @__PURE__ */ list_of(w_text, r_text)
export const text_long = text_short
export const bytes_ = /* @__PURE__ */ list_of(w_bytes, r_bytes)
export { bytes_ as bytes }
export const nested = /* @__PURE__ */ list_of(w_nest, r_nest)
export const dates = /* @__PURE__ */ list_of(tag_dt_str, c => (r_tag(c, 0), rtag_dt_str(r_text(c))))
export const tags = /* @__PURE__ */ list_of(
  (c, [url, f32, u16]) => { wh_arr(c, 3); tag_uri(c, url); tag_typed_array(c, f32); tag_typed_array(c, u16) },
  c => (rh_arr(c, 3), [(r_tag(c, 32), rtag_uri(r_text(c))), r_any(c), r_any(c)]))
export const int_maps = /* @__PURE__ */ list_of(
  (c, v) => w_map(c, v, w_int, (c, x) => 'string' === typeof x ? w_text(c, x) : 'number' === typeof x ? w_int(c, x) : w_bool(c, x)),
  c => r_map(c, r_int, (c, k) => 2 === k ? r_text(c) : -1 === k ? r_bool(c) : r_int(c)))
