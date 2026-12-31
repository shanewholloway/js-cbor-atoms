// Minimal, runtime-portable assertions (no node:assert, works in browsers).

export class AssertionError extends Error {
  name = 'AssertionError'
}

export const hex = u8 =>
  Array.from(u8, b => b.toString(16).padStart(2, '0')).join('')

export function fail(msg) { throw new AssertionError(msg) }

export function ok(v, msg = `expected truthy, got ${v}`) {
  if (!v) fail(msg)
}

export function equal(actual, expected, msg) {
  if (!Object.is(actual, expected))
    fail(msg ?? `expected ${String(expected)}, got ${String(actual)}`)
}

/** The bytes, as an array, of a byte, a Uint8Array, or nested arrays of them. */
export function flat(v, out = [], path = 'value') {
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || v < 0 || v > 255)
      fail(`${path} is not a byte (0..255): ${v}`)
    out.push(v)
  } else if (v instanceof Uint8Array) {
    for (const b of v) out.push(b)
  } else if (Array.isArray(v)) {
    v.forEach((a, i) => flat(a, out, `${path}[${i}]`))
  } else {
    fail(`${path} is not bytes: ${typeof v === 'bigint' ? v + 'n' : Object.prototype.toString.call(v)}`)
  }
  return out
}

/** Assert that bytes, as `flat` takes them, are exactly `expected_hex`. */
export function bytes(actual, expected_hex, msg) {
  const prefix = msg ? msg + ': ' : ''
  let got
  try { got = hex(flat(actual)) }
  catch (err) { fail(prefix + err.message) }
  if (got !== expected_hex.toLowerCase())
    fail(`${prefix}expected 0x${expected_hex}, got 0x${got}`)
}

export function throws(fn, ErrorType, msg) {
  try { fn() } catch (err) {
    if (ErrorType && !(err instanceof ErrorType))
      fail(msg ?? `expected ${ErrorType.name}, got ${err?.name}: ${err?.message}`)
    return err
  }
  fail(msg ?? 'expected function to throw')
}

const is_u8 = v => v instanceof Uint8Array

const kind = v => Object.prototype.toString.call(v)

/** Name of the class, as `constructor` may be a key of the data, and a bundle has its own classes. */
const class_of = v => (Object.getPrototypeOf(v)?.constructor ?? Object).name

/** Deep equality of decoded values: by type, Object.is for primitives, Maps and Sets in order. */
export function same(a, b) {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (is_u8(a) || is_u8(b)) return is_u8(a) && is_u8(b) && hex(a) === hex(b)
  if (a instanceof Map || b instanceof Map)
    return a instanceof Map && b instanceof Map && same([...a], [...b])
  if (kind(a) !== kind(b)) return false // also typed arrays of another type
  if (a instanceof Set) return same([...a], [...b])
  if (a instanceof Date) return Object.is(+a, +b)
  if (a instanceof URL) return a.href === b.href
  if (class_of(a) !== class_of(b)) return false // a Tag is not a plain object
  const ka = Object.keys(a), kb = Object.keys(b)
  return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && same(a[k], b[k]))
}

/** Format a decoded value for a failure message. */
export function show(v) {
  if (is_u8(v)) return `h'${hex(v)}'`
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`
  if (v instanceof Map) return `Map{${[...v].map(e => e.map(show).join(' => ')).join(', ')}}`
  if (v instanceof Date) return `Date(${isNaN(v) ? NaN : v.toISOString()})`
  if (v instanceof URL) return `URL(${v.href})`
  if (v instanceof Set) return `Set${show([...v])}`
  if (v && typeof v === 'object') return `${class_of(v) === 'Object' ? '' : class_of(v)}{${Object.entries(v).map(([k, x]) => `${k}: ${show(x)}`).join(', ')}}`
  return typeof v === 'bigint' ? `${v}n` : Object.is(v, -0) ? '-0'
    : typeof v === 'string' ? JSON.stringify(v) : String(v)
}

/** Assert that two decoded values are the `same`. */
export const expect = (got, want) =>
  ok(same(got, want), `expected ${show(want)}, got ${show(got)}`)
