// decode(encode(v)), against the `decoded` oracle for what JavaScript types
// become: Sets are arrays in tag 258, objects are Maps by r_any_std, small BigInts are numbers...
import { cat, w } from '../cbor.js'
import * as fc from 'fast-check'
import { expect, equal, hex } from '../assert.js'
import { encode, bind_encoder, encode_with, by_typenames, obj_types, w_tag, w_map, w_array, w_bytes, tag_map, tag_text_map, w_text, w_ind_bytes, w_ind_text } from '../../src/encoder.js'
import { rtag_bignum, tag_bignum, tag_self_describe, tag_cbor } from '../../src/tags.js'
import { decode as decode_tags, decode_with, by_tag, lut_basic, lut_typed_array, r_any_std, r_ind_bytes, r_ind_text, Tag } from '../../src/decoder.js'
import { encode as core_encode } from '../../src/encoder_core.js'
import { prop, header, decoded, object_or_map, js_value, wire, text } from './arbitraries.js'

// with tags as they are
const decode = u8 => decode_with(r_any_std, u8)
const r_chunks = r_any_std.with({text: z => z, bytes: z => z}) // strings of indefinite length as arrays of chunks

/** `encode` and `decode` with BigInts of any size. */
const encode_all = bind_encoder({ __proto__: by_typenames, bigint: tag_bignum }, encode_with)
const decode_all = u8 => decode_tags(u8, { tag: by_tag(lut_basic, lut_typed_array, [[2, rtag_bignum], [3, rtag_bignum]]) })
/** Lists of what `encode_all` writes with a tag, and byte strings. */
const tagged = fc.array(fc.oneof(
  fc.date({ min: new Date(-62167219200000), max: new Date(253402300799999), noInvalidDate: true }), fc.bigInt({ min: 2n ** 65n }), fc.bigInt({ max: -(2n ** 65n) }),
  fc.float32Array(), fc.int16Array(), fc.bigInt64Array(), fc.uint8Array()))

const json = fc.jsonValue()
const encode_text_maps = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Object, tag_text_map], [Map, tag_text_map]] }, encode_with)
const encode_maps = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_map]] }, encode_with)

export const values = {
  'any JavaScript value': prop(js_value, v => expect(decode(encode(v)), decoded(v))),
  'by decode, a map with only text keys is an object, else a Map': prop(js_value, v =>
    expect(decode_tags(encode(v), { tag: z => z }), decoded(v, object_or_map))),
  'dates, big integers and typed arrays come back': prop(tagged, z =>
    expect(decode_all(encode_all(z)), z)),
  'JSON values are the same, but for a key __proto__': prop(json, v => {
    const got = decode_tags(encode(v))
    expect(got, decoded(v, object_or_map))
    if (!JSON.stringify(v).includes('__proto__')) expect(got, v)
  }),
  'tag_self_describe and tag_cbor keep the item': prop(js_value, v => {
    expect(decode(w(tag_self_describe, v, encode.enc)), new Tag(55799, decoded(v)))
    const { tag: n, body: item } = decode(w(tag_cbor, encode(v)))
    equal(n, 24)
    expect(decode(item), decoded(v))
  }),
  'ind_bytes: bytes in any chunks': prop(fc.array(fc.uint8Array(), { maxLength: 8 }), chunks => {
    const u8 = w(w_ind_bytes, chunks)
    expect(decode_with(r_chunks, u8), chunks)
    expect(decode_with(c => [...r_ind_bytes(c)], u8), chunks)
  }),
  'ind_text: text in any chunks': prop(fc.array(text, { maxLength: 8 }), chunks => {
    const u8 = w(w_ind_text, chunks)
    expect(decode_with(r_chunks, u8), chunks)
    expect(decode_with(c => [...r_ind_text(c)], u8), chunks)
  }),
}

