// The examples that the site shows, in examples/snippets/. What each exports is its result.
import * as assert from '../assert.js'
import { Tag } from '../../src/decoder_core.js'

const load = name => import(`../../examples/snippets/${name}.js`)

const COSE_HEAD = 'd28443a10132a0' // tag 18, array of 4, {1: -19}, {}

export const plain = {
  async encode_decode() {
    const { bytes, value } = await load('encode_decode')
    assert.bytes(bytes, 'a4646e616d65634164616673636f7265738301fa402000001b100000000000000064626f726e' +
      'c07818313831352d31322d31305430303a30303a30302e3030305a65726f6c6573d901028266617574686f726561646d696e')
    assert.expect(value, { name: 'Ada', scores: [1, 2.5, 2n ** 60n],
      born: new Date('1815-12-10'), roles: new Set(['author', 'admin']) })
  },
  async encode_core() {
    const { bytes } = await load('encode_core')
    assert.bytes(bytes, 'a3646e616d65634164616673636f7265738301fa402000001b10000000000000006372617743010203')
  },
  async own_classes() {
    const { bytes } = await load('own_classes')
    assert.bytes(bytes, 'a1647061746882d98235820000d98235820304')
  },
  async streams() {
    const { docs } = await load('streams')
    assert.expect(docs, [[1, 20.5], [2, 21], [3, 21.5]])
  },
  async diagnostics() {
    const { text } = await load('diagnostics')
    assert.equal(text, '{\n  "name": "Ada",\n  "born": /tag: epoch time/ 1 (0)\n} /end of item 1, bytes 0..17/')
  },
}

export const atoms = {
  async write_point() {
    const { bytes } = await load('write_point')
    assert.bytes(bytes, 'a2617803617923')
  },
  async read_point() {
    const { point } = await load('read_point')
    assert.expect(point, { x: 3, y: -4 })
  },
  async write_tags() {
    const { bytes } = await load('write_tags')
    assert.bytes(bytes, 'a3626964d82550f81d4fae7dec11d0a76500a0c91e6bf6626174c11a6b3805c0657365617473d90102820b0c')
  },
  async read_tags() {
    const { booking: { seats, ...rest } } = await load('read_tags')
    assert.expect(rest, { id: 'f81d4fae-7dec-11d0-a765-00a0c91e6bf6', at: new Date('2027-01-01T20:00:00Z') })
    assert.ok(seats instanceof Tag)
    assert.equal(seats.tag, 258)
    assert.expect(seats.body, [11, 12])
  },
}

export const cose = {
  async cose_sign1() {
    const { message, text } = await load('cose_sign1')
    assert.equal(text, 'hello')
    assert.bytes(message.subarray(0, -64), COSE_HEAD + '4568656c6c6f' + '5840') // the rest is the signature
  },
  async cwt() {
    const { token, claims } = await load('cwt')
    assert.bytes(token.subarray(0, 7), COSE_HEAD)
    const { iat, exp, ...rest } = claims
    assert.equal(exp - iat, 3600)
    assert.expect(rest, { iss: 'https://login.example', sub: 'ada', aud: 'my-app', others: new Map() })
  },
}
