# Diagnostics

`diag` prints CBOR as text for people to read, in the diagnostic notation of
[RFC 8949 section 8](https://www.rfc-editor.org/rfc/rfc8949#section-8), with the
extensions of [RFC 8610 appendix G](https://www.rfc-editor.org/rfc/rfc8610#appendix-G).

```js
import { diag, diag_tags } from 'cbor-atoms/decode_diag.js'
import { encode } from 'cbor-atoms/encoder.js'

let u8 = encode({name: 'Ada', born: new Date(0), scores: [1, 2.5]})
console.log(diag(u8, {tags: diag_tags, width: 60}))
```

```
{
  "name": "Ada",
  "born": /tag: date and time string/ 0 ("1970-01-01T00:00:00.000Z"),
  "scores": [1, 2.5]
} /end of item 1, bytes 0..56/
```

## Output

The input is a `Uint8Array` or `ArrayBuffer`. All of these take the same options:

| | |
|---|---|
| `diag(u8, opts)` | plain text |
| `diag_ansi(u8, opts)` | text with ANSI colors, always |
| `diag_console(u8, opts)` | arguments for `console.log`, with styles for the console of a browser |
| `diag_log(u8, opts)` | nothing: logs one of the above to the console |
| `iter_diag(u8, opts)` | a generator of `[kind, text, i0]` tokens, to render in your own way. `i0` is where the item starts that the token belongs to |

```js
import { diag_ansi, diag_console, diag_log } from 'cbor-atoms/decode_diag.js'

console.log(diag_ansi(u8))
console.log(...diag_console(u8))
diag_log(u8)
```

`diag_log` uses `diag_ansi` when the output is a terminal and the environment variable
`NO_COLOR` is not set, `diag` when it is not a terminal, and `diag_console` where there
is no `process.stdout`, as in browsers.

`diag_console` leaves the rest plain after 10000 changes of color, as engines limit the
number of arguments of a call.

The kinds of tokens are `number`, `text`, `bytes`, `literal` (false, true, null,
undefined and simple values), `tag`, `embed` (the `<<` and `>>` around embedded CBOR),
`encoding`, `punct`, `space`, `comment` and `error`. Joined, their texts are what `diag`
returns.

## Options

| option | default | |
|---|---|---|
| `start` | 0 | index to start at; throws `RangeError` when outside the input |
| `tags` | none | descriptions of tags, as an object or `Map` by tag number |
| `width` | 80 | columns an array, map or embedded CBOR must fit in to stay on one line |
| `max_bytes` | 64 | byte strings longer than this are shortened; `Infinity`, `null` or an explicit `undefined` prints them in full |

`diag_tags` has descriptions of common tags. It is only in your bundle if you import
it. Add your own with `{...diag_tags, 1234: 'my tag'}`. In a `Map`, use a `BigInt` for
tag numbers above 2^53 - 1. A `/` in a description would end its comment, so it is
printed as the similar `∕`.

`width` counts UTF-16 code units, so lines with wide characters may take more columns.
Single strings are never broken over lines. Indentation stops growing at 64 columns.

## Reading the notation

| | |
|---|---|
| `1.0` | a float; integers have no fraction |
| `h'0102'` | a byte string |
| `h'0102...' /100 bytes/` | a byte string, shortened |
| `/tag/ 1 (0)` | tag 1 around 0; the comment tells its number from a value |
| `/tag: epoch time/ 1 (0)` | the same, with its description from `tags` |
| `simple(99)` | an unassigned simple value |
| `[_ 1, 2]`, `{_ 1: 2}` | an array and a map of indefinite length |
| `(_ h'01', h'0203')`, `(_ "a", "b")` | a byte and a text string of indefinite length, by their chunks |
| `''_`, `""_` | the same, without any chunks |
| `5_0`, `[_1 5]`, `h'00'_2` | a number, length or tag number that takes more bytes than needed |
| `1.5_1`, `1.5_3` | a float of 16 bits, and one of 64 bits where 32 are enough |
| `/tag/ 24 (<< /embedded CBOR, 1 byte/ 5 >>)` | tag 24, around a byte string with the CBOR item 5 |

`_0` to `_3` mean an argument of 1, 2, 4 or 8 bytes. They are shown only where the
encoders of this library would write something else: the shortest integers, lengths and
tag numbers, and floats of 32 bits when exact, else 64.

The byte string in a tag 24 is shown as embedded CBOR when all of it is one or more
complete items. Otherwise it is shown as bytes. `max_bytes` applies to the byte strings
inside, not to the whole. A string in chunks is never shown as embedded CBOR, and `max_bytes`
applies to each of its chunks.

## Several items

Everything up to the end of the input is printed, as a CBOR sequence. A comment marks
the end of each item, with its number and its bytes: `bytes 1..3` are those of
`u8.subarray(1, 3)`.

```js
diag(Uint8Array.of(1, 0x81, 2))
```

```
1, /end of item 1, bytes 0..1/
[2] /end of item 2, bytes 1..3/
```

Empty input gives an empty string.

## Broken input

Malformed or truncated input does not throw. You get what was read before it, then where
and why it failed, in the words of
[`cbor_explain`](./reading_atoms.md#errors-and-limits). Nothing after that is read. The
last token of `iter_diag` is then of kind `error`.

```js
diag(Uint8Array.of(0x82, 1, 0x19, 1))
```

```
[
  1,
  /error at byte 2: truncated: at least 1 more byte needed/
```

## Input you don't trust

Control characters, line separators and bidirectional formatting characters are escaped
in text and descriptions, as `\u001b`, so data cannot control your terminal or reorder
what you see. Other invisible or similar-looking characters are printed as they are.

Nesting is not limited, also of embedded CBOR, and does not use the call stack. Time and
output grow in proportion to the input, but output can be much larger: some 130 times,
for nothing but nested arrays.

## Not shown

- Invalid UTF-8 is replaced with U+FFFD.
- All NaN values are printed as `NaN`, whatever their other bits.
- Bignums are printed as tag 2 or 3 with their bytes, not as a number.
