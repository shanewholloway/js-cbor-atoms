// Whether a library gets each data set right, and what else it supports: `node check.js atoms`.
// Prints JSON: `{sets: {[set]: {encode, decode, bytes}}, supports: {[feature]: {encode, decode}}}`,
// each 'ok', 'ok: ..' with what is different, 'wrong: ..', 'throws ..', or undefined if not there.
//
// What a library writes is read back by the reader of common.js, which is ours, or by its own if it is
// `own`. What cbor-atoms writes is read by ours too, which its tests check against RFC 8949.
import { fileURLToPath } from 'node:url'
import { load, codec } from './libs/index.js'
import { read, write, task, as_u8 } from './common.js'
import { SETS, data } from './data.js'

const kind = v => null === v ? 'null' : 'object' !== typeof v ? typeof v
  : Object.getPrototypeOf(v)?.constructor?.name ?? 'Object'
const brief = v => Object.is(v, -0) ? '-0' : 'bigint' === typeof v ? `${v}n`
  : 'string' === typeof v ? JSON.stringify(v.slice(0, 16)) : /number|boolean/.test(typeof v) ? String(v)
  : kind(v).replace('CBORMap', 'Map')

/** Throws, with how `got` is different from `want`. Adds to `notes` what is only another form. */
function same(want, got, notes) {
  const fail = (g=brief(got), w=brief(want)) => { throw new Error(`${g} for ${w}`) }
  if ('number' === typeof want && 'bigint' === typeof got && want == got) return void notes.add('BigInt for some numbers')
  if ('object' !== typeof want || !want) return Object.is(want, got) || fail()
  if (null === got || 'object' !== typeof got) fail()

  if (want instanceof Date) return got instanceof Date && +want === +got || fail()
  if (want instanceof URL) return got instanceof URL && want.href === got.href || fail()
  if (ArrayBuffer.isView(want)) {
    // a Buffer is a Uint8Array; any other kind of array has to be the same
    if (want instanceof Uint8Array ? !(got instanceof Uint8Array || got instanceof ArrayBuffer) : kind(want) !== kind(got)) fail()
    if (got instanceof ArrayBuffer) notes.add('ArrayBuffer for bytes')
    let a = as_u8(want), b = as_u8(got)
    return a.length === b.length && a.every((v, i) => v === b[i]) || fail('other bytes')
  }
  if (Array.isArray(want)) {
    if (!Array.isArray(got)) fail()
    if (want.length !== got.length) fail(`${got.length} items`, want.length)
    return want.forEach((v, i) => same(v, got[i], notes))
  }
  if (want instanceof Set) return got instanceof Set ? same([...want], [...got], notes) : fail()
  // a Map, or an object, whose keys are text
  if (want instanceof Map ? !(got instanceof Map) : !(got instanceof Map) && 'Object' !== kind(got)) fail()
  if (!(want instanceof Map) && got instanceof Map) notes.add('Map for object')
  const pairs = z => z instanceof Map ? [...z] : Object.entries(z)
  want = pairs(want); got = pairs(got)
  if (want.length !== got.length) fail(`${got.length} keys`, want.length)
  let values = new Map(got)
  want.forEach(([k, v], i) => {
    if (!values.has(k)) fail('other keys', brief(k))
    if (k !== got[i][0]) notes.add(OTHER_ORDER)
    same(v, values.get(k), notes)
  })
}
const OTHER_ORDER = 'keys in another order'

const attempt = fn => {
  let notes = new Set(), res
  try { res = fn(notes) }
  catch (err) {
    let why = String(err?.message ?? err).split('\n')[0].slice(0, 60)
    return err?.different ? `wrong: ${why}` : `throws ${err?.name ?? 'a value'}${why && `: ${why}`}`
  }
  return notes.size ? `ok: ${[...notes]}` : res ?? 'ok'
}
const wrong = why => { throw Object.assign(new Error(why), {different: true}) }
const compare = (want, got, notes) => {
  try { same(want, got, notes) }
  catch (err) { throw Object.assign(err, {different: true}) }
}

const size = v => 'string' === typeof v ? new TextEncoder().encode(v).length : v.byteLength
const copy = v => 'string' === typeof v ? v : as_u8(v).slice()

/** Leaves only what `encode` itself did: the rest is how the reader gives it. */
const only_order = notes => { for (let note of notes) if (OTHER_ORDER !== note) notes.delete(note) }

