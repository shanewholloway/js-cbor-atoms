// Reads a value written as in JavaScript, without running it: literals, objects, arrays, and the few
// `new` and `.of` calls below. So nothing that is pasted into a page can do more than make a value.

const Typed = Object.fromEntries([Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, BigUint64Array, Int8Array, Int16Array,
  Int32Array, BigInt64Array, Float32Array, Float64Array].map(T => [T.name, T]))
const WORDS = {true: true, false: false, null: null, undefined, NaN, Infinity}
/** What `new` makes, from its one argument. */
const NEW = {Date: v => new Date(v), Set: v => new Set(v), Map: v => new Map(v), URL: v => new URL(v),
  ...Object.fromEntries(Object.entries(Typed).map(([name, T]) => [name, v => {
    if (!Array.isArray(v)) throw new SyntaxError(`new ${name} needs an array here`)
    return new T(v)
  }]))}

const SPACE = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/y
const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$]*/yu
const NUMBER = /0x[\da-f]+(?:_[\da-f]+)*n?|0b[01]+(?:_[01]+)*n?|0o[0-7]+(?:_[0-7]+)*n?|(?:0|[1-9]\d*(?:_\d+)*)n|(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:e[+-]?\d+)?/iy
const STRING = /'(?:[^'\\\n]|\\[^])*'|"(?:[^"\\\n]|\\[^])*"|`(?:[^`\\$]|\\[^]|\$(?!\{))*`/y
const ESCAPES = {n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': ''}

const unescape = s => s.replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|([^]))/gi, (_, a, b, c, one) =>
  one ? /[ux1-9]/.test(one) ? fail(`bad escape \\${one}`) : ESCAPES[one] ?? one : String.fromCodePoint(parseInt(a ?? b ?? c, 16)))
const fail = why => { throw new SyntaxError(why) }

/**
 * @param {string} text
 * @returns {any} the value; throws SyntaxError, or what a constructor throws
 */
export function js_literal(text) {
  let i = 0
  const match = re => {
    re.lastIndex = i
    let found = re.exec(text)?.[0]
    if (found) i += found.length
    return found
  }
  const at = () => { match(SPACE); return text[i] }
  const is = s => at() === s && !!++i
  const need = s => is(s) || stop()
  const stop = () => {
    let line = text.slice(0, i).split('\n').length
    fail(i < text.length ? `did not expect ${JSON.stringify(text.slice(i).match(/^[\w$]+|^[^]/u)[0])} in line ${line}` : 'ends too early')
  }
  /** Items by `one`, up to `end`, with commas between them. */
  const list = (end, one) => {
    while (!is(end)) {
      one()
      if (!is(',')) return need(end)
    }
  }
  const array = end => {
    let z = []
    list(end, () => z.push(value()))
    return z
  }
  function key() {
    let c = at()
    return "'" === c || '"' === c ? unescape(match(STRING)?.slice(1, -1) ?? stop())
      : match(WORD) ?? String(number() ?? stop())
  }
  function number() {
    let s = match(NUMBER)?.replaceAll('_', '')
    if (undefined === s) return
    if (/[\w$]/.test(text[i] ?? '')) stop()
    return /^0[xbo]|^\d+n$/i.test(s) && s.endsWith('n') ? BigInt(s.slice(0, -1)) : Number(s)
  }
  function value() {
    let c = at()
    if ('{' === c) {
      let z = {}
      i++
      list('}', () => {
        let k = key()
        need(':')
        Object.defineProperty(z, k, {value: value(), writable: true, enumerable: true, configurable: true}) // also for __proto__
      })
      return z
    }
    if ('[' === c) return i++, array(']')
    if ("'" === c || '"' === c || '`' === c) return unescape(match(STRING)?.slice(1, -1) ?? stop())
    if ('-' === c || '+' === c) {
      i++
      let v = value()
      if ('number' !== typeof v && ('bigint' !== typeof v || '+' === c)) stop()
      return '-' === c ? -v : v
    }
    let start = i, word = match(WORD)
    if (!word) return number() ?? stop()
    if (Object.hasOwn(WORDS, word)) return WORDS[word]
    if ('new' === word) {
      at()
      start = i
      let make = match(WORD)
      if (Object.hasOwn(NEW, make ?? '')) {
        let args = is('(') ? array(')') : []
        if (args.length > 1) fail(`new ${make} takes one value here`)
        return args.length ? NEW[make](args[0]) : NEW[make]('Date' === make ? Date.now() : [])
      }
    } else if (Object.hasOwn(Typed, word) && is('.') && 'of' === (at(), match(WORD)) && is('(')) return Typed[word].from(array(')'))
    i = start
    stop()
  }

  let z = value()
  if (undefined !== at()) stop()
  return z
}
