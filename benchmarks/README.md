# Benchmarks

Compares this checkout of cbor-atoms with other CBOR libraries. They are here to show
where our own time goes, so that we can improve it, before anything else, and how much code that takes.

The folder has its own `package.json` and lockfile. The library and its tests need nothing from here.
The library is imported as `cbor-atoms`, which is a link to this checkout.

```sh
mise run bench:quick      # node, rough, a few libraries and data sets, in under a minute
mise run bench            # node, all of them, in some 15 minutes
mise run bench:docker     # the same on other machines, with the packed library
mise run bench:compare results/before results/after
mise run bench:html       # writes results/RESULTS.html again from results.json, or in the folder given; or from a RESULTS.html itself
mise run bench:profile    # which of our functions take the time and memory
```

Results are written to `results/RESULTS.html`, as graphs, and with more detail to `results/results.json`. The site shows a copy of
the first: `cp results/RESULTS.html ../site/benchmarks.html`. Each run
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
than 5%. What runs beside it still counts as a change, if it slows down all of one run: when the other libraries changed too,
or the load average differs, run both again. For small differences, leave out `:quick`.

## On other machines

`bench:docker` runs the benchmarks on several Linux machines at once. Each is a context of Docker, as
`docker context ls` lists them. It takes `--quick`, `--lib`, `--data` and `--runtime`, as above, and:

| option | for |
|---|---|
| `--box=hsvr-1,hsvr-2` | these contexts; `hsvr-1`, `hsvr-2` and `hsvr-3` by default |
| `--ref=main` | the library as of this branch, tag or commit; the checkout by default, with what isn't committed yet |
| `--cpus=2,3` | the CPUs to use; by default one of each of the last two cores |
| `--out=results/before` | where each box gets a folder for its results, such as `results/before/hsvr-1/` |

It packs the library, and on each box builds an image with it, and with the versions of node, bun, deno and pnpm in
`mise.toml`. The build has a smoke test, which `mise run test:pack` runs here, without Docker: it installs the
package in an empty project, tries every entry of it on each runtime, and checks the types. If that fails,
nothing is timed. As with npm, untracked files in `src/` and `docs/` are packed too, and so sent to the boxes.

If `mise run test:browser` runs on a box, this waits until that is done, for 5 minutes at most. Tests don't begin on a box with a benchmark.
A box is left out if it can't be reached, has such a run already, or uses more than 10% of its CPUs for
something else. The output says so, and the others go on. Results of an earlier run stay in its folder: `bench:compare`
shows when each run was. Two runs that begin on a box at the same moment may both stop.

What stays on a box is one image, `cbor-atoms-bench`, which the next build replaces, and the cache of the build. The
container has the same name, and no network. It removes itself at its end, also when the connection is lost. Ctrl-C
removes it within a few seconds, even if the prompt is back sooner.

To compare two versions, run both on all boxes, and count only the changes that the boxes agree on:

```sh
mise run bench:docker --ref=main --out=results/before
mise run bench:docker --out=results/after
mise run bench:compare results/before/hsvr-1 results/after/hsvr-1   # and so on, for each box
```

For a first look, run them on two boxes at the same time, in two terminals. Then a difference may also come
from the boxes: with the same version on two that are identical, some 1 in 100 timings counts as a change.

```sh
mise run bench:docker --box=hsvr-1 --ref=main
mise run bench:docker --box=hsvr-2
mise run bench:compare results/hsvr-1 results/hsvr-2
```

With `--ref`, only the library is of that version: the benchmarks are those of the checkout. Rows that use what
that version doesn't have fail, and the results say why: before 71efc27, those are `atoms-by-hand` and
`atoms-keys-unchecked`. Each version also writes the bytes that are decoded, which can differ: before 1015026, objects
have a tag.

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

- The table at the top says when it ran, on what machine, and with which versions. Of a CPU, cores, speed and cache come from
  `lscpu`, so they are missing on a Mac.
- A bar is the median time of one call, for the whole data set, in microseconds (μs): shorter is better.
- Click a row to compare with it: it becomes 1.0x, and all others in that table multiples of it, so 2.0x takes twice as long, or is
  twice as large. Click it again for the numbers themselves. A column where that row has no number stays as it is.
