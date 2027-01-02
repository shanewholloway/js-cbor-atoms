// What checks the examples in docs/: a fault in it would let wrong ones pass.
import * as assert from '../assert.js'
import { block_of, blocks_of, check, module_of, run_blocks } from '../doctest.js'
import { CBORMap, Tag } from '../../src/decoder_core.js'

const page = (...blocks) => blocks.map(z => `Text\n\n\`\`\`js\n${z}\n\`\`\`\n`).join('\n')
const results = code => blocks_of(page(code))[0].results.map(z => z.want)
const from = block => [...block.from].map(([z, names]) => [z.line, names.sort().join()])

export const blocks = {
  'their lines, and which are static'() {
    let md = '# A\n```js\nlet a\n```\n```sh\njs\n```\n\n```js static\nb\n```\n'
    assert.expect(blocks_of(md).map(z => [z.line, z.code, z.is_static]), [[3, 'let a\n', false], [10, 'b\n', true]])
  },
  'throws for a fence that would be missed'() {
    for (let md of ['```javascript\n```', '``` js\n```', '  ```js\n  ```', '```js skip\n```', '~~~js\n~~~', '```js\na',
      '> ```js\n> ```', '- ```js\n  ```', '1. ```js\n   ```', '> - ```js\n', '```\n\n```js\na\n```'])
      assert.throws(() => blocks_of(md), SyntaxError, md)
  },
  'the module keeps the lines of the page'() {
    let [, b] = blocks_of(page('let a = 1', 'a // 1\nlet b'))
    let lines = module_of(b, z => `at ${z.line}`).split('\n')
    assert.equal(lines[0], 'import {a} from "at 4";')
    assert.equal(lines[b.line - 1], `await $result(${b.line}, async () => [(a)])`)
    assert.equal(lines.at(-2), 'export {b}')
  },
}

export const names = {
  'from the nearest block before'() {
    let [, second, last] = blocks_of(page('let a, b', 'let a = b', 'a + b'))
    assert.expect(from(second), [[4, 'b']])
    assert.expect(from(last), [[10, 'a'], [4, 'b']])
  },
  'of every kind of declaration'() {
    let [z] = blocks_of(page(`import a, { b, c as d,\n  e } from 'x'\nimport * as f from 'y'\nlet { g, h: i, j = 1, ...k } = {}
const [l, m] = []\nasync function * n() {}\nfunction o() {\n  let not\n}\nclass P {}`))
    assert.equal([...z.names].sort().join(''), 'Pabdefgijklmno')
  },
  'not in comments, strings and properties'() {
    let [, z] = blocks_of(page('let a, b, c, d, e', `x.a; '// b'; /* c\n c */ [...d] // e`))
    assert.expect(from(z), [[4, 'd']])
  },
  'not when declared inside the block, or the key of an object'() {
    let md = page('let a, b, c, d, e, f, g, h, i, j, k', `let z = (a, { b, x: c }) => d => { let e = {k: 1} }
for (let [f] of []) try { z() } catch (g) { function h() {} }\n({ tag(i) { } })`, 'if (a) { b }\nwhile (c) { }\na ? d : e\n({ f })')
    let [, inside, used] = blocks_of(md)
    assert.expect(from(inside), [])
    assert.expect(from(used), [[4, 'a,b,c,d,e,f']])
  },
  'throws when the nearest is in a static block'() {
    let md = `${page('let a')}\n\`\`\`js static\nlet a\n\`\`\`\n\n`
    assert.throws(() => blocks_of(md + page('a')), SyntaxError)
    assert.expect(from(blocks_of(md + page('let a', 'a'))[3]), [[14, 'a']])
  },
}