// Each is called twice with the same input, to find one that changes it. What it gives is compared
// with data that is newly made, after both calls.
function check_set(lib, set) {
  let res = {}
  const {decode: own} = codec(lib, set)
  const enc = task(lib, 'encode', set)
  if (enc.fn && 'decode' !== lib.only)
    res.encode = attempt(notes => {
      let twice = [0, 1].map(() => {
        let u8 = enc.fn(enc.v)
        return u8 ? copy(u8) : wrong(`gave ${brief(u8)}`) // copied, as some reuse one buffer
      })
      res.bytes = size(twice[0])
      for (let u8 of twice) compare(data(set), lib.own ? own(u8) : read(u8), notes)
      only_order(notes)
      try { same(data(set), enc.v, new Set()) } catch { wrong('changes its input') }
    })
  if (own)
    res.decode = attempt(notes => {
      let dec
      try { dec = task(lib, 'decode', set) }
      catch (err) { wrong(`no input, as its encode throws ${err?.name}`) }
      let before = copy(dec.v)
      for (let v of [0, 1].map(() => dec.fn(dec.v))) {
        try { compare(data(set), v, notes) }
        catch (err) {
          if (!lib.keeps_tags) throw err
          compare(data(set), read(write(v)), notes) // each `Tag` as what it stands for
          notes.add('Tag for each tag')
        }
      }
      if ('string' !== typeof before && as_u8(dec.v).some((b, i) => b !== before[i])) wrong('changes its input')
    })
  return res
}


//////////////////////////////////////////////////////
// What else is supported

const hex = s => Uint8Array.from(s.replaceAll(' ', '').match(/../g), b => parseInt(b, 16))
const throws = fn => { try { fn() } catch { return } wrong('accepted') }
/** Whether `v` is an object with the number `n`, such as that of a tag, whatever its class. */
const has = (v, n) => 'object' === typeof v && Object.values(Object(v)).some(x => n == x)

// value, and the bytes of it to decode; `encode: 0` when there is nothing to write
const FEATURES = {
  'undefined': {v: undefined, u8: 'f7'},
  'NaN, Infinity': {v: [NaN, Infinity, -Infinity], u8: '83 f97e00 f97c00 f9fc00'},
  '-0': {v: -0, u8: 'f98000'},
  '16-bit float': {v: 1.5, u8: 'f93e00', encode: 0},
  '64-bit integer': {v: 2n**63n, u8: '1b8000000000000000'},
  'Date, tag 0': {v: new Date(1363896240000), u8: 'c074323031332d30332d32315432303a30343a30305a'},
  'Date, tag 1': {v: new Date(1363896240000), u8: 'c11a514b67b0', encode: 0},
  'URL, tag 32': {v: new URL('http://www.example.com/'), u8: 'd82077687474703a2f2f7777772e6578616d706c652e636f6d2f'},
  'Map with integer keys': {v: new Map([[1, 2], [3, 4]]), u8: 'a201020304'},
  'Set, tag 258': {v: new Set([1, 2]), u8: 'd90102820102'},
  'byte string': {v: Uint8Array.of(1, 2), u8: '420102'},
  'typed array, tag 85': {v: Float32Array.of(1.5), u8: 'd855440000c03f'},
  'indefinite lengths': {v: [[1], 'ab', Uint8Array.of(1, 2)], u8: '83 9f01ff 7f61616162ff 5f41014102ff', encode: 0},
  'text that starts with U+FEFF': {v: '\ufeffa', u8: '64efbbbf61'},
  'key `__proto__`': {v: JSON.parse('{"__proto__":1}'), u8: 'a1695f5f70726f746f5f5f01'},
}
// what has a class of its own in each library: decoded, then written again
const KEPT = {
  'simple value 16': [16, 'f0'],
  'unknown tag': [0x1234, 'd9123401'],
}
// about decoding only
const DECODES = {
  'refuses truncated input': decode => throws(() => decode(hex('8201'))),
  'refuses bytes that follow': decode => throws(() => decode(hex('0101'))),
  'nesting of 10,000 arrays': decode => { decode(new Uint8Array(10_001).fill(0x81).fill(0x80, 10_000)) },
}

function check_features(lib) {
  let {encode, decode} = lib, res = {}
  const input = lib.input ?? (u8 => u8)
  for (let [name, {v, u8, encode: writes}] of Object.entries(FEATURES))
    res[name] = {
      encode: 0 === writes || !encode ? undefined : attempt(notes => {
        let got = read(as_u8(encode(v)).slice())
        compare(v, got, notes)
        only_order(notes)
      }),
      decode: decode && attempt(notes => compare(v, decode(input(hex(u8))), notes)),
    }
  for (let [name, [n, bytes]] of Object.entries(KEPT)) {
    let v
    res[name] = {
      decode: decode && attempt(() => { v = decode(input(hex(bytes))); has(v, n) || wrong(brief(v)) }),
    }
    if (encode && 'ok' === res[name].decode) res[name].encode = attempt(() => {
      let u8 = as_u8(encode(v)).slice()
      u8.toHex() === bytes || wrong(u8.toHex())
    })
  }
  for (let [name, fn] of Object.entries(DECODES))
    res[name] = {decode: decode && attempt(() => fn(u8 => decode(input(u8))))}
  return res
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let [name, ...sets] = process.argv.slice(2), lib = await load(name)
  let res = {native: lib.native, sets: {}, supports: lib.own || !lib.encode ? undefined : check_features(lib)}
  for (let set of sets.length ? sets : SETS)
    res.sets[set] = check_set(lib, set)
  console.log(JSON.stringify(res, null, 1))
}
