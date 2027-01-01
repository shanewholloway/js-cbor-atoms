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
mise run test:pack    # the package: installs it in an empty project, and tries every entry on node, deno, bun
mise run test:browser # the elements, in Chrome and Firefox; not part of test:all, as it needs those installed
mise run test:all     # plain, node:test, deno, bun, properties, tree-shaking, type check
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
| `suites/*.js` | individual suites; each module's exports are its tests |
| `groups/*.js` | the suites by topic: `encode`, `decode`, `streams`, `cose`; a new suite goes in one of these |
| `all.js` | composite suite of every group |
| `props/*.js` | property-based suites; `arbitraries.js` holds their generators and oracles |
| `all_props.js` | composite suite of the property-based suites |
| `all_shake.js` | tree-shaking tests; needs bun as the bundler |
| `elements.js`, `elements.html` | tests of `src/elements`, and the page that runs them; they need a browser |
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

## Browser tests

`test:browser` runs `elements.html` in Chrome or Chromium, and then in Firefox, headless. To see the tests run, or for
another browser, serve the repository root over HTTP and open `/test/elements.html` (`?filter=text` narrows the run).
For a browser that can't be watched, `node scripts/test-browser.mjs --serve` prints an address to open there, on all
network interfaces, and then the result that the page sends back.
