// Diagnostic notation: diag, its renderers with color, and the tokens they share.
import vectors from '../vectors/appendix_a.json' with {type: 'json'}
import * as assert from '../assert.js'
import { slow } from '../harness.js'
import { w, from_hex, cat, tag, array, hex_bytes } from '../cbor.js'
import { encode } from '../../src/encoder.js'
import { tag_cbor } from '../../src/tags.js'
import {
  diag, diag_ansi, diag_console, diag_log, iter_diag, diag_tags,
} from '../../src/decode_diag.js'

/** Notation of one item, without the comment at its end. */
const diag1 = (u8, opts) => {
  const s = diag(u8, opts), end = ` /end of item 1, bytes 0..${u8.length}/`
  assert.ok(s.endsWith(end), `no end of item in ${s}`)
  return s.slice(0, -end.length)
}
const cases = (table, opts) => Object.fromEntries(Object.entries(table).map(
  ([h, want]) => [`${h}  ${want}`, () => assert.equal(diag1(from_hex(h), opts), want)]))
const kinds = u8 => Array.from(iter_diag(u8), t => t[0])


//////////////////////////////////////////////////////
// RFC 8949 Appendix A

// Where ours deliberately differs from the notation of the RFC, besides the `/tag/` before
// every tag number
const DIFFERS = {
  // f16 is never what this library writes, nor f64 for these, so they get an indicator;
  // the RFC does not show these in its appendix
  'f90000': '0.0_1', 'f98000': '-0.0_1', 'f93c00': '1.0_1', 'f93e00': '1.5_1',
  'f97bff': '65504.0_1', 'f90001': '5.960464477539063e-8_1', 'f90400': '0.00006103515625_1',
  'f9c400': '-4.0_1', 'f97c00': 'Infinity_1', 'f97e00': 'NaN_1', 'f9fc00': '-Infinity_1',
  'fb7ff0000000000000': 'Infinity_3', 'fb7ff8000000000000': 'NaN_3', 'fbfff0000000000000': '-Infinity_3',
  // bignums are shown as the tags they are
  'c249010000000000000000': "/tag/ 2 (h'010000000000000000')",
  'c349010000000000000000': "/tag/ 3 (h'010000000000000000')",
  // embedded CBOR is shown as such
  'd818456449455446': '/tag/ 24 (<< /embedded CBOR, 5 bytes/ "IETF" >>)',
}
// Where the upstream `decoded` loses what the notation has, and it has no `diagnostic`
const NOTATION = {
  '1bffffffffffffffff': '18446744073709551615', '3bffffffffffffffff': '-18446744073709551616',
  'fa47c35000': '100000.0', 'fb7e37e43c8800759c': '1.0e+300',
  '9fff': '[_ ]', '9f018202039f0405ffff': '[_ 1, [2, 3], [_ 4, 5]]',
  '9f01820203820405ff': '[_ 1, [2, 3], [4, 5]]', '83018202039f0405ff': '[1, [2, 3], [_ 4, 5]]',
  '83019f0203ff820405': '[1, [_ 2, 3], [4, 5]]',
  '9f0102030405060708090a0b0c0d0e0f101112131415161718181819ff':
    '[_ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]',
  'bf61610161629f0203ffff': '{_ "a": 1, "b": [_ 2, 3]}', '826161bf61626163ff': '["a", {_ "b": "c"}]',
  '7f657374726561646d696e67ff': '(_ "strea", "ming")',
  'bf6346756ef563416d7421ff': '{_ "Fun": true, "Amt": -2}',
}
const REJECTED = ['f818']

