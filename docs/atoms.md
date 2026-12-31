# Atoms

Compose atoms to write an encoder for one specific data structure. Only the atoms
you import end up in your bundle. To encode arbitrary values instead, see
[Encoding](./encoding.md).

## What an atom is

An atom is encoded CBOR, not yet joined together: a single byte as a number, a
`Uint8Array`, or a nested array of atoms. Because atoms nest, composing them is
just putting them in arrays, in order. Numbers of more than one byte, such as floats, are
plain arrays of bytes. `flat_bytes` then writes atoms into one new `Uint8Array`:

```js
import { flat_bytes, int, text, v_true } from 'cbor-atoms/encoder_core.js'

flat_bytes(v_true)                  // f5
flat_bytes([int(500), text('a')])   // 19 01 f4 61 61
```

`as_bytes` does the same for one array of atoms. Both write up to 64 kB to a shared buffer first,
which a microtask zeroes, so that it does not keep your data.

The second result is two CBOR items in a row. To make them one item, put them in
an array or map.

In TypeScript, the type is `CBOR_Atom`.

## Values

| atom | encodes |
|---|---|
| `int(v)` | a safe integer; unchecked, for speed |
| `bigint(v)` | a `BigInt` of up to 64 bits |
| `number(v)` | any number: `int` for safe integers, else `float` |
| `float(v)` | 32 bits when exact, else 64 |
| `f16(v)`, `f32(v)`, `f64(v)` | a float of that width, rounded to nearest |
| `text(v)` | a text string |
| `bytes(v)` | a byte string, from a `Uint8Array`, `ArrayBuffer` or `DataView` |
| `ind_text(chunks)`, `ind_bytes(chunks)` | a string in [chunks](#indefinite-length-items) |
| `bool(v)` | `v_true` or `v_false` |
| `simple(n)` | a simple value by number |

`v_true`, `v_false`, `v_null` and `v_undefined` are constants, as are the small
integers: `p1` to `p23`, `n1` to `n24` for -1 to -24, and `v0`. So are the empty
strings, `v_bytes0` and `v_text0`, and the empty array and map, `h_arr0` and `h_map0`.

`h_arr0` to `h_arr4` and `h_map0` to `h_map4` are headers, for tuples and small
maps. Follow one with exactly that many items, or key/value pairs:

```js
flat_bytes(h_arr2, int(1), text('a'))   // 82 01 61 61
flat_bytes(h_map1, int(1), text('a'))   // a1 01 61 61
```

16-bit floats are never chosen for you: call `f16` where you want one.

`bytes` does not copy. Changes to the bytes before `flat_bytes` show up in the output,
so pass `v.slice()` if you need a snapshot.

## Arrays and maps

`array` takes an encoder for its items. `map` takes one for both keys and values,
or one for each:

```js
import { flat_bytes, array, map, int, text } from 'cbor-atoms/encoder_core.js'

flat_bytes(array([1, 2, 3], int))     // 83 01 02 03
flat_bytes(map([[1, 2]], int))        // a1 01 02
flat_bytes(map({a: 1}, text, int))    // a1 61 61 01
```

`array` accepts an array, `Set` or other iterable. `map` accepts a `Map`, an iterable of
`[key, value]` pairs, or an object, for its own properties.

To write one array or map from several, use `array_list` and `map_list`:

```js
import { flat_bytes, array_list, map_list, int, text } from 'cbor-atoms/encoder_core.js'

flat_bytes(array_list([[1, 2], [3]], int))           // 83 01 02 03
flat_bytes(map_list([{a: 1}, {b: 2}], text, int))    // a2 61 61 01 61 62 02
```

They put the parts one after the other. A key that is in two of them is written twice, which is
not valid CBOR, so merge those first: `map({...a, ...b}, text, int)`.

When items differ in type, write the header with `h_arr` or `h_map`, then exactly
that many items (for a map, pairs):

```js
import { flat_bytes, h_arr, array, float, text } from 'cbor-atoms/encoder_core.js'

const reading = ({id, temps}) => [
  h_arr(2),
  text(id),
  array(temps, float),
]

flat_bytes(reading({id: 'a1', temps: [21.5, 22]}))
// 82 62 61 31 82 fa 41 ac 00 00 fa 41 b0 00 00
```

`reading` returns an atom too, so it can be the item encoder of another structure:
`array(readings, reading)`.

An encoder must return exactly one item per call. If it forgets to return,
`flat_bytes` throws `TypeError`; use `v_null` or `v_undefined` to encode those values.

## Tags

`tag(n)` writes a tag header, to be followed by one item:

```js
import { flat_bytes, tag, int } from 'cbor-atoms/encoder_core.js'

flat_bytes(tag(1), int(0))   // c1 00
```

`cbor-atoms/encoder.js` adds helpers for common tags; see
[Encoding](./encoding.md#tags).

To embed a value of unknown shape, `encode.enc` is `encode` without the final `flat_bytes`:
`[tag(n), encode.enc(v)]`.

## Map key order

Maps are written in iteration order, and sorting is the caller's choice. If a
protocol requires a key order (such as deterministic encoding, [RFC 8949][] §4.2),
pass the entries already in that order. Prefer a `Map` or an array of entries for
this: plain objects move integer-like keys (`{b: 1, 2: 1}`) to the front, in
ascending order.

Duplicate keys are not checked either.

## Indefinite-length items

`ind_bytes` and `ind_text` write a string in the chunks you give them. They are generators
of atoms, so spread them to compose:

```js
import { ind_bytes, ind_text, flat_bytes } from 'cbor-atoms/encoder_core.js'

flat_bytes(...ind_text(['strea', 'ming']))                          // 7f 65 .. 64 .. ff
flat_bytes(...ind_bytes([Uint8Array.of(1, 2), Uint8Array.of(3)]))  // 5f 42 01 02 41 03 ff
```

They do not split or merge chunks, and `encode` never chooses them. Each chunk of text
must be valid on its own: `text` throws `TypeError` for a lone surrogate, and so for a
surrogate pair split between two chunks.

There are no builders for arrays and maps, but there are the headers `h_ind_array` and
`h_ind_map`, and the break `h_brk`. Put a header before the items and a break after them:

```js
import { h_ind_array, h_brk, int, flat_bytes } from 'cbor-atoms/encoder_core.js'

flat_bytes(h_ind_array, int(1), int(2), h_brk)   // 9f 01 02 ff
```

From an async iterable, they are async generators. Write each atom when it comes, without
waiting for the whole string:

```js
import { ind_bytes, flat_bytes } from 'cbor-atoms/encoder_core.js'

async function * encode_chunks(source) {  // an async iterable of Uint8Arrays
  for await (let atom of ind_bytes(source)) yield flat_bytes(atom)
}
```

For text, take care that the source does not split surrogate pairs; `TextDecoderStream`
does not.

The rules to uphold: a map needs a value for every key, and the chunks of a byte
or text string must be definite-length strings of that same type.

The [decoder](./decoding.md#limits) reads all of these, and joins the chunks of strings.

## Complete example

[`cose_common.js`](../src/cose/cose_common.js), for the messages in [COSE](./cose.md), composes them
from atoms.

 [RFC 8949]: https://www.rfc-editor.org/info/rfc8949/
