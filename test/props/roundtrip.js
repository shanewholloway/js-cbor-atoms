// decode(encode(v)), against the `decoded` oracle for what JavaScript types
// become: objects are Maps in tag 275, Sets are arrays, small BigInts are numbers...
import * as fc from 'fast-check'
import { expect, equal, hex } from '../assert.js'
import { encode, bind_encoder, by_typenames, obj_types, tag, map, array, bytes, tag_text_map, text as cbor_text, tag_self_describe, tag_cbor, flat_bytes, ind_bytes, ind_text } from '../../src/encoder.js'
import { decode as decode_tags, decode_with, r_any_std, r_any_basic, as_obj, as_map, r_ind_bytes, r_ind_text, Tag, as_tag_common } from '../../src/decoder.js'
import { prop, header, decoded, js_value, wire, text } from './arbitraries.js'

// strings of indefinite length as arrays of chunks
// with tags as they are
const decode = u8 => decode_with(r_any_std, u8), r_obj = r_any_std.with({ map: as_obj })
const r_chunks = r_any_basic.with({ map: as_map })

/** Lists of what `encode` writes with a tag, and byte strings. */
const tagged = fc.array(fc.oneof(
  fc.date({ min: new Date(-62167219200000), max: new Date(253402300799999), noInvalidDate: true }), fc.bigInt({ min: 2n ** 65n }), fc.bigInt({ max: -(2n ** 65n) }),
  fc.float32Array(), fc.int16Array(), fc.bigInt64Array(), fc.uint8Array()))

const json = fc.jsonValue()
const encode_text_maps = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_text_map]] })

export const values = {
  'any JavaScript value': prop(js_value, v => expect(decode(encode(v)), decoded(v))),
  'dates, big integers and typed arrays come back by tval': prop(tagged, z =>
    expect(decode_tags(encode(z)).map(v => v instanceof Tag ? v.tval : v), z)),
  'JSON values, with maps as objects': prop(fc.jsonValue(), v =>
    expect(decode_with(r_obj, encode(v)), decoded(v, Object.fromEntries))),
  'JSON values, by tval at once, are the same': prop(json, v => {
    const kw = { map: as_obj, tag: z => as_tag_common(z).tval }
    expect(decode_tags(encode(v), kw), v)
  }),
  'tag_self_describe and tag_cbor keep the item': prop(js_value, v => {
    expect(decode(flat_bytes(tag_self_describe(encode.enc(v)))), ['tag', 55799, decoded(v)])
    const [, n, item] = decode(flat_bytes(tag_cbor(encode(v))))
    equal(n, 24)
    expect(decode(item), decoded(v))
  }),
  'ind_bytes: bytes in any chunks': prop(fc.array(fc.uint8Array(), { maxLength: 8 }), chunks => {
    const u8 = flat_bytes(...ind_bytes(chunks))
    expect(decode_with(r_chunks, u8), chunks)
    expect(decode_with(c => [...r_ind_bytes(c)], u8), chunks)
  }),
  'ind_text: text in any chunks': prop(fc.array(text, { maxLength: 8 }), chunks => {
    const u8 = flat_bytes(...ind_text(chunks))
    expect(decode_with(r_chunks, u8), chunks)
    expect(decode_with(c => [...r_ind_text(c)], u8), chunks)
  }),
}

// An encoder that marks each Map, plain object, array and Uint8Array with a tag
const MARK = { map: 60001, object: 60002, array: 60003, bytes: 60004 }
const encode_marked = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types,
  [Map, (v, fn) => [tag(MARK.map), map(v, fn)]], [Object, (v, fn) => [tag(MARK.object), map(v, cbor_text, fn)]],
  [Array, (v, fn) => [tag(MARK.array), array(v, fn)]], [Uint8Array, v => [tag(MARK.bytes), bytes(v)]]] })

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
    equal(hex(encode_marked(decode_tags(u8))), hex(Uint8Array.from(item(MARK))))
    equal(hex(encode_marked(decode_tags(u8, { map: as_obj }))), hex(Uint8Array.from(item({ ...MARK, map: MARK.object }))))
  }),
  'tags are written again as they were': prop(tagged, z => {
    const u8 = encode(z)
    equal(hex(encode(decode_tags(u8))), hex(u8))
  }),
  'objects are written again as they were, read as a Map or as an object': prop(json, v => {
    const u8 = encode(v)
    for (const kw of [undefined, { map: as_obj }])
      equal(hex(encode(decode_tags(u8, kw))), hex(u8))
  }),
  'and so by an encoder that writes each Map with tag 275': prop(json, v => {
    const u8 = encode(v)
    for (const kw of [undefined, { map: as_obj }])
      equal(hex(encode_text_maps(decode_tags(u8, kw))), hex(u8))
  }),
  'a decoded value encodes and decodes to the same value': prop(wire, ({ bytes }) => {
    const v = decode_with(r_chunks, Uint8Array.from(bytes))
    expect(decode(encode(v)), decoded(v))
  }),
  'encoding is stable after one pass': prop(js_value, v => {
    const once = encode(decode(encode(v)))
    equal(hex(encode(decode(once))), hex(once))
  }),
}
