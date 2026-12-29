// Composite suite of the property-based tests. Separate from all.js because
// these need fast-check from node_modules.
export * as 'encode properties' from './props/encode.js'
export * as 'decode properties' from './props/decode.js'
export * as 'tag properties' from './props/tags.js'
export * as 'roundtrip properties' from './props/roundtrip.js'
export * as 'COSE_Encrypt0 properties' from './props/cose_encrypt0.js'
export * as 'COSE_Key properties' from './props/cose_key.js'
export * as 'CWT properties' from './props/cwt.js'
export * as 'atom stream properties' from './props/atom_stream.js'
export * as 'document stream properties' from './props/doc_stream.js'
