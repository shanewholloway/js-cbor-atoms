// All but COSE: `encode` and `decode` for any value, and each module as a namespace. Bundlers
// keep only what is used, as from the modules themselves.
export * as tags from './tags.js'
export * as diag from './decode_diag.js'
export * as decoder_streams from './decoder_streams.js'
export * as decoder from './decoder.js'
export * as encoder_streams from './encoder_streams.js'
export * as encoder from './encoder.js'
export {default as decode} from './decoder.js'
export {default as encode} from './encoder.js'
