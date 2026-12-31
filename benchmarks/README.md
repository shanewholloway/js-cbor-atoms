# Benchmarks

Compares this checkout of cbor-atoms with other CBOR libraries, and with `JSON`. They are here to show
where our own time goes, so that we can improve it, before anything else.

The folder has its own `package.json` and lockfile. The library and its tests need nothing from here.

```sh
mise run bench:quick      # node, rough, a few libraries and data sets, in under a minute
mise run bench            # node, all of them, in some 15 minutes
mise run bench:compare results/before results/after
mise run bench:html       # writes results/RESULTS.html again from results.json, or in the folder given
mise run bench:profile    # which of our functions take the time and memory
```

Results are written to `results/RESULTS.html`, as graphs, and with more detail to `results/results.json`. Each run
replaces them, unless you give another folder with `--out`. Git ignores `results/`. These two files have
no user or host name, and no full paths, but the `.cpuprofile` files of the profiler do: check before you
share one.

## Options

| option | for |
|---|---|
| `--lib=atoms,cborg` | only these rows, as named in [libs/index.js](./libs/index.js) |
| `--data=records,ints` | only these data sets, as named in [data.js](./data.js) |
| `--runtime=node,bun,deno` | these runtimes, one after the other; node by default |
| `--cpus=0,2` | only these CPUs, by `taskset`, on Linux |
| `--out=results/before` | another folder for the results, relative to `benchmarks/` |

Include `json` in `--lib`, or there are no multiples of JSON.

Use `--cpus` where some CPUs are faster than others, as in many laptops, or a result may depend more on
where it ran than on the library. Give two of the fast ones that are on different cores, as the runtime
also collects garbage and compiles on other threads. `lscpu -e` lists them: those with the same number under
CORE are two threads of one core, which slow each other down.

## Comparing two versions

```sh
mise run bench:quick --cpus=0,2 --out=results/before
# change something
mise run bench:quick --cpus=0,2 --out=results/after
mise run bench:compare results/before results/after
```

It says `no change` unless the difference is larger than how far the rounds of either run were apart, and
than 5%. What runs beside it still counts as a change, if it slows down all of one run: when `json` changed too,
or the load average differs, run both again. For small differences, leave out `:quick`.

## Profiling

`bench:profile` prints the functions with the most time of their own, then the lines, then the functions
that allocate the most. It profiles `encode` and `decode` of the `records`, or:

```sh
mise run bench:profile --lib=atoms-by-hand --data=ints --direction=encode --top=20
```

It also writes a `.cpuprofile` to `results/`, which the DevTools of Chrome open, in the Performance panel.
Time in a built-in without a place of its own is listed with the function that called it. Some built-ins,
such as `Array.prototype.flat`, are not listed, and count as time of their caller.

## Reading the results

- A bar is the median time of one call, for the whole data set: shorter is better. Its label, **x JSON**, is
  that divided by the time of `JSON.stringify` or `JSON.parse` for the same data, which is the dashed line:
  2.0x takes twice as long. Where JSON can't hold the data, the label is in ms.
- Each graph has a scale of its own, so compare lengths only within one. A bar with a break in it is longer
  than it is drawn, so that it doesn't flatten the others: go by its label.
- Point at a bar for its time and rounds, or open **Numbers** for all of them.
- `json` works on strings, which is what most code uses. `json-bytes` also converts to and from UTF-8, as
  CBOR libraries have to, so it is the fairer comparison.
- There are three rounds, or two in quick mode, each in a new process, and the fastest counts, as other
  work only ever makes one slower. The line after a bar, and **rounds**, are how much slower the
  slowest was: results that are closer together than that may well be the same. When it is much, the machine was busy.
- `check.js` runs first. What a library gets wrong, or throws for, is listed under the graph, and not timed.
- `atoms-by-hand` relies on the shape of the data: it reads the fields only in the order it wrote them, and
  throws for any other key. `atoms-keys-unchecked` doesn't look at the keys, so other fields would
  give wrong values without an error. Don't read data that way: the row shows what the keys cost.

How it is measured: [tinybench](https://github.com/tinylibs/tinybench), after a warm-up, with each library
in a process of its own, never two at once. Results are kept in a global, so that no call can be left out.

## What is not fair

- All decode the same bytes, written by cbor-atoms without tag 275, with floats of 32 bits where exact, and
  dates as text, in tag 0. `atoms-275`, `cbor-x-records` and JSON decode what they wrote themselves.
- Libraries write different bytes for the same data. Dates are the clearest case: text in tag 0 here, a
  number in tag 1 for most others, which is less work and shorter. cborg also sorts the keys of maps.
- `atoms` gives a `Map` for a map without a tag, where others give an object. `atoms-275` gives objects.
- All have their default settings. With options, some would support more, or be faster.
- BigInts beyond 64 bits are left out: they need tags 2 and 3, and support for any tag is optional.
- cbor-x gives a `BigInt` for some integers that a number could hold. That counts as right, but is noted, as
  are objects with their keys in another order.
- Nothing reads the values that `decode` gives, except for the check. A library that put off the work until a
  value is read would look faster than it is.
- cbor-x, cbor and json-pack return a view of a larger buffer from `encode`. From `decode`, all but cborg give byte
  strings as views of the input.
- cbor-js takes only an `ArrayBuffer`. Making that is not timed.
- A process runs all data sets of a library in turn, so its code is optimized for the mix of them.
- What a library writes is read back by our own reader to check it, and so is what we write. The tests of
  the library check that one against RFC 8949.
- Sizes are of what a bundler keeps for `encode` and `decode`. For `cbor`, that includes `Buffer` and
  streams, which node has built in.

## Files

| file | for |
|---|---|
| `libs/*.js` | one row each: its `encode` and `decode` |
| `data.js` | the data sets, from fixed seeds |
| `common.js` | the bytes that all decode, and the reader of what they write |
| `check.js` | whether one library gets the data sets right, and what else it supports |
| `bench.js` | times one library |
| `size.js` | sizes of bundles, by Bun |
| `run.js` | runs all of these, and writes the results |
| `report.js` | the graphs, as HTML |
| `compare.js` | what changed between two runs |
| `profile.js` | the profiler, for node |
