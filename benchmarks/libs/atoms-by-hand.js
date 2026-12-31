// Composed as in docs/atoms.md and docs/reading_atoms.md, without tricks such as keys that
// are encoded once. Writes the common bytes, and reads them as plain objects: only with the
// fields in this order, as it writes them. Any other key throws TypeError.
import {
  encode_with, wh_arr, wh_map, w_array, w_map, w_int, w_float, w_text, w_bytes, w_bool, w_null,
  tag_dt_str, tag_uri, tag_typed_array,
} from 'cbor-atoms/encoder.js'
import {
  cbor_cursor, r_end, rh_arr, rh_map, r_tag, r_array, r_map, r_int, r_float, r_text, r_bytes, r_bool, r_skip, r_peek,
  rtag_dt_str, rtag_uri, rtag_typed_array,
} from 'cbor-atoms/decoder.js'

// One pair of exports for each data set, as separate functions: in an object, a bundler would keep both, with all they use
const encode_as = enc => v => encode_with(enc, v)
export const decode_as = rdr => u8 => {
  let c = cbor_cursor(u8), v = rdr(c)
  r_end(c)
  return v
}
const encode_list = enc => encode_as((c, z) => w_array(c, z, enc))
export const decode_list = rdr => decode_as(c => r_array(c, rdr))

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
/** The reader of a record, with `key(c, name)` to read each key. */
export const r_record_by = key => {
  const r_pos = c => (rh_map(c, 2), {x: (key(c, 'x'), r_int(c)), y: (key(c, 'y'), r_int(c))})
  return c => (rh_map(c, 7), {
    id: (key(c, 'id'), r_int(c)),
    name: (key(c, 'name'), r_text(c)),
    ok: (key(c, 'ok'), r_bool(c)),
    score: (key(c, 'score'), r_float(c)),
    tags: (key(c, 'tags'), r_array(c, r_text_or_int)),
    pos: (key(c, 'pos'), r_pos(c)),
    none: (key(c, 'none'), r_skip(c), null),
  })
}
/** The same, of the nested arrays and objects. */
export const r_nest_by = key => {
  const r_nest = c => 5 === r_peek(c)
    ? (rh_map(c, 2), {n: (key(c, 'n'), r_int(c)), v: (key(c, 'v'), r_nest(c))})
    : rh_arr(c) ? [r_int(c), r_nest(c)] : []
  return r_nest
}
const r_key = (c, name) => { if (name !== r_text(c)) throw new TypeError() }
const r_record = /* @__PURE__ */ r_record_by(r_key)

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

export const encode_small = /* @__PURE__ */ encode_as(w_record)
export const decode_small = /* @__PURE__ */ decode_as(r_record)

export const encode_records = /* @__PURE__ */ encode_list(w_record)
export const decode_records = /* @__PURE__ */ decode_list(r_record)

export const encode_ints = /* @__PURE__ */ encode_list(w_int)
export const decode_ints = /* @__PURE__ */ decode_list(r_int)

export const encode_floats = /* @__PURE__ */ encode_list(w_float)
export const decode_floats = /* @__PURE__ */ decode_list(r_float)

export const encode_text_short = /* @__PURE__ */ encode_list(w_text)
export const decode_text_short = /* @__PURE__ */ decode_list(r_text)
export { encode_text_short as encode_text_long, decode_text_short as decode_text_long }

export const encode_bytes = /* @__PURE__ */ encode_list(w_bytes)
export const decode_bytes = /* @__PURE__ */ decode_list(r_bytes)

export const encode_nested = /* @__PURE__ */ encode_list(w_nest)
export const decode_nested = /* @__PURE__ */ decode_list(/* @__PURE__ */ r_nest_by(r_key))

export const encode_dates = /* @__PURE__ */ encode_list(tag_dt_str)
export const decode_dates = /* @__PURE__ */ decode_list(c => (r_tag(c, 0), rtag_dt_str(r_text(c))))

export const encode_tags = /* @__PURE__ */ encode_list(
  (c, [url, f32, u16]) => { wh_arr(c, 3); tag_uri(c, url); tag_typed_array(c, f32); tag_typed_array(c, u16) })
const r_typed_array = c => { let n = r_tag(c); return rtag_typed_array(r_bytes(c), n) } // `n` has its type
export const decode_tags = /* @__PURE__ */ decode_list(
  c => (rh_arr(c, 3), [(r_tag(c, 32), rtag_uri(r_text(c))), r_typed_array(c), r_typed_array(c)]))

export const encode_int_maps = /* @__PURE__ */ encode_list(
  (c, v) => w_map(c, v, w_int, (c, x) => 'string' === typeof x ? w_text(c, x) : 'number' === typeof x ? w_int(c, x) : w_bool(c, x)))
export const decode_int_maps = /* @__PURE__ */ decode_list(
  c => r_map(c, r_int, (c, k) => 2 === k ? r_text(c) : -1 === k ? r_bool(c) : r_int(c)))
