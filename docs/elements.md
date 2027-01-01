# Elements

Web components that show CBOR in a page, and take it as input:

| element | import | |
|---|---|---|
| [`<cbor-diag>`](#cbor-diag) | `cbor-atoms/elements/cbor_diag.js` | [diagnostic notation](./diagnostics.md), in colors |
| [`<cbor-hex>`](#cbor-hex) | `cbor-atoms/elements/cbor_hex.js` | the bytes, colored by the kind of CBOR they are |
| [`<cbor-details>`](#cbor-details) | `cbor-atoms/elements/cbor_details.js` | all about one element: its path, bytes and value |
| [`<cbor-table>`](#cbor-table) | `cbor-atoms/elements/cbor_table.js` | every element, in a table: where it is, its role and its value |
| [`<cbor-input>`](#cbor-input) | `cbor-atoms/elements/cbor_input.js` | takes hex, base64 or a file |
| [`<cbor-scan>`](#cbor-scan) | `cbor-atoms/elements/cbor_scan.js` | a debugger: every element, where it is, and its value |

They are made with [Lit](https://lit.dev), version 3.3 or later, which you install yourself. The rest of the library
does not need it:

```sh
npm install cbor-atoms lit
```

Importing a module defines its tag:

```html
<script type="module">
  import 'cbor-atoms/elements/cbor_diag.js'
</script>

<cbor-diag data-cbor="8201f5"></cbor-diag>
```

Each module also exports the class: `CBORDiag`, `CBORHex`, `CBORDetails`, `CBORTable`, `CBORInput` and `CBORScan`. A tag that is defined already,
as by another copy of the library, stays as it is. The class then gets a tag of its own, such as `cbor-diag-2`, so that
`new CBORDiag()` still works, as do the elements inside `<cbor-scan>`.

## data-cbor

An element shows the CBOR of the nearest `data-cbor`: its own, or else that of an element around it or beside it. So one
attribute can serve many, and those with the same one are linked: select an entry in one, or point at it, and all show it.

```html
<div data-cbor="82a1616101f5">
  <cbor-hex></cbor-hex>
  <cbor-diag></cbor-diag>
  <cbor-details></cbor-details>
</div>
```

| value | for |
|---|---|
| `82 01 f5`, or `hex:` or `b16:` before it | hex. It may have spaces, commas, colons and `0x` between its bytes, and comments, from `#` to the end of the line |
| `base64:` or `b64:` and text | base64 or base64url |
| `data:`, `http:` or `https:` and the rest of a URL | what is there, loaded with `fetch` |
| `#` | what is after the `#` in the address of the page, in any form above but `http:` and `https:` |
| `?name` | the same, of `name` in the query of the address |
| empty | nothing yet |

- While there is nothing, as with an empty value, or while it loads, the elements say so. That is not an error.
- It may be changed at any time: `box.dataset.cbor = u8.toHex()`.
- An element looks for it when it is added to the page, and then stays with the one that it found, also when a nearer one comes
  later: see `cbor_link` below. While there is none, it waits for one. Its own goes first at any time.
- Nearest is the smallest element around it that has a `data-cbor`, or has one inside. There, one with a value goes before one that is
  empty.
- From inside a shadow root they look there first, and then where its host is. So an element of yours can be made of these,
  and have the `data-cbor` itself. What is in a `<slot>` belongs to the page, and looks there.
- The address is written by whoever makes the link to your page. So that can't have your page ask others for something.

## Properties

All six elements have:

| | |
|---|---|
| `cbor` | the bytes that are shown, as a `Uint8Array`, or `undefined` while there is nothing. Set it to change `data-cbor`, as below |
| `cbor_link` | the element whose `data-cbor` is shown, which may be this one, or `null` if there is none. Set it to `null` to look for the nearest again |
| `error` | read-only: why there is nothing, if that is an error, or an empty string |
| `selection` | the selected [entry](#events), or `null`. Set it to any place, as `{i0: 5}`, or to `null` |
| `hover` | the entry under the pointer, in the same way |

`cbor` takes a `Uint8Array`, an `ArrayBuffer` or a `DataView`, any text that `data-cbor` takes, and `null` for nothing. It sets
`data-cbor` of the element, for it and for all that are linked by it:

```js
diag.cbor = encode({a: 1})     // <cbor-diag data-cbor="a1616101">
diag.cbor = 'b64:oWFhAQ'       // <cbor-diag data-cbor="b64:oWFhAQ">
```

An element that shows the `data-cbor` of another one only reads it: to set its `cbor` throws an `Error`. Write to the other one,
as `diag.cbor_link.cbor = u8`, or if that is not one of these elements, as a `<div>`, to its `data-cbor`. Anything but bytes and text
throws a `TypeError`. Changes made inside an array later are not seen; set another one.

Malformed or truncated CBOR does not throw: you see what was read before it, and then where and why it failed.
Large input is shown in part, with a button for more, so that it does not freeze the page.

## Events

| event | when someone | fired by |
|---|---|---|
| `cbor-select` | selects an entry | all but `<cbor-input>` |
| `cbor-hover` | points at another entry, or no longer at any | `<cbor-hex>`, `<cbor-table>`, `<cbor-diag>` |
| `change` | gives other CBOR, by typing, choosing or dropping it | `<cbor-input>` |

`<cbor-scan>` is made of the others, and has the events of them all. They never fire for what your code does.

`cbor-change` does: it is for any other CBOR, from someone or from your code, once it has loaded. Its `detail` is `{cbor, error}`.

Those that begin with `cbor-` fire from the element with the `data-cbor`, from where they bubble, also out of shadow roots. So listen there,
or anywhere around it, to hear of all that are linked, each time once. When someone did it in another element, it fires from that too, first,
without bubbling: listen on one element to hear only of that.

For `cbor-select` and `cbor-hover`, `detail` is the entry, or `null` when the pointer leaves:

| | |
|---|---|
| `i0`, `i1` | its bytes, from `i0` up to `i1`: for an array, map, tag or string in chunks, its header |
| `i_end` | where the content of those ends, if that was read yet |
| `end` | `true` for where one ends; then `i0` up to `i1` is all of it |
| `kind` | `uint`, `nint`, `bytes`, `text`, `array`, `map`, `tag`, `simple`, `literal`, `float` or `error` |
| `path` | where it is, as `$["a"][0]` |
| `text` | its value, shortened, as `"abc"` or `array(2)` |

```js
box.addEventListener('cbor-select', ({detail}) => { line.textContent = `${detail.path} is ${detail.text}` })
```

## Your own elements

An element of yours can be linked too, by a `CBORLink`. That needs no Lit:

```js
import { CBORLink } from 'cbor-atoms/elements/link.js'

class MyPath extends HTMLElement {
  link = new CBORLink(this, () => this.draw())
  connectedCallback() { this.link.connect() }
  disconnectedCallback() { this.link.disconnect() }

  draw() { this.textContent = this.link.selection?.path ?? '' }
}
customElements.define('my-path', MyPath)
```

| | |
|---|---|
| `cbor` | as above, also to set it |
| `error`, `busy` | why there is none, and whether it is loading |
| `source`, `clear()` | as `cbor_link`, and to set that to `null` |
| `selection`, `hover` | as above |
| `select(place)`, `point(place)` | for what someone does in your element: the same, and fires `cbor-select` or `cbor-hover`, as above |
| `give({u8})` | for other CBOR from someone, for all that show this |

The function is called after each change, with `'bytes'`, `'selection'`, `'hover'`, or `'read'` when more was read.

## cbor-diag

| property | attribute | default | |
|---|---|---|---|
| `width` | `width` | 80 | columns an array, map or embedded CBOR must fit in to stay on one line |
| `max_bytes` | `max-bytes` | 64 | byte strings longer than this are shortened; `Infinity` for none |
| `tags` | | `diag_tags` | descriptions of tags, as [for `diag`](./diagnostics.md#options); `null` for none |

A click selects an entry: on a bracket, all that is in it. Anything inside embedded CBOR stands for its byte string.

It shows some 5000 items at first. A text or byte string is cut after 10000 characters.

## cbor-hex

A click on a byte selects its entry, and so do the left and right arrow keys.

Each byte has the color of its kind, and the first byte of each element is bold, as is a break, so that you can tell two
of the same kind apart. Point at a byte, and a tooltip says what its color stands for, the value, and where it is. An outline
then shows the whole element: from its header to the end of its content.

A row has 4, 8, 12, 16, 32, 48 or 64 bytes, as many as there is room for, and always the offset of its first. It shows 4096 bytes at a
time.

## cbor-details

| property | attribute | default | |
|---|---|---|---|
| `at` | `at` | 0 | while nothing is selected, it shows the entry with the byte at this offset |

It shows all about the selected entry: where it is from the top, as `$["a"][0]`, its bytes, its first byte taken apart, and its value. For an
array, map, tag or string in chunks, that is its header, and how far its content goes. A click on a step of the path
selects what that leads to.

Where an error comes before `at`, it says so. It leaves out the end of an entry with more than 50000 others inside.

## cbor-table

| property | attribute | default | |
|---|---|---|---|
| `hide_ends` | `hide-ends` | `false` | leaves out the rows that show where arrays, maps, tags and strings in chunks end. The box above the table sets it too |

Each column can be left out, by an attribute: `hide-offset`, `hide-length`, `hide-bytes`, `hide-role` and `hide-element`.

```html
<cbor-table data-cbor="8201f5" hide-length hide-role></cbor-table>
```

The bytes have the same colors as in `<cbor-hex>`, with the first in bold, and are cut after 8.

A click on a row selects it, the up and down arrow keys step through the entries, and left goes to the container. It shows
2000 entries at a time, with a button for more.

## cbor-input

| | |
|---|---|
| `samples` | property: samples to choose from, by name, each as bytes or hex. `null` by default, which hides the choice |
| `sample` | attribute and property: the name of the chosen sample; set it to choose one. Empty after any other input |
| `open_file(file)` | method: reads a `File` or `Blob`, such as one dropped elsewhere on the page. Returns a promise that never rejects: an error is shown |

What someone gives it is for all that it is linked with. It shows what they show, and `sample` is for while there is nothing else.

```html
<div>
  <cbor-input data-cbor="8201f5"></cbor-input>
  <cbor-diag></cbor-diag>
</div>
```

It fires `change`, an `Event`, at each change that someone makes, after `cbor-change`. Then `cbor` has the new value, or is `undefined` if
there is an `error`. What they write does not change `data-cbor`, as typing in an `<input>` leaves its `value` attribute.

## cbor-scan

A `<cbor-input>`, a [`<cbor-hex>`](#cbor-hex), a [`<cbor-details>`](#cbor-details) and a [`<cbor-table>`](#cbor-table), linked: select an
element in the table or by its bytes, and see its path, its bytes and its value. It has the properties, method and events of [`<cbor-input>`](#cbor-input), but for
`samples` it has some of its own. Set that to `null` to have none.

In a wide place it has two columns, and else one.
[`cbor_scan.html`](../examples/cbor_scan.html) is a page with only this element, that opens what is after the `#` in its
address, by `data-cbor="#"`.

To hide a part, such as the input when your page gives the bytes, use its `part`:

```css
cbor-scan::part(input) { display: none; }
```

## Style

The elements are light or dark by the [`color-scheme`](https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme)
they inherit. Without one they are light, as is the page:

```css
:root { color-scheme: light dark; }   /* as the system is */
```

Set these variables on an element, or on anything around it. One value serves both light and dark, so use `light-dark()`
if they should differ.

| variable | light | dark | for |
|---|---|---|---|
| `--cbor-bg` | `#fff` | `#16181d` | background of `<cbor-scan>` |
| `--cbor-fg` | `#1b1e24` | `#e6e9ef` | plain text |
| `--cbor-panel` | `#f5f6f8` | `#1e2127` | background of panels |
| `--cbor-line` | `#d9dce2` | `#343943` | borders |
| `--cbor-dim` | `#565d6a` | `#a3abb9` | offsets, comments and labels |
| `--cbor-selected` | `#cfe0ff` | `#263d69` | background of what is selected |
| `--cbor-within` | `#eaf1ff` | `#222e47` | background of the content of what is selected |
| `--cbor-number` | `#1a56a7` | `#82b4ff` | integers and floats |
| `--cbor-text` | `#19672b` | `#7fd08f` | text strings |
| `--cbor-bytes` | `#7a5000` | `#e0b060` | byte strings |
| `--cbor-container` | `#7a3bb5` | `#cb9cf5` | arrays, maps and tags |
| `--cbor-simple` | `#a8326e` | `#f291bd` | true, false, null, undefined and other simple values |
| `--cbor-error` | `#b3261e` | `#ff8f85` | errors |

| variable | default | for |
|---|---|---|
| `--cbor-focus` | as `--cbor-number` | outline of what has the focus |
| `--cbor-radius` | `4px` | corners of panels |
| `--cbor-font` | `14px/1.45 system-ui, sans-serif` | labels, as a value for `font` |
| `--cbor-mono` | `13px/1.45 ui-monospace, monospace` | data, as a value for `font` |
| `--cbor-max-height` | `21rem` in `<cbor-hex>`, `none` in `<cbor-diag>` | height at which they scroll |

For anything else there is `::part()`:

| element | parts |
|---|---|
| `<cbor-diag>` | `notation`, `error` |
| `<cbor-hex>` | `bytes`, `tip`, `error` |
| `<cbor-details>` | `list`, `error` |
| `<cbor-table>` | `bar`, `error` |
| all but `<cbor-input>` and `<cbor-scan>` | `none`, while there is nothing |
| `<cbor-input>` | `text`, `bar`, `error` |
| `<cbor-scan>` | `input`, `hex`, `details`, `elements` |

## Browsers

They need what the library needs, and CSS `light-dark()` and container queries, which every
[supported browser](../README.md#runtime-support) has. Importing them on a server works, but shows nothing there.
