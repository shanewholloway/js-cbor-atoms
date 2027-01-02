// What <cbor-edit> does to the bytes. The element itself is tested in a browser: see ../elements.js
import * as assert from '../assert.js'
import { add, change, remove, splice, text_of, twin_of } from '../../src/elements/edit_ops.js'
import { ScanRows, describe } from '../../src/elements/scan_rows.js'

/** Read only as far as the row at `at`, as in large input: each operation has to read on by itself. */
function model_of(hex, at = 0) {
  const model = new ScanRows(Uint8Array.fromHex(hex.replaceAll(' ', '')))
  model.read(at < 0 ? Infinity : at + 1)
  return model
}
/** The bytes after a change, and the text of the row that is selected then. Checks that it can be undone, and done again. */
function done({ u8 }, { pieces, at }) {
  const { u8: z, back } = splice(u8, pieces), undone = splice(z, back), model = new ScanRows(z)
  assert.bytes(undone.u8, u8.toHex(), 'undone')
  assert.bytes(splice(undone.u8, undone.back).u8, z.toHex(), 'done again')
  model.read(Infinity)
  const row = model.at_byte(at.i0)
  return `${z.toHex()} ${row ? describe(at.end && row.end || row, 80) : '-'}`
}
const act = (fn, hex, at, ...args) => { const model = model_of(hex, at); return done(model, fn(model, model.rows.at(at < 0 ? at : Math.min(at, model.rows.length - 1)), ...args)) }
const changed = (hex, at, text) => act(change, hex, at, text)
const added = (hex, at, is_after) => act(add, hex, at, is_after)
const removed = (hex, at) => act(remove, hex, at)
const text = (hex, at = 0) => { const model = model_of(hex, at); return text_of(model, model.rows.at(at)) }
const refused = (fn, why) => assert.ok(why.test(assert.throws(fn, SyntaxError).message), `${why}`)

