// Defines the tags of the elements that its own address names, for pages without a bundler:
//
//     <script type="module" src="…/elements/define.js?hex&diag=my-diag"></script>
//
// That is <cbor-hex> and <my-diag>, and loads only those two. `scan` also defines the others that it is made of. It throws for a
// name that is none of these, for no name at all, and as customElements.define does, such as for a tag that is taken.
// Not by what is after a #: Chrome gives a cached module the # that it was first loaded with, also on another page.

/** What `<cbor-scan>` is made of comes before it. @type {{[name: string]: () => Promise<CustomElementConstructor>}} */
const ELEMENTS = {
  'hex-core': async () => (await import('./hex_core.js')).HexCore,
  'diag-core': async () => (await import('./diag_core.js')).DiagCore,
  'table-core': async () => (await import('./table_core.js')).TableCore,
  'input-core': async () => (await import('./input_core.js')).InputCore,
  link: async () => (await import('./link.js')).Link,
  diag: async () => (await import('./diag.js')).Diag,
  hex: async () => (await import('./hex.js')).Hex,
  table: async () => (await import('./table.js')).Table,
  input: async () => (await import('./input.js')).Input,
  details: async () => (await import('./details.js')).Details,
  scan: async () => (await import('./scan.js')).Scan,
}

if (globalThis.customElements) { // not on a server
  let asked = new URL(import.meta.url).searchParams, names = new Set(asked.keys())
  if (!names.size) throw new TypeError() // no name: some CDNs drop the query
  if (names.size < asked.size) throw new TypeError() // a name twice, and a class has only one tag
  for (let name of names) if (!Object.hasOwn(ELEMENTS, name)) throw new TypeError() // not an element
  if (names.has('scan')) for (let name of ['hex', 'table', 'input', 'details']) names.add(name)

  let list = Object.keys(ELEMENTS).filter(name => names.has(name)), classes = await Promise.all(list.map(name => ELEMENTS[name]()))
  for (let [i, name] of list.entries()) {
    // what only `scan` needs may have a tag by another script
    if (asked.has(name) || !customElements.getName(classes[i])) customElements.define(asked.get(name) || `cbor-${name}`, classes[i])
  }
}

export {}
