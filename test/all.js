// Composite suite: the single entry point every adapter registers.
// Individual suites remain importable on their own (e.g. ./suites/vectors.js).
export * as 'RFC 8949 Appendix A' from './suites/vectors.js'
export * as 'encode atoms' from './suites/atoms.js'
export * as 'encode()' from './suites/encode.js'
export * as 'encode() with tags' from './suites/encode_with_tags.js'
export * as 'tags' from './suites/tags.js'
export * as 'decode()' from './suites/decode_value.js'
export * as 'decode atoms' from './suites/decode_atoms.js'
export * as 'indefinite-length strings' from './suites/indefinite_strings.js'
export * as 'atom stream' from './suites/atom_stream.js'
export * as 'diagnostic notation' from './suites/decode_diag.js'
export * as 'flatten and concat' from './suites/flatten.js'
export * as 'package' from './suites/package.js'
