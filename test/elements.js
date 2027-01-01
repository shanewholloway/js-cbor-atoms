// Tests of src/elements, which need a browser and lit: see elements.html. Not in all.js, which needs neither.
import * as assert from './assert.js'
import { encode } from '../src/encoder.js'
import { diag, diag_tags } from '../src/decode_diag.js'
import '../src/elements/cbor_diag.js'
import '../src/elements/cbor_details.js'
import '../src/elements/cbor_hex.js'
import '../src/elements/cbor_input.js'
import '../src/elements/cbor_scan.js'
import '../src/elements/cbor_table.js'
import { CBORLink } from '../src/elements/link.js'

const TAGS = ['cbor-details', 'cbor-diag', 'cbor-hex', 'cbor-input', 'cbor-scan', 'cbor-table']
const VIEWS = TAGS.filter(tag => 'cbor-input' !== tag)
const stage = document.getElementById('stage')
const tick = ms => new Promise(ok => setTimeout(ok, ms))

/** An element in the page, after it rendered. Attributes in `html`, properties in `props`. */
async function put(html, props = {}) {
  stage.innerHTML = html
  return set(stage.firstElementChild, props)
}
async function set(el, props) {
  Object.assign(el, props)
  await el.updateComplete
  await el._input?.updateComplete
  return el
}
const $ = (el, selector) => el.shadowRoot.querySelector(selector)
const $$ = (el, selector) => [...el.shadowRoot.querySelectorAll(selector)]
const key = (el, name) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
/** Once `data-cbor`, also if that just changed, has loaded. */
const loaded = async el => { await tick(0); for (let i = 0; i < 200 && el._link.busy; i++) await tick(10) }
const next_event = (el, name) => new Promise(ok => el.addEventListener(name, ok, { once: true }))
const hex_u8 = hex => Uint8Array.fromHex(hex)
/** What an element shows. */
const hex_of = el => el.cbor?.toHex() ?? ''
/** All that an element shows, also in the elements inside it. */
const text_of = el => [...el.shadowRoot.children].map(z => 'STYLE' === z.tagName ? '' : z.textContent + [...z.querySelectorAll('*')].map(y => y.shadowRoot ? text_of(y) : '').join('')).join('')
/** An array of `n` small arrays. */
const dense = n => { let u8 = new Uint8Array(5 + 2*n).fill(0x81); u8.set([0x9a, n >>> 24, n >> 16, n >> 8, n]); for (let i = 6; i < u8.length; i += 2) u8[i] = 1; return u8 }

export const all_elements = {
  async 'cbor takes bytes, and any text of data-cbor, and sets that'() {
    for (const tag of TAGS) {
      const el = await put(`<${tag} data-cbor="82 01, 0xf5 # comment"></${tag}>`)
      assert.bytes(el.cbor, '8201f5', tag)
      const u8 = hex_u8('0105').subarray(1)
      for (const [v, hex, attr] of [[u8, '05', '05'], [hex_u8('07').buffer, '07', '07'], ['81 06', '8106', '81 06'], ['b64:_-8', 'ffef', 'b64:_-8'],
        ['data:,%01', '01', 'data:,%01'], [null, '', ''], [undefined, '', ''], ['', '', ''], [new Uint8Array(0), '', '']]) {
        el.cbor = v
        await loaded(el)
        assert.equal(hex_of(el) + el.error, hex, `${tag} ${v}`)
        assert.equal(el.dataset.cbor, attr)
      }
      el.cbor = u8; await settle()
      assert.ok(el.cbor === u8, 'not read again from the attribute')
      el.cbor = 'zz'
      assert.ok(/^Not hex/.test(el.error) && undefined === el.cbor, tag)
      assert.ok(el.cbor_link === el)
    }
  },
  async 'without any data-cbor, setting cbor makes one'() {
    for (const tag of TAGS) {
      const el = document.createElement(tag)
      assert.equal(el.cbor_link, null)
      el.cbor = '05'
      assert.equal(hex_of(el) + el.getAttribute('data-cbor'), '0505')
      stage.innerHTML = '<div data-cbor="01"></div>'
      stage.firstElementChild.append(el)
      assert.equal(hex_of(el), '05', tag)
    }
  },
  async 'properties set before the tag is defined are kept'() {
    // as when the module loads late: an element of another document is upgraded only when it comes here
    for (const tag of TAGS) {
      const el = document.implementation.createHTMLDocument().createElement(tag)
      el.cbor = hex_u8('8105')
      stage.replaceChildren(el)
      await el.updateComplete
      assert.bytes(el.cbor, '8105', tag)
    }
  },
  async 'show an error for text that is not hex or base64'() {
    for (const tag of TAGS) for (const bad of ['8', '!!']) {
      const el = await put(`<${tag} data-cbor="${bad}"></${tag}>`)
      assert.ok(/^Not hex: ./.test(el.error), el.error)
      assert.ok(text_of(el).includes(el.error), tag)
      await set(el, { cbor: '05' })
      assert.equal(el.error, '')
      assert.ok(!text_of(el).includes('Not hex'), tag)
    }
  },
  async 'only a value of the wrong type throws'() {
    for (const tag of TAGS) {
      const el = await put(`<${tag}></${tag}>`)
      for (const bad of [5, [1], new Uint16Array(1)]) assert.throws(() => { el.cbor = bad }, TypeError)
      assert.ok(!el.hasAttribute('data-cbor'))
    }
  },
  async 'show malformed and truncated CBOR, and random bytes, without throwing'() {
    const errors = [], on_error = ev => errors.push(ev.reason ?? ev.error)
    for (const name of ['error', 'unhandledrejection']) addEventListener(name, on_error)
    try {
      for (const tag of VIEWS) {
        const el = await put(`<${tag}></${tag}>`)
        for (const hex of ['8301', '19', '1c', 'ff', '5f01ff', '5f', '7f61', 'bf01ff', 'd8184381', 'd818', '9b00ffffffffffffff', '5b7fffffffffffffff01', 'f8', 'c0c0c0', 'a1'])
          await set(el, { cbor: hex })
        for (let i = 0; i < 300; i++) {
          await set(el, { cbor: crypto.getRandomValues(new Uint8Array(1 + i % 60)) })
          await $(el, 'cbor-hex')?.updateComplete
        }
        await set(el, { cbor: '830119' })
        if (!['cbor-hex', 'cbor-details'].includes(tag)) assert.ok(/truncated: at least 2 more bytes/.test(text_of(el)), text_of(el))
      }
      await tick(20)
      assert.equal(errors.join(), '')
    } finally { for (const name of ['error', 'unhandledrejection']) removeEventListener(name, on_error) }
  },
  async 'never read data as HTML'() {
    const bad = '<img src=x onerror="globalThis.__bad=1">'
    for (const tag of TAGS) {
      const el = await put(`<${tag}></${tag}>`, { cbor: encode({ [bad]: bad }) })
      if ('samples' in el) await set(el, { samples: { [bad]: '01' } })
      await tick(5)
      const inner = $(el, 'cbor-hex')
      for (const z of [el, inner, el._input].filter(Boolean)) assert.equal($$(z, 'img').length, 0, tag)
    }
    assert.equal(globalThis.__bad, undefined)
  },
  async 'follow the color-scheme they inherit, and the variables'() {
    for (const tag of TAGS) {
      const el = await put(`<${tag} data-cbor="01" style="color-scheme: dark"></${tag}>`)
      assert.equal(getComputedStyle(el).color, 'rgb(230, 233, 239)', tag)
      el.style.colorScheme = 'light'
      assert.equal(getComputedStyle(el).color, 'rgb(27, 30, 36)', tag)
      stage.style.setProperty('--cbor-fg', 'rgb(1, 2, 3)')
      assert.equal(getComputedStyle(el).color, 'rgb(1, 2, 3)', tag)
      stage.removeAttribute('style')
    }
  },
  async 'large input leaves the page responsive'() {
    const big = [dense(2e6), hex_u8('5a00800000' + '00'.repeat(2**23)), encode('x'.repeat(4e6)), encode({ a: new Uint8Array(4e6), b: 1 }),
      new Uint8Array(4e6).fill(0x81), hex_u8('d8185a00800000' + '00'.repeat(2**23))]
    for (const tag of TAGS) for (const [i, bytes] of big.entries()) {
      const el = await put(`<${tag}></${tag}>`), t0 = performance.now()
      await set(el, { cbor: bytes })
      stage.getBoundingClientRect() // layout too
      const ms = performance.now() - t0
      assert.ok(ms < 1500, `${tag}: ${Math.round(ms)} ms for input ${i}`)
    }
    stage.replaceChildren()
  },
}

