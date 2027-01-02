# Atoms

Compose atoms to write an encoder for one specific data structure. Only the atoms
you import end up in your bundle. To encode arbitrary values instead, see
[Encoding](./encoding.md).

## What an atom is

An atom writes one thing at a cursor, and moves the cursor past it. They are the reverse of the
[reading atoms](./reading_atoms.md), with names to match: `w_int(c, v)` writes what `r_int(c)` reads.
`encode_with` calls your encoder with a cursor and a value, and returns what it wrote as a new `Uint8Array`:

```js
import { encode_with, wh_arr, w_int, w_text } from 'cbor-atoms/encoder_core.js'

encode_with(w_int, 500)   // 19 01 f4

const w_reading = (c, {id, temp}) => {
  wh_arr(c, 2)
  w_text(c, id)
  w_int(c, temp)
}
encode_with(w_reading, {id: 'a1', temp: 21})   // 82 62 61 31 15
```

An encoder of your own is an atom too, so it can write the items of another structure:
`w_array(c, readings, w_reading)`.

It must write exactly one item per call. One that writes nothing throws `TypeError`, wherever `encode_with`,
`w_array`, `w_map` or `encode` call it. Nothing else is checked: a header without the items that it
announces, or an item too many, gives CBOR that is not valid.

In TypeScript, the types are `CBOR_Writer` and `CBOR_WCursor`.

## Values

