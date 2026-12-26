# Reading atoms

Read data whose shape you know, one item at a time. These are the reverse of the
[atoms](./atoms.md) for encoding, and only the ones you import end up in your
bundle. To decode arbitrary CBOR instead, see [Decoding](./decoding.md).

```js
import { cbor_cursor, rh_arr, r_int, r_tstr, r_end } from 'cbor-atoms/decoder_atoms.js'

let c = cbor_cursor(Uint8Array.of(0x82, 1, 0x61, 0x61))
rh_arr(c, 2)    // 2: an array of exactly 2 items
r_int(c)        // 1
r_tstr(c)       // 'a'
r_end(c)        // throws if anything is left
```

`cbor_cursor(u8, i=0)` keeps the position in the input. Each reader reads one thing
there, and moves the cursor past it.

## Readers

| reader | reads | written by |
|---|---|---|
| `r_int(c)` | an integer, up to 2^53 - 1 either way | `int` |
| `r_float(c)` | a float of any width | `f16`, `f32`, `f64`, `float` |
| `r_tstr(c)` | a text string | `tstr` |
| `r_bstr(c)` | a byte string, as a view of the input | `bstr` |
| `r_bool(c)` | true or false | `bool` |
| `r_array(c, fn)` | an array, with `fn` reading each item | `array` |
| `r_map(c, kfn, vfn=kfn)` | a map, as a `Map` | `map` |
| `r_pairs(c, kfn, vfn=kfn)` | a map, as an array of `[key, value]` pairs | `map` |
| `rh_arr(c, n)` | an array header; returns the count | `h_arr` |
| `rh_map(c, n)` | a map header; returns the count of pairs | `h_map` |
| `r_tag(c, n)` | a tag header; returns the tag number | `tag` |
| `r_skip(c)` | any one item, with all it contains | |
| `r_raw(c)` | the bytes of any one item, as a view of the input | |
| `r_end(c)` | nothing: checks that the input ends here | |

`n` is optional for the headers. If you give it, any other number throws. After a
header, read exactly the items it announces.

`number` writes integers and floats differently. To read either, look at the major
type of the next item with `r_peek(c)`: 0 or 1 for integers, 7 for floats.

`r_head(c)` reads any header, as `[major type, argument]`, for writing your own
readers.

## Arrays and maps

A reader is any function that takes the cursor and reads one item, so they nest:

```js
import { cbor_cursor, r_array, r_map, r_int, r_tstr } from 'cbor-atoms/decoder_atoms.js'

const r_scores = c => r_map(c, r_tstr, r_int)

let u8 = Uint8Array.of(0x81, 0xa1, 0x61, 0x61, 1)
r_array(cbor_cursor(u8), r_scores)    // [Map {'a' => 1}]
```

The value reader of `r_map` and `r_pairs` is also given the key, to choose by. Use
`r_skip` for what you don't need:

```js
import { cbor_cursor, r_map, r_int, r_tstr, r_skip } from 'cbor-atoms/decoder_atoms.js'

let u8 = Uint8Array.of(0xa2, 1, 0x61, 0x61, 2, 0x80)
r_map(cbor_cursor(u8), r_int, (c, key) => 1 === key ? r_tstr(c) : r_skip(c))
// Map {1 => 'a', 2 => undefined}
```

In a `Map`, the last of any duplicate keys wins. `r_pairs` keeps them all.

## With `decode`

When only part of the data has a known shape, take the bytes of the rest with
`r_raw`, and decode those:

```js
import { cbor_cursor, r_tag, r_raw } from 'cbor-atoms/decoder_atoms.js'
import decode from 'cbor-atoms/decoder.js'

let c = cbor_cursor(Uint8Array.of(0xc1, 0x82, 1, 2))
r_tag(c, 1)
decode(r_raw(c))    // [1, 2]
```

## Views of the input

`r_bstr` and `r_raw` do not copy: what they return shares the memory of the input. Do
not change the input's bytes, or reuse its buffer, while you use it. Call `slice()`
on it to get a copy of your own.

## Errors and limits

| error | when |
|---|---|
| `TypeError` | the item is of another kind, has another count or tag number than you gave, or is an integer beyond 2^53 - 1 |
| `SyntaxError` | malformed or truncated input, or an indefinite length |
| `RangeError` | `r_end`, when bytes are left |

Indefinite lengths are not supported; [`decode`](./decoding.md#limits) reads them for
arrays and maps. After an error, don't use the cursor again.

## Complete examples

[`cose_sign1.js`](../examples/cose_sign1.js) and
[`cose_mac0.js`](../examples/cose_mac0.js) verify signed and authenticated messages
with these.
