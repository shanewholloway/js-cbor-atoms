// Sizes of the bundles of each library: `bun size.js --data=ints,records atoms cborg`.
// By Bun, for browsers, so with what it adds for `Buffer` and streams where a library needs them.
// Prints JSON, each size as `{minified, brotli, zstd}`, or `{error}`:
// - `sizes[name]`: of `encode` plus `decode`; those for `records`, where each data set has its own
// - `code[name][direction]`: of `encode` or `decode` alone; and `code[name]['encode:ints']`, where that
//   data set has its own; of a library that doesn't load, `encode` and `decode` are both `{error}`
import { brotliCompressSync, constants, zstdCompressSync } from 'node:zlib' // brotli is at its highest level by default
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { APART, export_for, load, without_paths } from './libs/index.js'
import { SETS } from './data.js'

const {values: opt, positionals: names} = parseArgs({allowPositionals: true, options: {
  data: {type: 'string', default: SETS.join()},
}})
const entry = fileURLToPath(new URL('./__size_entry.js', import.meta.url)) // in memory only

/** As `{error}`, with where each problem is, which Bun has apart from the message. Ours have no message, only a class. */
const failed = err => {
  let found = (err?.errors ?? [err]).map(e => (e?.position ? `${e.position.file}:${e.position.line}: ` : '') + (e?.message || String(e))).join('\n')
  return {error: without_paths(err?.errors ? `${err.message}: ${found}` : found)}
}

/** Size of these exports of a module, with all that they use. */
async function size(used, from) {
  try {
    let {outputs: [out]} = await Bun.build({
      entrypoints: [entry], target: 'browser', minify: true,
      external: ['node:crypto'], // cbor-codec imports it only where there is no global `crypto`
      files: {[entry]: `import {${used}} from '${from}'; globalThis.x = [${used}]`},
    })
    let min = Buffer.from(await out.arrayBuffer())
    return {
      minified: min.length, brotli: brotliCompressSync(min).length,
      zstd: zstdCompressSync(min, {params: {[constants.ZSTD_c_compressionLevel]: 22}}).length,
    }
  } catch (err) { return failed(err) }
}

const sizes = {}, code = {}
for (let name of names) {
  let lib, from = `./libs/${name}.js`
  try { lib = await load(name) } // only for the names of its exports
  catch (err) {
    let error = sizes[name] = failed(err)
    code[name] = {encode: error, decode: error}
    continue
  }

  sizes[name] = await size(['encode', 'decode'].map(direction => export_for(lib, direction, 'records')).filter(Boolean), from)
  code[name] = {}
  for (let direction of ['encode', 'decode']) {
    if (lib[direction] && (lib.only ?? direction) === direction)
      code[name][direction] = await size(...APART[name]?.[direction] ?? [direction, from])
    for (let set of opt.data.split(',')) {
      let own = `${direction}_${set}`
      if (lib[own]) code[name][`${direction}:${set}`] = await size(own, from)
    }
  }
}
console.log(JSON.stringify({sizes, code}))
