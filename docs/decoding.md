# Decoding

`decode` reads exactly one CBOR document. It throws `RangeError` if
bytes follow it, and `SyntaxError` for malformed or truncated input. For data whose
shape you know, [reading atoms](./reading_atoms.md) are much smaller.

```js
import { decode } from 'cbor-atoms/decoder.js' // also the default export

decode(Uint8Array.of(0x82, 1, 2))              // [1, 2]
```

## How values are decoded

| CBOR | JavaScript |
|---|---|
| integer | number, or `BigInt` when its encoded argument is above 2^53 - 1 |
| float | number |
| byte string | `Uint8Array`, a view of the input unless joined from [chunks](#limits) |
| text string | string |
| array | array |
| map | `Map`, with an [`as_obj()`](#maps-as-objects) |
| tag | [`Tag`](./tags.md#data-of-any-shape), with a `tag` number, its `body`, and what it stands for as `tval` |
| false, true, null, undefined | the same |
| unassigned simple value | `['simple', n]` |

The `tval` of a [common tag](./tags.md) is what it stands for: a `Date`, `URL`, large `BigInt`, `Set`,
[object](#objects-as-they-were) or typed array. For any other tag it is `['tag', n, body]`.

```js
import { encode } from 'cbor-atoms/encoder.js'
import decode from 'cbor-atoms/decoder.js'

let v = decode(encode(new Map([['at', new Date(0)]])))
v.get('at').tval       // 1970-01-01T00:00:00.000Z, a Date
v.get('at').tag        // 0
v.get('at').body       // '1970-01-01T00:00:00.000Z', the text
```

It is converted when you first read `tval`. When the content of a tag is not valid, as for a date
that does not exist, only that throws, so you still get the rest of the document.

`structuredClone`, `postMessage` and `JSON.stringify` read `tval` too, so they convert every tag,
and throw for one that is not valid. The first two give plain objects in place of each `Tag`.

`encode` of `encoder.js` writes a `Tag` [as it was](./encoding.md#tags). For tags as plain arrays,
and a smaller bundle, use `r_any_std`:

```js
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'

decode_with(r_any_std, Uint8Array.of(0xc1, 0))   // ['tag', 1, 0]
```

Tag 24 holds embedded CBOR, as `tag_cbor` writes it, and is left as bytes. Decode them
with `rtag_cbor`, or see [Embedded CBOR](./tags.md#embedded-cbor).

Byte strings are not copied: they share the memory of the input. Do not change the
input's bytes, or reuse its buffer, while you use what was decoded from it. Call
`slice()` on a byte string to get a copy of your own, for example to keep a small one
without keeping the whole input in memory. If you need its `buffer`, use its
`byteOffset` and `byteLength` too.

## Maps as objects

Maps without a tag decode to `Map`. `decode` takes what to build as its second argument. With
`as_obj` for `map`, maps are objects, at every level:

```js
import { decode, as_obj } from 'cbor-atoms/decoder.js'

let u8 = Uint8Array.of(0xa1, 0x61, 0x61, 0xa1, 0x61, 0x62, 1)
decode(u8, { map: as_obj })   // {a: {b: 1}}
decode(u8).as_obj()           // {a: Map {'b' => 1}}
```

The `as_obj()` of a decoded map converts only that one, and leaves the maps inside it.

With objects, the keys `1` and `'1'` collide, and integer-like keys move to the
front.

The second argument may have [any of the functions](./reading_atoms.md#parts-of-any-shape) that
`with` takes. It makes a reader for each call; to decode many documents, make it once, and give
it to `decode_with` as the first argument. `r_any_obj` is one for objects, and `decode` uses
`r_any`. For arrays of `[key, value]` pairs, which keep duplicate
keys, use `r_any_basic`; it also gives tags as `['tag', n, value]`, and leaves
strings in [chunks](#limits) as arrays of them.

```js
import { decode_with, r_any_obj } from 'cbor-atoms/decoder.js'

decode_with(r_any_obj, Uint8Array.of(0xa1, 0x61, 0x61, 1))  // {a: 1}
```

To build other values, make [your own reader](./reading_atoms.md#parts-of-any-shape)
from `r_any_std`. Any [reading atom](./reading_atoms.md) for one item works too:

```js
import { decode_with, r_array, r_int } from 'cbor-atoms/decoder.js'

decode_with(c => r_array(c, r_int), Uint8Array.of(0x82, 1, 2))  // [1, 2]; else throws
```

### Objects as they were

`encode` writes a plain object in [tag 275](./tags.md#maps-with-text-keys), so it comes back as a
`Tag`, at every level, also with `as_obj`. Its `tval` is an object:

```js
import { encode } from 'cbor-atoms/encoder.js'
import { decode } from 'cbor-atoms/decoder.js'

let v = decode(encode({a: {b: 1}}))
v.tval.a.tval.b   // 1
```

To have all values in place of the tags, [convert at once](./tags.md#converting-at-once):

```js
import { encode } from 'cbor-atoms/encoder.js'
import { decode, as_obj, as_tag_common } from 'cbor-atoms/decoder.js'

const as_values = { map: as_obj, tag: z => as_tag_common(z).tval }

decode(encode({a: {b: new Date(0)}}), as_values)   // {a: {b: 1970-01-01T00:00:00.000Z}}
```

Leave out `map` to have a `Map` for maps without the tag, but objects for those with it. As with any
tag converted at once, bad content throws, and you get nothing of the document.

## Several documents

`iter_decode` lazily yields the value of each document. It throws `SyntaxError` for
malformed or truncated input, after yielding the documents before it. To choose the
reader, use `iter_decode_with(r_fn, u8)`. Both also take what to build last, as `decode` does.

```js
import { iter_decode } from 'cbor-atoms/decoder.js'

for (let v of iter_decode(Uint8Array.of(1, 0x81, 2)))
  console.log(v)                                       // 1, then [2]
```

To read one document, whatever follows it, or to know where each one starts, use a
cursor. It moves to the start of the next one:

```js
import { cbor_cursor, r_any } from 'cbor-atoms/decoder.js'

let c = cbor_cursor(Uint8Array.of(0x82, 1, 2, 7))
r_any(c)    // [1, 2]
c.i         // 3
```

## Streams

`iter_docs` decodes the documents in a stream, split anywhere. It builds each value as the
bytes arrive, and yields it as soon as the last one does:

```js
import { r_any } from 'cbor-atoms/decoder.js'
import { iter_docs } from 'cbor-atoms/decoder_streams.js'

let source = [                  // or any iterable of Uint8Array, sync or async
  Uint8Array.of(1, 0x82, 2),
  Uint8Array.of(3, 0x81, 4)]

for await (let doc of iter_docs(r_any, source))
  console.log(doc)                                     // 1, then [2, 3], then [4]
```

The `body` of a `fetch` response is such a source:

```js
let response = await fetch(url)
for await (let doc of iter_docs(r_any, response.body))
  console.log(doc)
```

The first argument is the reader: `r_any` gives the values of `decode`. It must be one that
reads [any item](./reading_atoms.md#parts-of-any-shape), such as `r_any_std`, for a smaller
bundle, or your own made with `.with()`; other reading atoms can't wait for more bytes.

- Malformed input, or a source that ends inside a document, is a `SyntaxError`, after the
  documents before it. Its `i0` and `i1` count from the start of the stream, so `cbor_explain`
  needs all bytes of the stream so far.
- The source may reuse its chunks. Byte strings are views of a copy, and a small one may keep
  more than its own bytes in memory. `slice()` it to keep it for long.
- Leaving the loop early stops the source.

A document is held in memory until it is complete, and there is no limit on its size. That
matters for a source that you don't trust, which may never finish one. For a single response
or upload, a limit on the total bytes is simpler. For a stream that goes on, limit the bytes
of each document:

```js
async function * iter_docs_max(r_any, source, max) {
  let n = 0 // bytes received since the last document
  async function * counted() {
    for await (let u8 of source) {
      n += u8.length
      yield u8
      if (n > max) throw new RangeError() // and still not complete
    }
  }
  for await (let doc of iter_docs(r_any, counted())) { n = 0; yield doc }
}
```

It never refuses a document of at most `max` bytes. One that is larger may still pass, and
what is held may be over `max`, by less than two chunks: the count starts with the first chunk
after the last document, and is checked once a chunk was not enough.

### Without collecting documents

`iter_atoms` regroups the chunks of a stream, so that each piece can be read on its own,
however large the documents are. It yields pairs:

| | |
|---|---|
| `[true, u8]` | one or more complete atoms: items without content, headers, and strings that are all there |
| `[false, u8]` | a part of a string that was cut, whose header is at the end of the last `true` |

```js
import { iter_atoms } from 'cbor-atoms/decoder_streams.js'

let source = [                  // or any iterable of Uint8Array, sync or async
  Uint8Array.of(0x83, 1, 0x43, 0xaa),
  Uint8Array.of(0xbb, 0xcc, 0x61, 0x61)]

for await (let [is_cbor, u8] of iter_atoms(source))
  console.log(is_cbor, u8.toHex())
// true 830143
// false aa
// false bbcc
// true 6161
```

- Joined, the pieces are the bytes of the source. They are copies, so the source may reuse
  its chunks.
- Only a header that is cut is held back, until the rest arrives.
- A part of a text string may end inside a character. Use one `TextDecoder` for all parts,
  with `{stream: true}`.
- It does not match atoms up, so it finds neither where a document ends, nor wrong counts
  or breaks. A malformed header, or a source that ends inside an atom, is a `SyntaxError`,
  with `i0` and `i1` from the start of the stream.

## Limits

- Indefinite lengths are supported. The chunks of a string are joined, for a byte string
  into a new `Uint8Array`. To refuse such strings, or build something else, see
  [Parts of any shape](./reading_atoms.md#parts-of-any-shape).
- Invalid UTF-8 is replaced with U+FFFD. Each chunk of a text string must be valid on its
  own, so a character split between two is replaced too.
- Duplicate map keys are not reported; the last one wins, except with `r_any_basic`.

To see what is in a document, also a malformed one, print it with
[`diag`](./diagnostics.md).
