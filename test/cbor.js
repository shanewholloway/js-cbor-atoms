// Test-side helpers that compose library atoms into complete CBOR items.
// Built only from `mval` and raw bytes so the tests exercise the atoms.
import { mval, h_brk } from '../src/encoder_core.js'
import { atom_bytes } from './assert.js'

const utf8 = new TextEncoder()

/** Concatenate atoms (bytes, Uint8Arrays, nested arrays) into a Uint8Array. */
export const cat = (...parts) => Uint8Array.from(atom_bytes(parts))

export const from_hex = h =>
  Uint8Array.from(h.match(/../g) ?? [], b => parseInt(b, 16))

export const hex_bytes = h => { const b = from_hex(h); return cat(mval(0x40, b.length), b) }
export const utf8_text = s => { const b = utf8.encode(s); return cat(mval(0x60, b.length), b) }
export const array = (...items) => cat(mval(0x80, items.length), ...items)
export const map = (...kv) => cat(mval(0xa0, kv.length / 2), ...kv)
export const tag = (n, item) => cat(mval(0xc0, n), item)
// Unchecked, unlike the library's simple(): also builds the 24..31 forms that
// RFC 8949 disallows but the upstream vectors still include (f818).
export const raw_simple = n => mval(0xe0, n)

// Indefinite-length: header with additional info 31, terminated by break
const indef = m => (...items) => cat(m | 31, ...items, h_brk)
export const bytes_ = indef(0x40)
export const text_ = indef(0x60)
export const array_ = indef(0x80)
export const map_ = indef(0xa0)