| atom | writes |
|---|---|
| `w_int(c, v)` | a safe integer; unchecked, for speed |
| `w_bigint(c, v)` | a `BigInt` of up to 64 bits |
| `w_number(c, v)` | any number: by `w_int` for safe integers, else `w_float` |
| `w_float(c, v)` | 32 bits when exact, else 64 |
| `w_f16(c, v)`, `w_f32(c, v)`, `w_f64(c, v)` | a float of that width, rounded to nearest |
| `w_text(c, v)` | a text string |
| `w_bytes(c, v)` | a byte string, from a `Uint8Array`, `ArrayBuffer` or `DataView` |
| `w_ind_text(c, chunks)`, `w_ind_bytes(c, chunks)` | a string in [chunks](#indefinite-length-items) |
| `w_bool(c, v)`, `w_null(c)`, `w_undefined(c)` | true or false, null, undefined |
| `w_simple(c, n)` | a simple value by number |
| `w_array(c, z, fn)` | an [array](#arrays-and-maps), with `fn` writing each item |
| `w_map(c, z, kfn, vfn=kfn)` | a map |
| `wh_arr(c, n)`, `wh_map(c, n)`, `w_tag(c, n)` | a header only: write that many items next, or key/value pairs, or the one item in the tag |
| `w_head(c, m, n)`, `w_bighead(c, m, n)` | any header, of major type `m`, for a number or a `BigInt` |
| `w_raw(c, u8)` | bytes as they are, such as items that are encoded already |
| `w_byte(c, b)` | one byte as it is |

16-bit floats are never chosen for you: call `w_f16` where you want one.

## Arrays and maps

`w_array` takes an encoder for its items. `w_map` takes one for both keys and values,
or one for each:

```js
import { encode_with, w_array, w_map, w_int, w_text } from 'cbor-atoms/encoder_core.js'

encode_with(c => w_array(c, [1, 2, 3], w_int))       // 83 01 02 03
encode_with(c => w_map(c, [[1, 2]], w_int))          // a1 01 02
encode_with(c => w_map(c, {a: 1}, w_text, w_int))    // a1 61 61 01
```

`w_array` accepts an array, `Set` or other iterable. `w_map` accepts a `Map`, an iterable of
`[key, value]` pairs, or an object, for its own properties.

To write one array or map from several, use `w_array_list` and `w_map_list`:

```js
import { encode_with, w_array_list, w_map_list, w_int, w_text } from 'cbor-atoms/encoder_core.js'

encode_with(c => w_array_list(c, [[1, 2], [3]], w_int))           // 83 01 02 03
encode_with(c => w_map_list(c, [{a: 1}, {b: 2}], w_text, w_int))  // a2 61 61 01 61 62 02
```

They put the parts one after the other. A key that is in two of them is written twice, which is
not valid CBOR, so merge those first: `w_map(c, {...a, ...b}, w_text, w_int)`.

When items differ in type, write the header with `wh_arr` or `wh_map`, then exactly
that many items (for a map, pairs):

```js
import { encode_with, wh_map, w_array, w_float, w_text } from 'cbor-atoms/encoder_core.js'

const w_reading = (c, {id, temps}) => {
  wh_map(c, 2)
  w_text(c, 'id'); w_text(c, id)
  w_text(c, 'temps'); w_array(c, temps, w_float)
}

encode_with(w_reading, {id: 'a1', temps: [21.5, 22]})
// a2 62 69 64 62 61 31 65 74 65 6d 70 73 82 fa 41 ac 00 00 fa 41 b0 00 00
```

## Tags

`w_tag(c, n)` writes a tag header, to be followed by one item:

```js
import { encode_with, w_tag, w_int } from 'cbor-atoms/encoder_core.js'

encode_with(c => { w_tag(c, 1); w_int(c, 0) })   // c1 00
```

`cbor-atoms/encoder.js` adds helpers for common tags; see
[Encoding](./encoding.md#tags).

To embed a value of unknown shape, `encode.enc` is `encode` as an atom:
`w_tag(c, n); encode.enc(c, v)`.

## Map key order

Maps are written in iteration order, and sorting is the caller's choice. If a
protocol requires a key order (such as deterministic encoding, [RFC 8949][] §4.2),
pass the entries already in that order. Prefer a `Map` or an array of entries for
this: plain objects move integer-like keys (`{b: 1, 2: 1}`) to the front, in
ascending order.

Duplicate keys are not checked either.

## Indefinite-length items

`w_ind_bytes` and `w_ind_text` write a string in the chunks you give them:

```js
import { encode_with, w_ind_bytes, w_ind_text } from 'cbor-atoms/encoder_core.js'

encode_with(w_ind_text, ['strea', 'ming'])                          // 7f 65 .. 64 .. ff
encode_with(w_ind_bytes, [Uint8Array.of(1, 2), Uint8Array.of(3)])   // 5f 42 01 02 41 03 ff
```

They do not split or merge chunks, and `encode` never chooses them. Each chunk of text
must be valid on its own: `w_text` throws `TypeError` for a lone surrogate, and so for a
surrogate pair split between two chunks.

There are no atoms for arrays and maps, but there are the headers `h_ind_array` and
`h_ind_map`, and the break `h_brk`. Write a header before the items and a break after them, by `w_byte`:

```js
import { encode_with, h_ind_array, h_brk, w_byte, w_int } from 'cbor-atoms/encoder_core.js'

encode_with(c => { w_byte(c, h_ind_array); w_int(c, 1); w_int(c, 2); w_byte(c, h_brk) })   // 9f 01 02 ff
```

When the items come one by one, encode each on its own, without waiting for the rest. This is a byte
string, from an async iterable of `Uint8Array`:

```js
import { encode_with, h_ind_bytes, h_brk, w_byte, w_bytes } from 'cbor-atoms/encoder_core.js'

async function * encode_chunks(source) {
  yield encode_with(w_byte, h_ind_bytes)
  for await (let u8 of source) yield encode_with(w_bytes, u8)
  yield encode_with(w_byte, h_brk)
}
```

For text, by `h_ind_text` and `w_text`, take care that the source does not split surrogate pairs;
`TextDecoderStream` does not.

The rules to uphold: a map needs a value for every key, and the chunks of a byte
or text string must be definite-length strings of that same type.

The [decoder](./decoding.md#limits) reads all of these, and joins the chunks of strings.

## The cursor

A cursor has a buffer `u8`, and the index `i` in it to write at. For an atom of your own, `c.adv(n)` makes room for
`n` bytes, and returns the index they start at. It may replace `c.u8`, so take that only afterwards, and don't
keep it, or `c.i`, while you call other atoms:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'

const w_uint16 = (c, v) => {
  let i = c.adv(3), {u8} = c
  u8[i] = 0x19; u8[i+1] = v >> 8; u8[i+2] = v
}
encode_with(w_uint16, 500)   // 19 01 f4
```

`c.buf(u8)` writes bytes as they are, of any length, as `w_raw` does. With `c.buf(u8, true)`, the cursor may keep `u8`
in place of a copy, so nobody else may use it any more.

Each call of `encode_with` has a cursor of its own, and gives a copy of what was written, without the room left over.

- Write only to the cursor you are given, and before you return: an encoder can't be `async`, and must not keep
  the cursor for later.
- Inside an encoder, you can call `encode_with` and `encode` for other bytes, such as an item that goes in a byte
  string: `w_bytes(c, encode(v))`.
- When an encoder throws, so does `encode_with`. To write something else in place of an item
  that throws, encode that item on its own first, then write its bytes by `w_raw`.

To collect several items, or to write to your own buffer, make a cursor yourself. `fin()` gives a copy of what was
written, from the start of the buffer; the cursor can then be used again, but no longer writes to your buffer:

```js
import { WCursor, w_int, w_text } from 'cbor-atoms/encoder_core.js'

let c = new WCursor(new Uint8Array(1024))   // or without a buffer
w_int(c, 500)
w_text(c, 'a')
c.u8.subarray(0, c.i)   // 19 01 f4 61 61; not copied
c.fin()                 // 19 01 f4 61 61
```

For a list of chunks, use `encode_rope_with`: see [Streams](./encoding.md#streams).

## Complete example

[`cose_common.js`](../src/cose/cose_common.js), for the messages in [COSE](./cose.md), composes them
from atoms.

 [RFC 8949]: https://www.rfc-editor.org/info/rfc8949/