export const values = {
  async 'the type is that of the text, in the shortest form that is exact'() {
    for (const [s, hex] of Object.entries({ 12: '0c', '-500': '3901f3', '18446744073709551615': '1bffffffffffffffff', '-18446744073709551616': '3bffffffffffffffff',
      '2.0': 'f94000', 1.5: 'f93e00', 1.1: 'fb3ff199999999999a', 100000.0: '1a000186a0', '100000.0': 'fa47c35000', '-0.0': 'f98000', '-0': 'f98000', '1e3': 'f963d0', NaN: 'f97e00', '0e5': 'f90000', '0.0e-9': 'f90000', '5e-324': 'fb0000000000000001', '-Infinity': 'f9fc00',
      '"12"': '623132', '""': '60', '"\\u00e9\\n"': '63c3a90a', "h'01ff'": '4201ff', "h''": '40', true: 'f5', false: 'f4', null: 'f6', undefined: 'f7', 'simple(99)': 'f863', 'simple(0)': 'e0',
      '[]': '80', '{ }': 'a0', ' 5 ': '05', 'hex: 82 01 02': '820102', 'HEX:1800': '1800' })) {
      assert.equal(changed('82 0a 0b', 1, s).split(' ')[0], `82${hex}0b`, s)
      assert.equal(changed('82 820102 0b', 1, s).split(' ')[0], `82${hex}0b`, `${s}, for an array`)
    }
  },
  async 'bad text says what is wrong'() {
    for (const [s, why] of [['', /Not a value/], ['abc', /Not a value/], ['toString', /Not a value/], ['12x', /Not a value/], ['"a', /quotes/], ['"\\ud800"', /surrogate/], ["h'1'", /odd number/], ['1e999', /Too large/], ['1e-400', /too small/], ['-0.01e-400', /too small/],
      ['18446744073709551616', /64 bits/], ['-18446744073709551617', /64 bits/], ['simple(24)', /0 to 23/], ['simple(256)', /0 to 23/],
      ['hex:', /no item/], ['hex: 0102', /More than one/], ['hex: 82', /truncated/], ['hex: ff', /break/], ['hex: zz', /Not hex/], ['raw: 1', /odd number/], ['infinity', /Not a value/]])
      refused(() => changed('01', 0, s), why)
  },
  async 'the text of a row changes nothing, whatever form its bytes have'() {
    const hex = '9f 1800 fb3ff8000000000000 fa7fc00001 f97e01 fb4000000000000000 7800 5f4101ff 9fff 9800 b800 bfff d80101 f817 62c3a9 d8189b00000000000000018201ff f0 ff 3900ff'
      .replace('f817', 'f8ff').replace('d8189b00000000000000018201ff', 'd8189b000000000000000105')
    const model = model_of(hex, -1)
    assert.equal(model.rows.at(-1).why, undefined)
    for (const row of model.rows) if (!row.start || undefined === row.start.n) assert.equal(change(model, row, text_of(model, row)).pieces.length, 0, describe(row, 80))
    assert.equal(changed('1800', 0, '0 ').split(' ')[0], '00', 'other text for the same value')
  },
  async 'what the field begins with'() {
    for (const [hex, s] of [['02', '2'], ['f94000', '2.0'], ['fb444b1ae4d6e2ef50', '1e+21'], ['f98000', '-0.0'], ['c101', 'tag(1)'], ['dbffffffffffffffff01', 'tag(18446744073709551615)'],
      ['820102', 'hex: 82 01 02'], ['80', '[]'], ['bfff', '{}'], ['5f4101ff', 'hex: 5f 41 01 ff'], ['8301', 'raw: 83'], ['9f', 'raw: 9f'], ['7f', 'raw: 7f'], ['64e280ae1b', '"\\u202e\\u001b"']]) assert.equal(text(hex), s, hex)
    assert.equal(text('9f01ff', -1), 'raw: ff')
    assert.equal(text('8118', -1), 'raw: 18')
    assert.equal(text('81', -1), 'raw: ')
    refused(() => text('8101', -1), /header says/)
    const long = '5a00020000' + '00'.repeat(0x20000)
    assert.equal(text(long), undefined)
    assert.equal(changed(long, 0, '').length, long.length + 1 + 'h\''.length + 160 + '…\''.length, 'nothing changes')
    assert.equal(changed(long, 0, '5'), '05 5')
  },
  async 'text that is not UTF-8 begins as its bytes'() {
    for (const [hex, s] of [['6361ff62', 'raw: 63 61 ff 62'], ['780361ff62', 'raw: 78 03 61 ff 62'], ['7900' + '02c328', 'raw: 79 00 02 c3 28'], ['63efbfbd', '"\ufffd"'], ['7880' + 'efbfbd' + '61'.repeat(125), `"\ufffd${'a'.repeat(125)}"`], ['790080' + 'efbfbd' + '61'.repeat(125), `"\ufffd${'a'.repeat(125)}"`], ['63efbbbf', '"\ufeff"']]) assert.equal(text(hex), s)
    assert.equal(changed('82 6361ff62 01', 1, 'raw: 63 61 ff 63').split(' ')[0], '826361ff6301')
  },
  async 'what undoes a change holds only what was replaced'() {
    const u8 = new Uint8Array(1000), { back: [{ u8: z }] } = splice(u8, [{ i: 5, n: 2, u8: new Uint8Array(3) }])
    assert.equal(`${z.length} ${z.buffer.byteLength}`, '2 2')
  },
  async 'a tag keeps its content, unless it gets another value'() {
    assert.equal(changed('82 c1 82 01 02 03', 1, 'tag(1234)'), '82d904d282010203 tag(1234)')
    assert.equal(changed('c1 9f', 0, 'tag(18446744073709551615)').split(' ')[0], 'dbffffffffffffffff9f', 'also when its end is missing')
    assert.equal(changed('82 c1 82 01 02 03', 1, '12'), '820c03 12')
    refused(() => changed('c101', 0, 'tag(18446744073709551616)'), /64 bits/)
  },
  async 'tag(1) puts any value or key in a tag, with all in it'() {
    for (const [hex, at, after] of [['05', 0, 'c105'], ['82 01 02', 2, '8201c102'], ['82 01 02', 0, 'c1820102'], ['9f a10102 ff', 1, '9fc1a10102ff'], ['a1 6161 02', 1, 'a1c1616102'], ['a1 8101 02', 1, 'a1c1810102'],
      ['7f 6161 ff', 0, 'c17f6161ff'], ['80', 0, 'c180'], ['c2 05', 1, 'c2c105'], ['83 01', 0, 'c18301']]) assert.equal(changed(hex, at, 'tag(1)'), `${after} tag(1)`, hex)
    refused(() => changed('7f 6161 ff', 1, 'tag(1)'), /chunk can't be in a tag/)
    refused(() => changed('05', 0, 'tag(18446744073709551616)'), /64 bits/)
    for (const hex of ['9f 01 ff', '81 1c']) refused(() => changed(hex, -1, 'tag(1)'), /Only raw:/)
  },
  async 'no text takes only the tag away'() {
    assert.equal(changed('82 c1 82 01 02 03', 1, ''), '8282010203 array(2)')
    assert.equal(changed('d9d9f7 01', 0, ' '), '01 1')
    assert.equal(changed('a1 c1 05 06', 1, ''), 'a10506 5')
    assert.equal(changed('c1 c2 01', 0, ''), 'c201 tag(2)')
    assert.equal(changed('82 c1 01 1c', 1, ''), '82011c 1')
    for (const [hex, at] of [['82 01 02', 0], ['80', 0], ['a1 01 02', 1], ['7f 6161 ff', 1]]) refused(() => changed(hex, at, ''), /Not a value/)
    refused(() => changed('c1 01', -1, ''), /header says/)
  },
  async 'a key'() { assert.equal(changed('a2 6161 01 6162 02', 3, '"bc"'), 'a261610162626302 "bc"') },
  async 'a chunk can only be a definite string of the same type, but for raw:'() {
    assert.equal(changed('7f 6161 ff', 1, '"bc"'), '7f626263ff "bc"')
    assert.equal(changed('5f 4101 ff', 1, 'hex: 5800'), `5f5800ff h''`)
    for (const s of ['1', "h'01'", '[]', 'hex: 7fff', 'hex: 4101', 'null']) refused(() => changed('7f 6161 ff', 1, s), /chunk of text/)
    for (const s of ['"a"', 'hex: 5fff']) refused(() => changed('5f 4101 ff', 1, s), /chunk of bytes/)
    assert.ok(changed('7f 6161 ff', 1, 'raw: 01').startsWith('7f01ff '))
  },
}

export const raw = {
  async 'takes exactly the bytes of its row, and leaves the counts'() {
    assert.equal(changed('83 01 1907d0 03', 2, 'raw: ').split(' ')[0], '830103')
    assert.equal(changed('82 01 02', 0, 'raw: 9f').split(' ')[0], '9f0102', 'a header')
    assert.equal(changed('82 01 02', 0, 'raw:').split(' ')[0], '0102')
    assert.equal(changed('c1 01', 0, 'raw: c2 c3').split(' ')[0], 'c2c301')
    assert.equal(changed('82 9f 01 ff 02', 3, 'raw: 05 ff').split(' ')[0], '829f0105ff02', 'a break')
    assert.equal(changed('7f 6161 ff', 2, 'raw: ').split(' ')[0], '7f6161')
    assert.equal(changed('01', 0, 'raw: '), ' -')
  },
  async 'repairs what is malformed, and nothing else does'() {
    assert.equal(changed('82 01 1c', -1, 'raw: 02'), '820102 2')
    assert.equal(changed('82 01', -1, 'raw: 02'), '820102 2')
    assert.equal(changed('82 01 63 61', -1, 'raw: 6161').split(' ')[0], '82016161')
    for (const s of ['2', 'hex: 02', 'null', 'tag(1)']) refused(() => changed('82 01 1c', -1, s), /Only raw:/)
    for (const s of ['2', 'hex: ff']) refused(() => changed('9f ff', -1, s), /Only raw:/)
    refused(() => changed('81 01', -1, 'raw: ff'), /header says/)
  },
}

export const containers = {
  async 'adds right below the row: at the beginning inside one, and else after it'() {
    assert.equal(added('82 01 02', 0), '83f60102 null')
    assert.equal(added('82 01 02', 2), '830102f6 null', 'after the last one')
    assert.equal(added('82 01 02', 1), '8301f602 null')
    assert.equal(added('9f 01 ff', 0), '9ff601ff null', 'no count to change')
    assert.equal(added('82 9f 01 ff 02', 3), '839f01fff602 null', 'after its end is after it')
    assert.equal(added('82 81 01 02', 3), '838101f602 null', 'also without a break')
    assert.equal(added('a1 01 820203', 0), 'a260f601820203 ""')
    for (const at of [1, 5]) assert.equal(added('a2 01 820203 04 05', at), 'a301820203' + '60f6' + '0405 ""', 'after the pair')
    assert.equal(added('a0', 0), 'a160f6 ""')
    assert.equal(added('5f 4101 ff', 0), `5f404101ff h''`)
    assert.equal(added('7f ff', 0), '7f60ff ""')
    assert.equal(added('82 9800 01', 1), '829801f601 null')
    assert.equal(added('7f 6161 6162 ff', 1), '7f6161606162ff ""')
  },
  async 'adds after all of a container, as from its end'() {
    assert.equal(added('82 9f 01 ff 02', 1, true), '839f01fff602 null')
    assert.equal(added('82 01 8102', 2, true), '83018102f6 null', 'the last one')
    assert.equal(added('8102', 0, true), '8102f6 null', 'at the top')
    assert.equal(added('81 7f 6161 ff', 1, true), '827f6161fff6 null')
    for (const at of [1, 4]) assert.equal(added('a1 8101 8102', at, true), 'a281018102' + '60f6 ""', 'after the pair')
    assert.equal(added('81 c1 8101', 2, true), '82c18101f6 null', 'and after its tag')
    for (const at of [1, 2]) assert.equal(added('82 01 02', at, true), added('82 01 02', at), 'of others as without')
    refused(() => added('82 9f 01', 1, true), /end of this/)
  },
  async 'adds after a tag, not in it'() {
    for (const at of [1, 2, 3]) assert.equal(added('82 c1 c2 01 02', at), '83c1c201f602 null')
    assert.equal(added('c1 80', 0), 'c180f6 null')
    assert.equal(added('c1 8101', 1), 'c182f601 null', 'its content may be an array')
    assert.equal(added('c1 8101', 3), 'c18101f6 null')
  },
  async 'adds at the top, which makes a sequence'() {
    assert.equal(done(model_of(''), add(model_of(''))), 'f6 null')
    assert.equal(added('01', 0), '01f6 null')
    assert.equal(added('8101 05', 2), '8101f605 null')
    assert.equal(added('01 1c', 0), '01f61c null')
  },
  async 'deletes an entry with its content, or a pair'() {
    assert.equal(removed('83 01 820203 04', 1), '8282020304 array(2)')
    assert.equal(removed('83 01 820203 04', 2), '820104 4')
    assert.equal(removed('83 01 820203 04', 6), '8201820203 array(2)', 'then the one before it')
    assert.equal(removed('81 01', 1), '80 array(0)')
    assert.equal(removed('9f 01 ff', 1), '9fff array(_)')
    for (const at of [1, 2]) assert.equal(removed('a2 01 02 03 04', at), 'a10304 3')
    for (const at of [3, 4]) assert.equal(removed('a2 01 02 03 04', at), 'a10102 1')
    assert.equal(removed('a2 01 8102 820304 05', 5), 'a1018102 1', 'an array as key')
    assert.equal(removed('5f 4101 4102 ff', 1), `5f4102ff h'02'`)
    assert.equal(removed('82 01 c1 02', 2), '8101 1')
    assert.equal(removed('01 02', 1), '01 1')
    assert.equal(removed('01', 0), ' -')
    for (const [hex, at, after] of [['a1 8101 02', 4, 'a0 map(0)'], ['a2 8101 02 03 04', 4, 'a10304 3'], ['a2 01 02 a10304 05', 7, 'a10102 1'], ['bf 9f01ff 02 03 04 ff', 4, 'bf0304ff 3']])
      assert.equal(removed(hex, at), after, 'from its value, where the key is an array or map')
    refused(() => removed('c1 01', 1), /without content/)
    refused(() => removed('81 01', 2), /where it starts/)
  },
  async 'the count gets longer and shorter with its header, and stays long where it was'() {
    for (const [n, before, after] of [[23, '97', '9818'], [255, '98ff', '990100'], [65535, '99ffff', '9a00010000'], [22, '9816', '9817'], [5, '9b0000000000000005', '9b0000000000000006'],
      [255, '9900ff', '990100'], [23, '9817', '9818'], [65535, '9a0000ffff', '9a00010000']]) {
      const items = '01'.repeat(n)
      assert.equal(added(before + items, 0), `${after}f6${items} null`, `${n} + 1`)
    }
    for (const [n, before, after] of [[24, '9818', '97'], [256, '990100', '98ff'], [65536, '9a00010000', '99ffff'], [23, '97', '96'], [24, '990018', '990017'], [256, '9a00000100', '9a000000ff'], [1, '9b0000000000000001', '9b0000000000000000']])
      assert.equal(removed(before + '01'.repeat(n), n).split(' ')[0], after + '01'.repeat(n - 1), `${n} - 1`)
    assert.equal(removed('82 01 9818' + '02'.repeat(24), 26), '82019702' + '02'.repeat(22) + ' 2')
    assert.equal(removed('9818 8105' + '01'.repeat(22) + '07', 26), '978105' + '01'.repeat(22) + ' 1', 'the last, where the one before it moves')
    assert.equal(removed('9818' + '01'.repeat(22) + '8105' + '07', 26), '97' + '01'.repeat(22) + '8105 array(1)')
    assert.equal(removed('b818' + '0102'.repeat(22) + '820304 05' + '06 07', 50), 'b7' + '0102'.repeat(22) + '82030405 array(2)')
    assert.equal(added('b7' + '0102'.repeat(23), 3).split(' ')[0].slice(0, 16), 'b81801020102' + '60f6')
  },
  async 'where the end is missing, values before the error can change, and no more'() {
    assert.ok(changed('83 01 02', 1, '"a"').startsWith('83616102 '))
    assert.ok(changed('82 8101 1c', 1, '5').startsWith('82051c '), 'a container that is complete')
    for (const fn of [() => added('83 01 02', 0), () => added('83 01 02', 1), () => removed('83 01 02', 1), () => changed('83 01 02', 0, '5'), () => changed('7f 6161', 0, '"a"'), () => added('c1 9f', 0)]) refused(fn, /end of this/)
    assert.ok(added('83 8101 02', 1).startsWith('8382f60102 '), 'the one inside has an end')
    refused(() => added('83 01 02', 3), /after an error/)
    refused(() => removed('83 01 02', 3), /malformed/)
  },
  async 'nothing else changes, in random order'() {
    let seed = 7
    const random = n => (seed = (seed * 48271) % 2147483647) % n
    const texts = ['1', '"a"', '{}', '[]', 'hex: 9f01ff', 'hex: 5f4101ff', 'hex: bf0102ff', 'hex: c19800', 'hex: 1b0000000000000005', '-1.5']
    let u8 = Uint8Array.fromHex('9f9900018101ba0000000161619f01ffc18101ff')
    const values = u8 => { // what each leaf row has, where it is no end
      const model = new ScanRows(u8); model.read(Infinity)
      assert.equal(model.rows.at(-1)?.why, undefined, u8.toHex())
      return model
    }
    for (let n = 0; n < 3000; n++) {
      const model = values(u8), row = model.rows[random(model.rows.length)]
      let z
      try { z = [add, remove, change, change][random(4)](model, row, texts[random(texts.length)]) }
      catch (err) { if (err instanceof SyntaxError) continue; throw err }
      const next = splice(u8, z.pieces), after = values(next.u8), total = z.pieces.reduce((sum, { n, u8 }) => sum + u8.length - n, 0)
      assert.equal(next.u8.length, u8.length + total)
      assert.ok(!z.pieces.length || z.pieces.length <= 2)
      assert.bytes(splice(next.u8, next.back).u8, u8.toHex())
      if (next.u8.length) assert.ok(after.at_byte(z.at.i0)?.i0 === z.at.i0 || z.at.end, `${u8.toHex()} ${next.u8.toHex()} ${z.at.i0}`)
      u8 = next.u8.length && next.u8.length < 400 ? next.u8 : Uint8Array.fromHex('9f9900018101ba0000000161619f01ffc18101ff')
    }
  },
}

export const malformed = {
  async 'each operation on any row of random bytes does it, or says why not'() {
    let seed = 11
    const random = n => (seed = (seed * 48271) % 2147483647) % n
    for (let n = 0; n < 1500; n++) {
      const u8 = Uint8Array.from({ length: 1 + n % 30 }, () => random(3) ? [0x81, 0x9f, 0xa1, 0xbf, 0xc1, 0x5f, 0x7f, 0x61, 0x41, 0xff][random(10)] : random(256))
      const all = new ScanRows(u8); all.read(Infinity)
      for (let at = 0; at < all.rows.length; at++) for (const fn of [add, (...args) => add(...args, true), remove, text_of, twin_of, (...args) => change(...args, '"a"'), (...args) => change(...args, 'raw: 05'), (...args) => change(...args, 'tag(5)')]) {
        const model = new ScanRows(u8); model.read(at + 1)
        try {
          const z = fn(model, model.rows[at])
          if (z?.pieces) assert.bytes(splice(splice(u8, z.pieces).u8, splice(u8, z.pieces).back).u8, u8.toHex())
        } catch (err) { if (!(err instanceof SyntaxError && /^[A-Z]/.test(err.message))) throw err }
      }
    }
  },
}

export const keys = {
  async 'another key with the same value, however that is written'() {
    const twin = (hex, at) => { const model = model_of(hex, -1); return twin_of(model, model.rows[at])?.i0 }
    assert.equal(twin('a2 6161 01 6161 02', 3), 1)
    assert.equal(twin('a2 6161 01 6161 02', 1), 4)
    assert.equal(twin('a2 05 01 1805 02', 1), 3)
    assert.equal(twin('a2 6161 01 7f6161ff 02', 1), 4)
    assert.equal(twin('a2 4101 01 4101 02', 1), 4)
    assert.equal(twin('a2 8101 01 8101 02', 1), 4)
    assert.equal(twin('a3 01 01 f93c00 01 613101', 1), undefined, '1, 1.0 and "1"')
    assert.equal(twin('a2 f6 01 f7 02', 1), undefined)
    assert.equal(twin('a2 f820 01 f821 02', 1), undefined)
    assert.equal(twin('82 01 01', 1), undefined)
    assert.equal(twin('a2 01 01 02 01', 2), undefined, 'a value')
    assert.equal(twin('a3 61ff 01 61fe 02 61ff 03', 1), 7, 'bytes that are not UTF-8')
    assert.equal(twin('a2 61ff 01 61fe 02', 1), undefined)
    assert.equal(twin('a2 7f61ffff 01 7f61feff 02', 1), undefined)
    assert.equal(twin('a2 63efbfbd 01 63efbfbd 02', 1), 6)
    assert.equal(twin('a2 42aabb 01 42aabc 02', 1), undefined)
    for (const hex of ['a201017f', 'a2010101', 'a2010181', 'a201', 'a3010181'])
      for (let at = 1; at < model_of(hex, -1).rows.length; at++) twin(hex, at)
  },
  async 'it looks only at what was read, and at the first 10000 keys'() {
    const model = model_of('a2 05 01 05 02', 1)
    assert.equal(twin_of(model, model.rows[1]), undefined)
    assert.equal(model.rows.length, 2)
    const n = 10002, many = new ScanRows(Uint8Array.fromHex('b92712' + Array.from({ length: n }, (_, i) => `19${(i < n - 1 ? i : n - 2).toString(16).padStart(4, '0')}00`).join('')))
    many.read(Infinity)
    assert.equal(twin_of(many, many.rows[1 + 2*(n - 1)]), undefined)
    assert.equal(twin_of(many, many.rows[1]), undefined)
  },
}
