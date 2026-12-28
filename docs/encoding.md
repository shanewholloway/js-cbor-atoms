# Encoding

`encode` writes any JavaScript value, much like `JSON.stringify`. For a known data
structure, composing [atoms](./atoms.md) gives a smaller bundle.

## Two modules

`encode` comes in two modules with the same names, so switching is only a change
of import path:

- `cbor-atoms/encoder_core.js` is the smaller one. It has `tag(n)` to write any tag
  header, but no specific tags.
- `cbor-atoms/encoder.js` is a superset. It adds the `tag_*` helpers, `bigtag` and
  `bignum`, and its `encode` uses them.

| `encode` of | `encoder_core.js` | `encoder.js` |
|---|---|---|
| `Date` | throws `TypeError` | tag 0, date/time string |
| `URL` | throws `TypeError` | tag 32, URI |
| typed arrays other than `Uint8Array` | throws `TypeError` | [RFC 8746][] tags |
| `BigInt` beyond 64 bits | throws `RangeError` | tags 2 and 3 |
| anything else | same bytes | same bytes |

```js
import { encode } from 'cbor-atoms/encoder_core.js'
import { encode_tagged } from 'cbor-atoms/encoder.js' // also named encode

encode({a: [1, true]})             // a1 61 61 82 01 f5
encode_tagged(Int8Array.of(1))     // d8 48 41 01
```

The package root exposes the superset as a namespace, `encode`, next to `decode`
for `decoder.js`:

```js
import { encode, decode } from 'cbor-atoms'

decode.decode(encode.encode([1, 2]))    // [1, 2]
```

## How values are encoded

| value | encoded as |
|---|---|
| safe integers | integer |
| other numbers, and -0 | float: 32 bits when exact, else 64 |
| strings | text string; lone surrogates throw `TypeError` |
| `Uint8Array`, `ArrayBuffer`, `DataView` | byte string |
| arrays, `Set` | array |
| `Map`, plain objects | map, in iteration order |
| `undefined`, functions, symbols | undefined |
| instances of other classes | throw `TypeError`, see [Your own types](#your-own-types) |

Unlike `JSON.stringify`, object keys with an `undefined` value are kept, and
`toJSON` is not called. As with `JSON.stringify`, cycles throw `TypeError`.

For sorted keys, see [Map key order](./atoms.md#map-key-order).

## Tags

These come from `cbor-atoms/encoder.js`:

| helper | tag | content |
|---|---|---|
| `tag_dt_str(v)` | 0 | `Date` or string, as a date/time string |
| `tag_dt_epoch(v)` | 1 | `Date` or number, as seconds since 1970 |
| `bignum(v)` | 2, 3 | `BigInt` of any size; untagged when it fits 64 bits |
| `tag_cbor(u8)` | 24 | an encoded item, as a `Uint8Array` or `ArrayBuffer` |
| `tag_uri(v)` | 32 | `URL` or string |
| `tag_typed_array(v)` | 64 to 86 | typed array, in host byte order |
| `tag_self_describe(atom)` | 55799 | any item, marked as CBOR |

They return atoms, so finish with `flat_bytes`. For any other tag, use `tag(n)`, or
`bigtag(n)` when the tag number is a `BigInt`:

```js
import { flat_bytes, tag_dt_epoch } from 'cbor-atoms/encoder.js'

flat_bytes(tag_dt_epoch(new Date(0)))   // c1 00
```

## Your own types

`encode` has a fixed set of encoders. To support other classes, make your own with
`bind_encoder`: inherit from `by_typenames`, and add to `obj_types`, a list of
`[class, encoder]` pairs:

```js
import { bind_encoder, by_typenames, obj_types, tag, tstr } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({
  __proto__: by_typenames,
  obj_types: [
    ...obj_types,
    [URL, o => [tag(32), tstr(o.href)]],
  ],
})

encode(new URL('http://a.example/'))   // d8 20 71 68 74 74 70 ...
```

Each encoder is called as `(o, fn)` and returns an atom; call `fn` to encode a
nested value. Subclasses use the encoder of their nearest base class in the list,
later pairs replace earlier ones, and `0` in place of an encoder makes a class
unsupported. To write a class as a plain object, use `obj_entries`:
`[Point, obj_entries]`.

Bind once and keep the result, rather than binding for each value. To extend the
encoder with tags, import the same names from `cbor-atoms/encoder.js`.

You can also override the handlers of `by_typenames`, which are named by `typeof`:
`number(v, fn)`, `object(o, fn)` and so on. Use `super`, e.g. `super.object(o, fn)`,
for the values you don't handle.

Every encoder, including the `encode` of both modules, has an `enc`, which is the same
without the final `flat_bytes`. Use it to compose with other atoms:

```js
import { flat_bytes, encode, tag } from 'cbor-atoms/encoder_core.js'

flat_bytes(tag(100), encode.enc([1, 2]))   // d8 64 82 01 02
```

### Smaller bundles

Leave out `by_typenames` to bundle only the handlers you name. Any other type, except
`null`, throws `TypeError`:

```js
import { bind_encoder, int, tstr, array } from 'cbor-atoms/encoder_core.js'

const encode = bind_encoder({ number: int, string: tstr, object: array })

encode(['a', 1])   // 82 61 61 01
```

 [RFC 8746]: https://www.rfc-editor.org/info/rfc8746/
