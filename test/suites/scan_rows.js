// What <cbor-scan> and <cbor-hex> show, as data. The elements themselves are tested in a browser: see ../elements.js
import * as assert from '../assert.js'
import { diag_tags } from '../../src/decode_diag.js'
import { bytes_of_text, format_of } from '../../src/elements/bytes_text.js'
import { ScanRows, describe, details_of, path_of, read_value, status_of, write_value } from '../../src/elements/scan_rows.js'

function rows_of(hex, max = Infinity) {
  const model = new ScanRows(Uint8Array.fromHex(hex))
  model.read(max)
  return model
}
const shown = (hex, what = row => describe(row, 80, diag_tags)) => rows_of(hex).rows.map(what)
const paths = hex => shown(hex, path_of).join(' ')

export const text = {
  async 'the format that data-cbor begins with'() {
    for (const [s, format, text] of [['01', 'hex', '01'], ['hex: 01', 'hex', ' 01'], ['B16:01', 'hex', '01'], ['b64:AQ', 'base64', 'AQ'], ['Base64:AQ', 'base64', 'AQ'], ['', 'hex', '']])
      assert.expect(format_of(s), { text, format }, s)
  },
  async 'hex, with separators and comments'() {
    for (const s of ['8201f5', '82 01 F5', '0x82,0x01, 0xf5', '82:01:f5', '# all\n82 01 # two\nf5'])
      assert.bytes(bytes_of_text(s), '8201f5', s)
    assert.bytes(bytes_of_text(''), '')
  },
  async 'base64 and base64url, when it can not be hex or by format'() {
    assert.bytes(bytes_of_text('ggH1'), '8201f5')
    assert.bytes(bytes_of_text('_-8'), 'ffef')
    assert.bytes(bytes_of_text('/+8='), 'ffef')
    assert.bytes(bytes_of_text('abcd', 'base64'), '69b71d')
  },
  async 'what is wrong with other text'() {
    for (const [s, format, why] of [['123', undefined, 'Not hex or base64: '], ['123', 'hex', 'Not hex: odd number of digits'], ['zz', 'hex', 'Not hex: '], ['!', 'base64', 'Not base64: ']]) {
      const err = assert.throws(() => bytes_of_text(s, format), SyntaxError)
      assert.ok(err.message.startsWith(why), err.message)
    }
  },
}

export const values = {
  async 'the text of a value, and what reads it, are each the reverse of the other'() {
    for (const hex of ['00', '17', '1903e8', '1bffffffffffffffff', '20', '3bffffffffffffffff', '1b0020000000000001', 'f90000', 'f98000', 'f94000', 'f93e00', 'fb3ff199999999999a', 'fb444b1ae4d6e2ef50',
      'fb3e112e0be826d695', 'f97e00', 'f97c00', 'f9fc00', '60', '63610a22', '64e280ae1b', '64f09f9880', '40', '4201ff', 'e0', 'f820', 'f8ff', 'f4', 'f5', 'f6', 'f7']) {
      const { rows: [row] } = rows_of(hex), text = write_value(row), { kind, v } = read_value(text)
      assert.equal(kind, row.kind, text)
      assert.expect('bigint' === typeof v ? v : v?.simple ?? v, 'bigint' === typeof v ? BigInt(row.v) : row.v?.simple ?? row.v, text)
      assert.equal(write_value({ kind, v }), text)
      if ('float' !== kind) assert.equal(text, describe(row, 80)) // as the elements show it
      else assert.ok(read_value(describe(row, 80)).v == row.v || Number.isNaN(row.v)) // 2 would be an integer
    }
  },
}
export const rows = {
  async 'the names of tags are those that are given'() {
    const names = tags => shown('c101db002000000000000102', row => describe(row, 80, tags)).filter(s => s.startsWith('tag')).join()
    assert.equal(names(), 'tag(1),tag(9007199254740993)')
    assert.equal(names({ 1: 'mine' }), 'tag(1) mine,tag(9007199254740993)')
    assert.equal(names(new Map([[1, 'mine'], [2n ** 53n + 1n, 'big']])), 'tag(1) mine,tag(9007199254740993) big')
  },
  async 'each element, and where containers end'() {
    assert.expect(shown('83016161a1f543010203'), ['array(3)', '1', '"a"', 'map(1)', 'true', `h'010203'`, 'end of map, 1 pair', 'end of item 1: array, 3 items'])
    assert.expect(shown('bf6161c101ff'), ['map(_)', '"a"', 'tag(1) epoch time', '1', 'end of tag', 'end of item 1: map, 1 pair'])
    assert.expect(shown('7f61616162ff'), ['text(_)', '"a"', '"b"', 'end of item 1: text, 2 chunks: "ab"'])
    assert.expect(shown('f98000f8ff1bffffffffffffffff'), ['-0', 'simple(255)', '18446744073709551615'])
    assert.expect(shown('80a0'), ['array(0)', 'end of item 1: array, 0 items', 'map(0)', 'end of item 2: map, 0 pairs'])
    assert.expect(shown('01c101'), ['1', 'tag(1) epoch time', '1', 'end of item 2: tag'])
  },
  async 'control and bidirectional characters are escaped'() {
    assert.expect(shown('64e280ae1b'), ['"\\u202e\\u001b"'])
  },
  async 'the path of each'() {
    assert.equal(paths('82a1616101f5'), '$ $[0] $[0].key(0) $[0]["a"] $[0] $[1] $')
    assert.equal(paths('a18105c105'), '$ $.key(0) $.key(0)[0] $.key(0) $[array key] $[array key].content $[array key] $')
    assert.equal(paths('01815f4101ff'), '$ item 2 item 2[0] item 2[0].chunk(0) item 2[0] item 2')
    assert.ok(rows_of('81'.repeat(2e4) + '01').rows.map(row => row.at % 1e4 ? '' : path_of(row).length).join('').length < 1000)
  },
  async 'errors, after what was read before them'() {
    assert.expect(shown('830119'), ['array(3)', '1', 'truncated: at least 2 more bytes needed'])
    const { rows: [, , bad], done } = rows_of('83011c')
    assert.expect([bad.kind, bad.i0, bad.i1, bad.role, done], ['error', 2, 3, '[1]', true])
    assert.expect(shown('5f01ff'), ['bytes(_)', 'chunk that is not a definite-length string of the same kind'])
  },
  async 'details'() {
    const model = rows_of('82f93c0061c3'), names = i => details_of(model.rows[i], model.u8).map(([name]) => name).join()
    assert.equal(names(0), 'Path,Header,With content,First byte,Entry')
    assert.equal(names(1), 'Path,Bytes,First byte,Width,Value')
    assert.equal(names(2), 'Path,Bytes,First byte,Characters,Value')
    const truncated = rows_of('81')
    assert.equal(details_of(truncated.rows[1], truncated.u8).map(([name]) => name).join(), 'Path,Bytes,Error')
  },
}