export const appendix_a = Object.fromEntries(vectors.map(({ hex, decoded, diagnostic }) => [hex, () => {
  const u8 = from_hex(hex), opts = { width: Infinity }
  if (REJECTED.includes(hex))
    return assert.ok(diag(u8, opts).startsWith('/error at byte 0: '))
  const got = diag1(u8, opts), want = DIFFERS[hex] ?? diagnostic?.replace(/^(\d+)\(/, '/tag/ $1 (') ?? NOTATION[hex]
  if (want !== undefined) assert.equal(got, want)
  else assert.equal(JSON.stringify(JSON.parse(got)), JSON.stringify(decoded))
}]))


//////////////////////////////////////////////////////
// Values and how they were encoded

export const numbers = cases({
  'fa3fc00000': '1.5', 'fb3ff8000000000000': '1.5_3', 'fb3ff199999999999a': '1.1',
  'fa3f800000': '1.0', 'fa80000000': '-0.0', 'fb8000000000000000': '-0.0_3',
  'fa7fc00000': 'NaN', 'fa7f800000': 'Infinity', 'faff800000': '-Infinity',
  '1b001fffffffffffff': '9007199254740991', '1b0020000000000001': '9007199254740993',
  '3b001fffffffffffff': '-9007199254740992',
})

export const encoding_indicators = cases({
  '1817': '23_0', '1818': '24', '1900ff': '255_1', '190100': '256',
  '1a0000ffff': '65535_2', '1a00010000': '65536', '1b00000000ffffffff': '4294967295_3',
  '1b0000000100000000': '4294967296', '3800': '-1_0',
  '580107': "h'07'_0", '780161': '"a"_0', '980101': '[_0 1]', '9800': '[_0 ]',
  'b9000101f5': '{_1 1: true}', 'd80101': '/tag/ 1_0 (1)', 'd818580101': '/tag/ 24 (<< /embedded CBOR, 1 byte/ 1 >>_0)',
  'bfff': '{_ }', '9f01ff': '[_ 1]', 'f8ff': 'simple(255)', 'e0': 'simple(0)', 'f7': 'undefined',
})


//////////////////////////////////////////////////////
// Options

export const tags = {
  'none by default'() { assert.equal(diag1(from_hex('c11a514b67b0')), '/tag/ 1 (1363896240)') },
  'from an object, a Map or diag_tags'() {
    for (const tags of [{ 1: 'epoch time' }, new Map([[1, 'epoch time']]), diag_tags])
      assert.equal(diag1(from_hex('c11a514b67b0'), { tags }), '/tag: epoch time/ 1 (1363896240)')
  },
  'after an encoding indicator'() { assert.equal(diag1(from_hex('d80100'), { tags: diag_tags }), '/tag: epoch time/ 1_0 (0)') },
  'numbers beyond 2**53'() {
    const u8 = from_hex('dbffffffffffffffff00'), n = 2n ** 64n - 1n
    for (const tags of [{ [n]: 'last' }, new Map([[n, 'last']])])
      assert.equal(diag1(u8, { tags }), `/tag: last/ ${n} (0)`)
  },
  'cannot end the comment, or control the terminal'() {
    assert.equal(diag1(from_hex('c100'), { tags: { 1: 'a/b\n\x1b[31m\u202e' } }),
      '/tag: a\u2215b\\u000a\\u001b[31m\\u202e/ 1 (0)')
  },
  'diag_tags are all safe as they are'() {
    for (const [n, s] of Object.entries(diag_tags)) assert.ok(/^[\w .-]+$/.test(s), n)
  },
}

const NESTED = encode(new Map([['name', 'Ada'], ['list', [1, 2, 3]], ['deep', new Map([['a', [true, null]], ['b', 'x']])]]))
export const width = {
  'on one line when it fits exactly'() {
    const line = '{"name": "Ada", "list": [1, 2, 3], "deep": {"a": [true, null], "b": "x"}}'
    assert.equal(diag1(NESTED), line)
    assert.equal(diag1(NESTED, { width: line.length }), line)
    assert.ok(diag1(NESTED, { width: line.length - 1 }).includes('\n'))
  },
  'a map in tag 275 has its tag'() {
    assert.equal(diag1(from_hex('d90113a1616101'), { tags: diag_tags }), '/tag: map with text keys/ 275 ({"a": 1})')
  },
  'and so does a map in tag 259': () =>
    assert.equal(diag1(from_hex('d90103a10102'), { tags: diag_tags }), '/tag: map with keys of any type/ 259 ({1: 2})'),
  'breaks only what does not fit, counting the comma after it'() {
    const want = wide => `{
  "name": "Ada",
  "list": [1, 2, 3],
  "deep": ${wide ? '{"a": [true, null], "b": "x"}' : `{
    "a": [true, null],
    "b": "x"
  }`}
}`
    assert.equal(diag1(NESTED, { width: 40 }), want(true))
    assert.equal(diag1(NESTED, { width: 38 }), want(false))
    assert.equal(diag1(encode([[1, 2], 3]), { width: 9 }), '[\n  [1, 2],\n  3\n]')
    assert.equal(diag1(encode([[1, 2], 3]), { width: 8 }), '[\n  [\n    1,\n    2\n  ],\n  3\n]')
  },
  'indefinite lengths and embedded CBOR'() {
    assert.equal(diag1(from_hex('9f0102ff'), { width: 0 }), '[_\n  1,\n  2\n]')
    assert.equal(diag1(from_hex('d818420102'), { width: 0 }), '/tag/ 24 (<< /embedded CBOR, 2 bytes/\n  1,\n  2\n>>)')
  },
  'empty containers are never broken'() { assert.equal(diag1(from_hex('9fff'), { width: 0 }), '[_ ]') },
}

export const max_bytes = {
  'shortens above 64 by default, with the length'() {
    assert.equal(diag1(hex_bytes('ab'.repeat(64))), `h'${'ab'.repeat(64)}'`)
    assert.equal(diag1(hex_bytes('ab'.repeat(65))), `h'${'ab'.repeat(64)}...' /65 bytes/`)
  },
  'can be chosen'() {
    assert.equal(diag1(hex_bytes('010203'), { max_bytes: 2 }), "h'0102...' /3 bytes/")
    assert.equal(diag1(hex_bytes('01'), { max_bytes: 0 }), "h'...' /1 byte/")
    assert.equal(diag1(hex_bytes(''), { max_bytes: 0 }), "h''")
  },
  'in full for Infinity, or an explicit null or undefined'() {
    for (const max_bytes of [Infinity, null, undefined])
      assert.equal(diag1(hex_bytes('ab'.repeat(65)), { max_bytes }), `h'${'ab'.repeat(65)}'`)
  },
  'not for text'() { assert.equal(diag1(encode('a'.repeat(99)), { max_bytes: 1 }), `"${'a'.repeat(99)}"`) },
}

export const input = {
  'an ArrayBuffer, or a view with an offset'() {
    assert.equal(diag(Uint8Array.of(0x81, 1).buffer), '[1] /end of item 1, bytes 0..2/')
    assert.equal(diag1(from_hex('ff83fb3ff199999999999a4107f5').subarray(1)), "[1.1, h'07', true]")
  },
  'start'() {
    assert.equal(diag(Uint8Array.of(0xff, 1), { start: 1 }), '1 /end of item 1, bytes 1..2/')
    assert.equal(diag(Uint8Array.of(1), { start: 1 }), '')
    for (const start of [-1, 2, 0.5, NaN])
      assert.throws(() => diag(Uint8Array.of(1), { start }), RangeError, `start ${start}`)
  },
  'empty gives nothing'() {
    const u8 = new Uint8Array(0)
    assert.equal(diag(u8), '')
    assert.equal(diag_ansi(u8), '')
    assert.equal(diag_console(u8).join(), '')
    assert.equal([...iter_diag(u8)].length, 0)
  },
  'of another type throws'() {
    for (const v of [null, undefined, '00', [1], new Uint16Array(1)]) assert.throws(() => diag(v), TypeError)
  },
}


//////////////////////////////////////////////////////
// Sequences, errors and embedded CBOR

export const sequences = {
  'the end of every item is marked, with its bytes'() {
    assert.equal(diag(from_hex('01820203f5')),
      '1, /end of item 1, bytes 0..1/\n[2, 3], /end of item 2, bytes 1..4/\ntrue /end of item 3, bytes 4..5/')
  },
}

export const errors = {
  'after all that was read'() {
    assert.equal(diag(from_hex('0182016161a10219')), `1, /end of item 1, bytes 0..1/
[1, "a"], /end of item 2, bytes 1..5/
{
  2: /error at byte 7: truncated: at least 2 more bytes needed/`)
    assert.equal(diag(from_hex('820182c1ff')), `[
  1,
  [
    /tag/ 1 (/error at byte 4: break where an item should start/`)
    assert.equal(diag(from_hex('1c')), '/error at byte 0: reserved additional information 28/')
  },
  'offsets count from the start of the input'() {
    assert.equal(diag(from_hex('001c'), { start: 1 }), '/error at byte 1: reserved additional information 28/')
  },
  'in a string in chunks'() {
    assert.equal(diag(from_hex('5f4101')), "(_\n  h'01',\n  /error at byte 3: truncated: at least 1 more byte needed/")
    assert.equal(diag(from_hex('5f01ff')), '(_\n  /error at byte 1: chunk that is not a definite-length string of the same kind/')
    assert.equal(diag(from_hex('5f')), '(_\n  /error at byte 1: truncated: at least 1 more byte needed/')
  },
  'every truncation ends in one error token'() {
    const u8 = cat(tag(24, hex_bytes('a10102')), NESTED, from_hex('9f01bf02037f6161ff5f4101ffffff'))
    const ends = [6, 6 + NESTED.length] // between items
    for (let n = 1; n < u8.length; n++) {
      if (ends.includes(n)) continue
      const k = kinds(u8.subarray(0, n))
      assert.equal(k.indexOf('error'), k.length - 1, `at ${n}: ${k}`)
    }
  },
}

export const chunked_strings = {
  ...cases({
    '5f42010243030405ff': "(_ h'0102', h'030405')", '7f61616162ff': '(_ "a", "b")', '5f4101ff': "(_ h'01')",
    '5f40ff': "(_ h'')", '5fff': "''_", '7fff': '""_', '5f580101ff': "(_ h'01'_0)",
    '835fff7fff01': "[''_, \"\"_, 1]", '825f4101ff02': "[(_ h'01'), 2]", 'a17f6161ff5f4101ff': '{(_ "a"): (_ h\'01\')}',
    'c15f4101ff': "/tag/ 1 ((_ h'01'))", 'd8185f4101ff': "/tag/ 24 ((_ h'01'))",
  }),
  'followed by more items'() {
    assert.equal(diag(from_hex('5fff7f6161ff01')),
      `''_, /end of item 1, bytes 0..2/\n(_ "a"), /end of item 2, bytes 2..6/\n1 /end of item 3, bytes 6..7/`)
  },
  'embedded'() {
    assert.equal(diag1(EMBED('7f6161ff')), '/tag/ 24 (<< /embedded CBOR, 4 bytes/ (_ "a") >>)')
    assert.equal(diag1(EMBED('5fff')), "/tag/ 24 (<< /embedded CBOR, 2 bytes/ ''_ >>)")
  },
  'broken over lines, and shortened by chunk'() {
    assert.equal(diag1(from_hex('5f41014102ff'), { width: 5 }), "(_\n  h'01',\n  h'02'\n)")
    assert.equal(diag1(from_hex('5f4301020341' + '04ff'), { max_bytes: 2 }), "(_ h'0102...' /3 bytes/, h'04')")
  },
}

const EMBED = v => cat(0xd8, 24, hex_bytes(v))
export const embedded = {
  'offsets of tokens are those of their items, and inside embedded CBOR, of its byte string'() {
    const at = hex => Array.from(iter_diag(from_hex(hex)), ([, text, i0]) => text.trim() && `${text}@${i0 ?? ''}`).filter(Boolean).slice(0, -1).join(' ')
    assert.equal(at('82a161610105'), '[@0 {@1 "a"@2 : @1 1@4 }@1 ,@0 5@5 ]@0')
    assert.equal(at('5f4101ff'), "(@0 _@0 h'01'@1 )@0")
    assert.equal(at('82d818430102f505'), '[@0 /tag/@1 24@1 (@1 <<@3 /embedded CBOR, 3 bytes/@3 1@3 ,@3 2@3 ,@3 true@3 >>@3 )@1 ,@0 5@7 ]@0')
  },
  'one item or several'() {
    assert.equal(diag1(EMBED('a10102')), '/tag/ 24 (<< /embedded CBOR, 3 bytes/ {1: 2} >>)')
    assert.equal(diag1(EMBED('01f5')), '/tag/ 24 (<< /embedded CBOR, 2 bytes/ 1, true >>)')
    assert.ok(kinds(EMBED('01')).includes('embed'))
  },
  'bytes when empty, malformed, truncated or followed by more'() {
    for (const h of ['', 'ff', '8201', '01ff', '5f4101'])
      assert.equal(diag1(EMBED(h)), `/tag/ 24 (h'${h}')`)
  },
  'duplicate keys are all there, also in embedded CBOR'() {
    for (const h of ['a201020103', 'bf01020103ff']) {
      const want = h.startsWith('a') ? '{1: 2, 1: 3}' : '{_ 1: 2, 1: 3}'
      assert.equal(diag1(from_hex(h)), want)
      assert.ok(diag1(EMBED(h)).includes(want))
    }
  },
  'only directly in tag 24'() {
    assert.equal(diag1(hex_bytes('01')), "h'01'")
    assert.equal(diag1(tag(23, hex_bytes('01'))), "/tag/ 23 (h'01')")
    assert.equal(diag1(tag(24, array(hex_bytes('01')))), "/tag/ 24 ([h'01'])")
  },
  'nested, with more after it'() {
    const inner = EMBED('01')
    assert.equal(diag1(array(w(tag_cbor, cat(inner, 2)), 3), { width: 200 }),
      '[/tag/ 24 (<< /embedded CBOR, 5 bytes/ /tag/ 24 (<< /embedded CBOR, 1 byte/ 1 >>), 2 >>), 3]')
  },
  'max_bytes is for the strings inside'() {
    assert.equal(diag1(EMBED('43010203'), { max_bytes: 2 }), "/tag/ 24 (<< /embedded CBOR, 4 bytes/ h'0102...' /3 bytes/ >>)")
  },
}


//////////////////////////////////////////////////////
// Hostile input

const BIDI = '\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069'
const UNSAFE = String.fromCharCode(...Array(32).keys(), 0x7f, ...Array.from({ length: 32 }, (_, i) => 0x80 + i)) + BIDI
export const hostile = {
  'control and bidirectional characters are escaped, and still JSON'() {
    const s = diag1(encode(UNSAFE))
    for (const c of UNSAFE) assert.ok(!s.includes(c), `U+${c.charCodeAt(0).toString(16)}`)
    assert.equal(JSON.parse(s), UNSAFE)
  },
  'other text is as it is'() { assert.equal(diag1(encode('ü水𐅑 "\\/')), '"ü水𐅑 \\"\\\\/"') },
  'items are not collected while scanning'() {
    // seen from `push`, as nothing else shows it: numbers, and pairs of them, are only added to containers
    const u8s = ['8401020304', '9f8101020304ff', 'a3010203040506', '84a101020304a0', '83c6010203'].flatMap(h => [from_hex(h), EMBED(h)])
    const { push } = Array.prototype, is_number = v => 'number' === typeof v
    let max = 0, seen = 0
    Array.prototype.push = function (...args) {
      const n = push.apply(this, args), [v] = args
      if (is_number(v) || Array.isArray(v) && 2 === v.length && v.every(is_number)) { seen++; max = Math.max(max, n) }
      return n
    }
    try { for (const u8 of u8s) diag(u8) }
    finally { Array.prototype.push = push }
    assert.ok(seen > 40, `${seen} seen`)
    assert.equal(max, 1)
  },
  'deep nesting: no stack overflow, and output in proportion': slow(() => {
    const N = 20000, fill = b => new Uint8Array(N).fill(b)
    for (const u8 of [fill(0x81), fill(0xc1), fill(0x9f), Uint8Array.from([...fill(0x9f), ...fill(0xff)])])
      assert.ok(diag(u8).length < u8.length * 140 + 200)
  }),
  'deeply embedded CBOR': slow(() => {
    const heads = [], DEPTH = 10000
    for (let i = 0, n = 1; i < DEPTH; i++, n += 7)
      heads.push([0xd8, 24, 0x5a, n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255])
    const u8 = Uint8Array.from([...heads.reverse().flat(), 1])
    const s = diag(u8)
    assert.equal(s.split('<<').length, DEPTH + 1)
    assert.ok(s.length < u8.length * 60)
  }),
}


//////////////////////////////////////////////////////
// Renderers

const SAMPLE = cat(encode(['%c %s %d %%', 1.5, Uint8Array.of(1), null]), EMBED('01'), 0xd8, 1, 2, 0x82, 1)

// As the console of a browser does: one pass over the format
const format = ([fmt, ...args]) => {
  const out = fmt.replace(/%[a-zA-Z%]/g, d => d === '%c' ? (args.shift(), '') : d === '%s' ? args.shift() : '?')
  assert.equal(args.length, 0, 'arguments left')
  return out
}

/** Calls diag_log with `process` replaced; returns the arguments that were logged. */
function logged(process, ...args) {
  const { log } = console, own = Object.getOwnPropertyDescriptor(globalThis, 'process')
  let calls = []
  Object.defineProperty(globalThis, 'process', { value: process, configurable: true, writable: true })
  console.log = (...z) => { calls.push(z) }
  try { diag_log(...args) }
  finally {
    console.log = log
    own ? Object.defineProperty(globalThis, 'process', own) : delete globalThis.process
  }
  assert.equal(calls.length, 1)
  return calls[0]
}

export const renderers = {
  'diag is the text of the tokens'() {
    assert.equal(diag(SAMPLE), Array.from(iter_diag(SAMPLE), t => t[1]).join(''))
  },
  'every kind of token'() {
    assert.equal([...new Set(kinds(SAMPLE))].sort().join(),
      'bytes,comment,embed,encoding,error,literal,number,punct,space,tag,text')
  },
  'only space tokens have line breaks'() {
    for (const [kind, text] of iter_diag(SAMPLE, { width: 0 }))
      assert.equal(/^\s+$/.test(text), kind === 'space', text)
  },
  'diag_ansi only adds colors'() {
    const s = diag_ansi(SAMPLE)
    assert.ok(s.includes('\x1b[36m1.5\x1b[0m'))
    assert.equal(s.replace(/\x1b\[[\d;]+m/g, ''), diag(SAMPLE))
  },
  'diag_console only adds styles, and has no data in its format'() {
    const args = diag_console(SAMPLE)
    assert.ok(/^(%c%s)+$/.test(args[0]))
    assert.equal(format(args), diag(SAMPLE))
  },
  'diag_console limits its arguments': slow(() => {
    const u8 = encode(Array(30000).fill('a')), args = diag_console(u8)
    assert.ok(args.length < 30000, args.length)
    assert.equal(format(args), diag(u8))
  }),
  'diag_log'() {
    const is = (process, want) => assert.expect(logged(process, SAMPLE), want)
    is(undefined, diag_console(SAMPLE))
    is({}, diag_console(SAMPLE)) // as bundlers define it for browsers
    is({ stdout: { isTTY: true }, env: {} }, [diag_ansi(SAMPLE)])
    is({ stdout: { isTTY: true } }, [diag_ansi(SAMPLE)])
    is({ stdout: { isTTY: true }, env: { NO_COLOR: '1' } }, [diag(SAMPLE)])
    is({ stdout: {}, env: {} }, [diag(SAMPLE)])
    assert.expect(logged({ stdout: {} }, SAMPLE, { width: 0 }), [diag(SAMPLE, { width: 0 })])
  },
}
