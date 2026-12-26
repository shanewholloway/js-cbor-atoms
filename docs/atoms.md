# Atoms

Compose atoms to write an encoder for one specific data structure. Only the atoms
you import end up in your bundle. To encode arbitrary values instead, see
[Encoding](./encoding.md).

## What an atom is

An atom is encoded CBOR, not yet joined together: a single byte as a number, a
`Uint8Array`, or a nested array of atoms. Because atoms nest, composing them is
just putting them in arrays, in order. `u8_flat` then writes them into one new
`Uint8Array`:

```js
import { u8_flat, int, tstr, v_true } from 'cbor-atoms/encoder_core.js'

u8_flat(v_true)                  // f5
u8_flat([int(500), tstr('a')])   // 19 01 f4 61 61
```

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
| `tstr(v)` | a text string |
| `bstr(v)` | a byte string, from a `Uint8Array`, `ArrayBuffer` or `DataView` |
| `bool(v)` | `v_true` or `v_false` |
| `simple(n)` | a simple value by number |

`v_true`, `v_false`, `v_null` and `v_undefined` are constants, as are the small
integers: `p1` to `p23`, `n1` to `n24` for -1 to -24, and `v0`. So are the empty
strings, `v_bstr0` and `v_tstr0`, and the empty array and map, `h_arr0` and `h_map0`.

`h_arr0` to `h_arr4` and `h_map0` to `h_map4` are headers, for tuples and small
maps. Follow one with exactly that many items, or key/value pairs:

```js
u8_flat(h_arr2, int(1), tstr('a'))   // 82 01 61 61
u8_flat(h_map1, int(1), tstr('a'))   // a1 01 61 61
```

16-bit floats are never chosen for you: call `f16` where you want one.

`bstr` does not copy. Changes to the bytes before `u8_flat` show up in the output,
so pass `v.slice()` if you need a snapshot.

## Arrays and maps

`array` takes an encoder for its items. `map` takes one for both keys and values,
or one for each:

```js
import { u8_flat, array, map, int, tstr } from 'cbor-atoms/encoder_core.js'

u8_flat(array([1, 2, 3], int))                  // 83 01 02 03
u8_flat(map([[1, 2]], int))                     // a1 01 02
u8_flat(map(Object.entries({a: 1}), tstr, int))  // a1 61 61 01
```

`array` accepts an array or `Set`; `map` accepts a `Map` or an array of entries.

When items differ in type, write the header with `h_arr` or `h_map`, then exactly
that many items (for a map, pairs):

```js
import { u8_flat, h_arr, array, float, tstr } from 'cbor-atoms/encoder_core.js'

const reading = ({id, temps}) => [
  h_arr(2),
  tstr(id),
  array(temps, float),
]

u8_flat(reading({id: 'a1', temps: [21.5, 22]}))
// 82 62 61 31 82 fa 41 ac 00 00 fa 41 b0 00 00
```

`reading` returns an atom too, so it can be the item encoder of another structure:
`array(readings, reading)`.

An encoder must return exactly one item per call. If it forgets to return,
`u8_flat` throws `TypeError`; use `v_null` or `v_undefined` to encode those values.

## Tags

`tag(n)` writes a tag header, to be followed by one item:

```js
import { u8_flat, tag, int } from 'cbor-atoms/encoder_core.js'

u8_flat(tag(1), int(0))   // c1 00
```

`cbor-atoms/encoder.js` adds helpers for common tags; see
[Encoding](./encoding.md#tags).

To embed a value of unknown shape, `encode.enc` is `encode` without the final `u8_flat`:
`[tag(n), encode.enc(v)]`.

## Map key order

Maps are written in iteration order, and sorting is the caller's choice. If a
protocol requires a key order (such as deterministic encoding, [RFC 8949][] §4.2),
pass the entries already in that order. Prefer a `Map` or an array of entries for
this: plain objects move integer-like keys (`{b: 1, 2: 1}`) to the front, in
ascending order.

Duplicate keys are not checked either.

## Indefinite-length items

There are no builders for these, but there are the headers `h_ind_array`,
`h_ind_map`, `h_ind_bstr` and `h_ind_tstr`, and the break `h_brk`. Put a header
before the items and a break after them:

```js
import { h_ind_array, h_ind_tstr, h_brk, int, tstr, u8_flat } from 'cbor-atoms/encoder_core.js'

u8_flat(h_ind_array, int(1), int(2), h_brk)              // 9f 01 02 ff
u8_flat(h_ind_tstr, tstr('strea'), tstr('ming'), h_brk)  // 7f 65 .. 64 .. ff
```

The rules to uphold: a map needs a value for every key, and the chunks of a byte
or text string must be definite-length strings of that same type.

The [decoder](./decoding.md#limits) reads indefinite-length arrays and maps, but
not strings.

## Complete examples

[`cose_sign1.js`](../examples/cose_sign1.js) and
[`cose_mac0.js`](../examples/cose_mac0.js) compose signed and authenticated
messages from atoms, and verify them with [reading atoms](./reading_atoms.md).

 [RFC 8949]: https://www.rfc-editor.org/info/rfc8949/
