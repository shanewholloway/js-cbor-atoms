// Size of the bundle of `encode` plus `decode` of each library: `bun size.js atoms cborg`.
// By Bun, for browsers, so with what it adds for `Buffer` and streams where a library needs them.
import { brotliCompressSync } from 'node:zlib' // at its highest level, by default
import { fileURLToPath } from 'node:url'

const entry = fileURLToPath(new URL('./__size_entry.js', import.meta.url)) // in memory only

const res = {}
for (let name of process.argv.slice(2)) {
  // only the codec of `records`, for what is composed by hand
  let use = /by-hand|unchecked/.test(name) ? '{records}' : /untagged/.test(name) ? '{encode}' : '{encode, decode}'
  try {
    let {outputs: [out]} = await Bun.build({
      entrypoints: [entry], target: 'browser', minify: true,
      external: ['node:crypto'], // cbor-codec imports it only where there is no global `crypto`
      files: {[entry]: `import ${use} from './libs/${name}.js'; globalThis.x = ${use}`},
    })
    let min = Buffer.from(await out.arrayBuffer())
    res[name] = {minified: min.length, brotli: brotliCompressSync(min).length}
  } catch (err) { res[name] = {error: String(err.message)} }
}
console.log(JSON.stringify(res))
