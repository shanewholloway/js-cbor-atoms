// Bundles and minifies a module in the page, with Rollup and terser, to show what of the library is left.
// Both are large, so they are only loaded by the first call.
//
//     let { size, code, modules } = await shake(`export { w_int } from 'cbor-atoms/encoder_core.js'`)
//
// What the code exports is kept, with all it needs. Imports are found by the import map of the page.

const LIBRARY = import.meta.resolve('cbor-atoms/')

let tools
/** Loads Rollup and terser, once; again after it failed. */
export const load_tools = () => tools ??= Promise.all([import('@rollup/browser'), import('terser')])
  .catch(err => { tools = undefined; throw err })

/** The URL that `id` stands for, in a module at the URL `from`. Throws for a name that nothing maps. */
export function resolve(id, from) {
  try { return /^\.{0,2}\//.test(id) ? new URL(id, from).href : import.meta.resolve(id) }
  catch { throw new Error(`Cannot find '${id}'`) }
}

/** `text`, with URLs of the library as the names to import those modules by. */
export const short = text => text.replaceAll(LIBRARY, 'cbor-atoms/')

const sources = new Map() // by URL, promises of text

/** The source of the module at `url`, fetched once. */
export function source_of(url) {
  let z = sources.get(url)
  if (!z) {
    sources.set(url, z = fetch_text(url))
    z.catch(() => sources.delete(url)) // so that another call tries again
  }
  return z
}

async function fetch_text(url) {
  let response
  try { response = await fetch(url) } catch {} // offline, or refused by CORS
  if (!response?.ok) throw new Error(`Cannot load '${short(url)}'${response ? `: ${response.status}` : ''}`)
  return response.text()
}

/**
 * @typedef {object} Shaken
 * @property {number} size   minified, in bytes, not compressed
 * @property {string} code   minified
 * @property {{name: string, exports: string[]}[]} modules   of the library, those with anything left, and
 *   which of their exports; none when only what other modules use inside it is left
 *
 * @param {string} code   an ES module
 * @param {string} [url]   where it is, for its relative imports
 * @returns {Promise<Shaken>}   rejects with a `loc`, `{line, column}`, for an error at a place in `code`
 */
export async function shake(code, url = document.baseURI) {
  let [{ rollup }, { minify }] = await load_tools()
  let entry = `${url}#entry` // `code` may differ from what is at `url`

  let page = {
    name: 'page',
    resolveId: (id, from) => id === entry ? id : resolve(id, from),
    load: id => id === entry ? code : source_of(id),
  }
  let bundle, output
  try {
    bundle = await rollup({ input: entry, plugins: [page], onwarn() {} });
    ({ output: [output] } = await bundle.generate({ format: 'es', inlineDynamicImports: true })) // else what import() loads isn't counted
  } catch (err) { throw plain_error(err, entry) }
  finally { await bundle?.close() }

  // `module` is what @rollup/plugin-terser gives too, for this format
  let { code: min } = await minify(output.code, { module: true })
  return {
    size: new TextEncoder().encode(min).length,
    code: min,
    modules: Object.entries(output.modules)
      .filter(([id, { renderedLength }]) => id.startsWith(LIBRARY) && renderedLength)
      .map(([id, { renderedExports }]) => ({ name: short(id), exports: renderedExports })),
  }
}

// Without what Rollup puts around a message: its place, which is in `loc`, the plugin, and advice about plugins
function plain_error(err, entry) {
  let text = err.message
    .replace(/^\[plugin \w+\] /, '')
    .replace(/^Could not load .*?\(imported by .*?\): /, '')
    .replace(/ \(Note that you need plugins .*\)$/, '')
    .replaceAll(entry, 'this module')
    .replace(/^this module \(\d+:\d+\): /, '')
  let z = new Error(short(text), { cause: err }), { loc } = err
  if (loc && (loc.file ?? err.id) === entry) z.loc = { line: loc.line, column: loc.column }
  return z
}
