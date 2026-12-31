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
| plain objects | map | [tag 275](#plain-objects) around a map |
| `Set` | array | [tag 258](./tags.md#sets) around an array |
| `Date` | throws `TypeError` | tag 0, date/time string |
| `URL` | throws `TypeError` | tag 32, URI |
| typed arrays other than `Uint8Array` | throws `TypeError` | [RFC 8746][] tags |
| anything else | same bytes | same bytes |

```js
import { encode } from 'cbor-atoms/encoder_core.js'
import { encode as encode_tagged } from 'cbor-atoms/encoder.js'

encode({a: [1, true]})             // a1 61 61 82 01 f5
encode_tagged({a: [1, true]})      // d9 01 13 a1 61 61 82 01 f5
encode_tagged(Int8Array.of(1))     // d8 48 41 01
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
| `BigInt` | integer; beyond 64 bits throws `RangeError`, unless you [add tags 2 and 3](./tags.md#bignums) |
| strings | text string; lone surrogates throw `TypeError` |
| `Uint8Array`, `ArrayBuffer`, `DataView` | byte string |
| arrays | array |
| `Set` | array, in iteration order; `encoder.js` puts [tag 258](./tags.md#sets) around it |
| `Map` | map, in iteration order; see [Maps](./tags.md#maps-with-keys-of-any-type) for a tag that tells it from an object |
| plain objects | map, in iteration order; `encoder.js` puts [tag 275](#plain-objects) around it |
| `undefined`, functions, symbols | undefined |
| [`Tag`](./decoding.md#tags) and [`Simple`](./decoding.md#simple-values), from a reader | the same tag or simple value again |
| instances of other classes | throw `TypeError`, see [Your own types](#your-own-types) |

Unlike `JSON.stringify`, object keys with an `undefined` value are kept, and
`toJSON` is not called. As with `JSON.stringify`, cycles throw `TypeError`.

For sorted keys, see [Map key order](./atoms.md#map-key-order).

## Plain objects

`encode` of `encoder.js` writes a plain object in [tag 275](./tags.md#maps-with-text-keys), at every
level. It says that all keys of the map are text, so that a decoder knows from the start that it can
be an object:

```js
import { encode } from 'cbor-atoms/encoder.js'

encode({a: {b: 1}})             // d9 01 13 a1 61 61 d9 01 13 a1 61 62 01
encode(new Map([['a', 1]]))     // a1 61 61 01
```

A `Map` is written without a tag. As plain objects have theirs, `decode` knows that a map without one is a
`Map`. For other decoders, which may take it for an object, `tag_map` writes a `Map` in
[tag 259](./tags.md#maps-with-keys-of-any-type).

The keys of a `Map` may be anything, so it does not get tag 275 either. When all of yours have only text
keys, `tag_text_map` can write them in that tag too. It does not check the keys, but converts them to
text: 1 becomes `'1'`.

```js
import { bind_encoder, encode_with, by_typenames, obj_types, tag_text_map } from 'cbor-atoms/encoder.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_text_map]] }, encode_with)

encode(new Map([[1, true]]))   // d9 01 13 a1 61 31 f5
```

Where the other side does not expect the tag, use `encode` of `encoder_core.js`, which writes a plain
object as a map without it. To have the other tags of `encoder.js` but not this one, choose another
encoder for plain objects, with an entry for `Object`:

```js
import { bind_encoder, encode_with, by_typenames, obj_types, w_untagged } from 'cbor-atoms/encoder.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Object, w_untagged]] }, encode_with)

encode({a: {b: 1}})   // a1 61 61 a1 61 62 01
```

The entry is only for plain objects, also those without a prototype. Instances of a class still need
[an entry of their own](#your-own-types).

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
| 32 | tag 32, with the URL normalized |
| 64 to 86 | the byte order of the host; tag 64 as a byte string, without the tag |
| 258 | the same |
| 259 | a map, without the tag |
| 275 | the same |

A `Tag`, also one with an `error`, is written as it was read, but what is in it may have been converted, as
anywhere. When its content is directly a map from tag 259 or an object from 275, that inner tag is lost: an
object in tag 275 in tag 55799 is written as a map in 55799, and then comes back as a `Map`.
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

The content of a tag should often have no tag of its own, but `encode.enc` of `encoder.js`
gives a plain object tag 275, and an encoder of your own may add tags to others. `w_untagged(c, v, fn)`
writes a `Map`, plain object, array or `Uint8Array` without one. What is inside it, and any other value,
is encoded by `fn`:

```js
import { encode_with, encode, w_tag, w_untagged } from 'cbor-atoms/encoder.js'

const tag_time = (c, v) => { w_tag(c, 1001); w_untagged(c, v, encode.enc) }
encode_with(tag_time, {a: {}})   // d9 03 e9 a1 61 61 d9 01 13 a0
```

`tag_any` uses it for the `body` of a `Tag`. So [encoders of your own](#your-own-types) for a `Map`,
plain object, array or `Uint8Array`, such as one that sorts the keys of a `Map`, are not used for the direct
content of a decoded tag, only for what is inside it. Nor is an entry of `0`: `[Map, 0]` does not refuse
a `Map` directly in a tag.

`w_untagged` writes an instance of a subclass of `Map`, `Array` or `Uint8Array` as its base class, even
if the subclass has an entry of its own. To use that entry, call `fn(c, v)` instead.

Use `w_untagged` only inside a tag, or in `obj_types` for one of those four, such as
`[Object, w_untagged]`. It is not an `object` handler for `bind_encoder`: there, it calls itself without
end for any other class, such as a `Set`: a `RangeError` in some engines, such as that of Node.js, but
Bun hangs. An entry such as `[Set, w_untagged]` throws `TypeError`.

## Streams

`aiter_encode_items` encodes items one after the other, from any iterable, sync or async, as chunks of bytes:

```js
import { encode } from 'cbor-atoms/encoder.js'
import { aiter_encode_items } from 'cbor-atoms/encoder_streams.js'

let body = ReadableStream.from(aiter_encode_items(encode.enc, [1, 'a', [2]]))   // 01 61 61 81 02
```

The first argument is the encoder of an item: `encode.enc` for any value, or [atoms](./atoms.md) of your own.
[`iter_docs`](./decoding.md#streams) reads the items again.

- A chunk comes when it is full, by default at 64 kB, so items wait until then. For a source that is slow, give a cursor
  with a smaller size, `new WRopeCursor(1024)`, as the third argument; the least is 128. Or encode each item by `encode`.
- An encoder or source that throws ends it, and the items that were waiting are lost.

`encode_rope` gives the bytes of `encode` as a list of chunks. It takes less time and memory for long strings, as
nothing is copied to a larger buffer:

```js
import { encode_rope } from 'cbor-atoms/encoder_streams.js'

let chunks = encode_rope({a: 'x'.repeat(1e6)})   // [Uint8Array, ...]
let blob = new Blob(chunks)
```

`encode_rope_with` does the same for atoms of your own, as `encode_with`.

Each chunk has a buffer of its own, so it can be transferred. A string of the size or longer is one chunk.

## Your own types

`encode` has a fixed set of encoders. To support other classes, make your own with
`bind_encoder`: inherit from `by_typenames`, and add to `obj_types`, a list of
`[class, encoder]` pairs:

```js
import { bind_encoder, encode_with, by_typenames, obj_types, w_tag, w_text } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({
  __proto__: by_typenames,
  obj_types: [
    ...obj_types,
    [URL, (c, o) => { w_tag(c, 32); w_text(c, o.href) }],
  ],
}, encode_with)

encode(new URL('http://a.example/'))   // d8 20 71 68 74 74 70 ...
```

The second argument runs the encoder: `encode_with` gives a Uint8Array, and `encode_rope_with`, for
[streams](#streams), a list of chunks.

Each encoder is called as `(c, o, fn)`, and writes one item at the [cursor](./atoms.md#the-cursor) `c`; call
`fn(c, v)` to encode a nested value. Subclasses use the encoder of their nearest base class in the list,
later pairs replace earlier ones, and `0` in place of an encoder makes a class
unsupported, except [directly in a decoded tag](#the-content-of-a-tag) for `Map`,
`Array` and `Uint8Array`. To write a class as a plain object, use `w_map`:
`[Point, w_map]`; or `tag_text_map` of `encoder.js`, for one in tag 275.

Bind once and keep the result, rather than binding for each value. To extend the
encoder with tags, import the same names from `cbor-atoms/encoder.js`.

You can also override the handlers of `by_typenames`, which are named by `typeof`:
`number(c, v, fn)`, `object(c, o, fn)` and so on. Use `super`, e.g. `super.object(c, o, fn)`,
for the values you don't handle.

Every encoder, including the `encode` of both modules, has an `enc`, which is the same
as an atom. Use it to compose with others:

```js
import { encode_with, encode, w_tag } from 'cbor-atoms/encoder_core.js'

encode_with(c => { w_tag(c, 41); encode.enc(c, [1, 2]) })   // d8 29 82 01 02, a homogeneous array
```

### Smaller bundles

Leave out `by_typenames` to bundle only the handlers you name. Any other type, except
`null`, throws `TypeError`:

```js
import { bind_encoder, encode_with, w_int, w_text, w_array } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({ number: w_int, string: w_text, object: w_array }, encode_with)

encode(['a', 1])   // 82 61 61 01
```

 [RFC 8746]: https://www.rfc-editor.org/info/rfc8746/
