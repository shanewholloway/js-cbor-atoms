# Reading atoms

Read data whose shape you know, one item at a time. These are the reverse of the
[atoms](./atoms.md) for encoding, and only the ones you import end up in your
bundle. To decode arbitrary CBOR instead, see [Decoding](./decoding.md).

```js
import { cbor_cursor, rh_arr, r_int, r_text, r_end } from 'cbor-atoms/decoder_core.js'

let c = cbor_cursor(Uint8Array.of(0x82, 1, 0x61, 0x61))
rh_arr(c, 2)    // 2: an array of exactly 2 items
r_int(c)          // 1
r_text(c)         // 'a'
r_end(c)          // throws if anything is left
```

`cbor_cursor(u8, i=0)` keeps the position in the input. Each reader reads one thing
there, and moves the cursor past it.

## Readers

| reader | reads | written by |
|---|---|---|
| `r_int(c)` | an integer, up to 2^53 - 1 either way | `int` |
| `r_float(c)` | a float of any width | `f16`, `f32`, `f64`, `float` |
| `r_text(c)` | a text string | `text` |
| `r_bytes(c)` | a byte string, as a view of the input | `bytes` |
| `r_ind_text(c)` | a text string, whole or in [chunks](#strings-in-chunks); yields each chunk | `ind_text` |
| `r_ind_bytes(c)` | a byte string, the same way | `ind_bytes` |
| `r_bool(c)` | true or false | `bool` |
| `r_array(c, fn)` | an array, with `fn` reading each item | `array` |
| `r_map(c, kfn, vfn=kfn)` | a map, as a `Map` | `map` |
| `r_pairs(c, kfn, vfn=kfn)` | a map, as an array of `[key, value]` pairs | `map` |
| `rh_arr(c, n)` | an array header; returns the count | `h_arr` |
| `rh_map(c, n)` | a map header; returns the count of pairs | `h_map` |
| `r_tag(c, n)` | a tag header; returns the tag number | `tag` |
| `r_any(c)` | any one item, as the value `decode` gives | `encode` |
| `r_any_obj(c)` | the same, with maps as objects | `encode` |
| `r_any_basic(c)` | the same, with maps as arrays of `[key, value]` pairs, and strings in chunks as arrays | `encode` |
| `r_one(c, res, base)` | any one item, building [what you choose](#parts-of-any-shape) | `encode` |
| `r_skip(c)` | nothing: moves past any one item, with all it contains | |
| `r_raw(c)` | the bytes of any one item, as a view of the input | |
| `scan(as_res, u8, i=0)` | the parts of any one item, as [events](#scanning); takes the input, not a cursor | |
| `iter_atoms(source)` | a stream of bytes, [regrouped](./decoding.md#without-collecting-documents) so that no atom is cut; takes the source, not a cursor | |
| `cbor_explain(err, u8)` | nothing: adds [why](#errors-and-limits) to an error | |
| `r_end(c)` | nothing: checks that the input ends here | |

`n` is optional for the headers. If you give it, any other number throws. After a
header, read exactly the items it announces.

`number` writes integers and floats differently. To read either, look at the major
type of the next item with `r_peek(c)`: 0 or 1 for integers, 7 for floats.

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

In a `Map`, the last of any duplicate keys wins. `r_pairs` keeps them all.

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

## Parts of any shape

When only part of the data has a known shape, read the rest with `r_any`. It gives the
same values as [`decode`](./decoding.md#how-values-are-decoded):

```js
import { cbor_cursor, r_map, r_text, r_any } from 'cbor-atoms/decoder_core.js'

let u8 = Uint8Array.of(0xa1, 0x61, 0x61, 0x82, 1, 0xf5)
r_map(cbor_cursor(u8), r_text, r_any)    // Map {'a' => [1, true]}
```

`r_any_obj` builds objects for maps. `r_any_basic` builds only arrays: of pairs for maps, and
of chunks for a [string in chunks](#strings-in-chunks), which the others join.

To build other values, use `r_one(c, res, base)`. `res` has functions for the kinds of items
that contain others, and `base` those that `res` leaves out. For example, maps as objects,
and tag 1 as a `Date`:

```js
import { cbor_cursor, r_one, res_full, as_obj } from 'cbor-atoms/decoder_core.js'

const res = {
  map: as_obj,
  tag: z => 1 === z[1] ? new Date(z[2] * 1000) : z,
}
r_one(cbor_cursor(Uint8Array.of(0xa1, 0x61, 0x61, 0xc1, 0)), res, res_full)
// {a: 1970-01-01T00:00:00.000Z}
```

To use it in place of a reader, wrap it: `r_map(c, r_text, c => r_one(c, res, res_full))`.

| | is given | `res_full` | `res_basic` |
|---|---|---|---|
| `array` | an array of the items | the array | the array |
| `map` | an array of `[key, value]` pairs, duplicates included | `as_map` | the pairs |
| `tag` | `['tag', n, value]` | the same | the same |
| `text` | an array of the chunks of a text string of indefinite length | `as_text` | the chunks |
| `bytes` | the same, of a byte string | `as_bytes` | the chunks |
| `open` | `(z, i1, m)`, at the start of each array, map, tag or string in chunks; its result is not used | | |

`res_full` is what `r_any` and `decode` build, and `res_basic` what `r_any_basic` builds.
`base` is optional, but there are no other defaults: without it, `res` itself must have
`array`, `map` and `tag`. The two are merged on each call, so to read many small items, merge
them once instead, with `res_full` first: `{ ...res_full, map: as_obj }`.

Without `text` or `bytes`, or when it is null, such a string throws `SyntaxError`. They are
not called for strings of definite length, which are always a string or a `Uint8Array`.

These are ready to use:

| | for | builds |
|---|---|---|
| `as_map` | `map` | a `Map` |
| `as_obj` | `map` | an object |
| `as_text` | `text` | a string |
| `as_bytes` | `bytes` | a new `Uint8Array` |
| `as_blob` | `bytes` | a `Blob` |

```js
import { cbor_cursor, r_one, res_full, as_blob } from 'cbor-atoms/decoder_core.js'

let c = cbor_cursor(Uint8Array.of(0x5f, 0x41, 1, 0xff, 0x61, 0x61))
r_one(c, { bytes: as_blob }, res_full)              // a Blob for a byte string in chunks
r_one(c, { text: null, bytes: null }, res_full)  // 'a', but refuses strings in chunks
```

Do not pass the encoders `text` and `bytes` here by mistake, as the shorthand
`r_one(c, { text }, res_full)` does when they are in scope. For a string in chunks, `text`
then builds atoms, without an error, and `bytes` throws `TypeError`. Write `text: as_text`
and `bytes: as_bytes`.

These may return anything but a function. Other items are always read as the values that
`decode` gives, such as `['simple', n]` for an unassigned simple value.

`open` is for watching, not building. `z` is the array that the function for it
will be given: still empty, or `['tag', n]`. `i1` is where the header ends, and `m` the major type:
2 for bytes and 3 for text, in chunks, 4 for an array, 5 for a map, 6 for a tag.

Nesting is not limited, and cannot overflow the call stack while reading. Code that
then walks the result by recursion, such as `JSON.stringify`, still can, so take care
with input you don't trust.

## Scanning

`scan` yields an event for each part of one item, in order: when an array, map, tag or
string of indefinite length starts, and when any item is complete.

```js
import { scan } from 'cbor-atoms/decoder_core.js'

for (let e of scan({}, Uint8Array.of(0x82, 1, 0x61, 0x61)))
  console.log(e)
// {maj: 'array0', i0: 0, i1: 1, z: []}
// {maj: 'uint', i0: 1, i1: 2, v: 1}
// {maj: 'text', i0: 2, i1: 4, v: 'a'}
// {maj: 'array', i0: 0, i1: 4, v: [1, 'a']}
```

| | |
|---|---|
| `maj` | the kind of item, with `'0'` appended when it starts |
| `i0`, `i1` | where its bytes start and end in the input; only its header, when it starts |
| `v` | its value, when complete |
| `z` | when it starts: the array its content will be added to, empty or `['tag', n]` |

The first argument chooses what is built, as the `res` of `r_one`, but only has to have what
differs from `res_basic`: `{}` gives the values of `r_any_basic`. `v` is what your function returns, while `z` is what it is given: for a
map, always an array of pairs. There is no `open`: `scan` uses its own, for the events
of items that start.

The chunks of a string have events of their own, between its start and its value, which is
an array of them unless `text` or `bytes` builds another:

```js
for (let e of scan({ text: as_text }, Uint8Array.of(0x7f, 0x61, 0x61, 0x61, 0x62, 0xff)))
  console.log(e)
// {maj: 'text0', i0: 0, i1: 1, z: []}
// {maj: 'text', i0: 1, i1: 3, v: 'a'}
// {maj: 'text', i0: 3, i1: 5, v: 'b'}
// {maj: 'text', i0: 0, i1: 6, v: 'ab'}
```

`by_major` renames the kinds. The first eight are by major type, the last two for false,
true, null and undefined, and for floats. The defaults are:

```js
scan({ by_major: ['uint', 'nint', 'bytes', 'text', 'array', 'map', 'tag', 'simple', 'literal', 'float'] }, u8)
```

`scan` reads one item, and ignores what follows; the last event's `i1` is where that
starts. Errors are thrown after the events before them. Values are built as it goes, so
scanning takes as much memory as decoding.

[`cbor_scan.html`](../examples/cbor_scan.html) shows these events for any CBOR you give
it, as a debugger would.

## Your own loop

`r_next(c, res)` is the single step that `r_one` and `scan` repeat. It reads one header,
with the body of a string, and returns the value if that completes it. For an array, map,
tag or string of indefinite length that is still open, it returns a function: call it with
the next value inside, or chunk, and it returns the same, a value or a function. `res` is as
for `r_one` without `base`:

```js
import { cbor_cursor, r_next, res_full } from 'cbor-atoms/decoder_core.js'

let c = cbor_cursor(Uint8Array.of(0x81, 5))
let fn = r_next(c, res_full)    // a function: the array is open
fn(r_next(c, res_full))         // [5]
```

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

Only the `r_any` readers, `r_one`, `r_next` and `scan` read indefinite lengths, and
`r_ind_bytes` and `r_ind_text` those of strings.

After a `SyntaxError`, `c.i > c.u8.length` tells truncated input from malformed, and the
difference is how many more bytes are needed, at least; see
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

## Complete examples

[`cose_sign1.js`](../examples/cose_sign1.js) and
[`cose_mac0.js`](../examples/cose_mac0.js) verify signed and authenticated messages
with these.