const text = el => $(el, 'pre').textContent
export const cbor_diag = {
  async 'shows what diag gives'() {
    for (const hex of ['8201f5', 'c11a514b67b0', 'd8184382f505', '01820203a1616104', '830119', '1c', '5f4101420203ff', 'f97e00', '']) {
      const el = await put(`<cbor-diag data-cbor="${hex}"></cbor-diag>`)
      assert.equal(text(el), hex && diag(hex_u8(hex), { tags: diag_tags }), hex)
      assert.ok($(el, 'button').hidden)
    }
  },
  async 'colors by kind'() {
    const el = await put('<cbor-diag data-cbor="8401616141ffc1f5"></cbor-diag>')
    assert.equal($$(el, 'span:not(.k-space, .k-punct)').map(z => `${z.className}=${z.textContent}`).join(),
      `k-number=1,k-text="a",k-bytes=h'ff',k-comment=/tag: epoch time/,k-tag=1,k-literal=true,k-comment=/end of item 1, bytes 0..8/`)
  },
  async 'has the options of diag'() {
    const bytes = encode([new Uint8Array(100), 12345678, new Date(0)]), el = await put('<cbor-diag width="20" max-bytes="4"></cbor-diag>', { cbor: bytes })
    assert.equal(text(el), diag(bytes, { width: 20, max_bytes: 4, tags: diag_tags }))
    el.removeAttribute('width'); el.removeAttribute('max-bytes')
    await set(el, { tags: { 0: 'mine' } })
    assert.equal(text(el), diag(bytes, { tags: { 0: 'mine' } }))
    assert.equal(text(await set(el, { tags: null, max_bytes: Infinity })), diag(bytes, { max_bytes: Infinity }))
  },
  async 'shows a part of what is large, and more on request'() {
    const el = await put('<cbor-diag></cbor-diag>', { cbor: dense(9000) }), size = text(el).length
    assert.ok(text(el).endsWith('…'))
    assert.ok(!/error/.test(text(el)))
    assert.ok(/Show more: \d+ bytes are left/.test($(el, 'button').textContent))
    $(el, 'button').click(); await el.updateComplete
    assert.ok(text(el).length > 1.8*size)
    $(el, 'button').click(); await el.updateComplete
    assert.equal(text(el), diag(dense(9000)))
    assert.ok($(el, 'button').hidden)
  },
  async 'counts embedded CBOR, and cuts sequences between items'() {
    const el = await put('<cbor-diag></cbor-diag>', { cbor: encode([1, 2]) })
    const inner = dense(9000), tagged = new Uint8Array(7 + inner.length)
    tagged.set([0xd8, 0x18, 0x5a, 0, 0, inner.length >> 8, inner.length]); tagged.set(inner, 7)
    await set(el, { cbor: tagged })
    assert.equal(text(el), '/tag: encoded CBOR/ 24 (…')
    await set(el, { cbor: new Uint8Array(6000) })
    assert.ok(text(el).endsWith('/end of item 5000, bytes 4999..5000/'), text(el).slice(-60))
  },
  async 'shortens long text'() {
    const el = await put('<cbor-diag></cbor-diag>', { cbor: encode('x'.repeat(20000)) })
    assert.ok(/x… \/20002 characters\//.test(text(el)))
  },
}

const classes = (el, name) => $$(el, `b.${name}`).map(b => b.textContent).join('')
export const cbor_hex = {
  async 'shows bytes, colored by kind'() {
    const el = await put('<cbor-hex data-cbor="83016161f500"></cbor-hex>') // the last byte is another item
    assert.equal($(el, '#window').innerText.replace(/\s/g, ''), '000083016161f500')
    assert.equal($$(el, 'b').map(b => b.className.replace(' first', '')).join(), 'k-array,k-uint,k-text,k-text,k-literal,k-uint')
  },
  async 'selects by click, and fires cbor-select'() {
    const el = await put('<cbor-hex data-cbor="830161619fff"></cbor-hex>')
    let detail
    el.addEventListener('cbor-select', ev => { detail = ev.detail })
    $$(el, 'b')[3].click(); await el.updateComplete
    assert.expect(detail, { i0: 2, i1: 4, kind: 'text', path: '$[1]', text: '"a"' })
    assert.equal(classes(el, 'selected'), '6161')
    $$(el, 'b')[0].click(); await el.updateComplete
    assert.equal(classes(el, 'selected') + '|' + classes(el, 'within'), '83|0161619fff')
  },
  async 'selects by arrow keys, and says what'() {
    const el = await put('<cbor-hex data-cbor="9f01616102ff"></cbor-hex>'), seen = []
    for (const name of [...Array(6).fill('ArrowRight'), ...Array(4).fill('ArrowLeft')]) {
      key($(el, '.panel'), name); await el.updateComplete
      seen.push(classes(el, 'selected'))
    }
    assert.equal(seen.join(), '9f,01,6161,02,ff,ff,02,6161,01,9f')
    assert.equal($(el, '#said').textContent, 'array(_), at 0000')
  },
  async 'selection is highlighted, also far away'() {
    const el = await put('<cbor-hex></cbor-hex>', { cbor: new Uint8Array(100000) })
    await set(el, { selection: { i0: 90000 } })
    for (let i = 0; i < 100 && $$(el, 'b.unread').length; i++) await tick(10)
    assert.equal($$(el, 'b.unread').length, 0)
    assert.equal(classes(el, 'selected') + el.selection.path, '00item 90001')
    const panel = $(el, '.panel'), first = $(el, 'b.selected')
    assert.ok(first.offsetTop >= panel.scrollTop && first.offsetTop < panel.scrollTop + panel.clientHeight)
  },
  async 'shows large input in parts'() {
    const el = await put('<cbor-hex></cbor-hex>', { cbor: new Uint8Array(5000) }), [before, after] = $$(el, 'button')
    assert.ok(before.hidden && !after.hidden)
    after.click(); await el.updateComplete
    assert.equal($$(el, 'b').length, 5000 - 4096)
    assert.ok(!before.hidden && after.hidden)
    before.click(); await el.updateComplete
    assert.equal($$(el, 'b').length, 4096)
  },
}

const over = b => b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
const tip = el => $(el, '#tip').matches(':popover-open') ? $(el, '#tip').innerText.split('\n').filter(Boolean) : null
export const cbor_hex_hover = {
  async 'the first byte of each element is bold, and so is a break'() {
    const el = await put('<cbor-hex data-cbor="9f1907171901026161ff"></cbor-hex>')
    assert.equal(classes(el, 'first'), '9f191961ff')
    const [plain, bold] = [2, 1].map(i => getComputedStyle($$(el, 'b')[i]).fontWeight)
    assert.ok(+bold > +plain)
  },
  async 'outlines an element, with its content, and says what it is'() {
    const el = await put('<cbor-hex data-cbor="8219071763616263"></cbor-hex>'), cells = $$(el, 'b')
    over(cells[6]); await el.updateComplete
    assert.equal(classes(el, 'hover') + '|' + classes(el, 'left') + '|' + classes(el, 'right'), '63616263|63|63')
    assert.expect(tip(el), ['text string', '"abc"', '$[1]', 'bytes 4 to 7, 4 in all'])
    over(cells[0]); await el.updateComplete
    assert.equal(classes(el, 'hover'), '8219071763616263')
    assert.expect(tip(el), ['array', 'array(2)', '$', 'bytes 0 to 7, 8 in all'])
    $(el, '.panel').dispatchEvent(new PointerEvent('pointerleave')); await el.updateComplete
    assert.equal(classes(el, 'hover') + tip(el), 'null')
  },
  async 'a break belongs to what it ends'() {
    const el = await put('<cbor-hex data-cbor="9f01ff"></cbor-hex>')
    over($$(el, 'b')[2]); await el.updateComplete
    assert.equal(classes(el, 'hover'), '9f01ff')
  },
  async 'has as many bytes in a row as fit, and always their offset'() {
    const bytes = new Uint8Array(200), el = await put('<cbor-hex></cbor-hex>', { cbor: bytes }), seen = {}
    const in_row = () => { const all = $$(el, 'b'); return all.filter(b => b.offsetTop === all[0].offsetTop).length }
    const offsets = () => $$(el, 'i').filter(i => i.offsetWidth).map(i => parseInt(i.textContent, 16))
    for (const size of [200, 0x10001]) {
      await set(el, { cbor: new Uint8Array(size) })
      for (let width = 1800; width >= 0; width -= 25) {
        el.style.width = `${width}px`
        const n = in_row(), panel = $(el, '.panel')
        seen[n] ??= width
        assert.ok(panel.scrollWidth <= panel.clientWidth, `${n} bytes do not fit in ${width}px`)
        assert.expect(offsets().slice(0, 3), [0, n, 2*n])
      }
      assert.equal(Object.keys(seen).join(), '4,8,12,16,32,48,64')
    }
    el.style.width = '0' // as narrow as it gets
    over($$(el, 'b')[2]); await el.updateComplete
    await set(el, { cbor: encode(new Uint8Array(8)) })
    over($$(el, 'b')[2]); await el.updateComplete
    assert.equal($$(el, 'b').flatMap((b, i) => b.classList.contains('left') ? i : []).join(), '0,4,8')
  },
  async 'the outline goes around all lines'() {
    const el = await put('<cbor-hex style="width: 500px"></cbor-hex>', { cbor: encode(new Uint8Array(40)) }), at = name => $$(el, 'b').flatMap((b, i) => b.classList.contains(name) ? i : [])
    over($$(el, 'b')[20]); await el.updateComplete
    assert.equal([at('left'), at('right')].join('|'), '0,16,32|15,31,41')
    assert.equal([at('top').length, at('bottom').length, at('top').at(-1), at('bottom')[0]].join(), '16,16,15,26')
  },
  async 'also where nothing was read, and where the end is missing'() {
    const el = await put('<cbor-hex data-cbor="821c05"></cbor-hex>')
    over($$(el, 'b')[2]); await el.updateComplete
    assert.equal(tip(el)[0] + classes(el, 'hover'), 'not read')
    over($$(el, 'b')[0]); await el.updateComplete
    assert.ok(tip(el).at(-1).endsWith('it has no end yet'), tip(el).join())
  },
  async 'new bytes take it away'() {
    const el = await put('<cbor-hex data-cbor="01"></cbor-hex>')
    over($$(el, 'b')[0]); await el.updateComplete
    await set(el, { cbor: '0202' })
    assert.equal(tip(el) + classes(el, 'hover'), 'null')
  },
}

const details = el => $(el, 'dl').hidden ? '' : $(el, 'dl').textContent.replace(/\s{2,}/g, '')
export const cbor_details = {
  async 'shows the element at an offset, or the first'() {
    const el = await put('<cbor-details data-cbor="82a1616101f5"></cbor-details>')
    assert.ok(/^Path\$Header0 up to 1 .*With content0 up to 6 .*Elementarray\(2\)$/.test(details(el)), details(el))
    el.setAttribute('at', '3'); await el.updateComplete
    assert.ok(/^Path\$\[0\]\.key\(0\)Bytes2 up to 4 .*Value"a"$/.test(details(el)), details(el))
    await set(el, { at: 6 })
    assert.equal(details(el) + el.error, '')
  },
  async 'shows what a break ends, and an error'() {
    const el = await put('<cbor-details data-cbor="9f01ff" at="2"></cbor-details>')
    assert.ok(details(el).endsWith('end of array, 1 item'), details(el))
    await set(el, { cbor: '821c05', at: 1 })
    assert.ok(/Error.*$/.test(details(el)), details(el))
    await set(el, { at: 2 })
    assert.ok(/Stopped at 1/.test(text_of(el)) && !details(el), text_of(el))
  },
  async 'finds an element far away, and follows cbor-select'() {
    const el = await put('<cbor-details at="29999"></cbor-details>', { cbor: new Uint8Array(30000) })
    for (let i = 0; i < 100 && !details(el); i++) await tick(10)
    assert.ok(details(el).startsWith('Pathitem 30000Bytes29999 up to 30000'), details(el))
  },
  async 'gives up on the end of a container with too much inside'() {
    const el = await put('<cbor-details></cbor-details>', { cbor: dense(1e5) })
    for (let i = 0; i < 100 && el._more(); i++) await tick(10)
    assert.ok(!el._more() && /array\(100000\)/.test(details(el)) && !/With content/.test(details(el)), details(el))
  },
}

const drop = (el, ...files) => {
  const dataTransfer = new DataTransfer
  for (const file of files) dataTransfer.items.add(file)
  const ev = new DragEvent('drop', { bubbles: true, composed: true, cancelable: true, dataTransfer })
  el.dispatchEvent(ev)
  return ev.defaultPrevented
}
const type = (el, value, selector = 'textarea') => {
  Object.assign($(el, selector), { value }).dispatchEvent('textarea' === selector ? new InputEvent('input', { bubbles: true, composed: true }) : new Event('change', { bubbles: true }))
}
export const cbor_input = {
  async 'takes hex and base64 as typed, and fires change'() {
    const el = await put('<cbor-input></cbor-input>')
    let changes = 0
    el.addEventListener('change', () => changes++)
    for (const [text, hex] of [['82 01 f5', '8201f5'], ['0x82,0x01,0xf5 # yes', '8201f5'], ['ggH1', '8201f5'], ['abcd', 'abcd'], ['', '']]) {
      type(el, text)
      assert.equal(hex_of(el), hex, text)
    }
    assert.equal(changes, 5)
    type(el, 'abcd'); type(el, 'base64', '#format')
    assert.bytes(el.cbor, '69b71d')
    type(el, 'hex', '#format'); type(el, 'ggH1')
    assert.ok(/^Not hex: /.test(el.error))
    await el.updateComplete
    assert.equal($(el, 'textarea').value, 'ggH1')
    assert.equal($(el, 'textarea').getAttribute('aria-invalid'), 'true')
    await set(el, { cbor: hex_u8('0102') })
    assert.equal($(el, 'textarea').value + $(el, '#format').value, '01 02auto')
  },
  async 'does not fire change when the page sets it'() {
    const el = await put('<cbor-input></cbor-input>')
    el.addEventListener('change', () => assert.fail('fired'))
    await set(el, { cbor: hex_u8('01') }); await set(el, { cbor: '02' })
  },
  async 'takes a dropped file, and leaves dropped text alone'() {
    const el = await put('<cbor-input></cbor-input>'), change = next_event(el, 'change')
    assert.ok(drop(el, new File([hex_u8('8201f5')], 'a.cbor')))
    await change
    assert.bytes(el.cbor, '8201f5')
    assert.ok(!drop(el))
  },
  async 'the last of two files wins, whichever is read first'() {
    const el = await put('<cbor-input></cbor-input>')
    const slow = { arrayBuffer: async () => { await tick(20); return hex_u8('01').buffer } }
    const first = el.open_file(slow)
    await el.open_file(new Blob([hex_u8('02')]))
    await first
    assert.bytes(el.cbor, '02')
  },
  async 'shows an error for a file it can not read'() {
    const el = await put('<cbor-input></cbor-input>')
    await el.open_file({ arrayBuffer: async () => { throw new Error('a folder') } })
    assert.ok(/a folder/.test(el.error))
  },
  async 'has samples to choose from'() {
    const el = await put('<cbor-input></cbor-input>', { samples: { one: '01', two: hex_u8('02') } })
    type(el, 'two', '#sample'); await el.updateComplete
    assert.equal(hex_of(el) + el.sample + $(el, '#sample').value, '02twotwo')
    await set(el, { sample: 'one' })
    assert.equal(hex_of(el) + $(el, '#sample').value, '01one')
    type(el, '05'); await el.updateComplete
    assert.equal(el.sample + $(el, '#sample').value, '')
    await set(el, { sample: 'toString' })
    assert.equal(hex_of(el), '05')
  },
  async 'does not show many bytes as text'() {
    const el = await put('<cbor-input></cbor-input>', { cbor: new Uint8Array(1e6) })
    assert.equal($(el, 'textarea').value, '')
    assert.ok(/1000000 bytes/.test($(el, 'textarea').placeholder))
  },
}

/** The table itself, or the one in a `<cbor-scan>`. */
const table = el => $(el, '[part=elements]') ?? el
const rows = el => $$(table(el), 'tbody tr').map(tr => [...tr.cells].map(td => td.textContent).join(' ').trim())
const status = el => $(el, '#status').textContent
const selected = el => $(table(el), 'tr[aria-selected=true]')
const row_key = async (el, name) => { key(selected(el), name); await el.updateComplete; return [...$$(table(el), 'tr')].indexOf(selected(el)) - 1 }
export const cbor_table = {
  async 'selects by click, and fires cbor-select'() {
    const el = await put('<cbor-table data-cbor="9f01a10203ff"></cbor-table>'), seen = []
    assert.equal(el.selection, null)
    el.addEventListener('cbor-select', ({ detail: { i0, i1, i_end, end, text } }) => seen.push([i0, i1, i_end, end, text].join()))
    $$(el, 'tbody tr')[2].click(); await el.updateComplete
    $$(el, 'tbody tr').at(-1).click(); await el.updateComplete
    assert.equal(seen.join(' '), '2,3,5,,map(1) 0,6,,true,end of array, 2 items')
    assert.ok(/end of array/.test(selected(el).textContent))
  },
  async 'selection finds the element with a byte, without an event'() {
    const el = await put('<cbor-table></cbor-table>')
    let fired = 0
    el.addEventListener('cbor-select', () => fired++)
    el.cbor = '82190717f5'
    el.selection = { i0: 3 } // right after the bytes
    await el.updateComplete
    assert.ok(/1815/.test(selected(el).textContent), selected(el).textContent)
    assert.equal(el.selection.text, '1815')
    await set(el, { selection: { i0: 99 } })
    assert.equal(el.selection, null)
    assert.equal(fired, 0)
    await set(el, { cbor: '01' })
    assert.equal(el.selection, null)
  },
  async 'each column can be left out'() {
    const el = await put('<cbor-table data-cbor="8161610102"></cbor-table>'), names = ['offset', 'length', 'bytes', 'role', 'element']
    const shown = tr => [...tr.cells].filter(z => z.offsetWidth).map(z => z.className.split(' ')[0]).join()
    const all = () => [...new Set($$(el, 'tr').map(shown))].join('|')
    assert.equal(all(), names.join())
    for (const name of names) {
      el.setAttribute(`hide-${name}`, '')
      assert.equal(all(), names.filter(z => z !== name).join())
      el.removeAttribute(`hide-${name}`)
    }
  },
  async 'bytes look as in cbor-hex'() {
    stage.innerHTML = '<cbor-hex data-cbor="831907176161f5"></cbor-hex><cbor-table data-cbor="831907176161f5"></cbor-table>'
    const [hex, el] = stage.children
    await set(hex); await set(el)
    const look = z => { let { color, fontWeight } = getComputedStyle(z); return `${z.textContent.trim()} ${color} ${fontWeight}` }
    const firsts = $$(el, 'td .first')
    assert.equal(firsts.map(look).join(), $$(hex, 'b.first').map(look).join())
    assert.equal(firsts.map(z => z.parentElement.textContent).join(), '83,19 07 17,61 61,f5')
    assert.equal(look(firsts[1].parentElement).slice(9), look($$(hex, 'b')[2]).slice(3)) // the rest of it
  },
  async 'hides where containers end'() {
    const el = await put('<cbor-table data-cbor="8101" hide-ends></cbor-table>')
    assert.equal($$(el, 'tbody tr').map(tr => getComputedStyle(tr).display).join(), 'table-row,table-row,none')
    assert.ok(!$(el, 'input').checked)
    $(el, 'input').click(); await el.updateComplete
    assert.ok(!el.hide_ends)
    $$(el, 'tbody tr')[2].click(); await el.updateComplete
    $(el, 'input').click(); await el.updateComplete
    assert.ok(/array\(1\)/.test(selected(el).textContent))
  },
}
export const cbor_scan = {
  async 'shows each element, and where containers end'() {
    const el = await put('<cbor-scan data-cbor="82a1616101f5"></cbor-scan>')
    assert.expect(rows(el), ['0000 1 82  array(2)', '0001 1 a1 [0] map(1)', '0002 2 61 61 key "a"', '0004 1 01 value 1',
      '0001 4   end of map, 1 pair', '0005 1 f5 [1] true', '0000 6   end of array, 2 items'])
    assert.equal(status(el), '6 bytes, well-formed')
  },
  async 'links the table, the bytes and the details'() {
    const el = await put('<cbor-scan data-cbor="82a1616101f5"></cbor-scan>'), hex = $(el, 'cbor-hex')
    $$(table(el), 'tbody tr')[3].click(); await tick(10)
    assert.equal(classes(hex, 'selected'), '01')
    assert.ok(/Path\$\[0\]\["a"\]Bytes4 up to 5/.test(details($(el, 'cbor-details'))))
    assert.equal(table(el).shadowRoot.activeElement, selected(el))
    $$(hex, 'b')[1].click(); await tick(10)
    assert.ok(/map\(1\)/.test(selected(el).textContent))
    assert.equal(classes(hex, 'within'), '616101')
  },
  async 'arrow keys step through the elements, and to the container'() {
    const el = await put('<cbor-scan data-cbor="82a1616101f5"></cbor-scan>'), at = []
    for (const name of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowLeft']) at.push(await row_key(el, name))
    assert.equal(at.join(), '1,2,3,4,1,0,0,0')
    for (const name of ['ArrowDown', 'ArrowDown', 'ArrowDown']) await row_key(el, name)
    $(table(el), 'input[type=checkbox]').click(); await el.updateComplete
    assert.equal(await row_key(el, 'ArrowDown'), 5) // not the end of the map
  },
  async 'says what is wrong, and where'() {
    const el = await put('<cbor-scan data-cbor="8301820203"></cbor-scan>')
    assert.equal(status(el), '5 bytes. Stopped at 5 (0x0005): truncated: at least 1 more byte needed')
    assert.ok($(el, '#status').classList.contains('error'))
    await set(el, { cbor: '01820203' })
    assert.equal(status(el), '4 bytes, well-formed: a sequence of 2 items, which decode() rejects')
  },
  async 'reads large input in parts'() {
    const el = await put('<cbor-scan></cbor-scan>', { cbor: new Uint8Array(3000) }), more = $(table(el), '#scroll + button')
    assert.equal(rows(el).length, 2000)
    assert.equal(status(el), '3000 bytes, well-formed: a sequence of 3000 items, which decode() rejects') // the hex reads on
    more.click(); await el.updateComplete
    assert.equal(rows(el).length, 3000)
    assert.ok(more.hidden)
  },
  async 'has samples, and all of them load'() {
    const el = await put('<cbor-scan sample="Mixed values"></cbor-scan>')
    assert.equal(rows(el)[2], '0006 11 6a 63 62 6f 72 2d 61 74… value "cbor-atoms"')
    for (const name of Object.keys(el.samples)) {
      await set(el, { sample: name })
      assert.ok(rows(el).length > 3, name)
      assert.equal(/Truncated|Malformed/.test(name), /Stopped/.test(status(el)), name)
    }
  },
  async 'fires change once for what someone types, chooses or drops'() {
    const el = await put('<cbor-scan></cbor-scan>'), seen = []
    el.addEventListener('change', ev => seen.push([ev.target === el, hex_of(el)].join()))
    type(el._input, '01')
    type(el._input, 'Truncated', '#sample')
    const change = next_event(el, 'change')
    assert.ok(drop($(table(el), 'table'), new File([hex_u8('05')], 'a')))
    await change
    assert.equal(seen.join(' '), 'true,01 true,8301820203 true,05')
    await el.updateComplete
    assert.equal(rows(el).length, 1)
  },
}

export const two_copies = {
  async 'cbor-scan works where others have defined the tags inside it'() {
    // in a frame, as the tags are defined here; its URLs are relative to this page
    stage.innerHTML = '<iframe width="1200" height="800"></iframe>'
    const frame = stage.firstElementChild
    frame.srcdoc = `<!DOCTYPE html>${document.querySelector('script[type=importmap]').outerHTML}
      <cbor-scan data-cbor="82a1616101f5"></cbor-scan>
      <script type="module">
        for (let tag of ['cbor-input', 'cbor-hex', 'cbor-details', 'cbor-table']) customElements.define(tag, class extends HTMLElement {})
        window.scan = import('../src/elements/cbor_scan.js')
      </script>`
    await next_event(frame, 'load')
    const { CBORScan } = await frame.contentWindow.scan
    const el = frame.contentDocument.querySelector('cbor-scan')
    await el.updateComplete
    assert.ok(el instanceof CBORScan)
    assert.equal(status(el), '6 bytes, well-formed')
    $$(table(el), 'tbody tr')[3].click(); await tick(10)
    assert.equal(classes($(el, '[part=hex]'), 'selected'), '01')
    stage.replaceChildren()
  },
  async 'a class can be constructed, also when its tag is taken'() {
    const { define } = await import('../src/elements/elements_common.js')
    const [One, Two, Three] = [1, 2, 3].map(() => class extends HTMLElement {})
    for (const cls of [One, Two, Three]) define('cbor-test', cls)
    assert.equal([One, Two, Three].map(cls => new cls().localName).join(), 'cbor-test,cbor-test-2,cbor-test-2-2')
  },
}

export const narrow = {
  async 'cbor-scan fits on a phone, whatever it shows'() {
    const el = await put('<div style="width: 328px"><cbor-scan sample="Mixed values"></cbor-scan></div>'), scan = el.firstElementChild
    await scan.updateComplete
    await tick(10)
    assert.ok(scan.scrollWidth <= 328, `${scan.scrollWidth} px`)
  },
}

/** What a place on a page has, in a group of its own. */
const settle = async () => { for (let i = 0; i < 4; i++) { await tick(5); await Promise.all([...stage.querySelectorAll('*')].map(el => el.updateComplete)) } }
const find = selector => stage.querySelector(selector)
export const data_cbor = {
  async 'is taken from around, from beside, and from itself first'() {
    stage.innerHTML = `<section data-cbor="01"><p><cbor-hex id="a"></cbor-hex></p></section>
      <section><cbor-hex id="b" data-cbor="02"></cbor-hex><div><cbor-table id="c"></cbor-table></div></section>
      <section data-cbor="03"><div><i data-cbor="04"></i><cbor-diag id="d"></cbor-diag></div><cbor-diag id="e" data-cbor="05"></cbor-diag></section>`
    await settle()
    assert.equal([...'abcde'].map(id => hex_of(find(`#${id}`))).join(), '01,02,02,04,05')
  },
  async 'an empty one gives way to one with data inside it'() {
    stage.innerHTML = '<div data-cbor="01"><section data-cbor><i data-cbor></i><b data-cbor="02"></b><cbor-hex></cbor-hex><p><cbor-diag></cbor-diag></p></section></div>'
    await settle()
    const box = find('section'), hex = find('cbor-hex'), diag = find('cbor-diag')
    assert.equal(hex_of(hex) + hex_of(diag), '0202')
    hex.selection = { i0: 0 } // and so these are linked
    assert.equal(diag.selection.text, '2')
    box.dataset.cbor = '03'; await settle()
    assert.equal(hex_of(hex) + hex_of(diag), '0202') // they stay with what they found
    hex.cbor_link = diag.cbor_link = null
    assert.equal(hex_of(hex) + hex_of(diag), '0303')
    box.dataset.cbor = find('b').dataset.cbor = ''; await settle()
    hex.cbor_link = diag.cbor_link = undefined
    assert.equal(`${hex.cbor} ${diag.cbor}`, 'undefined undefined') // and not that farther out
  },
  async 'is hex, or what its prefix says'() {
    const el = await put('<cbor-hex data-cbor=""></cbor-hex>')
    for (const [text, hex] of [['82 01 f5', '8201f5'], ['hex:8201f5', '8201f5'], ['B16:82 01f5', '8201f5'], ['base64:ggH1', '8201f5'], ['b64:_-8', 'ffef'], [' 01 ', '01']]) {
      el.dataset.cbor = text; await tick(0)
      assert.equal(hex_of(el) + el.error, hex, text)
    }
    for (const bad of ['ggH1', 'b64:!!', 'hex:8']) {
      el.dataset.cbor = bad; await tick(0)
      assert.ok(/^Not (hex|base64): /.test(el.error), `${bad}: ${el.error}`)
      assert.equal(el.cbor, undefined)
    }
  },
  async 'without anything, all wait, which is no error'() {
    for (const tag of TAGS) for (const attr of ['', 'data-cbor', 'data-cbor="hex:"', 'data-cbor="?nothing"']) {
      const el = await put(`<${tag} ${attr}></${tag}>`)
      assert.equal(`${el.cbor}${el.error}${hex_of(el)}`, 'undefined', tag)
      assert.equal($$(el, '.error:not([hidden])').filter(z => z.textContent).length, 0, tag)
      if (!['cbor-input', 'cbor-scan'].includes(tag)) assert.ok($(el, '.none').textContent.includes('No CBOR yet'), tag)
    }
  },
  async 'loads a URL'() {
    const el = await put('<cbor-hex data-cbor="data:application/cbor;base64,ggH1"></cbor-hex>')
    assert.equal($(el, '.none').textContent + el.error, 'Loading…')
    await loaded(el)
    assert.equal(hex_of(el), '8201f5')
    el.dataset.cbor = new URL('nowhere.cbor', location.href).href
    await loaded(el)
    assert.ok(/^Can't load .*nowhere.cbor: HTTP 404$/.test(el.error), el.error)
    el.dataset.cbor = 'data:,a'; await tick(0); el.dataset.cbor = '05' // the last one wins
    await tick(50)
    assert.equal(hex_of(el), '05')
  },
  async 'is taken from the address'() {
    const at = location.href
    try {
      history.replaceState(null, '', '?x=b64:_%2B8%3D&y=https://example.com/a&z=01#82%2001')
      stage.innerHTML = '<p><cbor-hex data-cbor="#"></cbor-hex></p>' + [...'xyz'].map(z => `<p><cbor-hex data-cbor="?${z}"></cbor-hex></p>`).join('')
      await settle()
      const [hash, x, y, z] = stage.querySelectorAll('cbor-hex')
      assert.equal([hash, x, z].map(el => hex_of(el) + el.error).join(), '8201,ffef,01')
      assert.ok(/address can't name another/.test(y.error), y.error) // nothing is asked for
      history.replaceState(null, '', '#03'); dispatchEvent(new HashChangeEvent('hashchange'))
      assert.equal(hex_of(hash), '03')
      history.replaceState(null, '', '#stage'); dispatchEvent(new HashChangeEvent('hashchange'))
      assert.equal(hex_of(hash) + hash.error, '03') // a place on the page
    } finally { history.replaceState(null, '', at) }
  },
  async 'may come, change and go later'() {
    stage.innerHTML = '<div><cbor-hex></cbor-hex></div>'
    const box = stage.firstElementChild, el = box.firstElementChild
    box.dataset.cbor = '01'; await tick(0)
    assert.equal(hex_of(el), '01')
    box.dataset.cbor = '02'; await tick(0)
    assert.equal(hex_of(el), '02')
    delete box.dataset.cbor; await tick(0)
    assert.equal(hex_of(el), '')
    box.dataset.cbor = '03'; await tick(0)
    assert.equal(hex_of(el), '03')
  },
  async 'cbor_link stays until the element is added or removed, or it is set to null'() {
    stage.innerHTML = '<div id="a" data-cbor="01"><p><cbor-hex></cbor-hex></p></div><div id="b" data-cbor="02"></div>'
    const el = find('cbor-hex'), p = find('p'), [a, b] = [find('#a'), find('#b')]
    assert.ok(el.cbor_link === a)
    p.insertAdjacentHTML('beforeend', '<i data-cbor="03"></i>'); await settle() // nearer, but later
    assert.equal(hex_of(el), '01')
    a.dataset.cbor = '04'; await settle() // it still follows that
    assert.equal(hex_of(el), '04')
    for (const none of [null, undefined]) {
      el.cbor_link = none
      assert.ok(el.cbor_link === p.lastChild && '03' === hex_of(el))
    }
    b.append(el) // removed and added
    assert.ok(el.cbor_link === b && '02' === hex_of(el))
    el.remove()
    assert.equal(`${el.cbor_link} ${el.cbor}`, 'null undefined')
    for (const bad of [a, 5, 'x']) assert.throws(() => { el.cbor_link = bad }, TypeError)

    a.append(el)
    el.dataset.cbor = '05'; await settle() // but its own goes first, at once
    assert.ok(el.cbor_link === el && '05' === hex_of(el))
    el.removeAttribute('data-cbor'); await settle()
    assert.ok(el.cbor_link === a)
  },
  async 'cbor of the source is for all, and throws for the others'() {
    for (const html of ['<cbor-hex data-cbor="01"></cbor-hex><cbor-diag></cbor-diag><cbor-table></cbor-table>', '<cbor-hex></cbor-hex><cbor-diag></cbor-diag><cbor-table></cbor-table>']) {
      stage.innerHTML = `<div>${html}</div>`
      const [hex, diag, table] = stage.firstElementChild.children, seen = []
      await settle()
      stage.firstElementChild.addEventListener('cbor-change', ({ target, detail }) => seen.push(`${target.localName} ${detail.cbor?.toHex() ?? detail.error}`))
      hex.cbor = hex_u8('07') // the second time, it becomes the source
      assert.equal([hex, diag, table].map(hex_of).join(), '07,07,07')
      assert.ok([hex, diag, table].every(el => el.cbor_link === hex))
      for (const el of [diag, table]) assert.throws(() => { el.cbor = '05' }, Error)
      diag.cbor_link.cbor = '8'
      await settle()
      hex.cbor = '8' // no change
      assert.equal([hex, diag, table].map(hex_of).join(), ',,')
      assert.equal(seen.join(), 'cbor-hex 07,cbor-hex Not hex: odd number of digits')
    }
  },
  async 'cbor-change is for each change, once it has loaded'() {
    stage.innerHTML = '<div data-cbor="01"><cbor-input></cbor-input><cbor-diag></cbor-diag></div>'
    const box = stage.firstElementChild, [input, diag] = box.children, seen = []
    for (const el of [box, input, diag]) el.addEventListener('cbor-change', ({ target, bubbles, detail }) => seen.push(`${target.localName} ${bubbles} ${detail.cbor?.toHex() ?? ''}`))
    await settle()
    assert.equal(seen.splice(0).join(), '') // not for what was there
    box.dataset.cbor = '02'; await settle()
    assert.equal(seen.splice(0).join(), 'div true 02')
    box.dataset.cbor = 'data:,%03'; await loaded(diag)
    assert.equal(seen.splice(0).join(), 'div true 03')
    type(input, '04'); await settle()
    assert.equal(seen.splice(0).join(), 'cbor-input false 04,div true 04')
    box.dataset.cbor = ''; await settle()
    assert.equal(seen.splice(0).join(), 'div true ')
  },
  async 'what someone types is for all'() {
    stage.innerHTML = '<div data-cbor="01"><cbor-input></cbor-input><cbor-diag></cbor-diag></div>'
    await settle()
    const [input, diag] = stage.firstElementChild.children
    assert.equal($(input, 'textarea').value, '01')
    type(input, '8102'); await settle()
    assert.equal(hex_of(diag) + $(input, 'textarea').value, '81028102')
    type(input, '8'); await settle()
    assert.ok(/odd number/.test(diag.error) && '8' === $(input, 'textarea').value)
    type(input, ''); await settle()
    assert.equal(hex_of(diag) + diag.error, '')
  },
}

const marked = (el, name) => $$(el, `.${name}`).map(z => z.textContent).join('')
export const linked = {
  async 'the selection is the same in all, and fires from who made it'() {
    stage.innerHTML = '<div data-cbor="82a1616101f5"><cbor-hex></cbor-hex><cbor-table></cbor-table><cbor-diag></cbor-diag><cbor-details></cbor-details></div>'
    await settle()
    const box = stage.firstElementChild, [hex, table_, diag, info] = box.children, seen = []
    for (const el of box.children) el.addEventListener('cbor-select', ({ target, bubbles, detail }) => seen.push(`${target.localName} ${bubbles} ${detail.path} ${detail.text}`))
    const state = () => [classes(hex, 'selected'), selected(table_)?.cells[4].textContent, marked(diag, 'selected'), details(info).split(/Header|Bytes/)[0]].join(' ')
    $$(hex, 'b')[3].click(); await settle()
    assert.equal(state(), '6161 "a" "a" Path$[0].key(0)')
    $$(table_, 'tbody tr')[5].click(); await settle()
    assert.equal(state(), 'f5 true true Path$[1]')
    $$(diag, 'span').find(z => '{' === z.textContent).click(); await settle()
    assert.equal(state(), 'a1 map(1) {} Path$[0]')
    assert.equal(marked(diag, 'within') + classes(hex, 'within'), '"a": 1616101')
    $$(info, 'button')[0].click(); await settle() // the first step of the path
    assert.equal(hex.selection.path, '$')
    assert.equal(seen.join(), 'cbor-hex false $[0].key(0) "a",cbor-table false $[1] true,cbor-diag false $[0] map(1),cbor-details false $ array(2)')
    diag.selection = { i0: 4 }; await settle()
    assert.equal(hex.selection.text + seen.length, '14')
  },
  async 'events bubble from the element with the data-cbor, once'() {
    const seen = [], on_event = ev => seen.push(`${ev.type} ${ev.target.id || ev.target.localName}`)
    for (const name of ['cbor-select', 'cbor-hover']) stage.addEventListener(name, on_event)
    try {
      for (const html of ['<div id="main" data-cbor="01"><cbor-hex></cbor-hex></div>', // around it
        '<p><i id="main" data-cbor="01"></i><cbor-hex></cbor-hex></p>', // beside it
        '<p><cbor-table id="main" data-cbor="01"></cbor-table><cbor-hex></cbor-hex></p>',
        '<cbor-hex id="main" data-cbor="01"></cbor-hex>', // itself
        '<cbor-hex id="main"></cbor-hex>', // of its own
        '<cbor-scan id="main" data-cbor="01"></cbor-scan>', '<div id="main" data-cbor="01"><cbor-scan></cbor-scan></div>']) {
        stage.innerHTML = html
        await settle()
        const hex = find('cbor-hex') ?? $(find('cbor-scan'), 'cbor-hex'), main = find('#main'), near = []
        if (!find('[data-cbor]')) { hex.cbor = '01'; await settle() }
        main.addEventListener('cbor-select', () => near.push('main'))
        if (hex !== main) hex.addEventListener('cbor-select', ev => near.push(`hex ${ev.bubbles}`))
        const scan = find('cbor-scan')
        if (scan && scan !== main) scan.addEventListener('cbor-select', ev => near.push(`scan ${ev.bubbles}`))
        over($$(hex, 'b')[0]); $$(hex, 'b')[0].click(); await settle()
        assert.equal(seen.splice(0).join(), 'cbor-hover main,cbor-select main', html)
        assert.equal(near.join(), `${hex === main ? '' : 'hex false,'}${scan && scan !== main ? 'scan false,' : ''}main`, html)
      }
    } finally { for (const name of ['cbor-select', 'cbor-hover']) stage.removeEventListener(name, on_event) }
  },
  async 'the same value elsewhere is not linked'() {
    stage.innerHTML = '<p><cbor-hex data-cbor="01"></cbor-hex></p><p><cbor-diag data-cbor="01"></cbor-diag></p>'
    await settle()
    $$(find('cbor-hex'), 'b')[0].click(); await settle()
    assert.equal(find('cbor-diag').selection, null)
  },
  async 'what is under the pointer is the same in all'() {
    stage.innerHTML = '<div data-cbor="82a1616101f5"><cbor-hex></cbor-hex><cbor-table></cbor-table><cbor-diag></cbor-diag></div>'
    await settle()
    const box = stage.firstElementChild, [hex, table_, diag] = box.children, seen = []
    box.addEventListener('cbor-hover', ({ detail }) => seen.push(detail?.text))
    const state = () => [classes(hex, 'hover'), $(table_, 'tr.hover')?.cells[4].textContent, marked(diag, 'hover')].join(' ')
    over($$(hex, 'b')[1]); await settle()
    assert.equal(state(), 'a1616101 map(1) {"a": 1}')
    over($$(table_, 'tbody td')[14]); await settle()
    assert.equal(state(), '6161 "a" "a"')
    over($$(diag, 'span').find(z => 'true' === z.textContent)); await settle()
    assert.equal(state(), 'f5 true true')
    $(diag, 'pre').dispatchEvent(new PointerEvent('pointerleave')); await settle()
    assert.equal(state(), '  ')
    assert.equal(seen.join(), 'map(1),"a",true,')
  },
  async 'embedded CBOR is selected as its byte string'() {
    stage.innerHTML = '<div data-cbor="82d8184382f50507"><cbor-hex></cbor-hex><cbor-diag></cbor-diag></div>'
    await settle()
    const [hex, diag] = stage.firstElementChild.children
    $$(diag, 'span').find(z => 'true' === z.textContent).click(); await settle()
    assert.equal(classes(hex, 'selected'), '4382f505')
    assert.equal(marked(diag, 'selected, .within'), '<< /embedded CBOR, 3 bytes/ [true, 5] >>')
  },
  async 'an element of someone else takes part'() {
    customElements.define('my-path', class extends HTMLElement {
      link = new CBORLink(this, () => { this.textContent = this.link.selection?.path ?? this.link.cbor?.length ?? 'nothing' })
      connectedCallback() { this.link.connect() }
      disconnectedCallback() { this.link.disconnect() }
    })
    stage.innerHTML = '<div data-cbor="820102"><cbor-hex></cbor-hex><my-path></my-path></div>'
    await settle()
    const [hex, mine] = stage.firstElementChild.children
    assert.equal(mine.textContent, '3')
    $$(hex, 'b')[2].click(); await settle()
    assert.equal(mine.textContent, '$[1]')
    mine.link.select({ i0: 0 }); await settle()
    assert.equal(classes(hex, 'selected'), '82')
    mine.remove(); hex.selection = { i0: 1 }
    assert.equal(mine.textContent, '$')
  },
  async 'an element made of others gives them what is near it'() {
    customElements.define('my-pair', class extends HTMLElement {
      constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<cbor-hex></cbor-hex><p><cbor-diag></cbor-diag></p>' }
    })
    stage.innerHTML = '<div data-cbor="05"><my-pair></my-pair></div>'
    await settle()
    const parts = ['cbor-hex', 'cbor-diag'].map(tag => $(find('my-pair'), tag))
    assert.equal(parts.map(el => hex_of(el)).join(), '05,05')
    parts[0].selection = { i0: 0 }
    assert.equal(parts[1].selection.text, '5')
  },
  async 'data-cbor is found on the host, through any shadow roots'() {
    const define = (tag, mode, html) => customElements.define(tag, class extends HTMLElement {
      constructor() { super(); (this.root = this.attachShadow({ mode })).innerHTML = html }
    })
    define('my-inner', 'closed', '<p><cbor-hex></cbor-hex></p>')
    define('my-outer', 'open', '<section><my-inner></my-inner></section><cbor-diag></cbor-diag>')
    define('my-nearer', 'open', '<div><i data-cbor="0a"></i><cbor-hex></cbor-hex></div><cbor-diag></cbor-diag>')
    define('my-card', 'open', '<div data-cbor="0b"><slot></slot></div>')
    const parts = el => [el.root.querySelector('my-inner').root.querySelector('cbor-hex'), el.root.querySelector('cbor-diag')]

    const outer = await put('<my-outer data-cbor="01"></my-outer>')
    await settle()
    const [hex, diag] = parts(outer), shown = () => [hex, diag].map(el => hex_of(el)).join()
    assert.equal(shown(), '01,01')
    outer.dataset.cbor = '02'; await settle() // it changes
    assert.equal(shown(), '02,02')
    delete outer.dataset.cbor; await settle() // it goes, and comes back
    assert.equal(shown(), ',')
    outer.dataset.cbor = '03'; await settle()
    assert.equal(shown(), '03,03')

    const seen = []
    outer.addEventListener('cbor-select', ev => seen.push(`${ev.target.localName} ${ev.bubbles}`))
    $$(hex, 'b')[0].click(); await settle()
    assert.equal(diag.selection?.text, '3')
    assert.equal(seen.join(), 'my-outer true') // once, from the host

    const nearer = await put('<my-nearer data-cbor="01"></my-nearer>') // one inside goes first
    await settle()
    assert.equal($$(nearer, 'cbor-hex, cbor-diag').map(el => hex_of(el)).join(), '0a,0a')

    stage.innerHTML = '<div data-cbor="01"><my-card><cbor-hex></cbor-hex></my-card></div>' // it is in the page, not in the card
    await settle()
    assert.equal(hex_of(find('cbor-hex')), '01')
  },
  async 'cbor-scan is linked with what is around it, and its events come out'() {
    stage.innerHTML = '<div data-cbor="820102"><cbor-scan></cbor-scan><cbor-diag></cbor-diag></div>'
    await settle()
    const [scan, diag] = stage.firstElementChild.children, seen = []
    scan.addEventListener('cbor-select', ({ target, detail }) => seen.push(target === scan, detail.text))
    $$($(scan, 'cbor-hex'), 'b')[1].click(); await settle()
    assert.equal(seen.join() + marked(diag, 'selected'), 'true,11')
    type(scan._input, '05'); await settle()
    assert.equal(hex_of(diag), '05')
  },
}

export const example = {
  async 'examples/cbor_scan.html opens what is after the #'() {
    stage.innerHTML = '<iframe src="../examples/cbor_scan.html#8201f5" width="1200" height="800"></iframe>'
    const frame = stage.firstElementChild
    await next_event(frame, 'load')
    const el = frame.contentDocument.querySelector('cbor-scan')
    await el.updateComplete
    assert.equal(status(el), '3 bytes, well-formed')
    frame.contentWindow.location.hash = '#b64:_-8='
    await tick(100)
    assert.equal(hex_of(el), 'ffef')
    frame.contentWindow.location.hash = '#%zz'
    await tick(100)
    assert.ok(/^Not hex/.test(el.error), el.error)
    stage.replaceChildren()
  },
}
