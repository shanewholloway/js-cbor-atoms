import { bind_encoder, by_typenames, obj_types, untagged } from '../../src/encoder.js'

export const encode = /* @__PURE__ */ bind_encoder({
  __proto__: by_typenames, obj_types: [...obj_types, [Object, untagged]],
})
