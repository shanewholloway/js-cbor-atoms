# Tests

Portable, zero-dependency test suite, plus property-based tests that use
[fast-check](https://fast-check.dev) (see below). Tests are plain ES modules that run on
Node, Deno, Bun and browsers, either with no framework at all or under
node:test or bun:test.

```sh
mise install          # pinned node, deno, bun
mise run vectors      # download RFC 8949 Appendix A vectors and COSE examples (test tasks do this automatically)
mise run test         # framework-free runner on node, each group in parallel
mise run test:quick   # the same without the slow tests, in about a second
mise run test:cose    # one group: test:encode, test:decode, test:streams or test:cose
mise run test:props   # property-based tests (fast-check) on node, deno, bun
mise run test:shake   # tree-shaking: contents and size of pointed imports, on bun
mise run test:docs    # the examples in README.md and docs/*.md, and the results in their comments, on node
mise run test:pack    # the package: installs it in an empty project, and tries every entry on node, deno, bun
mise run test:browser # the elements, in Chrome, Firefox and WebKit; not part of test:all, as it needs those browsers
mise run test:all     # plain, node:test, deno, bun, properties, tree-shaking, docs, type check
```

Browser: serve the repo root over HTTP and open `/test/browser.html`
(`?filter=text` narrows the run; results are also exposed on `window.__results`).

## Layout

| Path | Purpose |
|---|---|
| `harness.js` | suite contract, `register()` for describe/it frameworks, `run()` standalone runner, `skip()`, `slow()`, `quick()` |
| `assert.js` | tiny portable assertions (`bytes`, `equal`, `expect`, `ok`, `throws`) |
| `cbor.js` | composes full items as bytes (`array`, `map`, `tag`, indefinite `array_` …); `w(w_int, 5)` gives what one atom writes |
| `aes_ccm.js` | AES-CCM out of what WebCrypto has, for the RFC 8392 and COSE examples; not for real use |
| `doctest.js` | finds the examples of a page in Markdown, makes modules of them, and compares [results](#examples-in-the-docs); for any runtime |
| `suites/*.js` | individual suites; each module's exports are its tests |
| `groups/*.js` | the suites by topic: `encode`, `decode`, `streams`, `cose`; a new suite goes in one of these |
| `all.js` | composite suite of every group |
| `props/*.js` | property-based suites; `arbitraries.js` holds their generators and oracles |
| `all_props.js` | composite suite of the property-based suites |
| `all_shake.js` | tree-shaking tests; needs bun as the bundler |
| `elements.js`, `elements.html` | tests of `src/elements`, and the page that runs them; they need a browser |
| `Dockerfile` | the browsers for `test:browser` |
| `../scripts/test-*.mjs` | short runners binding the suite to each runtime |
| `../scripts/test-node/*.mjs` | one file per group for node:test, so that runtimes run them in parallel |
| `vectors/` | downloaded by `scripts/fetch-test-vectors.mjs` (`mise run vectors`); do not edit |

## Suite contract

A suite is any object; each own enumerable entry is a test (a zero-argument,
sync or async function) or a nested suite (an object). Module namespaces are
suites, so `import * as suite from './all.js'` is the whole test tree. Because
every exported function is a test, keep helpers unexported in suite modules.

Adding a framework is one call:

```js
import { register } from '../harness.js'
import * as suite from '../all.js'
register(suite, { describe, it })   // `it.skip` is used for skipped tests
```

## Slow tests

`test:quick` should finish within a second. When it no longer does, wrap the
slowest tests in `slow(fn)` from `harness.js`. Only `test:quick` and the
`test:watch` script skip them, and list them as skipped; every other task runs them.

## Property-based tests

`props/` follows the same suite contract but imports fast-check from
`node_modules`, so it stays out of `all.js`, which must load in a browser
without a bundler. Expected values come from the oracles in
`props/arbitraries.js`, which do not call the library.

Every run uses a new random seed. A failure prints the shrunk counterexample
and its seed; use that to replay it, or raise the number of runs per property:

```sh
FC_SEED=-1234567 node scripts/test-props.mjs 'filter text'
FC_RUNS=10000 node scripts/test-props.mjs
```

## Tree-shaking tests

`all_shake.js` bundles and minifies small programs with `Bun.build`, in memory,
to check that importing one atom does not bring in the rest:

- importing a module without using it leaves nothing at all;
- every export has a byte budget, when imported on its own;
- features such as typed array tags are only in the exports that need them;
- the bundles still work;
- importing an element defines no tag, costs nothing unless it is used, and brings in no other; only `define.js` has side effects;
- terser can minify every module, as it refuses some valid code.

When the first fails, a new top-level expression looks like it has side effects;
mark it with `/* @__PURE__ */`. A new export needs a budget in `BUDGETS`.

## Examples in the docs

`test:docs` runs each block of `README.md` and `docs/*.md` that starts with ` ```js `, and checks the results in its comments. `doctest.js`
has no part that needs Node, so the pages of docs/ on [the site](../site/README.md#docs) do the same in a browser.

- Each block is a module. A name that it lacks comes from the nearest block before it, on the same page, that has it
  at the top level, unless the block declares it anywhere, also as a parameter. So a block may declare `let u8` again, and what it needs is there to read, in it or above.
- A block that fails is a failure. Mark one that can't run, such as for a DOM, as ` ```js static `. Another can't take names from it.
- A result is the comment at the end of a statement that is on one line and not indented: an expression, or a declaration
  of one name, as `let n = r_tag(c)   // 85`, whose value is checked. If it is long, it may be on the next line, by itself. Other
  comments are not checked, such as those after a `console.log` in a loop, or in a function.
- A comment that starts with a word in lowercase is prose, other than `true`, `false`, `null`, `undefined`, `throws`
  and bytes in hex. Anything else is a result, and a failure if it does not match, or if its line has more than one statement, or only
  a part of one. The number of comments that are not checked is printed, and `node scripts/test-docs.mjs --unchecked` lists them.

| result | for |
|---|---|
| `83 01 02 03` | bytes, in hex; or `Uint8Array [131, 1, 2, 3]` |
| `{a: [1, 'b'], c: 5n}` | objects, arrays, text, and a BigInt |
| `Map {1 => 2}`, `Set {1}`, `Tag {tag: 1, body: 0}` | instances of a class, with their properties |
| `1970-01-01T00:00:00.000Z`, `URL http://a.example/`, `Temporal.PlainDate 1970-01-02` | dates and URLs |
| `throws TypeError` | an expression that throws, with the class |
| `TypeError` | an error, as a value |
| `d8 20 ..`, `{a: 1, b: ..}` | anything in place of `..`, `...` or `…` |
| `1; else throws` | prose after a `;` |

The kind of quotes does not matter, nor does spacing outside of them. Text must be in quotes, and bytes have a space between them.

## Browser tests

`test:browser` runs `elements.html` in Chrome or Chromium, Firefox and WebKitGTK, side by side. No window opens: WebKitGTK has no
headless mode, so it gets a display in memory, by Xvfb. Logic that needs no page is tested in `suites/` instead, as in `scan_rows.js`, on
every runtime.

It prints where it runs, and the version of each browser. A browser that is missing is a failure.

| command | where |
|---|---|
| `mise run test:browser` | on the first of the boxes of `bench:docker` that is free, and else as with `--local` |
| `mise run test:browser --local` | here, in the browsers that are installed: for WebKit, `apt install libwebkit2gtk-4.1-0 xvfb` |
| `mise run test:browser --box=default` | here, in Docker |
| `mise run test:browser --box=hsvr-2` | on that box, a context of Docker, or not at all |

With `--browser=chrome`, `firefox` or `webkit`, it is only in that one, in any of these places. GitHub does so, with a job for each.

A word after these runs only the tests with that in their name. In Docker, the browsers are those of Debian, in an image by `Dockerfile`,
which is built again once a month, or when it or the version of node changes. That takes a few minutes, and a run takes about three, most of it in WebKit. The
image has nothing of this repository: the files of the tests, also those that aren't committed, go into the container as it starts. It has
no network, and removes itself. What stays on a box is the image, `cbor-atoms-browser`, or one such as `cbor-atoms-browser-webkit` for `--browser`, and `busybox`, which measures how busy the box is. The
image that a new one replaces stays too, without a name, until someone runs `docker image prune` there.

A box is free if it answers within 5 seconds, has no benchmark, and uses at most 10% of its CPUs. A benchmark that finds tests on a box
waits until they are done. Two runs of the tests don't disturb each other.

To see the tests run, or for another browser, serve the repository root over HTTP and open `/test/elements.html` (`?filter=text` narrows the run).
These can't be tested so, and need someone to try them, after a change to what they are about, on the page of components of `mise run site:serve`:

- [ ] **Firefox**, `<cbor-table>` and `<cbor-edit>`: Tab to the `?` in the header of the table, and the help opens. Tab on, and it closes. Without a window, Firefox has no focus.
- [ ] **Safari**, `<cbor-edit>`: change a value, and leave its field by a click on another row, and on a byte of `<cbor-hex>`. That entry is then selected.
      The `+`, `×`, `↶` and `?` buttons work, also while a field is open.
- [ ] **Touch**, on a phone: tap a row, then Edit. The page does not zoom in, the field is above the keyboard, and so is its help. Tap another row, and the change is made.
- [ ] **A screen reader**, such as VoiceOver or NVDA: it reads each row, with its level, as you step. It says "Changed", "Added" and "Deleted", why something can't be
      done, and what is wrong with the text of a field.

For a browser that can't be watched, `node scripts/test-browser.mjs --serve` prints an address to open there, on all
network interfaces, and then the result that the page sends back.
