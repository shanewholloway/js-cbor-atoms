// Test-side helpers that compose complete CBOR items as bytes.
// Built only from `w_head` and raw bytes so the tests exercise the writers.
import { encode_with, w_head, h_brk } from '../src/encoder_core.js'
import { flat } from './assert.js'

const utf8 = new TextEncoder()

/** Concatenate bytes, Uint8Arrays, and nested arrays of them, into a Uint8Array. */
export const cat = (...parts) => Uint8Array.from(flat(parts))

/** The bytes that one writer of the library writes, given what follows the cursor: `w(w_int, 5)`. */
export const w = (w_fn, ...args) => encode_with(c => w_fn(c, ...args))
const head = (m, n) => w(w_head, m, n)

export const from_hex = h =>
  Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16))

export const hex_bytes = h => { const b = from_hex(h); return cat(head(2, b.length), b) }
export const utf8_text = s => { const b = utf8.encode(s); return cat(head(3, b.length), b) }
export const array = (...items) => cat(head(4, items.length), ...items)
export const map = (...kv) => cat(head(5, kv.length / 2), ...kv)
export const tag = (n, item) => cat(head(6, n), item)
// Unchecked, unlike the library's simple(): also builds the 24..31 forms that
// RFC 8949 disallows but the upstream vectors still include (f818).
export const raw_simple = n => head(7, n)

// Indefinite-length: header with additional info 31, terminated by break
const indef = m => (...items) => cat(m | 31, ...items, h_brk)
export const bytes_ = indef(0x40)
export const text_ = indef(0x60)
export const array_ = indef(0x80)
export const map_ = indef(0xa0)

const twice = map(1, 1, 1, 2)
/** Items with a duplicate key somewhere inside, for what must refuse one however deep it is. */
export const DUPS_INSIDE = [
  twice, map_(1, 1, 1, 2), map(1, 1, from_hex('1801'), 1), map(1, 1, 1, 2, 1, 3), map(3, twice), array(0, twice), array(array(twice, 0)),
  map(twice, 0), map(array(twice), 0), map(0, 0, map(map(twice, 0), 0), 0), // in keys
  tag(6, twice), tag(275, map(utf8_text('a'), 1, utf8_text('a'), 1)), tag(6, tag(258, array(twice))), map(tag(6, twice), 0),
  tag(259, twice), tag(258, array(0, twice)), tag(275, map(utf8_text('a'), twice)), // and in what `decode` converts these to
  map(tag(259, twice), 0), map(tag(258, array(twice)), 0), map(tag(275, map(utf8_text('a'), twice)), 0),
  tag(258, array(tag(275, map(utf8_text('a'), tag(259, map(0, array(tag(258, array(twice))))))))),
  tag(259, map(tag(258, array(tag(275, map(utf8_text('dups'), twice)))), 0)), tag(275, map(1, twice)), tag(258, twice),
  tag(275, array(twice)), tag(275, map(twice, 1)), // which would be lost as the name of a property
  map(0, twice, 1, 0), array(map(), map(1, 1), tag(6, map(1, array(map(2, twice))))),
]
/**
 * `item` inside 2e4 arrays, tags, values of maps and keys of maps, each on its own: too deep for
 * recursion in Node and Deno, where it gets to some 5000 levels, but maybe not in Bun: 20000.
 */
export const deep_around = item => [[[0x81]], [[0xc6]], [[0xa1, 0]], [[0xa1], [0]]].map(([head, tail = []]) => {
  const n = 2e4, u8 = new Uint8Array(n * (head.length + tail.length) + item.length)
  for (let i = 0; i < n; i++) u8.set(head, i * head.length)
  u8.set(item, n * head.length)
  return u8.fill(0, n * head.length + item.length)
})
