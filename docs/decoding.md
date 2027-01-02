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
| map with only text keys | [object](#objects-and-maps) |
| any other map | `Map`, also when a key is [repeated](#duplicate-keys) |
| [common tag](./tags.md) | what it stands for: a `Date`, `BigInt`, `URL`, `Set`, `Map`, object or typed array |
| other tag, [directly nested](./tags.md#nested-tags), or bad content | [`Tag`](#tags), with its number as `tag`, and its content as `body` |
| false, true, null, undefined | the same |
| unassigned simple value | [`Simple`](#simple-values), with its number as `simple` |

## Tags

What `encode` writes with a tag comes back as it was, at every level:

```js
import { encode } from 'cbor-atoms/encoder.js'
import decode from 'cbor-atoms/decoder.js'

decode(encode({at: new Date(0), b: new Set([1])}))   // {at: 1970-01-01T00:00:00.000Z, b: Set {1}}
```

A tag that `decode` does not know stays a `Tag`. So does one
[directly around another](./tags.md#nested-tags), which `v.tag_decode()` converts; and one whose content
is bad, such as a date that does not exist. That has an `error` too, and you still get the rest of the
document. So bad content does not make `decode` throw, but **there may be a `Tag` where you expect a
`Date`**. Check the type of what you use:

```js
import { decode, Tag } from 'cbor-atoms/decoder.js'

let v = decode(Uint8Array.of(0xc1, 0x61, 0x61))   // tag 1, around 'a' in place of a number
v instanceof Tag   // true
v.tag              // 1
v.body             // 'a'
v.error            // TypeError; undefined if it is only not known, or around another tag
```

To refuse a document with bad content, or log it, or use something else, give a `tag_error`. It is
called with the error and the `Tag`, and what it returns takes the place of the tag:

```js
let u8 = Uint8Array.of(0xc1, 0x61, 0x61)
decode(u8, { tag_error(err) { throw err } })                                  // throws TypeError
decode(u8, { tag_error(err, tag) { console.warn(err, tag); return null } })   // null
```

To have every tag as a `Tag`, use `decode(u8, { tag: z => z })`; or `r_any_std` in place of `r_any`, for a
smaller bundle, which also gives a `Map` for every map:

```js
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'

decode_with(r_any_std, Uint8Array.of(0xc1, 0))   // Tag {tag: 1, body: 0}
```

Use that also to [write the tags again](./encoding.md#decoded-values) as they were, as a value does not
tell which one it had. See [Tags](./tags.md#data-of-any-shape) to choose which are converted.

Tag 24 holds embedded CBOR, as `tag_cbor` writes it, and is left as bytes. Decode them
with `rtag_cbor`, or see [Embedded CBOR](./tags.md#embedded-cbor).

Byte strings are not copied: they share the memory of the input, and
[typed arrays](./tags.md#typed-arrays) may too. Do not change the
input's bytes, or reuse its buffer, while you use what was decoded from it. Call
`slice()` on a byte string to get a copy of your own, for example to keep a small one
without keeping the whole input in memory. If you need its `buffer`, use its
`byteOffset` and `byteLength` too.

## Simple values

A simple value is a number, 0 to 255, that stands for a value of its own. Only false, true, null and
undefined have a meaning. Any other is a `Simple`, with that number, and `encode` writes it again:

```js
import { encode } from 'cbor-atoms/encoder_core.js'
import { decode, Simple } from 'cbor-atoms/decoder.js'

let v = decode(Uint8Array.of(0xe5))
v instanceof Simple   // true
v.simple              // 5
encode(v)             // e5
```

## Objects and maps

A map is an object when all of its keys are text, also when it is empty; and else a `Map`. This is so at
every level:

```js
import { decode } from 'cbor-atoms/decoder.js'

decode(Uint8Array.of(0xa1, 0x61, 0x61, 0xa1, 1, 2))   // {a: Map {1 => 2}}
```

So **the type depends on the data**. A dictionary whose keys come from elsewhere may be an object, or, with one
integer key, a `Map`. Where that can happen, always have a `Map`, by the `map` option:

```js
import { decode, as_map } from 'cbor-atoms/decoder.js'

decode(Uint8Array.of(0xa1, 0x61, 0x61, 1), { map: as_map })   // Map {'a' => 1}
```

A map with text keys stays a `Map` too:

- when [a key is repeated](#duplicate-keys);
- when a key is `__proto__`. As a property that is harmless by itself, but code that then copies the object by
  assignment, such as `Object.assign` or a deep merge, would set the prototype of the copy, to what the document says;
- in [tag 259](./tags.md#maps-with-keys-of-any-type), which says that it is a `Map`;
- when it is directly the content of a tag that stays a [`Tag`](#tags), as its `body`.

Each is a `CBORMap`, a `Map` with an `as_obj()`, which gives an object. That converts only this map, and leaves
those inside it. The function `as_obj` does the same for any `Map`. Keys then become text, so `1` and `'1'` collide,
the last of any repeated keys wins, and `__proto__` is a property.

Objects of the same kind repeat their keys, so `decode` [keeps short ones](#the-cache-of-keys) to use again.

In an object, integer-like keys, such as `'1'`, move to the front. If their order matters, use `as_map`.

The `map` option is a function that is given the `[key, value]` pairs of a map, in order. What it returns is used,
but it must not be a function. It is not called for a map that is directly the content of a tag: a decoder of the
tag, or your `tag` function, gets that as a `CBORMap`. `decode` uses `as_obj_or_map`, and `as_map` and `as_obj` always give the same type:

```js
import { decode, as_obj } from 'cbor-atoms/decoder.js'

decode(Uint8Array.of(0xa1, 1, 0xa1, 2, 3), { map: as_obj })   // {1: {2: 3}}
```

## The cache of keys

Making a string for each key takes time, and most documents have the same few keys many times. So the last
keys that were read for objects are kept, and used again where the same bytes follow. It changes nothing but the speed.

All calls share one cache. It has at most 256 keys, each of 1 to 31 bytes, in practice all ASCII, and a new key may take the
place of another. Other text is never kept, only keys; but those do stay in memory after you are done with the document. To
keep nothing, or to keep the keys apart, use the `cache` option:

```js
import { decode } from 'cbor-atoms/decoder.js'

let u8 = Uint8Array.of(0xa1, 0x61, 0x61, 1)
decode(u8, { cache: null })   // {a: 1}; without a cache
decode(u8, { cache: [] })     // {a: 1}; with one for this call only

let cache = []
decode(u8, { cache })         // {a: 1}; with one that you can use for other calls too
```

`iter_decode`, `decode_with` and `iter_decode_with` take it too. It belongs to the cursor, not to the reader, so `with` does not take it:
for a cursor of your own, it is the last argument, `cbor_cursor(u8, 0, undefined, null)`. Only what reads maps as `decode`
does, by `as_obj_or_map`, uses the cache, and only for maps of definite length that are not directly the content of a
tag. `iter_docs` does not.

An object with hundreds of different keys gains nothing: in Node.js, the smaller decoder below is faster for it.

## A smaller decoder

`decode` has code to read objects fast, about 1.2 to 2 times as fast as without it. For the same values in a smaller bundle, by
some 560 bytes minified and 240 compressed, make a reader with `as_obj_or_map_lean`, and import neither `decode` nor `r_any`:

```js
import { decode_with, r_any_std, by_tag_common, as_obj_or_map_lean } from 'cbor-atoms/decoder.js'

const r_lean = r_any_std.with({ tag: by_tag_common, map: as_obj_or_map_lean })

decode_with(r_lean, Uint8Array.of(0xa1, 0x61, 0x61, 1))   // {a: 1}
```

The `cache` option has no effect with it, as it keeps no keys.

## Duplicate keys

A map with the same key twice is not valid, but is not refused. It is a `Map`, also when all keys are text. The last value wins, and the `Map`
then has all pairs as they were read, as `dups`:

```js
import { decode } from 'cbor-atoms/decoder.js'

let m = decode(Uint8Array.of(0xa2, 1, 2, 1, 3))   // Map {1 => 3}
m.dups                                            // [[1, 2], [1, 3]]
decode(Uint8Array.of(0xa1, 1, 2)).dups            // undefined
```

Without duplicates, there is no `dups`; nor on an object, where a `dups` is a key of the data. To refuse them, check each map that matters to you: `dups` is
only about the map that has it, not those inside. In [tag 275](./tags.md#maps-with-text-keys) they are
bad content, so you get a `Tag`, whose `body` is the `Map`. The [COSE](./cose.md) modules check every level.

Keys are the same when a `Map` takes them for the same: also `1` and the float `1.0`, which CBOR
tells apart. Keys that are objects, such as arrays, byte strings and dates, are compared by identity, so never are.

A number and a `BigInt` are different keys, and a [bignum](./tags.md#bignums) is always a `BigInt`. So `5` and 5 in tag 2
are two keys, `5` and `5n`, without `dups`; but `encode` writes both as `05`, a duplicate. The same goes for the items of a `Set`.

`dups` does not change with the map. An object by `as_obj()`, a copy by `new Map(m)`, and what `encode` writes have
only the last of each key. To write all pairs, give `dups` to [`w_map`](./atoms.md).

## Building other values

`decode` takes what to build from [tags](#tags), [maps](#objects-and-maps) and from strings in [chunks](#limits) as its second argument,
with [the functions](./reading_atoms.md#parts-of-any-shape) that `with` takes. It makes a reader for
each call; to decode many documents, make it once, and give it to `decode_with` as the first
argument. `decode` uses `r_any`:

```js
import { decode, decode_with, r_any } from 'cbor-atoms/decoder.js'

let u8 = Uint8Array.of(0xc7, 1)
decode(u8, { tag: z => z.body })   // 1

const r_untagged = r_any.with({ tag: z => z.body })
decode_with(r_untagged, u8)        // 1
```

Any [reading atom](./reading_atoms.md) for one item works too:

```js
import { decode_with, r_array, r_int } from 'cbor-atoms/decoder.js'

decode_with(c => r_array(c, r_int), Uint8Array.of(0x82, 1, 2))  // [1, 2]; else throws
```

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

```js static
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
- Streams use neither the code that builds objects directly nor the cache of keys. So [a reader with
  `as_obj_or_map_lean`](#a-smaller-decoder) gives the same values here as `r_any`, in a smaller bundle.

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
- Bad content of a tag is not refused: see [Tags](#tags).
- Duplicate map keys are not refused: see [Duplicate keys](#duplicate-keys).
- Limit the size of input that you don't trust. The keys of a map can be chosen so that a `Map` is slow
  to build, [bignums](./tags.md#bignums) most of all, in V8, the engine of Node.js and Chrome: 1 MB of them took 53 seconds.
  Integers above 2^53 - 1 are not much better: 400 kB took 4 seconds. The same goes for the items of a `Set`.

To see what is in a document, also a malformed one, print it with
[`diag`](./diagnostics.md).
