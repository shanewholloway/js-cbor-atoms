// AES-CCM as a COSE algorithm, for the published examples. ONLY FOR TESTS: it is slow, and does
// not compare MACs in constant time.
import * as assert from './assert.js'
import { cat } from './cbor.js'

const { subtle } = globalThis.crypto

// AES-CCM, RFC 3610, which WebCrypto lacks: a MAC with AES-CBC, then AES-CTR over MAC and data.
// `L` and `M` are the sizes of the length and of the MAC, in bytes
export const ccm = (id, L, M) => {
  const zeros = n => new Uint8Array(n), pad = u8 => cat(u8, zeros(-u8.length & 15))
  const ctr = async ([, key], iv, u8) => new Uint8Array(await subtle.encrypt(
    { name: 'AES-CTR', counter: cat(L - 1, iv, zeros(L)), length: 128 }, key, u8))
  async function mac([key], data, { iv, aad }) {
    const len = zeros(L)
    new DataView(len.buffer).setUint16(L - 2, data.length)
    const blocks = cat(64 + 8 * (M - 2) / 2 + L - 1, iv, len, pad(cat(aad.length >> 8, aad.length & 255, aad)), pad(data))
    const all = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: zeros(16) }, key, blocks))
    return all.slice(blocks.length - 16, blocks.length) // without the block of padding
  }
  return {
    id, iv_length: 15 - L,
    key: raw => Promise.all(['AES-CBC', 'AES-CTR'].map(name => subtle.importKey('raw', raw, name, false, ['encrypt']))),
    async encrypt(keys, data, z) {
      const u8 = await ctr(keys, z.iv, cat(await mac(keys, data, z), data))
      return cat(u8.subarray(16), u8.subarray(0, M))
    },
    async decrypt(keys, u8, z) {
      const got = u8.subarray(-M), all = await ctr(keys, z.iv, cat(got, zeros(16 - M), u8.subarray(0, -M)))
      const data = all.slice(16)
      if (assert.hex(all.slice(0, M)) !== assert.hex((await mac(keys, data, z)).slice(0, M))) throw new Error('mac')
      return data
    },
  }
}