export const comments = {
  'results, up to a semicolon'() {
    assert.expect(results(`f('//')  // 1; else throws\nlet a = [1] // ['a;b']; c\nawait f() // c1 00\nf() // throws TypeError; why\nlet b = c => { f(); g() } // a16161`),
      ['1', `['a;b']`, 'c1 00', 'throws TypeError', 'a16161'])
  },
  'prose, and what is not checked'() {
    let [z] = blocks_of(page('f() // the bytes\nlet { a } = f() // or throws\n// 1\nfor (let b of a)\n  f(b) // 2\nf()'))
    assert.expect(z.results, [])
    assert.expect(z.unchecked.map(z => z.text), ['the bytes', 'or throws', '1', '2'])
  },
  'results on the line below'() {
    let [z] = blocks_of(page('f()\n// 1; why\nlet a = 2\n// 2\na // 3\n// 4\nf()\n\n// 5\nf()\n// prose\nfor (;;)\n  f()\n// 6'))
    assert.expect(z.results, [{ line: 5, at: 4, want: '1', text: '1; why' }, { line: 7, at: 6, want: '2', text: '2' }, { line: 8, at: 8, want: '3', text: '3' }])
    assert.equal(z.shown, 'f()\n\nlet a = 2\n\na\n// 4\nf()\n\n// 5\nf()\n// prose\nfor (;;)\n  f()\n// 6\n')
    assert.expect(z.unchecked.map(z => z.text), ['4', '5', 'prose', '6'])
    assert.expect(z.checked.split('\n').slice(0, 2), ['await $result(5, async () => [(f())])', '// 1; why'])
  },
  'throws for a result that would be missed'() {
    for (let code of ['let { a } = f() // 1', 'if (a) b = 1 // 1', 'f({\n}) // 1', 'f( // 1\n)', '[1].at(0) // 1',
      'let a = 1; a + 1 // 1', 'f(); g() // 1', 'let a = 1, b = 2 // 2', '+ 1 // 1', '-1 // -1', 'let a = 1 +\n1 // 1',
      'let a =\n\nf() // 1', 'f() // 1\n  .g()', 'a // 1\n+ 1', 'a // 1\n// why\n(b)', 'typeof\na // 1', 'f({\n})\n// 1', 'let { a } = f()\n// 1', 'f()\n// 1\n.g()', 'f() // throws', 'f() // throws if so'])
      assert.throws(() => results(code), SyntaxError, code)
  },
}

export const edited = {
  'each line that can have a result has one'() {
    let code = `import 'x'\nlet a = 1 // 2\na + 1\nlet { b } = f()\nf(\na\n)\nfunction g() {\na()\nb()\n}\nlet t = \`\na\nb\n\`\n/* c\na\n*/\nf(); g()\nawait f()\n`
    let z = block_of(code, 1, false, [], true)
    assert.expect(z.results.map(z => z.at), [2, 3, 20])
    assert.equal(z.checked.split('\n')[1], 'let a = 1; await $result(2, async () => [a])')
    assert.equal(z.shown, code)
  },
  'takes names from those before'() {
    let [a] = blocks_of(page('let a = 1'))
    assert.expect(from(block_of('a\n', 1, false, [a], true)), [[4, 'a']])
  },
}

export const running = {
  async 'each after the other, but not one that needs one that failed'() {
    let blocks = blocks_of(page('let a = 1 // 1\na // 2', 'let b = 1\nb // 1', 'b', 'a // 1')), log = [], why = new Error('why')
    await run_blocks(blocks, async block => {
      log.push('load')
      if (block === blocks[1]) throw why
      for (let { line } of block.results) await globalThis.$result(line, async () => [1])
    }, {
      result: (block, { line }, { ok, got }) => log.push([line - block.line, ok, got]),
      end: (block, { failed, err, needs, left }) => log.push([failed, err === why, blocks.indexOf(needs), left.length]),
    })
    assert.expect(log, ['load', [0, true, '1'], [1, false, '1'], [false, false, -1, 0], 'load', [true, true, -1, 1],
      [true, false, 1, 0], 'load', [0, true, '1'], [false, false, -1, 0]])
  },
}

