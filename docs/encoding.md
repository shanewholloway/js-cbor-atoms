# Encoding

`encode` writes any JavaScript value, much like `JSON.stringify`. For a known data
structure, composing [atoms](./atoms.md) gives a smaller bundle.

## Two modules

`encode` comes in two modules with the same names, so switching is only a change
of import path:

- `cbor-atoms/encoder_core.js` is the smaller one. It has `tag(n)` to write any tag
  header, but only one specific tag: [275](#plain-objects), for plain objects.
- `cbor-atoms/encoder.js` is a superset. It adds the other [`tag_*` encoders](./tags.md) and
  `bigtag`, and its `encode` uses them.

| `encode` of | `encoder_core.js` | `encoder.js` |
|---|---|---|
| `Date` | throws `TypeError` | tag 0, date/time string |
| `URL` | throws `TypeError` | tag 32, URI |
| typed arrays other than `Uint8Array` | throws `TypeError` | [RFC 8746][] tags |
| `BigInt` beyond 64 bits | throws `RangeError` | tags 2 and 3 |
| [`Tag`](./decoding.md#tags), from `decode` | throws `TypeError` | the same tag again |
| anything else | same bytes | same bytes |

```js
import { encode } from 'cbor-atoms/encoder_core.js'
import { encode_tagged } from 'cbor-atoms/encoder.js' // also named encode

encode({a: [1, true]})             // d9 01 13 a1 61 61 82 01 f5
encode_tagged(Int8Array.of(1))     // d8 48 41 01
```

The [package root](../README.md#modules) has the `encode` of `encoder.js`, and all of that module
as `encoder`:

```js
import { encode, decode, encoder } from 'cbor-atoms'

decode(encode([1, 2]))                  // [1, 2]
encoder.flat_bytes(encoder.int(1000))   // 19 03 e8
```

## How values are encoded

| value | encoded as |
|---|---|
| safe integers | integer |
| other numbers, and -0 | float: 32 bits when exact, else 64 |
| strings | text string; lone surrogates throw `TypeError` |
| `Uint8Array`, `ArrayBuffer`, `DataView` | byte string |
| arrays, `Set` | array; see [Sets](./tags.md#sets) for a tag that tells them apart |
| `Map` | map, in iteration order; see [Maps](./tags.md#maps-with-keys-of-any-type) for a tag that tells it from an object |
| plain objects | [tag 275](#plain-objects) around a map, in iteration order |
| `undefined`, functions, symbols | undefined |
| instances of other classes | throw `TypeError`, see [Your own types](#your-own-types) |

Unlike `JSON.stringify`, object keys with an `undefined` value are kept, and
`toJSON` is not called. As with `JSON.stringify`, cycles throw `TypeError`.

For sorted keys, see [Map key order](./atoms.md#map-key-order).

## Plain objects

`encode` of both modules writes a plain object in [tag 275](./tags.md#maps-with-text-keys), at every
level. It says that all keys of the map are text, so that a decoder knows from the start that it can
be an object:

```js
import { encode } from 'cbor-atoms/encoder_core.js'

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
import { bind_encoder, by_typenames, obj_types, tag_text_map } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_text_map]] })

encode(new Map([[1, true]]))   // d9 01 13 a1 61 31 f5
```

Where the other side does not expect the tag, choose another encoder for plain objects, with an entry
for `Object`. This one writes them as a map without the tag, at every level:

```js
import { bind_encoder, by_typenames, obj_types, untagged } from 'cbor-atoms/encoder.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Object, untagged]] })

encode({a: {b: 1}})   // a1 61 61 a1 61 62 01
```

The entry is only for plain objects, also those without a prototype. Instances of a class still need
[an entry of their own](#your-own-types).

## Tags

`cbor-atoms/encoder.js` has an encoder for each common tag, such as `tag_dt_epoch` for tag 1.
[Tags](./tags.md) lists them, each with its decoder. You can import them from
`cbor-atoms/tags.js` too, where they are defined.

They return atoms, so finish with `flat_bytes`. For any other tag, use `tag(n)`, or
`bigtag(n)` when the tag number may be a `BigInt`:

```js
import { flat_bytes, tag_dt_epoch } from 'cbor-atoms/encoder.js'

flat_bytes(tag_dt_epoch(new Date(0)))   // c1 00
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
| 2 and 3 | the same, but an integer when it fits 64 bits |
| 32 | tag 32, with the URL normalized |
| 64 to 86 | the byte order of the host; tag 64 as a byte string, without the tag |
| 258 | an array, without the tag |
| 259 | a map, without the tag |
| 275 | the same |

A `Tag` with an `error` is written as it was read, but what is in it may have been converted, as anywhere.
To write all tags as they were, leave them as they are:

```js
import { encode, decode } from 'cbor-atoms'

let u8 = Uint8Array.of(0xc1, 0)
encode(decode(u8))                      // c0 78 18 31 39 37 30 ..
encode(decode(u8, { tag: z => z }))     // c1 00
```

That is for tags. The rest may still differ: numbers and lengths are written in the shortest form, floats
in at least 32 bits, strings in one piece, only the last of any
[duplicate keys](./decoding.md#duplicate-keys), and an unassigned simple value as the array
`['simple', n]` that it is read as.

### The content of a tag

The content of a tag should often have no tag of its own, but `encode.enc` gives a plain object tag
275, and an encoder of your own may add tags to others. `untagged(v, fn)` writes a `Map`, plain
object, array or `Uint8Array` without one. What is inside it, and any other value, is encoded by
`fn`:

```js
import { flat_bytes, encode, tag, untagged } from 'cbor-atoms/encoder.js'

flat_bytes(tag(1001), untagged({a: {}}, encode.enc))   // d9 03 e9 a1 61 61 d9 01 13 a0
```

`tag_any` uses it for the `body` of a `Tag`, but for a plain object, which was in tag 275 when it was
read, and so is written by `fn`, except in tag 275 itself. So [encoders of your own](#your-own-types) for a
`Map`, array or `Uint8Array`, such as one that sorts the keys of a `Map`, are not used for the direct
content of a decoded tag, only for what is inside it. Nor is an entry of `0`: `[Map, 0]` does not refuse
a `Map` directly in a tag.

`untagged` writes an instance of a subclass of `Map`, `Array` or `Uint8Array` as its base class, even
if the subclass has an entry of its own. To use that entry, call `fn(v)` instead.

Use `untagged` only inside a tag, or in `obj_types` for one of those four, such as
`[Object, untagged]`. It is not an `object` handler for `bind_encoder`: there, it calls itself without
end for any other class, such as a `Set`: a `RangeError` in some engines, such as that of Node.js, but
Bun hangs. An entry such as `[Set, untagged]` throws `TypeError`.

## Your own types

`encode` has a fixed set of encoders. To support other classes, make your own with
`bind_encoder`: inherit from `by_typenames`, and add to `obj_types`, a list of
`[class, encoder]` pairs:

```js
import { bind_encoder, by_typenames, obj_types, tag, text } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({
  __proto__: by_typenames,
  obj_types: [
    ...obj_types,
    [URL, o => [tag(32), text(o.href)]],
  ],
})

encode(new URL('http://a.example/'))   // d8 20 71 68 74 74 70 ...
```

Each encoder is called as `(o, fn)` and returns an atom; call `fn` to encode a
nested value. Subclasses use the encoder of their nearest base class in the list,
later pairs replace earlier ones, and `0` in place of an encoder makes a class
unsupported, except [directly in a decoded tag](#the-content-of-a-tag) for `Map`,
`Array` and `Uint8Array`. To write a class as a plain object, use `tag_text_map`:
`[Point, tag_text_map]`; or `map`, for a map without the tag.

Bind once and keep the result, rather than binding for each value. To extend the
encoder with tags, import the same names from `cbor-atoms/encoder.js`.

You can also override the handlers of `by_typenames`, which are named by `typeof`:
`number(v, fn)`, `object(o, fn)` and so on. Use `super`, e.g. `super.object(o, fn)`,
for the values you don't handle.

Every encoder, including the `encode` of both modules, has an `enc`, which is the same
without the final `flat_bytes`. Use it to compose with other atoms:

```js
import { flat_bytes, encode, tag } from 'cbor-atoms/encoder_core.js'

flat_bytes(tag(41), encode.enc([1, 2]))   // d8 29 82 01 02, a homogeneous array
```

### Smaller bundles

Leave out `by_typenames` to bundle only the handlers you name. Any other type, except
`null`, throws `TypeError`:

```js
import { bind_encoder, int, text, array } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({ number: int, string: text, object: array })

encode(['a', 1])   // 82 61 61 01
```

 [RFC 8746]: https://www.rfc-editor.org/info/rfc8746/