// An encoder that marks each Map, plain object, array and Uint8Array with a tag
const MARK = { map: 60001, object: 60002, array: 60003, bytes: 60004 }
const encode_marked = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types,
  [Map, (c, v, fn) => { w_tag(c, MARK.map); w_map(c, v, fn) }], [Object, (c, v, fn) => { w_tag(c, MARK.object); w_map(c, v, w_text, fn) }],
  [Array, (c, v, fn) => { w_tag(c, MARK.array); w_array(c, v, fn) }], [Uint8Array, (c, v) => { w_tag(c, MARK.bytes); w_bytes(c, v) }]] }, encode_with)

/** Items with tags, as `(marks, in_tag) => number[]`: `marks` has the tag for each kind, but not directly in a tag. */
const taggable = fc.letrec(tie => {
  const kind = (name, body) => (marks, in_tag) => [...marks && !in_tag ? header(6, marks[name]) : [], ...body(marks)]
  return {
    item: fc.oneof({ depthSize: 'medium', withCrossShrink: true },
      fc.oneof(
        fc.nat().map(n => () => header(0, n)),
        fc.uint8Array().map(u8 => kind('bytes', () => [...header(2, u8.length), ...u8]))),
      fc.tuple(fc.constantFrom(6, 21, 37, 258, 259, 275, 1001, 2 ** 40), tie('item')).map(([n, item]) =>
        marks => [...header(6, n), ...item(marks, true)]),
      fc.array(tie('item'), { maxLength: 4 }).map(z =>
        kind('array', marks => [...header(4, z.length), ...z.flatMap(item => item(marks))])),
      fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd'), tie('item')).map(o => Object.entries(o)).map(z =>
        kind('map', marks => [...header(5, z.length), ...z.flatMap(([k, item]) => [0x61, k.charCodeAt(0), ...item(marks)])]))),
  }
}).item

export const reencoding = {
  'content directly in a tag gets none, whatever the encoder adds elsewhere': prop(taggable, item => {
    const u8 = Uint8Array.from(item())
    equal(hex(encode_marked(decode(u8))), hex(Uint8Array.from(item(MARK))))
  }),
  'values in place of tags are written again as they were, as are the tags': prop(tagged, z => {
    const u8 = encode_all(z)
    for (const fn of [decode, decode_tags]) equal(hex(encode(fn(u8))), hex(u8))
    equal(hex(encode_all(decode_all(u8))), hex(u8))
  }),
  'objects are written again as they were': prop(json, v => {
    const u8 = encode(v)
    for (const fn of [decode, decode_tags]) equal(hex(encode(fn(u8))), hex(u8))
  }),
  'and so by an encoder that writes each of them in tag 275': prop(json, v => {
    const u8 = encode_text_maps(v)
    for (const fn of [decode, decode_tags]) equal(hex(encode_text_maps(fn(u8))), hex(u8))
  }),
  'a Map in tag 259 is written again as it was, at every level': prop(js_value, v => {
    const u8 = encode_maps(decode(encode_maps(v))) // twice, as keys may become duplicates
    for (const enc of [encode, encode_maps]) equal(hex(enc(decode(u8))), hex(u8))
  }),
  'a decoded value encodes and decodes to the same value': prop(wire, ({ bytes }) => {
    const v = decode_with(r_chunks, Uint8Array.from(bytes))
    expect(decode(encode(v)), decoded(v))
  }),
  'the core modules by themselves: whatever r_any_std gives is written again, as by encoder.js': prop(wire, ({ bytes }) => {
    const v = decode(Uint8Array.from(bytes)), u8 = core_encode(v)
    expect(decode(u8), decoded(v))
    equal(hex(u8), hex(encode(v)))
    equal(hex(core_encode(decode(u8))), hex(u8))
  }),
  'encoding is stable after one pass': prop(js_value, v => {
    const once = encode(decode(encode(v)))
    equal(hex(encode(decode(once))), hex(once))
  }),
}
