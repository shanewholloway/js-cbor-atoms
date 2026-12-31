// The data sets, the same on every run: each is generated from its own fixed seed.

/** Mulberry32: numbers in 0..1, always the same for the same seed. */
const random = seed => () => {
  seed = seed + 0x6d2b79f5 | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 2**32
}

const list = (n, fn) => Array.from({length: n}, (_, i) => fn(i))

const ascii = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJ 0123456789 .,-'
const other = [...'éüñßøλжя漢字かな✓€😀🚀']

/** A string of `n` characters; a quarter of all strings are not only ASCII. */
const string = (rnd, n) => {
  let wide = rnd() < 0.25
  return list(n, () => wide && rnd() < 0.3
    ? other[Math.floor(rnd()*other.length)]
    : ascii[Math.floor(rnd()*ascii.length)]).join('')
}

const record = (rnd, i) => ({
  id: i, name: `item ${i}`, ok: rnd() < 0.5, score: Math.round(rnd()*1e4)/100 + 0.001,
  tags: ['a', string(rnd, 6), i % 7], pos: {x: Math.floor(rnd()*1000), y: -1 - Math.floor(rnd()*1000)}, none: null,
})

const make = {
  small: rnd => record(rnd, 7),
  records: rnd => list(500, i => record(rnd, i)),
  // as many of each size, from 1 to 53 bits
  ints: rnd => list(2000, i => Math.floor(rnd() * 2**(1 + i%53)) * (rnd() < 0.5 ? 1 : -1) || 0),
  // one in four fits 32 bits
  floats: rnd => list(2000, i => i % 4 ? (rnd() - 0.5) * 1e6 : Math.floor(rnd()*1e4) + 0.5),
  text_short: rnd => list(1000, () => string(rnd, Math.floor(rnd()*24))),
  text_long: rnd => list(10, () => string(rnd, 10_000)),
  bytes: rnd => [...list(200, () => Math.floor(rnd()*1000)), 100_000]
    .map(n => Uint8Array.from({length: n}, () => rnd()*256)),
  nested: rnd => list(10, () => {
    let v = []
    for (let i = 0; i < 100; i++) v = i % 2 ? [i, v] : {n: i, v}
    return v
  }),
  dates: rnd => list(500, () => new Date(Math.floor(rnd() * 2e12))),
  tags: rnd => list(100, i => [
    new URL(`https://example.com/${i}?q=${Math.floor(rnd()*1e6)}`),
    Float32Array.from({length: 8}, rnd), Uint16Array.from({length: 8}, () => rnd()*65536),
  ]),
  int_maps: rnd => list(500, i => new Map([[1, i], [2, string(rnd, 8)], [-1, rnd() < 0.5], [-2, Math.floor(rnd()*1e6)]])),
}

export const ABOUT = {
  small: 'one record: seven fields, with a list and an object inside',
  records: '500 such records',
  ints: '2000 integers, from 1 to 53 bits, half of them negative',
  floats: '2000 floats, a quarter of which fit 32 bits',
  text_short: '1000 strings of up to 24 characters, a quarter of them not only ASCII',
  text_long: '10 strings of 10,000 characters, some not only ASCII',
  bytes: '200 byte strings of up to 1 kB, and one of 100 kB',
  nested: '10 values, each of arrays and objects 100 levels deep',
  dates: '500 dates, with milliseconds',
  tags: '100 each of URLs, `Float32Array` and `Uint16Array`',
  int_maps: '500 `Map`s with four integer keys',
}

export const SETS = Object.keys(make)
/** What a quick run has, unless told otherwise. */
export const QUICK_SETS = ['small', 'records', 'ints', 'floats', 'text_short']
/** Newly made on each call. */
export const data = name => make[name](random(1 + SETS.indexOf(name)))
