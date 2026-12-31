import { bind_encoder, encode_with, by_typenames, obj_types, w_untagged } from '../../src/encoder.js'

export const encode = /* @__PURE__ */ bind_encoder({
  __proto__: by_typenames, obj_types: [...obj_types, [Object, w_untagged]],
}, encode_with)
