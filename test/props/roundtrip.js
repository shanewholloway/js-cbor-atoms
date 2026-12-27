// decode(encode(v)), against the `decoded` oracle for what JavaScript types
// become: objects are Maps, Sets are arrays, small BigInts are numbers...
import * as fc from 'fast-check'
import { expect, equal, hex } from '../assert.js'
import { encode, tag_self_describe, tag_cbor, u8_flat } from '../../src/encoder.js'
import { decode, decode_with, r_any_obj } from '../../src/decoder.js'
import { prop, decoded, js_value, wire } from './arbitraries.js'

export const values = {
  'any JavaScript value': prop(js_value, v => expect(decode(encode(v)), decoded(v))),
  'JSON values, with r_any_obj': prop(fc.jsonValue(), v =>
    expect(decode_with(r_any_obj, encode(v)), decoded(v, Object.fromEntries))),
  'tag_self_describe and tag_cbor keep the item': prop(js_value, v => {
    expect(decode(u8_flat(tag_self_describe(encode.enc(v)))), ['tag', 55799, decoded(v)])
    const [, n, item] = decode(u8_flat(tag_cbor(encode(v))))
    equal(n, 24)
    expect(decode(item), decoded(v))
  }),
}

export const reencoding = {
  'a decoded value encodes and decodes to the same value': prop(wire, ({ bytes }) => {
    const v = decode(Uint8Array.from(bytes))
    expect(decode(encode(v)), decoded(v))
  }),
  'encoding is stable after one pass': prop(js_value, v => {
    const once = encode(decode(encode(v)))
    equal(hex(encode(decode(once))), hex(once))
  }),
}
