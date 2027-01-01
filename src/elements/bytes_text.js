// Bytes to and from the text that people paste, and small texts about them.

/**
 * How text is read: 'auto' takes it as base64 if it has anything that is not hex.
 * @typedef {'auto' | 'hex' | 'base64'} BytesFormat
 */

/**
 * The bytes of hex, or of base64 or base64url. A `#` starts a comment, up to the end of the line. Hex may have
 * spaces, commas, colons and `0x` between its bytes.
 * @param {string} text
 * @param {BytesFormat} [format]
 * @returns {Uint8Array}
 * @throws {SyntaxError} with a message to show, as this is what someone typed
 */
export function bytes_of_text(text, format='auto') {
  text = text.replace(/#.*$/gm, '')
  let hex = text.replace(/0x|[\s,:]/gi, '')
  try {
    if ('hex' === format || 'auto' === format && /^[0-9a-f]*$/i.test(hex)) {
      if (hex.length % 2) throw new SyntaxError('odd number of digits')
      format = 'hex'
      return Uint8Array.fromHex(hex)
    }
    return Uint8Array.fromBase64(text.replaceAll('-', '+').replaceAll('_', '/'))
  } catch (err) {
    throw new SyntaxError(`Not ${'auto' === format ? 'hex or base64' : format}: ${/** @type {Error} */ (err).message}`)
  }
}

/**
 * What a `data-cbor` begins with, as the format of the text after it. Without that, it is hex.
 * @param {string} spec
 * @returns {{text: string, format: BytesFormat}}
 */
export function format_of(spec) {
  let [, name, text] = /^(hex|b16|base64|b64):([^]*)$/i.exec(spec) ?? [, 'hex', spec]
  return {text, format: /64$/.test(name) ? 'base64' : 'hex'}
}

/** @type {(n: number, what: string) => string} */
export const plural = (n, what) => `${n} ${what}${1 === n ? '' : 's'}`

/** @type {(b: number) => string} */
export const hex2 = b => b.toString(16).padStart(2, '0')

/** An index in the input, in hex. @type {(i: number, digits?: number) => string} */
export const offset = (i, digits=4) => i.toString(16).padStart(digits, '0')

/** @type {(u8: Uint8Array, max?: number, sep?: string) => string} */
export const hex_of = (u8, max=Infinity, sep='') =>
  Array.from(u8.subarray(0, max), hex2).join(sep) + (u8.length > max ? '…' : '')