export const reading = {
  async 'in steps gives the same rows'() {
    const hex = '9f01a1616102c100ff5f4101ff830105', all = shown(hex), model = rows_of(hex, 0)
    for (let n = 0; !model.done; n++) {
      assert.equal(model.rows.length, n)
      model.read(1)
    }
    assert.expect(model.rows.map(row => describe(row, 80, diag_tags)), all)
    model.read(1)
    assert.equal(model.rows.length, all.length)
  },
  async 'which element a byte is of'() {
    const model = rows_of('9f0161619fffff', 0)
    assert.equal(model.at_byte(0), undefined)
    model.read(2)
    assert.equal(model.at_byte(2), undefined)
    model.read(Infinity)
    assert.equal([0, 1, 2, 3, 4, 5, 6].map(i => describe(model.at_byte(i), 9)).join(), 'array(_),1,"a","a",array(_),end of array, 0 items,end of item 1: array, 3 items')
    for (const i of [-1, 7, NaN]) assert.equal(model.at_byte(i), undefined)
  },
  async 'an error at the very end has no byte, but is found there'() {
    for (const [hex, at] of [['8201', 2], ['81', 1], ['bf01', 2], ['5f4101', 3], ['c1', 1], ['d818', 2]]) {
      const model = rows_of(hex), row = model.at_byte(at)
      assert.equal(`${row?.kind} ${row?.i0} ${row?.i1}`, `error ${at} ${at}`, hex)
      assert.ok(row === model.rows.at(-1), hex)
      assert.ok(model.at_byte(at - 1)?.kind !== 'error' && !model.at_byte(at + 1), hex)
    }
    assert.equal(rows_of('8101').at_byte(2), undefined) // the end of what is complete is no error
  },
  async 'every row is found from its own place'() {
    for (const hex of ['8201f5', '82a1616101f5', '9f01a1616102c100ff5f4101ff8380a040', 'bf6161c101ff', '7f61616162ff', '01815f4101ff', '9f9fffff', 'd8184382f505',
      '8201', '830119', '83011c', '5f01ff', '19', 'ff', '01ff', '9f01', 'c0c0c0']) {
      const { rows } = rows_of(hex), model = rows_of(hex)
      for (const { at, i0, start } of rows) { // as a CBOR_Place: where a container ends is by its start
        const row = model.at_byte(i0)
        assert.ok((start ? row?.end : row) === model.rows[at], `${hex}, row ${at}`)
      }
    }
  },
  async 'the status, in one line'() {
    assert.equal(status_of(rows_of('')).text, '')
    assert.equal(status_of(rows_of('01')).text, '1 byte, well-formed')
    assert.equal(status_of(rows_of('0102', 1)).text, 'Read 1 of 2 bytes so far')
    assert.expect(status_of(rows_of('0119')), { text: '2 bytes. Stopped at 1 (0x0001): truncated: at least 2 more bytes needed', is_err: true })
  },
}
