# Custom readers

A reader turns the bytes at an index into one entry. `decode`, `iter_decode` and
`decode_one` take one as their first argument, so with your own you choose what
decoding builds. For the readers that come with the library, see
[Decoding](./decoding.md).

## Building a reader

Build your own reader with `bind_rval`, from operations by `op`. Inherit from
`core_ops` to keep the standard ones for numbers, strings and simple values, then
add `arr`, `map` and `tag`:

```js
import { decode, bind_rval, core_ops, set, map, tag } from 'cbor-atoms/decoder.js'

// arrays as Set
let rval_set = bind_rval({__proto__: core_ops, arr: set, map, tag})
decode(rval_set, Uint8Array.of(0x82, 1, 1))             // Set {1}
```

The library has `arr` and `set` for arrays, `map` and `obj` for maps, and `tag`.

## Tags

An operation is called with the entry, the input, and the index the entry starts
at, and usually changes `e.v`. To collect the items that follow, set `e.v` to a
builder: a function called with each one, which returns the next builder, or the
finished value. For example, to decode tag 1 as a `Date`:

```js
import { decode, bind_rval, core_ops, arr, map } from 'cbor-atoms/decoder.js'

let rval_date = bind_rval({__proto__: core_ops, arr, map,
  tag(e) {
    let n = e.v
    e.v = body => 1 === n ? new Date(body * 1000) : ['tag', n, body]
  },
})
decode(rval_date, Uint8Array.of(0xc1, 0))               // 1970-01-01T00:00:00.000Z
```

## Other containers

`bldr_arr` and `bldr_map` create the operation from functions that make a container
and add to it; they handle both length forms:

```js
import { decode, bind_rval, core_ops, arr, tag, bldr_map } from 'cbor-atoms/decoder.js'

// maps as arrays of entries, which keeps duplicate keys
let entries = bldr_map(() => [], (z, k, v) => z.push([k, v]))

let rval_entries = bind_rval({__proto__: core_ops, arr, map: entries, tag})
decode(rval_entries, Uint8Array.of(0xa1, 1, 2))         // [[1, 2]]
```

An optional third function converts the filled container to the final value.

If you write an operation without them, set `e.indef = true` when the count is
`undefined` and your builder accepts a break, which it gets as a second argument
of `true`. Otherwise, the break throws `SyntaxError`.

## Reading entry by entry

`rval_core` reads the single entry at an index, without nesting: one header, with
the body for strings. Like `decode_one`, it returns `{op, w, v}`, or `und` for
truncated input. It comes from `cbor-atoms/decoder_core.js`, a smaller module that
`decoder.js` includes in full:

```js
import { rval_core } from 'cbor-atoms/decoder_core.js'

let u8 = Uint8Array.of(0x81, 1)
for (let e, i = 0; i < u8.length; i += e.w) {
  e = rval_core(u8, i)
  if ('und' === e.op) throw new SyntaxError('truncated') // w is 0: would never end
  console.log(e)
}
// {op: 'arr', w: 1, v: 1}, then {op: 'pos', w: 1, v: 1}
```

| `op` | entry | `v` |
|---|---|---|
| `pos`, `neg` | integer | the integer |
| `buf`, `str` | byte or text string | the bytes or text |
| `arr`, `map` | array or map header | count of items or pairs, `undefined` when indefinite-length |
| `tag` | tag header | the tag number |
| `lit` | false, true, null, undefined | the value |
| `smp` | other simple value | `['simple', n]` |
| `f16`, `f32`, `f64` | float | the number |
| `brk` | end of an indefinite-length item | `undefined` |
| `und` | truncated input | how many more bytes are needed, at least |

## Leaving operations out

Operations you leave out are skipped, along with their code when bundled:

```js
import { bind_rval, neg, u32, u64, f16, f32, f64, buf } from 'cbor-atoms/decoder_core.js'
let readers = {neg, u32, u64, f16, f32, f64}

// only headers: `v` is the length of a string, and `w` leaves out its body
let read_header = bind_rval(readers)
read_header(Uint8Array.of(0x62))    // {op: 'str', w: 1, v: 2}

// text strings as UTF-8 bytes
let read_raw = bind_rval({...readers, buf, str: buf})
read_raw(Uint8Array.of(0x61, 0x61)) // {op: 'str', w: 2, v: Uint8Array [0x61]}
```

`u32` and `u64` read the 4- and 8-byte integers, lengths, counts and tag numbers.
Without them, or a float's operation, `v` is a placeholder symbol for those.
