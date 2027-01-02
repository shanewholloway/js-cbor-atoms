# Elements

Web components that show CBOR in a page, and take it as input. This is a whole page:

```html
<!DOCTYPE html>
<script type="module" src="https://cdn.jsdelivr.net/npm/cbor-atoms@VERSION/src/elements/define.js"></script>

<main data-cbor="82a1616101f5">
  <cbor-input></cbor-input>
  <cbor-hex></cbor-hex>
  <cbor-diag></cbor-diag>
</main>
```

`data-cbor` marks a group: all in it show the same CBOR, which begins as `82a1616101f5`. Type something else, and all show that. Select an
entry in one, or point at it, and all show it. An entry is one piece of CBOR: an item, such as a number, or where an array, map or tag begins.

| element | class | import from `cbor-atoms/elements/` | |
|---|---|---|---|
| [`<cbor-diag>`](#cbor-diag) | `Diag` | `diag.js` | [diagnostic notation](./diagnostics.md), in colors |
| [`<cbor-hex>`](#cbor-hex) | `Hex` | `hex.js` | the bytes, colored by the kind of CBOR they are |
| [`<cbor-details>`](#cbor-details) | `Details` | `details.js` | all about one entry: its path, bytes and value |
| [`<cbor-table>`](#cbor-table) | `Table` | `table.js` | every entry, in a table: where it is, its role and its value |
| [`<cbor-input>`](#cbor-input) | `Input` | `input.js` | takes hex, base64 or a file |
| [`<cbor-scan>`](#cbor-scan) | `Scan` | `scan.js` | a debugger: the four before this, linked |
| [`<cbor-link>`](#cbor-link) | `Link` | `link.js` | shows nothing: holds CBOR for others |

They need nothing else to be installed.

## Defining tags

Importing a module defines no tag. With a bundler, you choose those:

```js static
import { Diag } from 'cbor-atoms/elements/diag.js'
customElements.define('cbor-diag', Diag)
```

That is the way for anything serious: a bundle has only the classes that you import, and what they need.

Without a bundler, `define.js` defines them all, by the tags in the table above, and `cbor-diag-core`, `cbor-hex-core`, `cbor-table-core` and
`cbor-input-core`. It loads every module of them. To load less, name those that the page needs, in the address. Then it
defines and loads only these:

```html
<script type="module" src="./cbor-atoms/elements/define.js?hex&diag=my-diag"></script>

<cbor-hex data-cbor="8201f5"></cbor-hex>
<my-diag data-cbor="8201f5"></my-diag>
```

- The names are `diag`, `hex`, `details`, `table`, `input`, `scan`, `link`, and `diag-core`, `hex-core`, `table-core` and `input-core`. A tag is
  `cbor-` and that name, unless you give another.
- `scan` also defines the four that it is made of, unless they have a tag already.
- It throws for any other name, for one that is there twice, and, as `customElements.define` does, for a tag that is taken. So load it once
  in a page, with all that it needs in one address.
- Without names, it skips a tag that is taken, and a class that has a tag already, and defines the rest. But if that leaves a part of
  `cbor-scan` without a tag, it skips that too.
- The tags are there once the modules have loaded, which may be after the page has: wait for `customElements.whenDefined('cbor-hex')`
  before you use one by a script.

The address can be that of a CDN that serves the files as they are, as jsDelivr does above, or the same path on `unpkg.com`, or after
`https://raw.esm.sh/`. But `https://esm.sh/` serves another module, which imports this one without the names. So by that, all are defined, by
their own tags: a name such as `diag=my-diag` is ignored, without an error. Use another CDN for names.

## Core or full

Four have a smaller class, which shows the same, without what takes most of the code:

| | full | core | import from `cbor-atoms/elements/` | core leaves out |
|---|---|---|---|---|
| `Diag` | 28.6 / 10.8 kB | 14.3 / 6.0 kB | `DiagCore` of `diag_core.js` | |
| `Hex` | 30.8 / 11.3 kB | 11.1 / 4.6 kB | `HexCore` of `hex_core.js` | the tooltip, the outline, and the button to save |
| `Table` | 27.5 / 10.2 kB | 13.4 / 5.5 kB | `TableCore` of `table_core.js` | the box for `hide_ends`, and the button to save |
| `Input` | 23.6 / 8.9 kB | 6.6 / 2.5 kB | `InputCore` of `input_core.js` | samples |
| `Details` | 22.7 / 8.8 kB | | | |
| `Scan` | 45.3 / 15.2 kB | | | |
| `Link` | 20.0 / 7.8 kB | | | |
| `Hex` and `Diag` | 38.4 / 13.7 kB | 17.4 / 6.9 kB | | |

Each is of that alone, with all it needs, minified and after brotli. Two share most of it, as the last row shows.

Take core to show some bytes, each element its own. What they leave out besides:

- They are not linked: only their own `data-cbor` counts, and only as hex or base64. There is no `link:`, `#`, `?name` or URL.
- There is no selection, there are no arrow keys, and no events, but for [`InputCore`](#cbor-input).
- `DiagCore` and `TableCore` have the names of tags only if you set `tags`, as to `diag_tags`.

All else is as for the full ones, which are made from these: properties, attributes, variables and parts.

## The elements

All have these. The core ones have only `cbor` and `error`.

| property | |
|---|---|
| `cbor` | the bytes that are shown, as a `Uint8Array`, or `undefined` while there is nothing. Set it to show others, in all that are linked |
| `error` | read-only: why there is nothing, if that is an error, or an empty string |
| `cbor_link` | read-only: the element whose CBOR is shown, which may be this one. `null` while a [`link:`](#link) finds none |
| `selection` | the selected [entry](#events), or `null`. Set it to any place, as `{i0: 5}`, or to `null` |
| `hover` | the entry under the pointer, in the same way |
| `tags` | descriptions of tags, as [for `diag`](./diagnostics.md#options), such as `epoch time`. By default `diag_tags`; `null` for none |

`cbor` takes a `Uint8Array`, an `ArrayBuffer` or a `DataView`, any text that [`data-cbor`](#data-cbor) takes but `link:`, and `null` for nothing.
Anything else throws a `TypeError`. The attribute stays as it is: it only says what to begin with. Changes made inside an array later
are not seen; set another one.

Malformed or truncated CBOR is no error: you see what was read before it, and then where and why it failed.
Large input is shown in part, with a button for more, so that it does not freeze the page.

### Values

`elements_with` gives elements a `value`, by an encoder and a decoder of your choice:

```js static
import { encode, decode } from 'cbor-atoms'
import { diag_tags } from 'cbor-atoms/decode_diag.js'
import { elements_with } from 'cbor-atoms/elements/with.js'
import { Hex } from 'cbor-atoms/elements/hex.js'
import { Diag } from 'cbor-atoms/elements/diag.js'

const my = elements_with({Hex, Diag}, {encode, decode, tags: {...diag_tags, 1234: 'my tag'}})
my.define({Hex: 'cbor-hex', Diag: 'my-diag'})

const el = document.querySelector('my-diag')
el.value = {a: 1}     // shows a1616101
el.value              // {a: 1}
```

It returns a subclass of each class, such as `my.Hex`. The ones you gave stay as they are, and may be used beside them, as may
others that are made by another call. All of them can be linked.

| option | |
|---|---|
| `encode` | gives the bytes for a `value` that is set. Without it, that throws a `TypeError` |
| `decode` | gives the `value` of the bytes that are shown. Without it, to read that throws a `TypeError` |
| `tags` | the `tags` that each element starts with |

- To set `value` sets `cbor`. `undefined` and `null` are encoded too: for nothing, set `cbor` to `null`.
- To read `value` decodes all of it, each time. It is `undefined` while there is nothing, as `cbor` is, and also when `decode` throws, as
  for malformed CBOR, or a sequence of items. Call `decode(el.cbor)` yourself to know why.
- `my.define` defines the tags that you name, and throws as `customElements.define` does.
- `Scan` is made of those in the same call, where there are any, and else of the original ones.

### In a sentence

`<cbor-hex>`, `<cbor-diag>` and their core ones take `inline`, to be part of a paragraph or a heading:

```html
<p>In CBOR, <cbor-hex inline data-cbor="8201f5"></cbor-hex> is <cbor-diag inline data-cbor="8201f5"></cbor-diag>.</p>
```

- They have the size of the text around them, on the background of a panel, and wrap with it. So does what is there instead: an error, or that
  there is no CBOR yet.
- Hex has no offsets. Diagnostic notation is on one line, whatever its `width`, and does not say where each item ends.
- Selection, arrow keys and the tooltip work as always. The core ones have none of these, so there they are only text, and no tab stop.
- It is only an attribute. Set or remove it at any time.

### Save as a file

`<cbor-hex>` and `<cbor-table>` have a small button at the right, that saves the bytes as `data.cbor`. It saves all of them, also those that are not
shown, and also when the CBOR is malformed. It selects nothing, and fires no event.
Where the browser has `showSaveFilePicker`, it asks where to save them, beginning in Downloads, and else it downloads them. If the file can't be written, that is
reported as an error that nobody caught.

| attribute | |
|---|---|
| `hide-save` | leaves it out |
| `show-save` | with [`inline`](#in-a-sentence), shows it after the bytes, as it is not there by default. With both, `hide-save` wins |

`<cbor-scan>` only has that of its `<cbor-hex>`, and takes `hide-save` for it. The core elements don't have it.

### cbor-diag

| property | attribute | default | |
|---|---|---|---|
| `width` | `width` | 80 | columns an array, map or embedded CBOR must fit in to stay on one line |
| `max_bytes` | `max-bytes` | 64 | byte strings longer than this are shortened; `Infinity` for none |

A click selects an entry: on a bracket, all that is in it. Anything inside embedded CBOR stands for its byte string.

It shows some 5000 items at first. A text or byte string is cut after 10000 characters.

### cbor-hex

A click on a byte selects its entry, and so do the left and right arrow keys.

Each byte has the color of its kind, and the first byte of each entry is bold, as is a break, so that you can tell two
of the same kind apart. Point at a byte, and a tooltip says what its color stands for, the value, and where it is; Escape hides it. An outline
then shows the whole entry: from its header to the end of its content.

A row has 4, 8, 12, 16, 32, 48 or 64 bytes, as many as there is room for, and always the offset of its first. It shows 4096 bytes at a
time.

### cbor-details

| property | attribute | default | |
|---|---|---|---|
| `at` | `at` | 0 | while nothing is selected, it shows the entry with the byte at this offset |

It shows all about the selected entry: where it is from the top, as `$["a"][0]`, its bytes, its first byte taken apart, and its value. For an
array, map, tag or string in chunks, that is its header, and how far its content goes. A click on a step of the path
selects what that leads to.

Where an error comes before `at`, it says so. It leaves out the end of an entry with more than 50000 others inside.

### cbor-table

| property | attribute | default | |
|---|---|---|---|
| `hide_ends` | `hide-ends` | `false` | leaves out the rows that show where arrays, maps, tags and strings in chunks end. The box above the table sets it too |

The columns are `offset`, `length`, `bytes`, `role` and `value`. Attributes say which to leave out, in three ways, here to the same effect:

```html
<cbor-table data-cbor="8201f5" hide-length hide-role></cbor-table>
<cbor-table data-cbor="8201f5" hide="length role"></cbor-table>
<cbor-table data-cbor="8201f5" only="offset bytes value"></cbor-table>
```

- `only` names those to show. They are always in the order of above, whatever the order of the names.
- With several of these attributes, a column is hidden if any of them leaves it out.
- Other names are ignored, and an `only` without any of the five does nothing.

The bytes have the same colors as in `<cbor-hex>`, with the first in bold, and are cut after 8.

A click on a row selects it, the up and down arrow keys step through the entries, and left goes to the container. It shows
2000 entries at a time, with a button for more.

### cbor-input

It takes hex and base64, and files, chosen or dropped, for all that it is linked with, and shows what they show. What someone gives it fires
[`cbor-change`](#events); there is no `change`. `InputCore` fires that from itself, and only for what someone gives it.

Format says what the text in the box is. To change it reads what someone typed again; CBOR from elsewhere, such as a file, stays as it is,
and is shown in that format.

The method `open_file(file)` reads a `File` or `Blob`, such as one dropped elsewhere on the page. It returns a promise that never rejects: an
error is shown.

To offer samples, put a `<select slot="samples">` of your own inside:

```html
<cbor-input>
  <select slot="samples" aria-label="Samples">
    <option value="">Samples…</option>
    <option value="8201f5">Small array</option>
    <option value="url:samples/large.cbor">Large one</option>
  </select>
</cbor-input>
```

- The value of an option is any text that `data-cbor` takes, but `link:`, `#` and `?name`.
- An option with `selected` is loaded once it is there, if there is nothing else by then.
- After any other input, it goes back to the option with an empty value, or to none.

### cbor-scan

A `<cbor-input>`, a [`<cbor-hex>`](#cbor-hex), a [`<cbor-details>`](#cbor-details) and a [`<cbor-table>`](#cbor-table), linked: select an
entry in the table or by its bytes, and see its path, its bytes and its value. It takes samples and has `open_file`, as
[`<cbor-input>`](#cbor-input) does.

In a wide place it has two columns, and else one.
[`cbor_scan.html`](../examples/cbor_scan.html) is a page with only this element, that opens what is after the `#` in its
address, by `data-cbor="#"`.

Those four need a tag too, or it can't be constructed. Define them first, by any name:

```js static
import { elements_with } from 'cbor-atoms/elements/with.js'
import { Scan } from 'cbor-atoms/elements/scan.js'

for (let [name, cls] of Object.entries(Scan.parts)) customElements.define(`cbor-${name.toLowerCase()}`, cls)
customElements.define('cbor-scan', Scan)

// or with options
const my = elements_with({...Scan.parts, Scan}, {encode, decode})
my.define({Input: 'my-input', Hex: 'my-hex', Details: 'my-details', Table: 'my-table', Scan: 'my-scan'})
```

To hide a part, such as the input when your page gives the bytes, use its `part`:

```css
cbor-scan::part(input) { display: none; }
```

### cbor-link

It holds CBOR, and shows nothing. It marks a group, as any element with a `data-cbor` does, but also has the properties above, for your script:

```html
<cbor-link data-cbor="8201f5">
  <cbor-hex></cbor-hex>
  <cbor-diag></cbor-diag>
</cbor-link>
```

- It is not in the way of a layout: what is in it is placed as if it were not there, by `display: contents`. Or leave it empty, and
  have others find it by [`link:`](#link).
- It needs a `data-cbor` of its own, which can't be `link:`, and never takes that of a group around it. If it is missing or empty, those linked
  to it show an error, and so does the console, unless you set its `cbor` right after you add it.

## Linking

### data-cbor

An element is in the group of its own `data-cbor`, or else of the nearest element around it that has one, at any depth. What is
beside it does not count. Without one it stands alone. So in a layout where the elements are far apart, put it on what contains them all, as
the grid.

Its value is what the group begins with. From then on the bytes are in memory: `cbor` of any of its elements, or what someone types, changes them for
all, and leaves the attribute as it is.

| value | for |
|---|---|
| `82 01 f5`, or `hex:` or `b16:` before it | hex. It may have spaces, commas, colons and `0x` between its bytes, and comments, from `#` to the end of the line |
| `base64:` or `b64:` and text | base64 or base64url |
| `url:` and a URL, as `url:https://example.com/a.cbor` or `url:data/a.cbor` | what is there, loaded with `fetch`. It may be relative, as in a link: to the address of the page, or to its `<base>` |
| `data:` or `blob:` and the rest of a URL | the same, for these no `url:` is needed |
| `link:` and a CSS selector | the CBOR of another element, [as below](#link) |
| `#` | what is after the `#` in the address of the page, in any form above but `url:`, `blob:` and `link:` |
| `?name` | the same, of `name` in the query of the address |
| empty | nothing yet |

- While there is nothing, as with an empty value, or while it loads, the elements say so. That is not an error.
- Set it at any time to load that, also to the same text again: `box.dataset.cbor = u8.toHex()`. Of this and `cbor`, the last one set wins.
- From inside a shadow root they look there first, and then at its host, and around that. So an element of yours can be made of these,
  and have the `data-cbor` itself. What is in a `<slot>` belongs to the page, and looks there.
- A `cbor` that is set before an element is added to the page is for the group that it comes to, if that was set last. Where both come to the
  page together, that can't be known: then a `data-cbor` goes first, unless it is empty.
- The address is written by whoever makes the link to your page. So that can't have your page ask others for something.

### link:

`data-cbor="link:selector"` shows what another element shows, and shares it both ways. That is for elements in different places, or that repeat:

```html
<section class="card">
  <header><cbor-hex data-cbor="link:cbor-input"></cbor-hex></header>
  <cbor-input></cbor-input>
</section>
<section class="card">
  <header><cbor-hex data-cbor="link:cbor-input"></cbor-hex></header>
  <cbor-input></cbor-input>
</section>
```

- It finds the nearest match: the first inside the closest element around it that has one, or is one, and so on outward, also out of shadow
  roots. Here, that is the input of the same card.
- It works on any element, for a group: `<section data-cbor="link:cbor-input">` links all in it to the first input inside. What is inside the
  element itself comes first.
- It shows what the match shows, not what is in that: for an input in a card, write `link:.card cbor-input`, as with `link:.card` there is
  nothing to show.
- While there is no match it waits for one, and says that there is no CBOR yet. It looks again when elements are added or removed, or
  a `data-cbor` changes, but not for other attributes: a `link:.chosen` does not follow a class.
- A `link:` may lead to another one, but not to a third: that shows an error, and is reported as one that nobody caught. So is a
  circle. A bad selector only shows an error.

`find_near(el, selector)` finds the same for your script, or `null`:

```js
import { find_near } from 'cbor-atoms/elements/near.js'
```

## Events

| event | when | `detail` |
|---|---|---|
| `cbor-change` | there is other CBOR, from someone or from your code, once it has loaded | `{cbor, error, by}` |
| `cbor-select` | someone selects an entry | `{entry, by}` |
| `cbor-hover` | someone points at another entry, or no longer at any: then `entry` is `null` | `{entry, by}` |

Each fires once, from the element of the group, `cbor_link`, from where it bubbles, also out of shadow roots. So listen there, or anywhere
around it. `by` is the element where someone did it, or `null` if that was your code. `cbor-select` and `cbor-hover` never fire for your code.

An entry is also what `selection` and `hover` give:

| | |
|---|---|
| `i0`, `i1` | its bytes, from `i0` up to `i1`: for an array, map, tag or string in chunks, its header. Where CBOR is cut off, the `error` may have none: both are the length |
| `i_end` | where the content of those ends, if that was read yet |
| `end` | `true` for where one ends; then `i0` up to `i1` is all of it |
| `kind` | `uint`, `nint`, `bytes`, `text`, `array`, `map`, `tag`, `simple`, `literal`, `float` or `error` |
| `path` | where it is, as `$["a"][0]` |
| `text` | its value, shortened, as `"abc"` or `array(2)` |

```js static
box.addEventListener('cbor-select', ({detail: {entry}}) => { line.textContent = `${entry.path} is ${entry.text}` })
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
| `<cbor-hex>` | `bytes`, `save`, `tip`, `error` |
| `<cbor-details>` | `list`, `error` |
| `<cbor-table>` | `bar`, `save`, `error` |
| all but `<cbor-input>`, `<cbor-scan>` and `<cbor-link>` | `none`, while there is nothing |
| `<cbor-input>` | `text`, `bar`, `error` |
| `<cbor-scan>` | `input`, `hex`, `details`, `table` |

## Elements of your own

An element of yours can be linked too, by a `Linker`:

```js static
import { Linker } from 'cbor-atoms/elements/linker.js'

class MyPath extends HTMLElement {
  link = new Linker(this, () => this.draw())
  connectedCallback() { this.link.connect() }
  disconnectedCallback() { this.link.disconnect() }

  draw() { this.textContent = this.link.selection?.path ?? '' }
}
customElements.define('my-path', MyPath)
```

| | |
|---|---|
| `cbor`, `error`, `cbor_link`, `selection`, `hover`, `tags` | as [above](#the-elements); `tags` are for the `text` of an entry |
| `busy` | whether it is loading |
| `select(place)`, `point(place)` | for what someone does in your element: set `selection` or `hover`, and fire `cbor-select` or `cbor-hover` |
| `give({u8})` | for other CBOR from someone, for all that show this |

The function is called after each change, with `'bytes'`, `'selection'`, `'hover'`, or `'read'` when more was read.

## Browsers

They need what the library needs, and CSS `light-dark()` and container queries, which every
[supported browser](../README.md#runtime-support) has. On a server, the modules can be imported, but constructing an element needs a browser.
