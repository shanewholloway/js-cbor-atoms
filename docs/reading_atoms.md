# Reading atoms

Read data whose shape you know, one item at a time. These are the reverse of the
[atoms](./atoms.md) for encoding, and only the ones you import end up in your
bundle. To decode arbitrary CBOR instead, see [Decoding](./decoding.md).

```js
import { cbor_cursor, rh_arr, r_int, r_text, r_end } from 'cbor-atoms/decoder_core.js'

let c = cbor_cursor(Uint8Array.of(0x82, 1, 0x61, 0x61))
rh_arr(c, 2)    // 2; an array of exactly 2 items
r_int(c)          // 1
r_text(c)         // 'a'
r_end(c)          // checks that nothing is left, or throws
```

`cbor_cursor(u8, i=0)` keeps the position in the input. Each reader reads one thing
there, and moves the cursor past it. An optional fourth argument is the [cache](./decoding.md#the-cache-of-keys) of keys, for `r_any`.

## Readers

| reader | reads | written by |
|---|---|---|
| `r_int(c)` | an integer, up to 2^53 - 1 either way | `w_int` |
| `r_float(c)` | a float of any width | `w_f16`, `w_f32`, `w_f64`, `w_float` |
| `r_text(c)` | a text string | `w_text` |
| `r_bytes(c)` | a byte string, as a view of the input | `w_bytes` |
| `r_ind_text(c)` | a text string, whole or in [chunks](#strings-in-chunks); yields each chunk | `w_ind_text` |
| `r_ind_bytes(c)` | a byte string, the same way | `w_ind_bytes` |
| `r_bool(c)` | true or false | `w_bool` |
| `r_array(c, fn)` | an array, with `fn` reading each item | `w_array` |
| `r_map(c, kfn, vfn=kfn)` | a map, as a `Map` | `w_map` |
| `r_pairs(c, kfn, vfn=kfn)` | a map, as an array of `[key, value]` pairs | `w_map` |
| `rh_arr(c, n)` | an array header; returns the count | `wh_arr` |
| `rh_map(c, n)` | a map header; returns the count of pairs | `wh_map` |
| `r_tag(c, n)` | a tag header; returns the tag number | `w_tag` |
| `r_any(c)` | any one item, as the value `decode` gives | `encode` |
| `r_any_std(c)` | the same as `r_any`, but every map is a `Map`, and every tag a [`Tag`](./tags.md#data-of-any-shape), not converted | `encode` |
| `r_skip(c)` | nothing: moves past any one item, with all it contains | |
| `r_raw(c)` | the bytes of any one item, as a view of the input | |
| `scan(reader, u8, i=0)` | the parts of any one item, as [events](#scanning); takes the input, not a cursor | |
| `iter_atoms(source)` | of `decoder_streams.js`: a stream of bytes, [regrouped](./decoding.md#without-collecting-documents) so that no atom is cut; takes the source, not a cursor | |
| `iter_docs(reader, source)` | of `decoder_streams.js`: the value of [each document](./decoding.md#streams) in a stream of bytes; also takes the source | |
| `cbor_explain(err, u8)` | nothing: adds [why](#errors-and-limits) to an error | |
| `r_end(c)` | nothing: checks that the input ends here | |

`n` is optional for the headers. If you give it, any other number throws. After a
header, read exactly the items it announces.

`w_number` writes integers and floats differently. To read either, look at the major
type of the next item with `r_peek(c)`: 0 or 1 for integers, 7 for floats.

`r_tag(c, n)` reads only the header, so read the content next. To convert the content, for
example to a `Date`, use one of the [`rtag_*` decoders](./tags.md) on it. After `r_tag(c, 1)`,
that is `rtag_dt_epoch(r_int(c))`.

`r_head(c)` reads any header, as `[major type, argument]`, for writing your own
readers.

## Arrays and maps

A reader is any function that takes the cursor and reads one item, so they nest:

```js
import { cbor_cursor, r_array, r_map, r_int, r_text } from 'cbor-atoms/decoder_core.js'

const r_scores = c => r_map(c, r_text, r_int)

let u8 = Uint8Array.of(0x81, 0xa1, 0x61, 0x61, 1)
r_array(cbor_cursor(u8), r_scores)    // [Map {'a' => 1}]
```

The value reader of `r_map` and `r_pairs` is also given the key, to choose by. Use
`r_skip` for what you don't need:

```js
import { cbor_cursor, r_map, r_int, r_text, r_skip } from 'cbor-atoms/decoder_core.js'

let u8 = Uint8Array.of(0xa2, 1, 0x61, 0x61, 2, 0x80)
r_map(cbor_cursor(u8), r_int, (c, key) => 1 === key ? r_text(c) : r_skip(c))
// Map {1 => 'a', 2 => undefined}
```

In a `Map`, the last of any duplicate keys wins, and its [`dups`](./decoding.md#duplicate-keys) then
has all pairs. `r_pairs` always gives all.

## Strings in chunks

A string of indefinite length is written as chunks, each a string of definite length.
`r_text` and `r_bytes` refuse these. Where your data may have them, use `r_ind_text` and
`r_ind_bytes`. They are generators that yield each chunk, for you to join or use as they
are. A string of definite length is yielded as a single chunk:

```js
import {
  cbor_cursor, r_ind_bytes, r_ind_text, as_text, as_bytes,
} from 'cbor-atoms/decoder_core.js'

let c = cbor_cursor(Uint8Array.of(0x5f, 0x41, 1, 0x41, 2, 0xff))
as_bytes([...r_ind_bytes(c)])    // Uint8Array [1, 2]; or as_blob(..) for a Blob

c = cbor_cursor(Uint8Array.of(0x7f, 0x61, 0x61, 0x61, 0x62, 0xff))
as_text([...r_ind_text(c)])      // 'ab'
```

The cursor moves only as you take chunks, so take them all before you read the next item.
In `r_array` and `r_map`, wrap them in a reader that does:
`c => as_text([...r_ind_text(c)])`.

Chunks of bytes are [views of the input](#views-of-the-input). Each chunk of text is
decoded on its own, so a character split between two becomes U+FFFD, as invalid UTF-8 does.

For [parts of any shape](#parts-of-any-shape), `r_any_std` and `r_any` join the chunks. To keep them, as
an array for each such string, make a reader that does:

```js
import { decode_with, r_any_std } from 'cbor-atoms/decoder_core.js'

const r_chunks = r_any_std.with({text: z => z, bytes: z => z})
decode_with(r_chunks, Uint8Array.of(0x7f, 0x61, 0x61, 0x61, 0x62, 0xff))    // ['a', 'b']
```

Those can't be told from an array of strings; [`scan`](#scanning) can.

## Parts of any shape

When only part of the data has a known shape, read the rest with `r_any`. It gives the
same values as [`decode`](./decoding.md#how-values-are-decoded):

```js
import { cbor_cursor, r_map, r_text, r_any } from 'cbor-atoms/decoder.js'

let u8 = Uint8Array.of(0xa1, 0x61, 0x61, 0x82, 1, 0xf5)
r_map(cbor_cursor(u8), r_text, r_any)    // Map {'a' => [1, true]}
```

To build other values from tags, maps, and strings in chunks, make a reader of your own from one
of these, by `with`. Give it functions for those; what you leave out is inherited:

| | from | builds |
|---|---|---|
| `r_any` | `decoder.js` | as `r_any_std`, but [common tags](./tags.md#data-of-any-shape) converted, and maps with only text keys as [objects](./decoding.md#objects-and-maps); used by `decode` |
| `r_any_std` | `decoder_core.js` | a `Map` for every map, joined [strings in chunks](#strings-in-chunks), and tags as a `Tag` |

For example, tag 1 as a `Date`:

```js
import { cbor_cursor, r_any_std } from 'cbor-atoms/decoder_core.js'

const r_mine = r_any_std.with({
  tag: z => 1 === z.tag ? new Date(z.body * 1000) : z,
})
r_mine(cbor_cursor(Uint8Array.of(0xa1, 0x61, 0x61, 0xc1, 0)))
// Map {'a' => 1970-01-01T00:00:00.000Z}
```

All of them give an array for an array: that can't be replaced. For maps as `decode` gives them, but
in a smaller bundle, use `r_any_std.with({ map: as_obj_or_map_lean })`; or
`as_obj_or_map`, which `decode` uses, for speed. See [A smaller decoder](./decoding.md#a-smaller-decoder).

It is a reader like any other: `r_map(c, r_text, r_mine)`, or `decode_with(r_mine, u8)`. Make it
once, not for each item. For a single call, `decode_with(r_any_std, u8, { bytes: as_blob })` is
as `r_any_std.with({ bytes: as_blob })`. `with` leaves the reader it is called on unchanged. To start from nothing,
`rdr_with(res)` takes all the functions.

For `tag`, [`by_tag`](./tags.md#data-of-any-shape) makes a function from decoders of common tags:
`{ tag: by_tag([[1, rtag_dt_epoch]]) }`. It leaves other tags, those
[directly around another](./tags.md#nested-tags), and those with [bad content](./tags.md#bad-content), as
they are.

| | is given | `r_any_std` |
|---|---|---|
| `tag` | `(z, tag_error, nested)`: a `Tag`, with `tag` and `body`; the next function; and whether its content is directly a tag | the `Tag` |
| `tag_error` | what a decoder threw, and the `Tag`, by `by_tag`; `tag` functions of your own must call it themselves | |
| `map` | an array of the `[key, value]` pairs of a map, unless it is directly the content of a tag: that is always a `CBORMap`, for `tag` | `as_map`, by default |
| `text` | an array of the chunks of a text string of indefinite length | `as_text` |
| `bytes` | the same, of a byte string | `as_bytes` |
| `open` | `(z, i1, m, arg)`, at the start of each array, map, tag or string in chunks; its result is not used | |

When `text` or `bytes` is null, such a string throws `SyntaxError`. They are not called for
strings of definite length, which are always a string or a `Uint8Array`.

These are ready to use:

| | for | builds |
|---|---|---|
| `as_text` | `text` | a string |
| `as_bytes` | `bytes` | a new `Uint8Array` |
| `as_blob` | `bytes` | a `Blob` |
| `as_obj_or_map` | `map` | an object when all keys are text, and none is [repeated or `__proto__`](./decoding.md#objects-and-maps); else a `CBORMap` |
| `as_obj_or_map_lean` | `map` | the same, with [less code](./decoding.md#a-smaller-decoder), but slower |
| `as_map` | `map` | a `CBORMap` |
| `as_obj` | `map` | an object |

```js
import { r_any_std, as_blob } from 'cbor-atoms/decoder_core.js'

const r_blobs = r_any_std.with({ bytes: as_blob })             // a Blob for a byte string in chunks
const r_strict = r_any_std.with({ text: null, bytes: null })  // refuses strings in chunks
```

These may return anything but a function. Other items are always read as the values that
`decode` gives, such as a [`Simple`](./decoding.md#simple-values) for an unassigned simple value.

`open` is for watching, not building. `z` is the array that the content will be added to, still
empty; for a map, that is of `[key, value]` pairs. `i1` is where the header ends, and `m` the major type:
2 for bytes and 3 for text, in chunks, 4 for an array, 5 for a map, 6 for a tag. `arg` is the argument of
the header: the tag number, or the count of items or pairs; undefined for an indefinite length.

Nesting is not limited, and cannot overflow the call stack while reading. Code that
then walks the result by recursion, such as `JSON.stringify`, still can, so take care
with input you don't trust.

## Scanning

`scan` yields an event for each part of one item, in order: when an array, map, tag or
string of indefinite length starts, and when any item is complete.

```js
import { scan, r_any_std } from 'cbor-atoms/decoder_core.js'

for (let e of scan(r_any_std, Uint8Array.of(0x82, 1, 0x61, 0x61)))
  console.log(e)
// {maj: 'array0', i0: 0, i1: 1, z: [], n: 2}
// {maj: 'uint', i0: 1, i1: 2, v: 1}
// {maj: 'text', i0: 2, i1: 4, v: 'a'}
// {maj: 'array', i0: 0, i1: 4, v: [1, 'a']}
```

| | |
|---|---|
| `maj` | the kind of item: `uint`, `nint`, `bytes`, `text`, `array`, `map`, `tag`, `simple`, `literal` or `float`; with `'0'` appended when it starts |
| `i0`, `i1` | where its bytes start and end in the input; only its header, when it starts |
| `v` | its value, when complete |
| `z` | when it starts: the array its content will be added to, still empty |
| `n` | when it starts: the tag number, or the count of items or pairs; undefined for an indefinite length |

`literal` is false, true, null and undefined, and `simple` an unassigned simple value.

The first argument is the reader that builds the values, such as `r_any_std` or one of
[your own](#parts-of-any-shape). It is required. `v` is what it
gives, while `z` is what that is built from: for a map, an array of pairs. Its `open` is not
called: `scan` uses its own, for the events of items that start.

The chunks of a string have events of their own, between its start and its value, which is
what the `text` or `bytes` of the reader builds from them:

```js
import { scan, r_any_std } from 'cbor-atoms/decoder_core.js'

for (let e of scan(r_any_std, Uint8Array.of(0x7f, 0x61, 0x61, 0x61, 0x62, 0xff)))
  console.log(e)
// {maj: 'text0', i0: 0, i1: 1, z: [], n: undefined}
// {maj: 'text', i0: 1, i1: 3, v: 'a'}
// {maj: 'text', i0: 3, i1: 5, v: 'b'}
// {maj: 'text', i0: 0, i1: 6, v: 'ab'}
```

`scan` reads one item, and ignores what follows; the last event's `i1` is where that
starts. Errors are thrown after the events before them. Values are built as it goes, so
scanning takes as much memory as decoding.

[`cbor_scan.html`](../examples/cbor_scan.html) shows these events for any CBOR you give
it, as a debugger would.

## Your own loop

`step(c)` of a reader is the single step that it, and `scan`, repeat. It reads one header,
with the body of a string, and returns the value if that completes it. For an array, map,
tag or string of indefinite length that is still open, it returns a function: call it with
the next value inside, or chunk, and it returns the same, a value or a function:

```js
import { cbor_cursor, r_any_std } from 'cbor-atoms/decoder_core.js'

let { step } = r_any_std
let c = cbor_cursor(Uint8Array.of(0x81, 5))
let fn = step(c)    // a function: the array is open
fn(step(c))         // [5]
```

`r_next(c, res)` is the same without a reader: `res` is an object with the functions above, of
which `tag` is required.

## Views of the input

`r_bytes` and `r_raw` do not copy: what they return shares the memory of the input. Do
not change the input's bytes, or reuse its buffer, while you use it. Call `slice()`
on it to get a copy of your own.

## Errors and limits

| error | when |
|---|---|
| `TypeError` | the item is of another kind, has another count or tag number than you gave, or is an integer beyond 2^53 - 1 |
| `SyntaxError` | malformed or truncated input, or an indefinite length |
| `RangeError` | `r_end`, when bytes are left |

Only the `r_any` readers, `r_next` and `scan` read indefinite lengths, and
`r_ind_bytes` and `r_ind_text` those of strings.

After a `SyntaxError`, `c.i > c.u8.length` tells truncated input from malformed, and the
difference is how many more bytes are needed, at least. To try again with more input, start
over from the first byte of the item. `iter_docs` does not need to, for whole documents; see
[Streams](./decoding.md#streams). Otherwise, don't use the cursor after an error.

A `SyntaxError` from any reader, and so from `decode`, also has `i0`, where the item that
failed starts, and `i1`, where reading it stopped: at `i0`, for an item that may not be a
chunk of the string around it. `cbor_explain` adds `why`, as text for people. Give it the input too, which the
error does not keep:

```js
import { decode, cbor_explain } from 'cbor-atoms/decoder.js'

let u8 = Uint8Array.of(0x82, 1, 0x19, 1)
try { decode(u8) }
catch (err) {
  cbor_explain(err, u8)  // returns err
  err.i0                 // 2
  err.why                // 'truncated: at least 1 more byte needed'
}
```

It returns any other error unchanged, such as a `TypeError`.

## Complete example

[`cose_common.js`](../src/cose/cose_common.js), for the messages in [COSE](./cose.md), reads and
checks them with these.
