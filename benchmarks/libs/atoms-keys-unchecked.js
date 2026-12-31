// As atoms-by-hand, but skips the keys without looking at them. NOT how to read data: fields in another
// order, or other fields, give wrong values without an error. It shows what reading the keys costs.
import { r_skip } from '../../src/decoder_core.js'
import { both, list_of, r_keyed } from './atoms-by-hand.js'

const {r_record, r_nest} = /* @__PURE__ */ r_keyed(c => r_skip(c))

const decoder = codec => ({decode: codec.decode})
export const small = /* @__PURE__ */ decoder(both(undefined, r_record))
export const records = /* @__PURE__ */ decoder(list_of(undefined, r_record))
export const nested = /* @__PURE__ */ decoder(list_of(undefined, r_nest))
