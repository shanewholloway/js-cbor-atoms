// How many bytes a program takes after Rollup and terser, minified only: as site/lib/shake.js does in the page of
// the examples, with the same versions and options, so that the numbers agree.
import { readFileSync } from 'node:fs'
import { brotliCompressSync } from 'node:zlib'
import { dirname, resolve } from 'node:path'
import { rollup } from '@rollup/browser'
import { minify } from 'terser'

/**
 * @param {string} code a module, which may import from 'cbor-atoms'; what it exports is kept
 * @param {string} src the folder that is `cbor-atoms/`
 */
export const size_of = async (code, src) => (await sizes_of(code, src)).minified

/** The same, and how many after brotli at its highest level. @type {(code: string, src: string) => Promise<{minified: number, brotli: number}>} */
export async function sizes_of(code, src) {
  let bundle = await rollup({input: 'program', onwarn() {}, plugins: [{
    name: 'files',
    resolveId: (id, from) => 'program' === id ? id
      : 'cbor-atoms' === id ? resolve(src, 'index.js')
      : id.startsWith('cbor-atoms/') ? resolve(src, id.slice(11))
      : resolve(dirname(from), id),
    load: id => 'program' === id ? code : readFileSync(id, 'utf8'),
  }]})
  let {output: [{code: shaken}]} = await bundle.generate({format: 'es', inlineDynamicImports: true})
  let min = Buffer.from((await minify(shaken, {module: true})).code)
  return {minified: min.length, brotli: brotliCompressSync(min).length}
}
