// The box on the home page: a value, its bytes, how it reads, and its size next to JSON.
import { create_editor } from './editor.js'
import { encode } from 'cbor-atoms'
import { Diag } from 'cbor-atoms/elements/diag.js'
import { Hex } from 'cbor-atoms/elements/hex.js'
import { js_literal } from './js_literal.js'

customElements.define('cbor-hex', Hex)
customElements.define('cbor-diag', Diag)

const $ = id => document.getElementById(id)
const el = (tag, props, ...children) => {
  let z = Object.assign(document.createElement(tag), props)
  z.append(...children)
  return z
}

const SAMPLES = {
  'As JSON': `{
  name: 'Ada',
  born: 1815,
  scores: [1, -500, 2.5],
  tags: ['math', 'poetry'],
  active: true,
  boss: null,
}`,
  'More than JSON': `{
  when: new Date('2026-12-31T12:00:00Z'),
  site: new URL('https://cbor.io/'),
  seen: new Set([1, 'two', [3]]),
  by_id: new Map([[7, 'seven'], [8, 'eight']]),
  raw: Uint8Array.of(1, 2, 3, 250),
  samples: new Float32Array([0.5, 1.5, -2]),
  big: 18446744073709551616n,
  none: undefined,
}`,
  'One point': `{x: 1, y: 2}`,
}

const utf8 = new TextEncoder

/** What JSON would lose of `v`, by name. */
function lost(v, names = new Set) {
  if ('bigint' === typeof v) names.add('BigInt')
  else if (undefined === v) names.add('undefined')
  else if ('number' === typeof v && (!isFinite(v) || Object.is(v, -0))) names.add(Object.is(v, -0) ? '-0' : String(v))
  else if (v && 'object' === typeof v) {
    if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) for (let one of Object.values(v)) lost(one, names)
    else {
      names.add(v.constructor.name)
      if (v instanceof Map || v instanceof Set) for (let one of v instanceof Map ? [...v].flat() : v) lost(one, names)
    }
  }
  return [...names]
}

function show_size(v, u8) {
  let gone = lost(v), json = gone.length ? undefined : utf8.encode(JSON.stringify(v)).length
  let max = Math.max(u8.length, json ?? 0)
  const bar = (name, n, className) => [el('span', {}, name), el('i', {className, style: `--x:${n / max}`}), el('span', {}, `${n.toLocaleString('en')} byte${1 === n ? '' : 's'}`)]
  $('bars').replaceChildren(...bar('CBOR', u8.length, ''), ...json ? bar('JSON', json, 'json') : [])
  return gone.length ? `JSON can't bring back ${new Intl.ListFormat('en').format(gone)}, so there is no size to compare.` : ''
}

function show() {
  let status = $('live-status')
  try {
    let v = js_literal(editor.code), u8 = encode(v)
    $('encoded').dataset.cbor = `hex:${u8.toHex()}` // <cbor-hex> and <cbor-diag> take it from there
    status.className = ''
    status.textContent = show_size(v, u8)
  } catch (err) { // what was shown last stays
    status.className = 'error'
    status.textContent = err instanceof SyntaxError ? `Not a value that this box reads: ${err.message}` : `${err.name}: ${err.message || 'encode can\'t write this'}`
  }
  for (let button of $('samples').children) button.ariaPressed = String(SAMPLES[button.textContent] === editor.code)
}

$('samples').append(...Object.entries(SAMPLES).map(([name, text]) => el('button', {type: 'button', onclick() { editor.code = text }}, name)))
const editor = create_editor($('value'), {code: SAMPLES['As JSON'], label: 'JavaScript value', on_change: show, is_value: true})
show()
