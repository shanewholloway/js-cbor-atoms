# Decoding

The default export decodes exactly one CBOR document. It throws `RangeError` if
bytes follow it, and `SyntaxError` for malformed or truncated input. For data whose
shape you know, [reading atoms](./reading_atoms.md) are much smaller.

```js
import decode from 'cbor-atoms/decoder.js'

decode(Uint8Array.of(0x82, 1, 2))              // [1, 2]
```

## How values are decoded

| CBOR | JavaScript |
|---|---|
| integer | number, or `BigInt` when its encoded argument is above 2^53 - 1 |
| float | number |
| byte string | `Uint8Array`, a view of the input |
| text string | string |
| array | array |
| map | `Map` |
| tag | `['tag', n, value]` |
| false, true, null, undefined | the same |
| unassigned simple value | `['simple', n]` |

Tags are not interpreted, so what `encode` writes with a tag, such as a `Date`,
does not come back as one: you get `['tag', 0, '1970-01-01T00:00:00.000Z']`. See
[Custom readers](./custom_readers.md#tags) to convert them while decoding.

Byte strings are not copied: they share the memory of the input. Do not change the
input's bytes, or reuse its buffer, while you use what was decoded from it. Call
`slice()` on a byte string to get a copy of your own, for example to keep a small one
without keeping the whole input in memory. If you need its `buffer`, use its
`byteOffset` and `byteLength` too.

## Maps as objects

The named exports take the entry reader to use as their first argument: `rval_map`,
as above, `rval_obj` to decode maps to null-prototype objects, or
[your own](./custom_readers.md).

```js
import { decode, rval_obj } from 'cbor-atoms/decoder.js'

decode(rval_obj, Uint8Array.of(0xa1, 0x61, 0x61, 1))  // {a: 1}
```

With objects, the keys `1` and `'1'` collide, and integer-like keys move to the
front.

## Several documents

| | returns | truncated input |
|---|---|---|
| `decode(rval, u8)` | the value of the only document | throws `SyntaxError` |
| `iter_decode(rval, u8, i=0)` | lazily, a `{op: 'doc', w, v}` for each document | throws `SyntaxError` |
| `decode_one(rval, u8, i=0)` | `{op: 'doc', w, v}` for the document at `i`, whatever follows it | returns `{op: 'und', w: 0, v}` |

`v` is the value, and `w` the width in bytes, so the next document starts at
`i + w`.

```js
import { decode_one, iter_decode, rval_map } from 'cbor-atoms/decoder.js'

for (let {w, v} of iter_decode(rval_map, Uint8Array.of(1, 0x81, 2)))
  console.log(w, v)                                   // 1 1, then 2 [2]

decode_one(rval_map, Uint8Array.of(0x82, 1, 2, 7))    // {op: 'doc', w: 3, v: [1, 2]}
decode_one(rval_map, Uint8Array.of(0x82, 1))          // {op: 'und', w: 0, v: 1}
```

## Streams

For `und` (underflow), `v` is how many more bytes are needed, at least. When
reading from a stream, keep the bytes, wait for more, and try again:

```js
import { decode_one, rval_map } from 'cbor-atoms/decoder.js'

async function * decode_stream(chunks) {
  let rest = new Uint8Array(0)
  for await (let chunk of chunks) {
    let u8 = new Uint8Array(rest.length + chunk.length)
    u8.set(rest)
    u8.set(chunk, rest.length)

    let e, i = 0
    while ((e = decode_one(rval_map, u8, i)).w) {
      yield e.v
      i += e.w
    }
    rest = u8.subarray(i)
  }
  if (rest.length) throw new SyntaxError('truncated')
}
```

Each try starts again at the beginning of the document. If documents are much
larger than chunks, collect at least `v` more bytes before trying again.

## Limits

- Indefinite-length arrays and maps are supported. Indefinite-length strings, and
  strings longer than 2^53 - 1 bytes, throw `Error`.
- Invalid UTF-8 is replaced with U+FFFD.
- Duplicate map keys are not reported; the last one wins.
