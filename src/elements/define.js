// Defines the tags of all elements, for pages without a bundler, or only of those that its own address names:
//
//     <script type="module" src="…/elements/define.js"></script>
//     <script type="module" src="…/elements/define.js?hex&diag=my-diag"></script>
//
// The second is <cbor-hex> and <my-diag>, and loads only those two. `scan` also defines the others that it is made of. It throws for a
// name that is none of these, and as customElements.define does, such as for a tag that is taken. Without names, it skips what is taken.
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
  edit: async () => (await import('./edit.js')).Edit,
  input: async () => (await import('./input.js')).Input,
  details: async () => (await import('./details.js')).Details,
  scan: async () => (await import('./scan.js')).Scan,
}

if (globalThis.customElements) { // not on a server
  let asked = new URL(import.meta.url).searchParams, is_all = !asked.size
  if (is_all) for (let name in ELEMENTS) asked.append(name, '') // also where a CDN drops the query
  let names = new Set(asked.keys())
  if (names.size < asked.size) throw new TypeError() // a name twice, and a class has only one tag
  for (let name of names) if (!Object.hasOwn(ELEMENTS, name)) throw new TypeError() // not an element
  if (names.has('scan')) for (let name of ['hex', 'table', 'input', 'details']) names.add(name)

  let list = Object.keys(ELEMENTS).filter(name => names.has(name)), classes = await Promise.all(list.map(name => ELEMENTS[name]()))
  for (let [i, name] of list.entries()) {
    let cls = classes[i], tag = asked.get(name) || `cbor-${name}`
    // what only `scan` needs may have a tag by another script
    if ((is_all || !asked.has(name)) && customElements.getName(cls)) continue
    // `scan` can't be made without a tag for each of its parts
    if (is_all && (customElements.get(tag) || Object.values(/** @type {any} */ (cls).parts ?? {}).some(part => !customElements.getName(part)))) continue
    customElements.define(tag, cls)
  }
}

export {}
