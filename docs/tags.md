# Tags

A tag gives a CBOR item more meaning: tag 1 around a number makes it a date.
`cbor-atoms/tags.js` has the encoder and the decoder of each common tag together, and only
the ones you import end up in your bundle:

| tag | encoder | takes | decoder | gives |
|---|---|---|---|---|
| 0 | `tag_dt_str(c, v)` | `Date` or string | `rtag_dt_str(text)` | `Date` |
| 1 | `tag_dt_epoch(c, v)` | `Date` or number, in seconds | `rtag_dt_epoch(number)` | `Date` |
| 2, 3 | `tag_bignum(c, v)` | `BigInt`; [untagged](#bignums) when it fits 64 bits | `rtag_bignum(bytes, n)` | `BigInt` |
| 21 | `tag_base64url(c, v)` | [bytes](#base64-and-base16), as a `Uint8Array`, `ArrayBuffer` or `DataView` | `rtag_base64url(bytes)` | base64url text, without padding |
| 22 | `tag_base64(c, v)` | the same | `rtag_base64(bytes)` | base64 text, with padding |
| 23 | `tag_base16(c, v)` | the same | `rtag_base16(bytes)` | hex, in uppercase |
| 24 | `tag_cbor(c, u8)` | an encoded item, as a `Uint8Array` or `ArrayBuffer` | `rtag_cbor(bytes)` | the item, decoded |
| 32 | `tag_uri(c, v)` | `URL` or string | `rtag_uri(text)` | `URL` |
| 33 | `tag_base64url_text(c, text)` | text that is base64url already | `rtag_base64url_text(text)` | `Uint8Array` |
| 34 | `tag_base64_text(c, text)` | text that is base64 already | `rtag_base64_text(text)` | `Uint8Array` |
| 37 | `tag_uuid(c, text)` | UUID, as text | `rtag_uuid(bytes)` | the text, in lowercase |
| 63 | `tag_cbor_seq(c, u8)` | any number of encoded items, as a `Uint8Array` or `ArrayBuffer` | `rtag_cbor_seq(bytes)` | array of the items, decoded |
| 64 to 86 | `tag_typed_array(c, v)` | typed array | `rtag_typed_array(bytes, n)` | typed array |
| 100 | `tag_date_epoch(c, v)` | `Temporal.PlainDate` | `rtag_date_epoch(number)` | `Temporal.PlainDate` |
| 258 | `tag_set(c, v, fn)` | `Set`, and an encoder for its items | `rtag_set(array)` | `Set` |
| 259 | `tag_map(c, v, kfn, vfn)` | `Map`, pairs or object, and encoders for the keys and the values | `rtag_map(map)` | the same `Map` |
| 275 | `tag_text_map(c, v, fn)` | object, `Map` or pairs, and an encoder for the values | `rtag_text_map(map)` | object |
| 1004 | `tag_date_str(c, v)` | `Temporal.PlainDate` or string | `rtag_date_str(text)` | `Temporal.PlainDate` |
| 55799 | `tag_self_describe(c, v, fn)` | any value, and an encoder for it: marked as CBOR | `rtag_self_describe` | the item, as it is |

Encoders are [atoms](./atoms.md), which write at a cursor, so use them with `encode_with`:
`encode_with(tag_uri, url)`. The common tags are those that `decode` converts: 0 to 3, 32, 64 to 86, 258,
259 and 275. `cbor-atoms/encoder.js` exports the encoders of those too, and
`cbor-atoms/decoder.js` the decoders, with `by_tag`, `lut_basic` and `lut_typed_array`. Import all others
from `cbor-atoms/tags.js`.

Tags 17 and 18, for authenticated and signed messages, and 61, for tokens, have modules of their
own: see [COSE](./cose.md).

For any other tag, write the header with `w_tag(c, n)`, followed by the content. `n` is a whole number, and any
other throws `RangeError`. Above 2^53 - 1, use a `BigInt` and `w_bighead(c, 6, n)`.
[`generic_object.js`](../examples/generic_object.js) does so for tag 27, which holds an object of a class of your own, by name: it writes them with an encoder, and
reads them with a decoder that builds only the types on its list.

When the content may be a `Map` or an object, an encoder may give it a tag of its own, [259](#maps-with-keys-of-any-type)
or [275](#maps-with-text-keys). `w_untagged` writes the content without one, and what is inside it by `fn`:

```js
import { w_tag, w_untagged } from 'cbor-atoms/encoder.js'

const tag_time = (c, v, fn) => { w_tag(c, 1001); w_untagged(c, v, fn) }   // for a Map or an object
```

See [The content of a tag](./encoding.md#the-content-of-a-tag).

## Data of a known shape

`r_tag(c, n)` and `rtag_x(content, n)` do different things. `r_tag` is a
[reading atom](./reading_atoms.md): it reads the header of a tag from the cursor, and
moves past it. The `rtag_*` decoders don't use the cursor: they convert content that you
have already read. So use one after the other:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { cbor_cursor, r_tag, r_text } from 'cbor-atoms/decoder_core.js'
import { tag_uri, rtag_uri } from 'cbor-atoms/tags.js'

let c = cbor_cursor(encode_with(tag_uri, 'http://a.example/'))
r_tag(c, 32)          // 32; any other tag throws
rtag_uri(r_text(c))   // URL http://a.example/
```

`rtag_map` and `rtag_text_map` take a `Map`. Read it by `r_any_std` or `r_map`: after `r_tag`, `r_any` can't know
that the map is in a tag, and gives [an object](./decoding.md#objects-and-maps) when all of its keys are text.

Every decoder can be given the tag number as `n`, but only `rtag_bignum` and
`rtag_typed_array` need it, as they are for several tags:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { cbor_cursor, r_tag, r_bytes } from 'cbor-atoms/decoder_core.js'
import { tag_typed_array, rtag_typed_array } from 'cbor-atoms/tags.js'

let c = cbor_cursor(encode_with(tag_typed_array, Float32Array.of(1.5)))
let n = r_tag(c)                  // 85, or 81 on a big-endian host
rtag_typed_array(r_bytes(c), n)   // Float32Array [1.5]
```

## Data of any shape

`decode` and `r_any` of `cbor-atoms/decoder.js` convert the tags in the table above, but not
[21, 22, 23, 33 and 34](#base64-and-base16), [24 and 63](#embedded-cbor), [37](#uuids),
[100 and 1004](#dates-without-a-time), and 55799:

```js
import { encode } from 'cbor-atoms/encoder.js'
import { decode } from 'cbor-atoms/decoder.js'

decode(encode([new Date(0), new Set([1])]))   // [1970-01-01T00:00:00.000Z, Set {1}]
```

Any other tag stays a `Tag`, with its number as `tag`, and its content as `body`. So does a tag
[directly around another](#nested-tags). To tell one from other
values, import the class: `v instanceof Tag`. `r_any_std` gives every tag so.

`encode`, also that of `encoder_core.js`, writes a `Tag` again, by `tag_any`, from its `tag` and `body`. To make one, use
`new Tag(n, body)`. But values that were converted don't tell which tag they had: see
[Decoded values](./encoding.md#decoded-values).

To choose the tags, make a [reader](./reading_atoms.md#parts-of-any-shape) whose `tag` function is
from `by_tag`. It takes any number of tables, each an array of pairs of a tag number and a decoder;
the last wins for a tag that is in several. `lut_basic` is for dates with a time,
bignums, URLs, sets, maps and maps with text keys, and `lut_typed_array` for typed arrays; `by_tag_common` is
`by_tag` of both, as `r_any` has. `lut_date` is for dates without a time, and `lut_byte_encodings` for
base64url, base64 and base16:

```js
import { cbor_cursor, r_any_std } from 'cbor-atoms/decoder_core.js'
import { by_tag, lut_basic, lut_date, rtag_cbor } from 'cbor-atoms/tags.js'

const r_mine = r_any_std.with({
  tag: by_tag(lut_basic, lut_date, [[24, rtag_cbor]]),
})
r_mine(cbor_cursor(Uint8Array.of(0xd8, 100, 1)))   // Temporal.PlainDate 1970-01-02
```

A decoder is called with the content and the tag number. Tags are converted from the inside out, so
those in an array or map in the content are already. Use a `BigInt` for tag numbers above 2^53 - 1.

### Nested tags

Of tags directly around each other, only the innermost is converted. Those around it stay a `Tag`,
without an `error`, even if they have a decoder. Where you expect such tags, convert them by hand:
`v.tag_decode()` calls the decoder that the reader has for the tag, with the `body`.

```js
import { decode, Tag } from 'cbor-atoms/decoder.js'

let v = decode(Uint8Array.of(0xd9, 1, 3, 0xd9, 1, 3, 0xa0))   // Tag {tag: 259, body: Map {}}
if (v instanceof Tag && 259 === v.tag) v = v.tag_decode()     // Map {}
```

It converts only that one tag, each time that you call it, and changes nothing in `v`. When the `body` is
a `Tag` too, convert that first. For a tag without a decoder, it gives the `Tag` itself. Use the `body` of
those, as for tag 55799, which only marks its content as CBOR:

```js
import { encode, encode_with } from 'cbor-atoms/encoder.js'
import { decode, Tag } from 'cbor-atoms/decoder.js'
import { tag_self_describe } from 'cbor-atoms/tags.js'

let u8 = encode_with(c => tag_self_describe(c, {a: 1}, encode.enc))
let v = decode(u8)                                     // Tag {tag: 55799, body: Map {'a' => 1}}
if (v instanceof Tag && 55799 === v.tag) v = v.body    // Map {'a' => 1}
```

A map that is directly the content of a tag is always a `Map`, for the decoder of that tag. Those inside it are as
`decode` gives any other. `v.body.as_obj()` gives [an object](./decoding.md#objects-and-maps).

Don't convert all levels of input that you don't trust in a loop. With `lut_byte_encodings`, tags 21 to
23 directly inside 33 or 34 can make the data larger at each level, so that some 150 bytes grow to
many megabytes. Convert only the tags that you expect.

## Bad content

The decoders throw for content they cannot convert:

| error | when |
|---|---|
| `TypeError` | content of the wrong type, such as text where bytes should be; also text that is not a URL, and a key that is repeated, or is `__proto__`, in tag 275 |
| `RangeError` | the value is not valid; or the decoder is not for that tag number |
| `SyntaxError` | text that is not base64, for tags 33 and 34; malformed embedded CBOR, for 24 and 63 |

`by_tag`, and so `decode`, catches it. The tag then stays a `Tag`, with what was thrown as its `error`, and
you get the rest of the document. To decide otherwise, give the reader a `tag_error`: it is called with
the error and the `Tag`, and what it returns, anything but a function, is used in place of the tag. If it
throws, reading stops:

```js
import { decode, r_any } from 'cbor-atoms/decoder.js'

const r_strict = r_any.with({ tag_error(err) { throw err } })

decode(u8, { tag_error: (err, tag) => { console.warn(tag.tag, err); return tag } })   // logs
```

A tag without a decoder is not an error, nor is one directly around another tag.

`v.tag_decode()` throws for bad content again. A copy of a `Tag` by `structuredClone`, or
`postMessage`, is a plain object with its `tag`, `body` and `error`: it is no `Tag` any more, and
`encode` writes it as an object.

`rtag_cbor` and `rtag_cbor_seq` also throw `SyntaxError`, as `decode` does. So do
[`rtag_base64url_text` and `rtag_base64_text`](#base64-and-base16), for text that they cannot read.

A reader that [keeps chunks](./reading_atoms.md#strings-in-chunks) gives an array for a string in chunks,
and so the wrong type, except for [tag 258](#sets), which takes any array.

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

## Dates without a time

A birthday is a date without a time, and so without a time zone. [RFC 8943][] has two tags for it,
which are alike but for the form, as tags 0 and 1 are: 100 is compact, a number of days since
1970-01-01, and 1004 readable, a string:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { tag_date_epoch, tag_date_str, rtag_date_epoch } from 'cbor-atoms/tags.js'

let day = Temporal.PlainDate.from('1980-12-08')
encode_with(tag_date_epoch, day)   // d8 64 19 0f 9a
encode_with(tag_date_str, day)     // d9 03 ec 6a 31 39 38 30 ..
rtag_date_epoch(3994)              // Temporal.PlainDate 1980-12-08
```

- They need [`Temporal`][], which is newer than the rest of what this library uses. So they are not
  in `lut_basic`, and `decode` leaves these tags as they are: add `lut_date` as
  [above](#data-of-any-shape). Without `Temporal`, the functions throw `ReferenceError`, but for a
  string given to `tag_date_str`.
- The encoders refuse a `Date`, with a `TypeError`: which day it is depends on the time zone.
- The tags are for ISO dates, so a `PlainDate` with another calendar is written as the same day in
  the ISO calendar.
- `rtag_date_str` accepts only `YYYY-MM-DD`, and throws `RangeError` for a day that does not exist.
  `tag_date_str` writes a string unchecked, as `tag_dt_str` does.

## Bignums

`tag_bignum` writes a tag only when it has to. A value that fits a 64-bit argument, from -2^64
to 2^64 - 1, is written as a plain integer, as RFC 8949 prefers:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { tag_bignum } from 'cbor-atoms/tags.js'

encode_with(tag_bignum, 5n)         // 05
encode_with(tag_bignum, 2n ** 64n)  // c2 49 01 00 00 00 00 00 00 00 00
```

`encode` of `cbor-atoms/encoder.js` writes every `BigInt` so, and `decode` gives it again:

```js
import { encode, decode } from 'cbor-atoms'

encode([2n ** 64n])           // 81 c2 49 01 00 00 00 00 00 00 00 00
decode(encode([2n ** 64n]))   // [18446744073709551616n]
decode(encode([5n]))          // [5]
```

`decode` gives a plain integer as a number, or a `BigInt` above 2^53 - 1. Tags 2 and 3 are always a `BigInt`, also
when small. `rtag_bignum` accepts leading zeros and empty bytes, which is 0. Content that is not bytes, or is too large
for a `BigInt`, from some 128 MB in Node.js, Deno and Bun, is [bad content](#bad-content).

- `encode` of `cbor-atoms/encoder_core.js` throws `RangeError` for a value beyond 64 bits. To have it write those
  too, [override `bigint`](./encoding.md#your-own-types) with `tag_bignum`. For the reverse, override that of `encoder.js`
  with `w_bigint`.
- For tags 2 and 3, they need `fromHex` and `toHex` of `Uint8Array`, which are newer than most of what this library uses: see
  [Runtime support](../README.md#runtime-support). Without them, `encode` throws `TypeError` for such a
  value, and `decode` leaves tags 2 and 3 as a `Tag` with an `error`.

To leave tags 2 and 3 as a `Tag`, take their decoders out of the table:

```js
import { decode, by_tag, lut_basic, lut_typed_array } from 'cbor-atoms/decoder.js'

const tag = by_tag(lut_basic.filter(([n]) => n !== 2 && n !== 3), lut_typed_array)

decode(Uint8Array.of(0xc2, 0x41, 5), { tag })   // Tag {tag: 2, body: Uint8Array [5]}
```

## Embedded CBOR

`rtag_cbor` decodes the bytes in a tag 24, which must be exactly one item, to the values that
`r_any_std` builds.

It is not in `lut_basic`, because formats such as COSE need the exact original bytes, for
example to verify a signature over them. Add it where yours does not:
`by_tag(lut_basic, [[24, rtag_cbor]])`.

Tags inside the embedded item are a `Tag`, not converted. To convert them too, decode the bytes with the
same reader:

```js
import { encode, encode_with } from 'cbor-atoms/encoder.js'
import { decode_with, r_any, by_tag, lut_basic } from 'cbor-atoms/decoder.js'
import { tag_cbor } from 'cbor-atoms/tags.js'

const r_mine = r_any.with({
  tag: by_tag(lut_basic, [[24, u8 => decode_with(r_mine, u8)]]),
})
decode_with(r_mine, encode_with(tag_cbor, encode(new Date(0))))   // 1970-01-01T00:00:00.000Z
```

CBOR that is malformed in there is [bad content](#bad-content) of the tag, so the `Tag` stays, with its
bytes. The positions in a `SyntaxError` from `rtag_cbor` are in the embedded bytes, so give
[`cbor_explain`](./reading_atoms.md#errors-and-limits) those, not the whole input.

### Sequences

Tag 63 is the same for a [CBOR sequence][RFC 8742]: any number of items, one after the other, also
none. `tag_cbor_seq` takes their bytes, joined, and `rtag_cbor_seq` gives an array:

```js
import { encode, as_bytes, encode_with } from 'cbor-atoms/encoder.js'
import { tag_cbor_seq, rtag_cbor_seq } from 'cbor-atoms/tags.js'

let u8 = as_bytes([1, 'a'].map(v => encode(v)))   // 01 61 61
encode_with(tag_cbor_seq, u8)                     // d8 3f 43 01 61 61
rtag_cbor_seq(u8)                                 // [1, 'a']
```

It is not in `lut_basic` either. For a reader of your own, as above, use
`[63, u8 => [...iter_decode_with(r_mine, u8)]]`.

## Sets

[Tag 258][] around an array says that it is a set. `encode` of `encoder.js` writes a `Set` with it, so
that it comes back as one:

```js
import { encode } from 'cbor-atoms/encoder.js'
import { decode } from 'cbor-atoms/decoder.js'

let u8 = encode(new Set(['a', 'b']))   // d9 01 02 82 61 61 61 62
decode(u8)                             // Set {'a', 'b'}
```

Where the other side expects an array, use `encode` of `encoder_core.js`, which writes no tags. Or, to
keep the other tags of `encoder.js`, add an entry with `w_array`:

```js
import { w_array, bind_encoder, encode_with, by_typenames, obj_types } from 'cbor-atoms/encoder.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Set, w_array]] }, encode_with)

encode(new Set(['a', 'b']))   // 82 61 61 61 62
```

When you know the shape, give the encoder of the items, as for `w_array`: `tag_set(c, v, w_int)`.
Any other iterable than a `Set` is written unchecked, with any duplicates.

Items that JavaScript can't tell apart, such as duplicates, which are not valid, or 1 and the float
1.0, are merged silently by `rtag_set`, as duplicate keys are in maps. Objects are compared by
identity, so arrays, maps, byte strings and tags are never merged, even with the same content.

A reader that [keeps chunks](./reading_atoms.md#strings-in-chunks) gives a string in chunks as an array
too. That is not valid as the content of tag 258, but `rtag_set` cannot tell, and gives a set of the
chunks.

## Maps with keys of any type

In CBOR, the keys of a map may be of any type. But decoders often give an object for one whose keys are all text,
as [`decode` does](./decoding.md#objects-and-maps). [Tag 259][] around the map says that it is a `Map`, whatever
its keys. `encode` writes a `Map` without the tag, so that one with only text keys, or none, comes back as an object.

To keep every `Map` a `Map`, add `tag_map` to your encoder:

```js
import { bind_encoder, encode_with, by_typenames, obj_types, tag_map } from 'cbor-atoms/encoder.js'
import { decode } from 'cbor-atoms/decoder.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Map, tag_map]] }, encode_with)

let u8 = encode(new Map([['a', 1]]))   // d9 01 03 a1 61 61 01
decode(u8)                             // Map {'a' => 1}
```

When you know the shape, give the encoders of the keys and the values, as for `w_map`:
`tag_map(c, v, w_int, w_text)`, or `tag_map(c, v, w_int)` when one is for both.

`rtag_map` gives the `Map` that the reader built, with its [`dups`](./decoding.md#duplicate-keys) when a
key is repeated, and throws `TypeError` for anything else.

## Maps with text keys

[Tag 275][] around a map says that all its keys are text. A decoder then knows from the start that it
can build an object, or write JSON, before it has seen the keys. `rtag_text_map` gives an object. `decode` gives
[the same without the tag](./decoding.md#objects-and-maps), so `encode` doesn't write it. For decoders that look
for it, add `tag_text_map` to your encoder:

```js
import { bind_encoder, encode_with, by_typenames, obj_types, tag_text_map } from 'cbor-atoms/encoder.js'
import { decode } from 'cbor-atoms/decoder.js'

const encode = bind_encoder({ __proto__: by_typenames, obj_types: [...obj_types, [Object, tag_text_map]] }, encode_with)

let u8 = encode({a: 1})   // d9 01 13 a1 61 61 01
decode(u8)                // {a: 1}
```

When you know the shape, give the encoder of the values: `tag_text_map(c, v, w_int)`. It takes what `w_map`
takes, and converts keys to text rather than check them. So 1 becomes `'1'`, and is written twice
if `'1'` is a key too, which is not valid.

`rtag_text_map` takes a `Map`, as every reader gives for the content of a tag, and throws `TypeError` for
anything else, and for a key that is not text, that is [repeated](./decoding.md#duplicate-keys), or that is
[`__proto__`](./decoding.md#objects-and-maps). `decode` then leaves the `Tag`, whose `body` is the `Map`, with
all pairs as its `dups` when a key is repeated. It converts only this map, and leaves those inside it. As for any object, integer-like keys
move to the front.

## URLs

`rtag_uri` uses `new URL`, which normalizes: `http://a.example` becomes `http://a.example/`. If you
need the exact text, for example to compare it, use that instead. A relative reference throws
`TypeError`.

## UUIDs

`tag_uuid` turns the 36 characters of a UUID into its 16 bytes, and `rtag_uuid` turns them back:

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { tag_uuid } from 'cbor-atoms/tags.js'

encode_with(tag_uuid, 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6')   // d8 25 50 f8 1d 4f ae ..
```

Both throw `RangeError` for any other form or length. Uppercase is accepted, but comes back as
lowercase. The version of the UUID is not checked. `encode` cannot tell a UUID from other text, so
writes one as a string: use `tag_uuid` where you know that it is one.

`rtag_uuid` is not in `lut_basic`, so `decode` leaves the tag as it is. Add it to a reader of your
own: `by_tag(lut_basic, [[37, rtag_uuid]])`.

## Base64 and base16

Bytes have no form of their own in JSON, so they are written there as text. These tags of
[RFC 8949][] are about that, in two ways:

- Tags 21, 22 and 23 are for bytes, and say which text a converter to JSON should make of them:
  base64url, base64, or base16, which is hex. The CBOR has the bytes themselves, which is smaller.
- Tags 33 and 34 are for text that is base64url or base64 already.

```js
import { encode_with } from 'cbor-atoms/encoder_core.js'
import { decode_with, r_any, by_tag, lut_basic } from 'cbor-atoms/decoder.js'
import { lut_byte_encodings, tag_base64url, tag_base64url_text } from 'cbor-atoms/tags.js'

const r_mine = r_any.with({ tag: by_tag(lut_basic, lut_byte_encodings) })

let u8 = encode_with(tag_base64url, Uint8Array.of(1, 2))   // d5 42 01 02
decode_with(r_mine, u8)                                    // 'AQI'

u8 = encode_with(tag_base64url_text, 'AQI')                // d8 21 63 41 51 49
decode_with(r_mine, u8)                                    // Uint8Array [1, 2]
```

The decoders are not in `lut_basic`, so `decode` leaves these tags as they are: add
`lut_byte_encodings`, as here.

Tags 21, 22 and 23 may be around any item, and are then for all the byte strings in it, except those
in another of these tags. To write that, use the header of the tag: `w_tag(c, 21); w_array(c, list, w_bytes)`,
with the atoms of `encoder_core.js`. But the decoders only take a byte string: they
don't look inside arrays or maps. Those are left as the `body` of the `Tag`, with a `TypeError` as its
`error`.

To have `encode` write every `Uint8Array` with one of these tags, add `[Uint8Array, tag_base64url]`
to your `obj_types`.

`tag_base64url`, `tag_base64` and `tag_base16` throw `TypeError` for a string. Those for text,
`tag_base64url_text` and `tag_base64_text`, write a string unchecked, as `tag_uri` does. There is no
tag for text that is hex.

`rtag_base64url_text` and `rtag_base64_text` read what `Uint8Array.fromBase64` does. That includes some
text that RFC 8949 calls invalid: with spaces or line breaks, with padding bits that are not 0, base64
without its padding, and base64url with padding. So different texts may give the same bytes. If you
need the exact text, leave these two decoders out. They throw `SyntaxError` for the wrong alphabet, a last block of
one character, and padding of the wrong length.

## Typed arrays

These are the tags of [RFC 8746][]. `tag_typed_array` writes the bytes in the order of the host. `rtag_typed_array` reads either order. Tag 68 gives a `Uint8ClampedArray`.

The result may share memory with the input, as [byte strings](./decoding.md#tags) do, so do not change
the input while you use it. Arrays with elements of one byte always do. Those with wider elements are
copied when they are in the other byte order, or start where JavaScript can't have such an array. That
depends on what is before them, so it may differ from one document to the next. To be sure of a copy,
`slice()` it. If you need its `buffer`, use its `byteOffset` and `byteLength` too.

It throws `RangeError` when the length is not a multiple of the element size, and for tags that
have no JavaScript type: 76, which is reserved, and 83 and 87, for 128-bit floats.
`lut_typed_array` leaves those three out, so they stay a `Tag`, without an `error`.

 [`Temporal`]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal
 [Tag 258]: https://github.com/input-output-hk/cbor-sets-spec/blob/master/CBOR_SETS.md
 [Tag 259]: https://github.com/shanewholloway/js-cbor-codec/blob/master/docs/CBOR-259-spec--explicit-maps.md
 [Tag 275]: https://github.com/ecorm/cbor-tag-text-key-map
 [RFC 3339]: https://www.rfc-editor.org/info/rfc3339/
 [RFC 8742]: https://www.rfc-editor.org/info/rfc8742/
 [RFC 8746]: https://www.rfc-editor.org/info/rfc8746/
 [RFC 8943]: https://www.rfc-editor.org/info/rfc8943/
 [RFC 8949]: https://www.rfc-editor.org/info/rfc8949/