- Click the title of a column to sort by it, shortest first, and again for the order from before. The runtimes of a library stay
  together, and the best of those that are shown counts. Libraries without a number there come last.
- Each library has a row for each runtime that was measured. The boxes at the top hide those of a runtime, and change no
  numbers.
- Each column has a scale of its own, so compare lengths only within one. A bar with a break in it is longer
  than it is drawn, so that it doesn't flatten the others: go by its label.
- **encode code** and **decode code** are what a bundler keeps to go from that data set to bytes, or back, with
  as little of the other direction as the bundler can: minified, and compressed with brotli. It is the same in each
  graph for a library whose one `encode` takes any value, but not for `atoms-by-hand`, which has only the atoms that
  the data needs.
- A library has no code shown for what it gets wrong,
  or throws for: code that can't do the work would look small. Where measuring a size failed, it says so, and the reason
  is under **Size**.
- Compressed sizes vary by a few bytes, as the minifier picks different names. `encode_text_short` and
  `encode_text_long` of `atoms-by-hand` are the same function, but have 700 and 697 with brotli.
- **output** is the number of bytes that `encode` writes.
- Point at a bar for more: rounds for a time, and the size minified and with zstd for code. Or open **Numbers** for
  all of them.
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

- All decode the same bytes, written by cbor-atoms, with floats of 32 bits where exact, and dates as text, in
  tag 0. `cbor-x-records` decodes what it wrote itself.
- Libraries write different bytes for the same data. Dates are the clearest case: text in tag 0 here, a
  number in tag 1 for most others, which is less work and shorter. cborg also sorts the keys of maps.
- `atoms` looks at the keys of each map: it gives an object when all are text, and none is repeated or `__proto__`,
  else a `Map`. `atoms-core` always gives a `Map`, which takes longer to make than an object with a few keys.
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
- Sizes are of bundles for browsers. For `cbor`, that includes stand-ins for `Buffer` and streams, which node has
  built in. For `cbor-x`, it leaves out the native code, so it is the same as `cbor-x-js`.
- Bundled like that, `cbor` silently cuts off what it encodes for `records`, `text_long` and `bytes`: 32,785 bytes instead
  of 207,655 for `bytes`, when run in node with Bun's stand-ins for streams and `Buffer`. Its size is shown anyway, as
  the check runs the version for node, which is right.
- `cbor-atoms`, `cborg` and `json-pack` are the only ones that a bundler splits well by direction. For `cbor`, `cbor-codec`,
  `cbor-js` and `cbor2`, it keeps nearly all for either one, and for `cbor-x` when encoding, as its `Encoder` extends its
  `Decoder`. `cbor-x-records` uses one `Encoder` for both.
- For one direction of `cbor-x` and `json-pack`, the code is that of their own module for it, as `APART` in
  [libs/index.js](./libs/index.js) says. `cbor2` has such modules too, but these do less than what is timed: they leave out
  dates, maps, and other tags. For plain data, they would be smaller.
- What the caller adds is not counted, such as making an `ArrayBuffer` for cbor-js. The code of `atoms-by-hand` does
  include its writers and readers for the shape of the data, which others leave to whoever checks what they decode.

## Files

| file | for |
|---|---|
| `libs/*.js` | one row each: its `encode` and `decode`, or one of these for each data set, as `encode_ints` |
| `data.js` | the data sets, from fixed seeds |
| `common.js` | the bytes that all decode, and the reader of what they write |
| `check.js` | whether one library gets the data sets right, and what else it supports |
| `bench.js` | times one library |
| `size.js` | sizes of bundles, by Bun, for each direction and for both; the rest runs without it |
| `run.js` | runs all of these, and writes the results |
| `docker.js`, `Dockerfile` | runs it on other machines, which get only the files that `../.dockerignore` lists; by `../scripts/docker.mjs`, as `test:browser` is too |
| `report.js` | the graphs, as HTML |
| `compare.js` | what changed between two runs |
| `profile.js` | the profiler, for node |
