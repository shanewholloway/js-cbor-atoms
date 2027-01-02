# Encoding

`encode` writes any JavaScript value, much like `JSON.stringify`. For a known data
structure, composing [atoms](./atoms.md) gives a smaller bundle.

## Two modules

`encode` comes in two modules with the same names, so switching is only a change
of import path:

- `cbor-atoms/encoder_core.js` is the smaller one. It has `w_tag` to write any tag
  header, but no specific tags. Its `encode` writes a tag only for a [`Tag`](./decoding.md#tags). So
  it writes again whatever `r_any_std` of `decoder_core.js` gives.
- `cbor-atoms/encoder.js` is a superset. It adds the [`tag_*` encoders](./tags.md) of common tags,
  and its `encode` uses them.

| `encode` of | `encoder_core.js` | `encoder.js` |
|---|---|---|
| `Set` | array | [tag 258](./tags.md#sets) around an array |
| `Date` | throws `TypeError` | tag 0, date/time string |
| `URL` | throws `TypeError` | tag 32, URI |
| typed arrays other than `Uint8Array` | throws `TypeError` | [RFC 8746][] tags |
| `BigInt` beyond 64 bits | throws `RangeError` | [tag 2 or 3](./tags.md#bignums), bignum |
| anything else | same bytes | same bytes |

```js
import { encode } from 'cbor-atoms/encoder_core.js'
import { encode as encode_tagged } from 'cbor-atoms/encoder.js'

encode(new Set([1, true]))           // 82 01 f5
encode_tagged(new Set([1, true]))    // d9 01 02 82 01 f5
encode_tagged(Int8Array.of(1))       // d8 48 41 01
```

The [package root](../README.md#modules) has the `encode` of `encoder.js`, and all of that module
as `encoder`:

```js
import { encode, decode, encoder } from 'cbor-atoms'

decode(encode([1, 2]))                     // [1, 2]
encoder.encode_with(encoder.w_int, 1000)   // 19 03 e8
```

## How values are encoded

| value | encoded as |
|---|---|
| safe integers | integer |
| other numbers, and -0 | float: 32 bits when exact, else 64 |
| `BigInt` | integer; beyond 64 bits, `encoder.js` writes [tag 2 or 3](./tags.md#bignums), and `encoder_core.js` throws `RangeError` |
| strings | text string; lone surrogates throw `TypeError` |
| `Uint8Array`, `ArrayBuffer`, `DataView` | byte string |
| arrays | array |
| `Set` | array, in iteration order; `encoder.js` puts [tag 258](./tags.md#sets) around it |
| `Map` | map, in iteration order; see [Objects and maps](#objects-and-maps) for a tag that tells it from an object |
| plain objects | map with text keys, in iteration order |
| `undefined`, functions, symbols | undefined |
| [`Tag`](./decoding.md#tags) and [`Simple`](./decoding.md#simple-values), from a reader | the same tag or simple value again |
| instances of other classes | throw `TypeError`, see [Your own types](#your-own-types) |

Unlike `JSON.stringify`, object keys with an `undefined` value are kept, and
`toJSON` is not called. As with `JSON.stringify`, cycles throw `TypeError`.

For sorted keys, see [Map key order](./atoms.md#map-key-order).

## Objects and maps

A plain object and a `Map` are both written as a map, without a tag, at every level:

```js
import { encode } from 'cbor-atoms/encoder.js'

encode({a: {b: 1}})                    // a1 61 61 a1 61 62 01
encode(new Map([['a', 1], [2, 3]]))    // a2 61 61 01 02 03
```

`decode` gives [an object](./decoding.md#objects-and-maps) for a map with only text keys, and else a `Map`. So
**a `Map` with only text keys comes back as an object**, and so does an empty one. To say which of the two it is,
there are two tags, that `decode` knows. They are opt-in, by an entry for `encode.with`:

| entry | writes | |
|---|---|---|
| `[Map, tag_map]` | each `Map` in [tag 259](./tags.md#maps-with-keys-of-any-type) | always comes back as a `Map` |
| `[Object, tag_text_map]` | each plain object in [tag 275](./tags.md#maps-with-text-keys) | for other decoders that look for it |

```js
import { encode, tag_map } from 'cbor-atoms/encoder.js'

const encode_maps = encode.with([[Map, tag_map]])

encode_maps(new Map([['a', {}]]))   // d9 01 03 a1 61 61 a0
```

`[Map, tag_text_map]` writes each `Map` in tag 275 too, when all of yours have only text keys. It does not
check the keys, but converts them to text: 1 becomes `'1'`.

The entry for `Object` is only for plain objects, also those without a prototype. Instances of a class still
need [an entry of their own](#your-own-types).

## Tags

`cbor-atoms/tags.js` has an encoder for each of many tags, and [Tags](./tags.md) lists them, each with its
decoder. You can import those of the common tags, such as `tag_dt_epoch` for tag 1, from
`cbor-atoms/encoder.js` too.

They are [atoms](./atoms.md), which write at a cursor, so use them with `encode_with`. For any other tag, use
`w_tag(c, n)`:

```js
import { encode_with, tag_dt_epoch } from 'cbor-atoms/encoder.js'

encode_with(tag_dt_epoch, new Date(0))   // c1 00
```

`encode` writes a [`Tag`](./decoding.md#tags), as readers give for a tag that they don't convert, with its
number and `body`, and without its `error`. This is `tag_any`, in `obj_types`.

### Decoded values

A value that `decode` converted does not tell which tag it had, so `encode` writes it with the tag
that it uses for such a value, or none:

| decoded | written again |
|---|---|
| tag 0 | tag 0, in UTC, with milliseconds |
| tag 1 | tag 0 |
| 2 and 3 | the same, without leading zeros; a plain integer when it fits 64 bits |
| 32 | tag 32, with the URL normalized |
| 64 to 86 | the byte order of the host; tag 64 as a byte string, without the tag |
| 258 | the same |
| 259 | a map, without the tag |
| 275 | a map, without the tag |
| map without a tag | the same, but integer-like keys of an object, such as `'1'`, [move to the front](./decoding.md#objects-and-maps) |

A `Tag`, also one with an `error`, is written as it was read, but what is in it may have been converted, as
anywhere. When its content is directly a map from tag 259 or an object from 275, that inner tag is lost.
To write all tags as they were, leave them as they are:

```js
import { encode, decode } from 'cbor-atoms'

let u8 = Uint8Array.of(0xc1, 0)
encode(decode(u8))                      // c0 78 18 31 39 37 30 ..
encode(decode(u8, { tag: z => z }))     // c1 00
```

That is for tags. The rest may still differ: numbers and lengths are written in the shortest form, floats
in at least 32 bits, strings in one piece, and only the last of any
[duplicate keys](./decoding.md#duplicate-keys).

### The content of a tag

The content of a tag should often have no tag of its own, but an encoder of your own may add one, such as
those of [objects and maps](#objects-and-maps). `w_untagged(c, v, fn)`
writes a `Map`, plain object, array or `Uint8Array` without one. What is inside it, and any other value,
is encoded by `fn`:

```js
import { encode, encode_with, tag_text_map, w_tag, w_untagged } from 'cbor-atoms/encoder.js'

const encode_mine = encode.with([[Object, tag_text_map]])

const tag_time = (c, v) => { w_tag(c, 1001); w_untagged(c, v, encode_mine.enc) }
encode_with(tag_time, {a: {}})   // d9 03 e9 a1 61 61 d9 01 13 a0
```

`tag_any` uses it for the `body` of a `Tag`. So [encoders of your own](#your-own-types) for a `Map`,
plain object, array or `Uint8Array`, such as one that sorts the keys of a `Map`, are not used for the direct
content of a decoded tag, only for what is inside it. Nor is an entry of `0`: `[Map, 0]` does not refuse
a `Map` directly in a tag.

`w_untagged` writes an instance of a subclass of `Map`, `Array` or `Uint8Array` as its base class, even
if the subclass has an entry of its own. To use that entry, call `fn(c, v)` instead.

Use `w_untagged` only inside a tag, or as an entry for one of those four. It is not an `object` handler for `wtr_with`: there, it calls itself without
end for any other class, such as a `Set`: a `RangeError` in some engines, such as that of Node.js, but
Bun hangs. An entry such as `[Set, w_untagged]` throws `TypeError`.

## Streams

`aiter_encode_items` encodes items one after the other, from any iterable, sync or async, as chunks of bytes:

```js
import { encode } from 'cbor-atoms/encoder.js'
import { aiter_encode_items } from 'cbor-atoms/encoder_streams.js'

let chunks = await Array.fromAsync(aiter_encode_items(encode.enc, [1, 'a', [2]]))
chunks   // [Uint8Array [1, 97, 97, 129, 2]]
```

Where the runtime has `ReadableStream.from`, that makes a stream of them, such as for the body of a `Response`. Chrome 159 does
not have it.

The first argument is the encoder of an item: `encode.enc` for any value, or [atoms](./atoms.md) of your own.
[`iter_docs`](./decoding.md#streams) reads the items again.

- A chunk comes when it is full, by default at 64 kB, so items wait until then. For a source that is slow, give a cursor
  with a smaller size, `new WRopeCursor(1024)`, as the third argument; the least is 128. Or encode each item by `encode`.
- An encoder or source that throws ends it, and the items that were waiting are lost.

`encode_rope` gives the bytes of `encode` as a list of chunks. It takes less time and memory for long strings, as
nothing is copied to a larger buffer:

```js
import { encode_rope } from 'cbor-atoms/encoder_streams.js'

let chunks = encode_rope({a: 'x'.repeat(1e6)})   // [Uint8Array .., Uint8Array ..]
let blob = new Blob(chunks)
```

`encode_rope_with` does the same for atoms of your own, as `encode_with`.

Each chunk has a buffer of its own, so it can be transferred. A string of the size or longer is one chunk.

## Your own types

`encode` has a fixed set of encoders. To support other classes, make your own by
`encode.with`, which takes a list of `[class, encoder]` pairs to add:

```js
import { encode, w_tag, w_text } from 'cbor-atoms/encoder_core.js'

const encode_mine = encode.with([
  [URL, (c, o) => { w_tag(c, 32); w_text(c, o.href) }],
])

encode_mine(new URL('http://a.example/'))   // d8 20 71 68 74 74 70 ...
```

`encode` itself stays as it is, and the new encoder has a `with` too, to add more. `encode_rope.with`
does the same for a list of chunks, for [streams](#streams).

Each encoder is called as `(c, o, fn)`, and writes one item at the [cursor](./atoms.md#the-cursor) `c`; call
`fn(c, v)` to encode a nested value. Subclasses use the encoder of their nearest base class that has one,
later pairs replace earlier ones, and `0` in place of an encoder makes a class
unsupported, except [directly in a decoded tag](#the-content-of-a-tag) for `Map`,
`Array` and `Uint8Array`. To write a class as a plain object, use `w_map`:
`[Point, w_map]`; or `tag_text_map` of `encoder.js`, for one in tag 275.

Make it once and keep the result, rather than for each value. To extend the
encoder with tags, import the same names from `cbor-atoms/encoder.js`.

### Other kinds of values

`with` is for classes only. For other values, make an encoder by `wtr_with`, and override the handlers of
`by_typenames`, which are named by `typeof`: `number(c, v, fn)`, `object(c, o, fn)` and so on. This one
throws `RangeError` for a BigInt beyond 64 bits, rather than write tag 2 or 3:

```js
import { wtr_with, encode_with, by_typenames, w_bigint } from 'cbor-atoms/encoder.js'

const encode = wtr_with(encode_with, { __proto__: by_typenames, bigint: w_bigint })

encode([1n, new Date(0)])   // 82 01 c0 78 18 31 39 37 30 ...
```

Use `super`, e.g. `super.object(c, o, fn)`, for the values you don't handle. The handlers are read once, by
`wtr_with`: later changes to them have no effect.

The first argument runs the encoder: `encode_with` gives a Uint8Array, and `encode_rope_with` a list of
chunks. The classes are in `obj_types` of the second, or are given as the third. `encode.with` keeps all
of these, and adds to the classes.

### As an atom

Every encoder, including the `encode` of both modules, has an `enc`, which is the same
as an atom. Use it to compose with others:

```js
import { encode_with, encode, w_tag } from 'cbor-atoms/encoder_core.js'

encode_with(c => { w_tag(c, 41); encode.enc(c, [1, 2]) })   // d8 29 82 01 02; a homogeneous array
```

### Smaller bundles

Leave out `by_typenames` to bundle only the handlers you name. Any other type, except
`null`, throws `TypeError`:

```js
import { wtr_with, encode_with, w_int, w_text, w_array } from 'cbor-atoms/encoder_core.js'

const encode = wtr_with(encode_with, { number: w_int, string: w_text, object: w_array })

encode(['a', 1])   // 82 61 61 01
```

Classes, in `obj_types` or added by `with`, are looked up by `w_obj`, the `object` handler of `by_typenames`. Here
`w_array` takes its place, so they would have no effect. Boxed primitives, such as `new Number(1)`, are such classes too: an `object`
handler of your own gets them as they are, and `obj_types` of your own needs entries for them, or they throw `TypeError`.

 [RFC 8746]: https://www.rfc-editor.org/info/rfc8746/
