// As atoms-by-hand, but skips the keys without looking at them. NOT how to read data: fields in another
// order, or other fields, give wrong values without an error. It shows what reading the keys costs.
import { r_skip } from 'cbor-atoms/decoder_core.js'
import { decode_as, decode_list, r_record_by, r_nest_by } from './atoms-by-hand.js'

const r_record = /* @__PURE__ */ r_record_by(c => r_skip(c))

export const decode_small = /* @__PURE__ */ decode_as(r_record)
export const decode_records = /* @__PURE__ */ decode_list(r_record)
export const decode_nested = /* @__PURE__ */ decode_list(/* @__PURE__ */ r_nest_by(c => r_skip(c)))
