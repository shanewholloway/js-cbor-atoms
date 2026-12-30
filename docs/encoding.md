# Encoding

`encode` writes any JavaScript value, much like `JSON.stringify`. For a known data
structure, composing [atoms](./atoms.md) gives a smaller bundle.

## Two modules

`encode` comes in two modules with the same names, so switching is only a change
of import path:

- `cbor-atoms/encoder_core.js` is the smaller one. It has `tag(n)` to write any tag
  header, but no specific tags.
- `cbor-atoms/encoder.js` is a superset. It adds the [`tag_*` encoders](./tags.md) and
  `bigtag`, and its `encode` uses them.

| `encode` of | `encoder_core.js` | `encoder.js` |
|---|---|---|
| `Date` | throws `TypeError` | tag 0, date/time string |
| `URL` | throws `TypeError` | tag 32, URI |
| typed arrays other than `Uint8Array` | throws `TypeError` | [RFC 8746][] tags |
| `BigInt` beyond 64 bits | throws `RangeError` | tags 2 and 3 |
| [`Tag`](./tags.md#data-of-any-shape), from `decode` | throws `TypeError` | the same tag again |
| anything else | same bytes | same bytes |

```js
import { encode } from 'cbor-atoms/encoder_core.js'
import { encode_tagged } from 'cbor-atoms/encoder.js' // also named encode

encode({a: [1, true]})             // a1 61 61 82 01 f5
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
| `Map`, plain objects | map, in iteration order |
| `undefined`, functions, symbols | undefined |
| instances of other classes | throw `TypeError`, see [Your own types](#your-own-types) |

Unlike `JSON.stringify`, object keys with an `undefined` value are kept, and
`toJSON` is not called. As with `JSON.stringify`, cycles throw `TypeError`.

For sorted keys, see [Map key order](./atoms.md#map-key-order).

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

`encode` writes a `Tag`, as `decode` gives it, with the same number and `body`. It does not need to
know the tag, nor convert it:

```js
import { encode, decode } from 'cbor-atoms'

encode(decode(Uint8Array.of(0xc1, 0)))   // c1 00
```

This is `tag_any`, in `obj_types`. The `['tag', n, value]` of `r_any_std` is an array, and is written
as one.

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
unsupported. To write a class as a plain object, use `map`: `[Point, map]`.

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
