# Reading atoms

Read data whose shape you know, one item at a time. These are the reverse of the
[atoms](./atoms.md) for encoding, and only the ones you import end up in your
bundle. To decode arbitrary CBOR instead, see [Decoding](./decoding.md).

```js
import { cbor_cursor, rh_arr, r_int, r_tstr, r_end } from 'cbor-atoms/decoder_core.js'

let c = cbor_cursor(Uint8Array.of(0x82, 1, 0x61, 0x61))
rh_arr(c, 2)    // 2: an array of exactly 2 items
r_int(c)        // 1
r_tstr(c)       // 'a'
r_end(c)        // throws if anything is left
```

`cbor_cursor(u8, i=0)` keeps the position in the input. Each reader reads one thing
there, and moves the cursor past it.

## Readers

| reader | reads | written by |
|---|---|---|
| `r_int(c)` | an integer, up to 2^53 - 1 either way | `int` |
| `r_float(c)` | a float of any width | `f16`, `f32`, `f64`, `float` |
| `r_tstr(c)` | a text string | `tstr` |
| `r_bstr(c)` | a byte string, as a view of the input | `bstr` |
| `r_bool(c)` | true or false | `bool` |
| `r_array(c, fn)` | an array, with `fn` reading each item | `array` |
| `r_map(c, kfn, vfn=kfn)` | a map, as a `Map` | `map` |
| `r_pairs(c, kfn, vfn=kfn)` | a map, as an array of `[key, value]` pairs | `map` |
| `rh_arr(c, n)` | an array header; returns the count | `h_arr` |
| `rh_map(c, n)` | a map header; returns the count of pairs | `h_map` |
| `r_tag(c, n)` | a tag header; returns the tag number | `tag` |
| `r_any(c)` | any one item, as the value `decode` gives | `encode` |
| `r_any_obj(c)` | the same, with maps as objects | `encode` |
| `r_any_basic(c)` | the same, with maps as arrays of `[key, value]` pairs | `encode` |
| `r_skip(c)` | nothing: moves past any one item, with all it contains | |
| `r_raw(c)` | the bytes of any one item, as a view of the input | |
| `scan(as_res, u8, i=0)` | the parts of any one item, as [events](#scanning); takes the input, not a cursor | |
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
import { cbor_cursor, r_array, r_map, r_int, r_tstr } from 'cbor-atoms/decoder_core.js'

const r_scores = c => r_map(c, r_tstr, r_int)

let u8 = Uint8Array.of(0x81, 0xa1, 0x61, 0x61, 1)
r_array(cbor_cursor(u8), r_scores)    // [Map {'a' => 1}]
```

The value reader of `r_map` and `r_pairs` is also given the key, to choose by. Use
`r_skip` for what you don't need:

```js
import { cbor_cursor, r_map, r_int, r_tstr, r_skip } from 'cbor-atoms/decoder_core.js'

let u8 = Uint8Array.of(0xa2, 1, 0x61, 0x61, 2, 0x80)
r_map(cbor_cursor(u8), r_int, (c, key) => 1 === key ? r_tstr(c) : r_skip(c))
// Map {1 => 'a', 2 => undefined}
```

In a `Map`, the last of any duplicate keys wins. `r_pairs` keeps them all.

## Parts of any shape

When only part of the data has a known shape, read the rest with `r_any`. It gives the
same values as [`decode`](./decoding.md#how-values-are-decoded):

```js
import { cbor_cursor, r_map, r_tstr, r_any } from 'cbor-atoms/decoder_core.js'

let u8 = Uint8Array.of(0xa1, 0x61, 0x61, 0x82, 1, 0xf5)
r_map(cbor_cursor(u8), r_tstr, r_any)    // Map {'a' => [1, true]}
```

`r_any_obj` builds objects for maps, and `r_any_basic` arrays of pairs. To build other
values, make your own reader with `bind_any`. For example, maps as objects, and tag 1 as
a `Date`:

```js
import { cbor_cursor, bind_any } from 'cbor-atoms/decoder_core.js'

const r_value = bind_any({
  map: z => Object.fromEntries(z),
  tag: z => 1 === z[1] ? new Date(z[2] * 1000) : z,
})
r_value(cbor_cursor(Uint8Array.of(0xa1, 0x61, 0x61, 0xc1, 0)))
// {a: 1970-01-01T00:00:00.000Z}
```

Make it once, not for each item. Each function is optional, and by default the result is
what it would be given:

| | is given |
|---|---|
| `arr` | an array of the items |
| `map` | an array of `[key, value]` pairs, duplicates included |
| `tag` | `['tag', n, value]` |
| `open` | `(z, i1, m)`, at the start of each array, map or tag; its result is not used |

So without `map`, maps are arrays of pairs; use `map: z => new Map(z)` for a `Map`.

These may return anything but a function. Other items are always read as the values that
`decode` gives, such as `['simple', n]` for an unassigned simple value.

`open` is for watching, not building. `z` is the array that `arr`, `map` or `tag` will be
given: still empty, or `['tag', n]`. `i1` is where the header ends, and `m` the major type:
4 for an array, 5 for a map, 6 for a tag.

Nesting is not limited, and cannot overflow the call stack while reading. Code that
then walks the result by recursion, such as `JSON.stringify`, still can, so take care
with input you don't trust.

## Scanning

`scan` yields an event for each part of one item, in order: when an array, map or tag
starts, and when any item is complete.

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

The first argument chooses what is built, as for `bind_any`; `{}` gives the values of
`r_any_basic`. `v` is what your function returns, while `z` is what it is given: for a
map, always an array of pairs. There is no `open`: `scan` uses its own, for the events
of items that start.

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

`any1(c, res)` is the single step that `bind_any` and `scan` repeat. It reads one header,
with the body of a string, and returns the value if that completes it. For an array, map
or tag that is still open, it returns a function: call it with the next value inside, and
it returns the same, a value or a function.

`res` has the functions given to `bind_any`, but all except `open` are required.
`res_basic` has the defaults, and is a good starting point:

```js
import { cbor_cursor, any1, res_basic } from 'cbor-atoms/decoder_core.js'

const res = { ...res_basic, map: z => new Map(z) }
let c = cbor_cursor(Uint8Array.of(0x81, 5))
let fn = any1(c, res)    // a function: the array is open
fn(any1(c, res))         // [5]
```

## Views of the input

`r_bstr` and `r_raw` do not copy: what they return shares the memory of the input. Do
not change the input's bytes, or reuse its buffer, while you use it. Call `slice()`
on it to get a copy of your own.

## Errors and limits

| error | when |
|---|---|
| `TypeError` | the item is of another kind, has another count or tag number than you gave, or is an integer beyond 2^53 - 1 |
| `SyntaxError` | malformed or truncated input, or an indefinite length |
| `RangeError` | `r_end`, when bytes are left |

Only `r_any` and other readers from `bind_any`, `any1` and `scan` read indefinite lengths,
for arrays and maps but not strings.

After a `SyntaxError`, `c.i > c.u8.length` tells truncated input from malformed, and the
difference is how many more bytes are needed, at least; see
[Streams](./decoding.md#streams). Otherwise, don't use the cursor after an error.

A `SyntaxError` from any reader, and so from `decode`, also has `i0`, where the item that
failed starts, and `i1`, where reading it stopped. `cbor_explain` adds `why`, as text for people. Give it the input too, which the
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
