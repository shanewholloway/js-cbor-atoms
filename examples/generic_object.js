// Objects of your own classes, by name, with tag 27 (http://cbor.schmorp.de/generic-object):
// an array of the name of the type, and the arguments to build it with. Whoever writes the
// data chooses the name, so only the types on a list are ever built.
//
//     node examples/generic_object.js  # or: deno run, bun
import { bind_encoder, by_typenames, encode_with, obj_types, w_array, w_tag } from 'cbor-atoms/encoder.js'
import { by_tag_common, decode_with, r_any } from 'cbor-atoms/decoder.js'

/** Tag 27 around the name of a type, and arguments, each encoded by `fn`. */
export const tag_object = (c, name, args, fn) => {
  w_tag(c, 27)
  w_array(c, [name, ...args], fn)
}

/**
 * Decoder for tag 27, of the types in `known`: a Map from each name to a function that checks
 * the arguments, and builds the object. Not a plain object, which would also find names such
 * as `constructor` and `__proto__`.
 */
export const rtag_object = known => content => {
  if (!Array.isArray(content)) throw new TypeError('expected an array')
  let [name, ...args] = content, build = known.get(name)
  if (!build) throw new RangeError('unknown type')
  return build(...args)
}


// The classes, which know nothing of CBOR

export class Point {
  constructor(x, y) { this.x = x; this.y = y }
}
export class Line {
  constructor(from, to) { this.from = from; this.to = to }
}

// Writing: an encoder for each class. `fn` encodes what is inside, also other objects

export const encode = bind_encoder({
  __proto__: by_typenames,
  obj_types: [
    ...obj_types,
    [Point, (c, o, fn) => tag_object(c, 'example/Point', [o.x, o.y], fn)],
    [Line, (c, o, fn) => tag_object(c, 'example/Line', [o.from, o.to], fn)],
  ],
}, encode_with)

// Reading: the list of types. The arguments may be anything, so check them all

const check = ok => { if (!ok) throw new TypeError('bad arguments') }

const r_object = rtag_object(new Map([
  ['example/Point', (x, y, ...more) => {
    check(Number.isFinite(x) && Number.isFinite(y) && !more.length)
    return new Point(x, y)
  }],
  ['example/Line', (from, to, ...more) => {
    check(from instanceof Point && to instanceof Point && !more.length)
    return new Line(from, to)
  }],
]))

// Reads from the inside out, so a Line is given its Points. Other tags are as `decode` gives them.
// With `r_object` in the tables of `by_tag`, an object that is refused would stay a `Tag`
const r_mine = r_any.with({
  tag: (z, ...args) => 27 === z.tag ? r_object(z.body) : by_tag_common(z, ...args),
})

/** Decodes a document, or throws for an object that is not on the list, or not valid. */
export const decode = u8 => decode_with(r_mine, u8)


if (import.meta.main) {
  let u8 = encode({ shape: new Line(new Point(0, 0), new Point(3, 4)) })
  console.log('encoded    ', u8.toHex())
  console.log('decoded    ', decode(u8).shape)

  // written by someone else, who can put anything in it
  let refused = (what, name, ...args) => {
    let u8 = encode_with(c => tag_object(c, name, args, encode.enc))
    try { decode(u8) }
    catch (err) { return console.log(what.padEnd(11), `${err.name}: ${err.message}`) }
    throw new Error(`${what}: was accepted`)
  }
  refused('Function', 'Function', 'return 1')
  refused('__proto__', '__proto__')
  refused('bad Point', 'example/Point', 'a', 1)
  refused('bad Line', 'example/Line', 1, 2)
}
