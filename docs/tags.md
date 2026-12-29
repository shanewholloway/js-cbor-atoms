# Tags

A tag gives a CBOR item more meaning: tag 1 around a number makes it a date.
`cbor-atoms/tags.js` has the encoder and the decoder of each common tag together, and only
the ones you import end up in your bundle:

| tag | encoder | takes | decoder | gives |
|---|---|---|---|---|
| 0 | `tag_dt_str(v)` | `Date` or string | `rtag_dt_str(text)` | `Date` |
| 1 | `tag_dt_epoch(v)` | `Date` or number, in seconds | `rtag_dt_epoch(number)` | `Date` |
| 2, 3 | `tag_bignum(v)` | `BigInt`; [untagged](#bignums) when it fits 64 bits | `rtag_bignum(bytes, n)` | `BigInt` |
| 24 | `tag_cbor(u8)` | an encoded item, as a `Uint8Array` or `ArrayBuffer` | `rtag_cbor(bytes)` | the item, decoded |
| 32 | `tag_uri(v)` | `URL` or string | `rtag_uri(text)` | `URL` |
| 64 to 86 | `tag_typed_array(v)` | typed array | `rtag_typed_array(bytes, n)` | typed array |
| 55799 | `tag_self_describe(atom)` | any item, marked as CBOR | `rtag_self_describe` | the item, as it is |

Encoders return atoms, so finish with `flat_bytes`. `cbor-atoms/encoder.js` exports them too,
and its `encode` uses them. `cbor-atoms/decoder.js` exports all of this module, and its `decode`
uses the decoders.

Tags 17 and 18, for authenticated and signed messages, and 61, for tokens, have modules of their
own: see [COSE](./cose.md).

For any other tag, write the header with `tag(n)`, or `bigtag(n)` when the tag number is a
`BigInt`, followed by the content.

## Data of a known shape

`r_tag(c, n)` and `rtag_x(content, n)` do different things. `r_tag` is a
[reading atom](./reading_atoms.md): it reads the header of a tag from the cursor, and
moves past it. The `rtag_*` decoders don't use the cursor: they convert content that you
have already read. So use one after the other:

```js
import { flat_bytes } from 'cbor-atoms/encoder_core.js'
import { cbor_cursor, r_tag, r_text } from 'cbor-atoms/decoder_core.js'
import { tag_uri, rtag_uri } from 'cbor-atoms/tags.js'

let c = cbor_cursor(flat_bytes(tag_uri('http://a.example/')))
r_tag(c, 32)          // 32; any other tag throws
rtag_uri(r_text(c))   // URL http://a.example/
```

Every decoder can be given the tag number as `n`, but only `rtag_bignum` and
`rtag_typed_array` need it, as they are for several tags:

```js
import { flat_bytes } from 'cbor-atoms/encoder_core.js'
import { cbor_cursor, r_tag, r_bytes } from 'cbor-atoms/decoder_core.js'
import { tag_typed_array, rtag_typed_array } from 'cbor-atoms/tags.js'

let c = cbor_cursor(flat_bytes(tag_typed_array(Float32Array.of(1.5))))
let n = r_tag(c)                  // 85, or 81 on a big-endian host
rtag_typed_array(r_bytes(c), n)   // Float32Array [1.5]
```

## Data of any shape

`decode` and the `r_any` readers of `cbor-atoms/decoder.js` give every tag as `['tag', n, content]`.
Those in the table above, but [24](#embedded-cbor) and 55799, also have a `decode_tag()` that converts
them:

```js
import { encode } from 'cbor-atoms/encoder.js'
import { decode } from 'cbor-atoms/decoder.js'

let [date, big] = decode(encode([new Date(0), 2n ** 70n]))
date.decode_tag()   // 1970-01-01T00:00:00.000Z
big.decode_tag()    // 1180591620717411303424n
```

It converts each time you call it, and is there only for a tag that has a decoder: use
`z.decode_tag?.()` for one that may not.

To choose the tags, make a [reader](./reading_atoms.md#parts-of-any-shape) whose `tag` function is
from `by_tag`. It takes any number of tables, each an array of pairs of a tag number and a decoder;
the last wins for a tag that is in several. `lut_basic` is for dates, bignums and URLs, and
`lut_typed_array` for typed arrays; `as_tag_common` is `by_tag` of both, as `r_any` has:

```js
import { cbor_cursor, r_any_std } from 'cbor-atoms/decoder_core.js'
import { by_tag, lut_basic } from 'cbor-atoms/tags.js'

const r_mine = r_any_std.with({
  tag: by_tag(lut_basic, [[100, days => new Date(days * 864e5)]]),
})
r_mine(cbor_cursor(Uint8Array.of(0xd8, 100, 1))).decode_tag()   // 1970-01-02T00:00:00.000Z
```

A decoder is called with the content and the tag number. Tags inside the content are not
converted, but have a `decode_tag()` of their own. Use a `BigInt` for tag numbers above 2^53 - 1.

### Converting at once

To have the values in place of the tags, call `decode_tag()` while reading. Tags are then converted
from the inside out:

```js
import { decode_with, r_any, as_tag_common } from 'cbor-atoms/decoder.js'
import { encode } from 'cbor-atoms/encoder.js'

const r_values = r_any.with({ tag: z => as_tag_common(z).decode_tag?.() ?? z })

decode_with(r_values, encode([new Date(0)]))   // [1970-01-01T00:00:00.000Z]
```

But then one tag with bad content throws, and you get nothing of the document.

## Bad content

The decoders, and so `decode_tag()`, throw for content they cannot convert:

| error | when |
|---|---|
| `TypeError` | content that should be bytes or a number is not, or is not a URL |
| `RangeError` | the value is not valid; or the decoder is not for that tag number |

`rtag_cbor` also throws `SyntaxError`, as `decode` does.

The chunks that `r_any_basic` gives for a [string in chunks](./reading_atoms.md#strings-in-chunks)
are an array, and so the wrong type. Make your reader from `r_any_std`, which joins them.

## Dates

`rtag_dt_str` accepts only the date/time strings of [RFC 3339][], with an uppercase `T` and `Z`
as [RFC 8949][] requires, not everything that `new Date` does. A day that does not exist, such
as February 30, throws `RangeError`.

A `Date` holds less than these tags can:

- It has milliseconds. `rtag_dt_str` drops further digits, and `rtag_dt_epoch` rounds to the
  nearest millisecond.
- It has no time zone. The offset in a string is applied, then lost.
- It has no leap seconds. `rtag_dt_str` throws `RangeError` for a string with second 60, such as
  `2016-12-31T23:59:60Z`, though it is valid. The seconds of tag 1 don't count leap seconds, so
  there is nothing to convert.

If any of this matters, use the string or number itself.

## Bignums

`tag_bignum` writes a tag only when it has to. A value that fits a 64-bit argument, from -2^64
to 2^64 - 1, is written as a plain integer, as RFC 8949 prefers:

```js
import { flat_bytes } from 'cbor-atoms/encoder_core.js'
import { tag_bignum } from 'cbor-atoms/tags.js'

flat_bytes(tag_bignum(5n))         // 05
flat_bytes(tag_bignum(2n ** 64n))  // c2 49 01 00 00 00 00 00 00 00 00
```

So when you read a field that may hold either, don't expect a tag: `v.decode_tag?.() ?? v` gives a
number, or a `BigInt` above 2^53 - 1 and for any tagged value.

`rtag_bignum` accepts leading zeros and empty bytes, which is 0.

## Embedded CBOR

`rtag_cbor` decodes the bytes in a tag 24, which must be exactly one item, to the values that
`r_any_std` builds.

It is not in `lut_basic`, because formats such as COSE need the exact original bytes, for
example to verify a signature over them. Add it where yours does not:
`by_tag(lut_basic, [[24, rtag_cbor]])`.

Tags inside the embedded item have no `decode_tag()`. To have it there too, decode the bytes with the
same reader:

```js
import { encode, flat_bytes, tag_cbor } from 'cbor-atoms/encoder.js'
import { decode_with, r_any, by_tag, lut_basic } from 'cbor-atoms/decoder.js'

const r_mine = r_any.with({
  tag: by_tag(lut_basic, [[24, u8 => decode_with(r_mine, u8)]]),
})
let z = decode_with(r_mine, flat_bytes(tag_cbor(encode(new Date(0)))))
z.decode_tag().decode_tag()   // 1970-01-01T00:00:00.000Z
```

The positions in a `SyntaxError` from `rtag_cbor` are in the embedded bytes, so give
[`cbor_explain`](./reading_atoms.md#errors-and-limits) those, not the whole input.

## URLs

`rtag_uri` uses `new URL`, which normalizes: `http://a.example` becomes `http://a.example/`. If you
need the exact text, for example to compare it, use that instead. A relative reference throws
`TypeError`.

## Typed arrays

These are the tags of [RFC 8746][]. `tag_typed_array` writes the bytes in the order of the host,
without copying them. `rtag_typed_array` reads either order, and always copies, so the result
does not share memory with the input, and it does not matter where in the input the bytes start.
Tag 68 gives a `Uint8ClampedArray`.

It throws `RangeError` when the length is not a multiple of the element size, and for tags that
have no JavaScript type: 76, which is reserved, and 83 and 87, for 128-bit floats.
`lut_typed_array` leaves those three out, so they have no `decode_tag()`.

 [RFC 3339]: https://www.rfc-editor.org/info/rfc3339/
 [RFC 8746]: https://www.rfc-editor.org/info/rfc8746/
 [RFC 8949]: https://www.rfc-editor.org/info/rfc8949/