const is = async (value, want, ok = true) => {
  let z = await check(async () => [value], want)
  assert.equal(z.ok, ok, `${want}: ${z.got}`)
}
const throwing = async (want, ok, error = new RangeError('why')) =>
  assert.equal((await check(async () => { throw error }, want)).ok, ok, want)

export const values = {
  async 'bytes'() {
    await is(Uint8Array.of(0x83, 1), '83 01')
    await is(Uint8Array.of(0x83, 1), 'Uint8Array [131, 1]')
    await is(Uint8Array.of(0x83, 1).buffer, '83 01')
    await is(Uint8Array.of(0x83, 1), '83 02', false)
    await is(Uint8Array.of(0x83, 1), '83', false)
    await is(Float32Array.of(1.5), 'Float32Array [1.5]')
  },
  async 'others'() {
    await is({ a: [1, 'b c'], 'd-e': 5n }, `{a: [1, "b c"], 'd-e': 5n}`)
    await is([new Map([[1, 'a']]), new Set([null])], `[Map {1 => 'a'}, Set {null}]`)
    await is(new CBORMap([[1, 2]]), 'Map {1 => 2}')
    await is(new Tag(1, { constructor: 0 }), 'Tag {tag: 1, body: {constructor: 0}}')
    await is([new Date(0), new URL('http://a.example')], '[1970-01-01T00:00:00.000Z, URL http://a.example/]')
    await is(new TypeError('why'), 'TypeError')
    await is(undefined, 'undefined')
    await is({ constructor: { name: 'A' }, b: 1 }, `{constructor:{name:'A'},b:1}`)
    if (globalThis.Temporal) await is(Temporal.PlainDate.from('1970-01-02'), 'Temporal.PlainDate 1970-01-02')
  },
  async 'that only look alike'() {
    for (let [a, b] of [['1', '1'], ['', ''], ['null', 'null'], [5n, '5'], [-0, '0'], [[1], '1'], [new Map(), '{}'], ['abc', 'abc'], ['c1 00', 'c1 00'], ['TypeError', 'TypeError'],
      [Promise.resolve(1), '1'], [12, '1'], [[1, 2], '[1]'], ['1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z']]) await is(a, b, false)
    await is(['1', ''], `['1', '']`)
    await is(Uint8Array.of(0xc1, 0), 'c100', false)
    await is(true, 'false', false)
  },
  async 'text, in any quotes'() {
    for (let want of [`'a b'`, '"a b"', '`a b`']) await is('a b', want)
    for (let want of [`'a  b'`, `'ab'`, `'a c'`, `'b'`, `''`, `'a ..'`]) await is('a b', want, false)
    await is(['a, b'], `['a', 'b']`, false)
    await is(['a', 'b'], `['a, b']`, false)
    await is(`it's "a"`, `'it\\'s "a"'`)
    await is('a.b', `'aXb'`, false)
    await is('aXb', `'a.b'`, false)
    await is('..', `'..'`)
    await is({ a: 'b', 'c d': 1 }, `{'a': "b", "c d": 1}`)
    await is({ 'c d': 1 }, `{'cd': 1}`, false)
    await is(new Map([['a', 1]]), 'Map {a => 1}', false)
  },
  async 'with anything in some places'() {
    for (let want of ['01 .. 04', '01 02 ...', '..', '01 …']) await is(Uint8Array.of(1, 2, 3, 4), want)
    await is(Uint8Array.of(1, 2), '02 ..', false)
    await is({ a: 1, b: [2] }, '{a: 1, b: ..}')
  },
  async 'thrown'() {
    await throwing('throws RangeError', true)
    await throwing('throws TypeError', false, new ReferenceError('a is not defined'))
    await throwing('throws TypeError', false)
    await throwing('throws Range', false)
    await throwing('..', false)
    await throwing('RangeError', false)
    await is(1, 'throws RangeError', false)
    await is('throws RangeError', 'throws RangeError', false)
  },
}
