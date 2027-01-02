// Tests of src/elements, which need a browser: see elements.html. Not in all.js, which needs none.
import * as assert from './assert.js'
import { skip } from './harness.js'
import { encode } from '../src/encoder.js'
import { decode } from '../src/decoder.js'
import { diag, diag_tags } from '../src/decode_diag.js'
import { Details } from '../src/elements/details.js'
import { Diag } from '../src/elements/diag.js'
import { DiagCore } from '../src/elements/diag_core.js'
import { Edit } from '../src/elements/edit.js'
import { Hex } from '../src/elements/hex.js'
import { HexCore } from '../src/elements/hex_core.js'
import { Input } from '../src/elements/input.js'
import { InputCore } from '../src/elements/input_core.js'
import { Link } from '../src/elements/link.js'
import { Linker } from '../src/elements/linker.js'
import { find_near } from '../src/elements/near.js'
import { Scan } from '../src/elements/scan.js'
import { Table } from '../src/elements/table.js'
import { TableCore } from '../src/elements/table_core.js'
import { elements_with } from '../src/elements/with.js'

const defined_by_import = Object.entries({ Details, Diag, DiagCore, Edit, Hex, HexCore, Input, InputCore, Link, Scan, Table, TableCore }).flatMap(([name, cls]) => customElements.getName(cls) ? name : [])
for (const [tag, cls] of Object.entries({ 'cbor-details': Details, 'cbor-diag': Diag, 'cbor-edit': Edit, 'cbor-hex': Hex, 'cbor-input': Input, 'cbor-link': Link, 'cbor-table': Table, 'cbor-scan': Scan }))
  customElements.define(tag, cls)
const CORES = { 'core-diag': DiagCore, 'core-hex': HexCore, 'core-input': InputCore, 'core-table': TableCore }
for (const [tag, cls] of Object.entries(CORES)) customElements.define(tag, cls)

const TAGS = ['cbor-details', 'cbor-diag', 'cbor-edit', 'cbor-hex', 'cbor-input', 'cbor-scan', 'cbor-table']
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
/** Waits until `fn` is true, for a minute at most: what comes after it says what is wrong then. A fixed time is too short on a busy machine. */
const until = async fn => { for (const end = performance.now() + 60_000; !fn() && performance.now() < end;) await tick(5) }
/** Once `data-cbor`, also if that just changed, has loaded. */
const loaded = async el => { await tick(0); await until(() => !el._link.busy) }
const next_event = (el, name) => new Promise(ok => el.addEventListener(name, ok, { once: true }))
const hex_u8 = hex => Uint8Array.fromHex(hex)
/** What an element shows. */
const hex_of = el => el.cbor?.toHex() ?? ''
/** All that an element shows, also in the elements inside it. */
const text_of = el => [...el.shadowRoot.children].map(z => 'STYLE' === z.tagName ? '' : z.textContent + [...z.querySelectorAll('*')].map(y => y.shadowRoot ? text_of(y) : '').join('')).join('')
/** In ms, for large input. More than it takes, also with one CPU for three browsers, and far less than if all of it were shown. What is read at once is counted instead. */
const MAX_BLOCKED = 6000
/** An array of `n` small arrays. */
const dense = n => { let u8 = new Uint8Array(5 + 2*n).fill(0x81); u8.set([0x9a, n >>> 24, n >> 16, n >> 8, n]); for (let i = 6; i < u8.length; i += 2) u8[i] = 1; return u8 }

export const all_elements = {
  async 'cbor takes bytes, and any text of data-cbor, and leaves that as it is'() {
    for (const tag of TAGS) {
      const el = await put(`<${tag} data-cbor="82 01, 0xf5 # comment"></${tag}>`)
      assert.bytes(el.cbor, '8201f5', tag)
      const u8 = hex_u8('0105').subarray(1)
      for (const [v, hex] of [[u8, '05'], [hex_u8('07').buffer, '07'], ['81 06', '8106'], ['b64:_-8', 'ffef'], ['data:,%01', '01'],
        [null, ''], [undefined, ''], ['', ''], [new Uint8Array(0), '']]) {
        el.cbor = v
        await loaded(el)
        assert.equal(hex_of(el) + el.error, hex, `${tag} ${v}`)
        assert.equal(el.dataset.cbor, '82 01, 0xf5 # comment') // only what it began with
      }
      el.cbor = u8; await settle()
      assert.ok(el.cbor === u8, 'not a copy')
      el.cbor = 'zz'
      assert.ok(/^Not hex/.test(el.error) && undefined === el.cbor, tag)
      assert.ok(el.cbor_link === el)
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
      assert.equal(el.cbor, undefined)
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
      await tick(5)
      const inner = $(el, 'cbor-hex')
      for (const z of [el, inner, el._input].filter(Boolean)) assert.equal($$(z, 'img').length, 0, tag)
    }
    assert.equal(globalThis.__bad, undefined)
  },
  async 'follow the color-scheme they inherit, and the variables'() {
    for (const tag of TAGS) {
      // in a new box each time: in WebKitGTK 2.54, a new element may begin with a variable that was just taken from what is around it
      const box = await put(`<div><${tag} data-cbor="01" style="color-scheme: dark"></${tag}></div>`), el = box.firstElementChild
      assert.equal(getComputedStyle(el).color, 'rgb(230, 233, 239)', tag)
      el.style.colorScheme = 'light'
      assert.equal(getComputedStyle(el).color, 'rgb(27, 30, 36)', tag)
      box.style.setProperty('--cbor-fg', 'rgb(1, 2, 3)')
      assert.equal(getComputedStyle(el).color, 'rgb(1, 2, 3)', tag)
    }
  },
  async 'an error is an alert, once, and that there is nothing yet is none'() {
    const alerts = root => [...root.querySelectorAll('*')].flatMap(z => z.shadowRoot ? alerts(z.shadowRoot)
      : 'alert' === z.getAttribute('role') && z.checkVisibility() && z.textContent || [])
    for (const tag of [...TAGS, ...Object.keys(CORES)]) {
      const el = await put(`<${tag} data-cbor="8"></${tag}>`); await settle()
      assert.ok(el.error)
      assert.equal(alerts(stage).join('|'), el.error, tag)
      await set(el, { cbor: '' }); await settle()
      assert.equal(alerts(stage).join('|'), '', tag)
    }
  },
  async 'have the roles and names that a screen reader needs'() {
    const attrs = (z, ...names) => names.map(name => z.getAttribute(name)).join('|')
    for (const [tag, selector, role, label] of [
      ['cbor-diag', 'pre', 'group', /^CBOR in diagnostic notation\. Left and right arrows select/], ['core-diag', 'pre', 'group', /^CBOR in diagnostic notation$/],
      ['cbor-hex', '.panel', 'group', /^Bytes, in hex\. Left and right arrows select/], ['core-hex', '.panel', 'group', /^Bytes, in hex$/],
      ['cbor-table', 'table', 'treegrid', /^Entries$/], ['core-table', 'table', null, /^Entries$/],
      ['cbor-input', 'textarea', null, /^CBOR, as hex or base64$/], ['core-input', 'textarea', null, /^CBOR, as hex or base64$/]]) {
      const z = $(await put(`<${tag} data-cbor="8201f5"></${tag}>`), selector)
      assert.equal(z.getAttribute('role'), role, tag)
      assert.ok(label.test(z.getAttribute('aria-label')), tag)
      if ('group' === role) assert.equal(z.getAttribute('tabindex'), '0', tag) // for the keys
    }
    const table_ = await put('<cbor-table data-cbor="82a10102"></cbor-table>')
    assert.equal($$(table_, 'tbody tr').map(tr => attrs(tr, 'aria-level', 'aria-selected')).join(), '1|false,2|false,3|false,3|false,2|false,2|false')
    assert.ok(/^Keys: /.test($(table_, `#${$(table_, 'table').getAttribute('aria-describedby')}`).textContent))
    const input = await put('<cbor-input data-cbor="8"></cbor-input>')
    assert.equal($(input, `#${$(input, 'textarea').getAttribute('aria-describedby')}`).textContent, input.error)
    for (const [tag, id] of [['cbor-scan', 'status'], ['cbor-hex', 'said'], ['cbor-diag', 'said']]) assert.equal($(await put(`<${tag}></${tag}>`), `#${id}`).getAttribute('role'), 'status', tag)
  },
  async 'large input leaves the page responsive'() {
    const big = [dense(2e6), hex_u8('5a00800000' + '00'.repeat(2**23)), encode('x'.repeat(4e6)), encode({ a: new Uint8Array(4e6), b: 1 }),
      new Uint8Array(4e6).fill(0x81), hex_u8('d8185a00800000' + '00'.repeat(2**23))]
    for (const tag of TAGS) for (const [i, bytes] of big.entries()) {
      const el = await put(`<${tag}></${tag}>`), t0 = performance.now()
      await set(el, { cbor: bytes })
      stage.getBoundingClientRect() // layout too
      const ms = performance.now() - t0
      assert.ok(ms < MAX_BLOCKED, `${tag}: ${Math.round(ms)} ms for input ${i}`)
      const n = el._link?._rows.rows.length ?? 0 // without a clock: a fast machine may read all in time
      assert.ok(n < 50_000, `${tag}: ${n} entries at once for input ${i}`)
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
    assert.equal($$(el, 'pre span:not(.k-space, .k-punct)').map(z => `${z.className}=${z.textContent}`).join(),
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
    el.addEventListener('cbor-select', ev => { detail = ev.detail.entry; assert.ok(ev.detail.by === el) })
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
  async 'Escape hides the tooltip, wherever the focus is'() {
    const el = await put('<cbor-hex data-cbor="8201f5"></cbor-hex>'), b = $$(el, 'b')[1]
    const over = () => b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    over(); key(document.body, 'a')
    assert.ok(tip(el))
    key(document.body, 'Escape')
    assert.equal(`${tip(el)} ${el.hover.text}`, 'null 1') // the pointer is still there
    over()
    assert.ok(tip(el))
    el.remove(); stage.append(el)
    assert.equal(tip(el), null)
  },
  async 'selection is highlighted, also far away'() {
    const el = await put('<cbor-hex></cbor-hex>', { cbor: new Uint8Array(100000) })
    await set(el, { selection: { i0: 90000 } })
    await until(() => !$$(el, 'b.unread').length)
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
    assert.ok(/^Path\$Header0 up to 1 .*With content0 up to 6 .*Entryarray\(2\)$/.test(details(el)), details(el))
    el.setAttribute('at', '3'); await el.updateComplete
    assert.ok(/^Path\$\[0\]\.key\(0\)Bytes2 up to 4 .*Value"a"$/.test(details(el)), details(el))
    await set(el, { at: 6 })
    assert.equal(details(el) + el.error, '')
  },
  async 'shows what a break ends, and an error'() {
    const el = await put('<cbor-details data-cbor="9f01ff" at="2"></cbor-details>')
    assert.ok(details(el).endsWith('end of item 1: array, 1 item'), details(el))
    await set(el, { cbor: '821c05', at: 1 })
    assert.ok(/Error.*$/.test(details(el)), details(el))
    await set(el, { at: 2 })
    assert.ok(/Stopped at 1/.test(text_of(el)) && !details(el), text_of(el))
  },
  async 'finds an element far away, and follows cbor-select'() {
    const el = await put('<cbor-details at="29999"></cbor-details>', { cbor: new Uint8Array(30000) })
    await until(() => details(el))
    assert.ok(details(el).startsWith('Pathitem 30000Bytes29999 up to 30000'), details(el))
  },
  async 'gives up on the end of a container with too much inside'() {
    const el = await put('<cbor-details></cbor-details>', { cbor: dense(1e5) })
    await until(() => !el._more())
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
const samples = (...values) => `<select slot="samples" aria-label="Samples"><option value="">Samples…</option>${values.map(v => `<option value="${v}">${v}</option>`).join('')}</select>`
const type_select = (select, value) => Object.assign(select, { value }).dispatchEvent(new Event('change', { bubbles: true }))
export const cbor_input = {
  async 'takes hex and base64 as typed, and fires cbor-change'() {
    const el = await put('<cbor-input></cbor-input>')
    let changes = 0
    el.addEventListener('cbor-change', () => changes++)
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
  async 'has no by in cbor-change when the page sets it'() {
    const el = await put('<cbor-input></cbor-input>')
    el.addEventListener('cbor-change', ({ detail }) => assert.equal(detail.by, null))
    await set(el, { cbor: hex_u8('01') }); await set(el, { cbor: '02' })
  },
  async 'takes a dropped file, and leaves dropped text alone'() {
    const el = await put('<cbor-input></cbor-input>'), change = next_event(el, 'cbor-change')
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
  async 'keeps the bytes of a file when the format changes, and shows them in it'() {
    for (const tag of ['cbor-input', 'core-input']) {
      const el = await put(`<${tag}></${tag}>`), area = $(el, 'textarea'), large = new Uint8Array(0x10001)
      await el.open_file(new Blob([hex_u8('8201f500')]))
      let changes = 0
      el.addEventListener('cbor-change', () => changes++)
      for (const [format, text] of [['base64', 'ggH1AA=='], ['hex', '82 01 f5 00'], ['base64', 'ggH1AA=='], ['auto', '82 01 f5 00']]) {
        type(el, format, '#format'); await el.updateComplete
        assert.equal(`${hex_of(el)} ${area.value} ${$(el, '#format').value}`, `8201f500 ${text} ${format}`, tag)
      }
      assert.equal(changes, 0)
      type(el, 'base64', '#format'); await el.updateComplete
      type(el, area.value.replace('gg', 'gw')) // an edit of what is shown
      assert.equal(hex_of(el) + changes, '8301f5001')

      await el.open_file(new Blob([large]))
      for (const format of ['base64', 'hex']) {
        type(el, format, '#format'); await el.updateComplete
        assert.equal(`${el.cbor?.length} ${area.value} ${/too many/.test(area.placeholder)}`, `${large.length}  true`, tag)
      }
    }
  },
  async 'shows an error for a file it can not read'() {
    const el = await put('<cbor-input></cbor-input>')
    await el.open_file({ arrayBuffer: async () => { throw new Error('a folder') } })
    assert.ok(/a folder/.test(el.error))
  },
  async 'takes a select with samples, without copying it'() {
    for (const tag of ['cbor-input', 'cbor-scan']) {
      const seen = [], on_change = ({ detail: { cbor, by } }) => seen.push(`${cbor?.toHex()} ${by?.localName}`), at = location.href
      stage.addEventListener('cbor-change', on_change)
      try {
        const el = await put(`<${tag}>${samples('01', ' b64:_-8 ', 'data:,%05', '8', 'link:p', '?x', '#', '06')}</${tag}>`), select = el.firstElementChild, error = () => el.error.split(':')[0]
        await settle()
        assert.equal(`${hex_of(el)} ${seen.splice(0)}`, ' ') // the empty option
        const choose = async value => { type_select(select, value); await loaded(el); return `${hex_of(el)}${error()}|${select.value}` }
        assert.equal(await choose('01'), '01|01')
        assert.equal(await choose(' b64:_-8 '), 'ffef| b64:_-8 ')
        assert.equal(await choose('data:,%05'), '05|data:,%05')
        assert.equal(seen.splice(0).join(), `01 ${tag},ffef ${tag},05 ${tag}`)
        history.replaceState(null, '', '?x=07#08')
        for (const bad of ['8', 'link:p', '?x']) assert.equal(await choose(bad), `Not hex|${bad}`)
        assert.equal(await choose('#'), '|#')
        await choose('06')
        type(el._input ?? el, '02')
        assert.equal(select.value + hex_of(el), '02')
        await choose('06'); el.cbor = '03'
        assert.equal(select.value + hex_of(el), '03')
        await choose('06'); el.dataset.cbor = '04'; await settle()
        assert.equal(select.value + hex_of(el), '04')
      } finally { stage.removeEventListener('cbor-change', on_change); history.replaceState(null, '', at) }
    }
  },
  async 'loads the option that is selected at the start, if there is nothing else'() {
    const box = await put('<div></div>'), by = []
    box.addEventListener('cbor-change', ({ detail }) => by.push(detail.by))
    box.innerHTML = `<cbor-input>${samples('05').replace('"05"', '"05" selected')}</cbor-input>`; await settle()
    assert.ok(1 === by.length && null === by[0]) // nobody did it
    for (const tag of ['cbor-input', 'cbor-scan']) {
      for (const [attr, expected] of [['', '05|05'], ['data-cbor', '05|05'], ['data-cbor="01"', '01|'], ['data-cbor="8"', '|'], ['data-cbor="data:,%02"', '02|']]) {
        const el = await put(`<${tag} ${attr}>${samples('05').replace('"05"', '"05" selected')}</${tag}>`)
        await settle(); await loaded(el)
        assert.equal(`${hex_of(el)}|${el.firstElementChild.value}`, expected, `${tag} ${attr}`)
      }
      const el = await put(`<${tag} data-cbor></${tag}>`)
      el.innerHTML = '<select slot="samples"><option>06</option></select>'; await settle() // later
      assert.equal(hex_of(el), '06')
      el.cbor = null; await settle() // not again
      assert.equal(hex_of(el), '')
      el.innerHTML = '<select slot="samples"><option value="">none</option></select>'; await settle()
      el.firstElementChild.insertAdjacentHTML('beforeend', '<option value="07" selected>seven</option>'); await settle() // as while the page loads
      assert.equal(hex_of(el) + el.firstElementChild.value, '0707')
      el.cbor = '08'; el.firstElementChild.insertAdjacentHTML('beforeend', '<option value="09" selected>nine</option>'); await settle()
      assert.equal(hex_of(el) + el.firstElementChild.value, '08')
      el.cbor = null; el.innerHTML = '<select slot="samples"><option>06</option></select>'; await settle(); el.cbor = null
      assert.equal(hex_of(el) + el.firstElementChild.selectedIndex, '-1')
    }
  },
  async 'does not show many bytes as text'() {
    const el = await put('<cbor-input></cbor-input>', { cbor: new Uint8Array(1e6) })
    assert.equal($(el, 'textarea').value, '')
    assert.ok(/1000000 bytes/.test($(el, 'textarea').placeholder))
  },
}

/** The table itself, or the one in a `<cbor-scan>`. */
const table = el => $(el, '[part=table]') ?? el
const rows = el => $$(table(el), 'tbody tr').map(tr => [...tr.cells].map(td => td.textContent).join(' ').trim())
const status = el => $(el, '#status').textContent
const ENDS = 'Show where arrays, maps, tags and strings in chunks end'
const selected = el => $(table(el), 'tr[aria-selected=true]')
const row_key = async (el, name) => { key(selected(el), name); await el.updateComplete; return [...$$(table(el), 'tr')].indexOf(selected(el)) - 1 }
export const cbor_table = {
  async 'selects by click, and fires cbor-select'() {
    const el = await put('<cbor-table data-cbor="9f01a10203ff"></cbor-table>'), seen = []
    assert.equal(el.selection, null)
    el.addEventListener('cbor-select', ({ detail: { entry: { i0, i1, i_end, end, text } } }) => seen.push([i0, i1, i_end, end, text].join()))
    $$(el, 'tbody tr')[2].click(); await el.updateComplete
    $$(el, 'tbody tr').at(-1).click(); await el.updateComplete
    assert.equal(seen.join(' '), '2,3,5,,map(1) 0,6,,true,end of item 1: array, 2 items')
    assert.ok(/end of item 1: array/.test(selected(el).textContent))
  },
  async 'Tab goes to one row: the selected one, or the first'() {
    const el = await put('<cbor-table data-cbor="8201f5"></cbor-table>'), stops = async () => { await el.updateComplete; return $$(el, 'tbody tr').flatMap((tr, i) => '-1' === tr.getAttribute('tabindex') ? [] : i).join() }
    assert.equal(await stops(), '0')
    for (const i of [0, 2, 3, 1]) { // known fault: if another is the first to be selected, the first row stays one too
      $$(el, 'tbody tr')[i].click()
      assert.equal(await stops(), `${i}`)
      assert.equal(el.shadowRoot.activeElement, $$(el, 'tbody tr')[i])
    }
    el.selection = null
    assert.equal(await stops(), '0')
  },
  async 'selects the error where CBOR is cut off, which has no byte'() {
    stage.innerHTML = '<div data-cbor="8201"><cbor-table></cbor-table><cbor-hex></cbor-hex><cbor-diag></cbor-diag><cbor-details></cbor-details></div>'
    const el = find('cbor-table'), seen = []
    const is_last = () => assert.ok(/truncated/.test(selected(el)?.textContent), selected(el)?.textContent)
    for (const name of ['cbor-select', 'cbor-hover']) stage.firstElementChild.addEventListener(name, ({ detail: { entry: z } }) => seen.push(`${name} ${z?.kind} ${z?.i0} ${z?.i1}`))
    await settle()
    const tr = $$(el, 'tbody tr').at(-1)
    tr.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    tr.click(); await settle(); is_last()
    assert.equal(seen.join(), 'cbor-hover error 2 2,cbor-select error 2 2')
    assert.ok(/truncated/.test($(find('cbor-details'), 'dl').textContent))
    assert.equal($$(find('cbor-hex'), '.selected').length, 0)

    key(tr, 'ArrowUp'); await settle()
    assert.equal(el.selection.text, '1')
    key(selected(el), 'ArrowDown'); await settle(); is_last()
    key(find('cbor-hex')._panel, 'ArrowLeft'); await settle()
    assert.equal(el.selection.text, '1')
    el.selection = { i0: 2 }
    assert.equal(el.selection.kind, 'error')
    el.cbor = '8101'; el.selection = { i0: 2 } // the end of what is complete is no error
    assert.equal(el.selection, null)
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
    const el = await put('<cbor-table data-cbor="8161610102"></cbor-table>'), names = ['offset', 'length', 'bytes', 'role', 'value']
    const shown = tr => [...tr.cells].filter(z => z.offsetWidth).map(z => z.className.split(' ')[0]).join()
    const all = () => [...new Set($$(el, 'tr').map(shown))].join('|')
    assert.equal(all(), names.join())
    for (const name of names) {
      el.setAttribute(`hide-${name}`, '')
      assert.equal(all(), names.filter(z => z !== name).join())
      el.removeAttribute(`hide-${name}`)
    }
  },
  async 'hide and only name columns, also in the core one'() {
    const names = ['offset', 'length', 'bytes', 'role', 'value']
    for (const tag of ['cbor-table', 'core-table']) for (const [attrs, expected] of [
      ['hide="length offset role"', 'bytes,value'], ['only="value bytes offset"', 'offset,bytes,value'], ...names.flatMap(name => [[`only="${name}"`, name], [`hide=" ${name} "`, names.filter(z => z !== name).join()]]),
      ['hide="length" hide-role', 'offset,bytes,value'], ['hide="bytes" only="bytes value"', 'value'], ['only="bytes role" hide-role', 'bytes'],
      ['only="length length nowhere"', 'length'], ['hide="nowhere lengths"', names.join()], ['hide', names.join()],
      ...['only', 'only=" "', 'only="nowhere"'].map(only => [only, names.join()]), ['only="" hide="value"', 'offset,length,bytes,role'], [`hide="${names.join(' ')}"`, '']]) {
      const el = await put(`<${tag} data-cbor="8161610102" ${attrs}></${tag}>`)
      assert.equal([...new Set($$(el, 'tr').map(tr => [...tr.cells].filter(z => z.offsetWidth).map(z => z.className.split(' ')[0]).join()))].join('|'), expected, attrs)
      // without values, it is only as wide as what is in it
      if (expected) assert.equal($(el, 'table').offsetWidth > stage.offsetWidth/2, expected.includes('value'), attrs)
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
    await set(hex, { cbor: '9fbf01f5ffff' }); await set(el, { cbor: '9fbf01f5ffff' }) // breaks too
    assert.equal($$(el, 'td .first').map(look).join(), $$(hex, 'b.first').map(look).join())
  },
  async 'an end is where the container ends, with only its break, so no offset goes back'() {
    for (const tag of ['cbor-table', 'core-table', 'cbor-edit']) for (const [hex, expected] of [
      ['8101', ['0000 1 81', '0001 1 01', '0002  ']], // counted, and the last row
      ['82c10102', ['0000 1 82', '0001 1 c1', '0002 1 01', '0003  ', '0003 1 02', '0004  ']], // a tag
      ['818180', ['0000 1 81', '0001 1 81', '0002 1 80', '0003  ', '0003  ', '0003  ']], // nested, and empty
      ['9f01ff', ['0000 1 9f', '0001 1 01', '0002 1 ff']],
      ['819fbfffff02', ['0000 1 81', '0001 1 9f', '0002 1 bf', '0003 1 ff', '0004 1 ff', '0005  ', '0005 1 02']],
      ['825f4101ff02', ['0000 1 82', '0001 1 5f', '0002 2 41 01', '0004 1 ff', '0005 1 02', '0006  ']], // a string in chunks
      ['7fff', ['0000 1 7f', '0001 1 ff']],
      ['8201', ['0000 1 82', '0001 1 01', '0002 0 ']]]) { // cut off: the error is no end
      const el = await put(`<${tag} data-cbor="${hex}"></${tag}>`)
      assert.expect($$(el, 'tbody tr').map(tr => [...tr.cells].slice(0, 3).map(td => td.textContent).join(' ')), expected, `${tag} ${hex}`)
    }
    const el = await put('<cbor-table data-cbor="829f01ff02"></cbor-table>')
    $$(el, 'tbody tr')[3].click(); await el.updateComplete // still all of it
    assert.equal(`${el.selection.i0} ${el.selection.i1} ${el.selection.end}`, '1 4 true')
  },
  async 'hides where containers end'() {
    const el = await put('<cbor-table data-cbor="8101" hide-ends></cbor-table>')
    assert.equal($$(el, 'tbody tr').map(tr => getComputedStyle(tr).display).join(), 'table-row,table-row,none')
    assert.ok(!$(el, 'input').checked)
    $(el, 'label').click(); await el.updateComplete
    assert.ok(!el.hide_ends && $(el, 'input').checked)
    $$(el, 'tbody tr')[2].click(); await el.updateComplete
    $(el, 'input').click(); await el.updateComplete
    assert.ok(/array\(1\)/.test(selected(el).textContent))
  },
}

export const cbor_table_header = {
  async 'the box, ? and save are in the header, and stay there when it scrolls sideways'() {
    for (const attrs of ['', 'style="width: 220px"', 'only="bytes"', 'hide-save']) {
      const el = await put(`<cbor-table data-cbor="8201f5" ${attrs}></cbor-table>`), all = [...$(el, '.bar').children].filter(z => z.checkVisibility())
      assert.equal(all.map(z => `${z.textContent} ${z.title}`).join(), `Ends ${ENDS},? ${attrs.includes('save') ? '' : ', Save the bytes as a file'}`)
      assert.equal(el.shadowRoot.firstElementChild.nextElementSibling.id, 'box', 'nothing is above it')
      const scroll = $(el, '#scroll'), box = $(el, 'thead').getBoundingClientRect(), places = () => all.map(z => z.getBoundingClientRect().left).join(), before = places()
      for (const z of all) { const at = z.getBoundingClientRect(); assert.ok(at.top >= box.top && at.bottom <= box.bottom && at.right <= el.getBoundingClientRect().right, attrs) }
      scroll.scrollLeft = 1000
      assert.equal(scroll.scrollLeft > 0, attrs.includes('220'), attrs)
      assert.equal(places(), before)
    }
    assert.ok(!$(await put('<cbor-table></cbor-table>'), '.bar').checkVisibility())
  },
  async '? shows its keys, and what Ends means, and Escape or its end hides that'() {
    const el = await put('<cbor-table data-cbor="8201f5"></cbor-table>'), help = $(el, '#help'), is_open = () => help.matches(':popover-open')
    assert.equal($$(el, '#help dt').map(z => z.textContent).join(), '↑ ↓,←,→')
    assert.equal($(el, '#help p').textContent, ENDS)
    const escape = () => { const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true }); document.body.dispatchEvent(ev); return ev.defaultPrevented }
    for (const close of [escape, () => el.remove()]) {
      $(el, '.help').click()
      assert.ok(is_open() && null === el.selection)
      close()
      assert.ok(!is_open() && !escape(), `${close}`)
    }
  },
}
/** The right arrow. */
export const cbor_table_right = {
  async 'goes to the end of an array, map, tag or string in chunks, and left goes back'() {
    // [{_ "a": (_ h'01', h'02')}, 1([3]), 4]
    const el = await put('<cbor-table data-cbor="83bf61615f41014102ffffc1810304"></cbor-table>'), at = []
    const kinds = $$(el, 'tbody tr').map(tr => tr.querySelector('.value').textContent)
    for (const [i, name] of kinds.entries()) {
      $$(el, 'tbody tr')[i].click(); await el.updateComplete
      const to = await row_key(el, 'ArrowRight')
      if (to === i) continue
      at.push(`${name} > ${kinds[to]}`)
      assert.equal(el.shadowRoot.activeElement, selected(el))
      assert.equal(await row_key(el, 'ArrowRight'), to, 'nothing on an end')
      assert.equal(await row_key(el, 'ArrowLeft'), i)
    }
    assert.expect(at, ['array(3) > end of item 1: array, 3 items', 'map(_) > end of map, 1 pair', 'bytes(_) > end of bytes, 2 chunks: h\'0102\'',
      'tag(1) epoch time > end of tag', 'array(1) > end of array, 1 item'])
  },
  async 'goes to what is after all of it while ends are hidden, or stays'() {
    const el = await put('<cbor-table hide-ends data-cbor="8281820102c1810304"></cbor-table>') // [[[1, 2]], 1([3])], 4
    const go = async i0 => { el.selection = { i0 }; await el.updateComplete; await row_key(el, 'ArrowRight'); return el.selection.i0 }
    const to = []
    for (const i0 of [0, 1, 2, 3, 5, 6, 7, 8]) to.push(await go(i0))
    assert.equal(to.join(), '8,5,5,3,8,8,7,8')
    el.cbor = '8181c101'
    for (const i0 of [0, 1, 2]) assert.equal(await go(i0), i0)
  },
  async 'does nothing with another key held, without a selection, or where there is no end'() {
    const el = await put('<cbor-table data-cbor="828101"></cbor-table>'), tr = $$(el, 'tbody tr')[0]
    key(tr, 'ArrowRight'); await el.updateComplete
    assert.equal(el.selection, null)
    assert.equal(await (async () => { tr.click(); await el.updateComplete; return row_key(el, 'ArrowRight') })(), 0, 'cut off')
    $$(el, 'tbody tr')[1].click(); await el.updateComplete
    for (const name of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])
      assert.ok(selected(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, [name]: true })), 'left to the page')
    await el.updateComplete
    assert.equal(el.selection.i0, 1)
  },
  async 'shows more, up to 20000 rows, and reads no more than it needs'() {
    // an array of n numbers, in an array with one more after it
    const nested = n => { const u8 = new Uint8Array(n + 5).fill(1); u8.set([0x82, 0x99, n >> 8, n]); return u8 }
    for (const [n, attrs, to, shown] of [[2000, '', 2002, 2003], [2000, 'hide-ends', 2003, 2004], [19997, '', 19999, 20000], [19998, '', 1, 2000], [19997, 'hide-ends', 1, 2000]]) {
      const el = await put(`<cbor-table ${attrs}></cbor-table>`, { cbor: nested(n) })
      el.selection = { i0: 1 }; await el.updateComplete
      assert.equal($$(el, 'tbody tr').length, 2000)
      assert.equal(`${await row_key(el, 'ArrowRight')} ${$$(el, 'tbody tr').length}`, `${to} ${shown}`, `${n} ${attrs}`)
    }
    const el = await put('<cbor-table></cbor-table>', { cbor: dense(20000) })
    el.selection = { i0: 5 }; await el.updateComplete; await row_key(el, 'ArrowRight')
    assert.ok(el.selection.end && el._rows.rows.length <= 2000, `${el._rows.rows.length}`)
    el.selection = { i0: 0 }; await el.updateComplete
    assert.equal(await row_key(el, 'ArrowRight'), 0)
    assert.ok(el._rows.rows.length <= 22000, `${el._rows.rows.length}`)
  },
}

/** As when someone presses a button of the mouse there: the pointer comes to it first. */
const pointer_down = el => { for (const type of ['pointerover', 'pointerdown']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true })) }
/** `<cbor-edit>` in a group with `<cbor-hex>`, and what it fires. */
async function editor(hex, attrs = '') {
  await put(`<div data-cbor="${hex}"><cbor-hex></cbor-hex><cbor-edit ${attrs}></cbor-edit></div>`)
  await settle()
  const el = find('cbor-edit'), seen = []
  for (const name of ['cbor-change', 'cbor-select']) stage.firstElementChild.addEventListener(name, ({ detail: { by, cbor, entry } }) => seen.push(`${name.slice(5)} ${cbor?.toHex() ?? entry?.text ?? ''} ${by?.localName}`))
  const field = () => $(el, '.field')
  return { el, seen, field, status: () => $(el, '[role=status]').textContent, note: () => $(el, 'tr .note')?.textContent, far: () => $(el, '#far').textContent,
    /** The focus goes to `to`. A browser whose window has no focus says nothing of that. */
    async leave(to) {
      const z = field()
      to.focus()
      if (!document.hasFocus()) z.dispatchEvent(new FocusEvent('blur', { relatedTarget: to }))
      await settle()
    },
    /** The index of the selected row. */
    at: () => $$(el, 'tbody tr').indexOf(selected(el)),
    has_focus: () => !!selected(el) && el.shadowRoot.activeElement === selected(el),
    async select(n) { $$(el, 'tbody tr')[n].click(); await settle(); seen.length = 0 },
    async key(name, more) { (el.shadowRoot.activeElement ?? selected(el)).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true, ...more })); await settle() },
    async type(text) { field().value = text; field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await settle() },
    async press(name) { [...$$(el, 'button')].find(z => name === z.ariaLabel).click(); await settle() } }
}
export const cbor_edit = {
  async 'Enter, F2 and a double click open a field with the value, and Enter changes it for all'() {
    const { el, seen, field, at, select, key, type, has_focus, status } = await editor('82187b616105'.slice(0, 10))
    await select(1)
    for (const open of [() => key('Enter'), () => key('F2'), async () => { selected(el).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle() }]) {
      await open()
      assert.equal(`${field().value} ${el.shadowRoot.activeElement === field()} ${field().selectionEnd}`, '123 true 3')
      await key('Escape')
      assert.ok(!field() && has_focus())
    }
    await key('Enter'); await type('"b"')
    assert.equal(hex_of(el) + hex_of(find('cbor-hex')), '8261626161'.repeat(2))
    assert.equal(seen.join(), 'change 8261626161 cbor-edit', 'and no cbor-select')
    assert.ok(!field() && has_focus() && 1 === at())
    assert.equal(find('cbor-hex').selection.text, '"b"')
    assert.equal(status(), 'Changed $[0]')
  },
  async 'the right arrow goes to the end, but not in a field, and then adds after all of it'() {
    const { el, field, at, select, key, type } = await editor('82810102')
    await select(1); await key('Enter')
    assert.ok(field().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })), 'left to the field')
    await settle(); await key('Escape'); await key('ArrowRight')
    assert.equal(at(), 3)
    await key('Insert'); await type('7')
    assert.equal(hex_of(el), '8381010702')
  },
  async 'its save button is off while there is nothing, and stays where it is'() {
    const { el, seen, key, select } = await editor('01'), place = () => $$(el, '.bar button').map(z => z.getBoundingClientRect().left).join(), before = place()
    await select(0); await key('Delete')
    assert.equal(`${$(el, '.save').ariaDisabled} ${place()}`, `true ${before}`)
    const { createObjectURL } = URL
    try { URL.createObjectURL = () => { seen.push('saved'); return '#' }; $(el, '.save').click(); await tick(20) }
    finally { URL.createObjectURL = createObjectURL }
    assert.ok(!seen.includes('saved'))
    el.undo(); await settle()
    assert.equal(`${$(el, '.save').ariaDisabled} ${place()}`, `null ${before}`)
  },
  async 'text that is not changed leaves the bytes, and fires nothing'() {
    const { el, seen, field, select, key, type, has_focus } = await editor('831805fb40000000000000006100')
    for (const [n, text] of [[1, '5'], [2, '2.0'], [3, '"\\u0000"'], [0, 'hex: 83 18 05 fb 40 00 00 00 00 00 00 00 61 00']]) {
      await select(n); await key('Enter')
      assert.equal(field().value, text)
      await type(text)
      assert.ok(!field() && has_focus())
    }
    assert.equal(`${hex_of(el)} ${seen}`, '831805fb40000000000000006100 ')
  },
  async 'bad text says why, and Escape gives it up'() {
    const { el, seen, field, select, key, type } = await editor('8101')
    await select(1); await key('Enter'); await type('abc')
    const why = $(el, '#why')
    assert.equal(`${field().ariaInvalid} ${field().getAttribute('aria-describedby')} ${why.role}`, 'true why alert')
    assert.ok(/^Not a value/.test(why.textContent) && el.shadowRoot.activeElement === field())
    assert.equal(field().ariaLabel, 'Value of $[0]')
    await key('Escape')
    assert.equal(`${field()} ${hex_of(el)} ${seen}`, 'null 8101 ')
  },
  async 'leaving the field makes the change, and keeps what was clicked'() {
    const { el, seen, field, at, select, key, has_focus, leave } = await editor('8301820203' + '04')
    await select(1); await key('Enter')
    field().value = '"abc"'
    const tr = $$(el, 'tbody tr')[6]
    pointer_down(tr); await leave(tr) // the click itself is lost
    assert.equal(hex_of(el), '8363616263820203' + '04')
    assert.ok(6 === at() && has_focus(), `${at()}`)
    assert.equal(seen.join(), 'change 836361626382020304 cbor-edit,select 4 cbor-edit')
    await select(6); await key('Enter'); field().value = 'zz'
    await leave($(el, '.bar button'))
    assert.ok(/^Not a value/.test($(el, '#why').textContent) && 'zz' === field().value)
    await select(1)
    assert.ok(field() && $(el, '.tools').checkVisibility(), 'it waits, as another row is selected')
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true })
    selected(el).dispatchEvent(esc)
    assert.ok(field() && !esc.defaultPrevented, 'not its key there')
    for (const name of ['Enter', 'F2']) {
      await select(6)
      assert.ok(has_focus())
      await key(name)
      assert.ok('zz' === field().value && el.shadowRoot.activeElement === field(), `back into it by ${name}`)
    }
    await select(6); await key('Escape')
    assert.ok(!field() && has_focus() && 6 === at(), 'and given up from its row')
    await select(6); await key('Enter'); field().value = 'zz'; await leave($(el, '.bar button')); await select(1)
    await key('Enter')
    assert.equal(field().value, '"abc"')
  },
  async 'a click in what is linked makes the change too, and selects what was clicked'() {
    for (const [tag, selector, n, path] of [['cbor-hex', 'b', 4, '$[2]'], ['cbor-hex', 'b', 1, '$[0]'], ['cbor-diag', 'pre > span[data-i="3"]', 0, '$[2]'], ['cbor-table', 'tbody tr', 3, '$[2]'], ['cbor-edit', 'tbody tr', 3, '$[2]'], ['cbor-edit', 'tbody tr', 4, '$']]) {
      const box = await put(`<div data-cbor="8301021803"><cbor-edit></cbor-edit><${tag}></${tag}></div>`), [el, other] = box.children
      for (const text of ['"abc"', 'zz', '2']) {
        el.cbor = '8301021803'; el.selection = { i0: 2 }; await settle()
        key(selected(el), 'Enter'); await settle()
        const z = $$(other, selector).at(n)
        $(el, '.field').value = text
        pointer_down(z); $(el, '.field').blur()
        if (!document.hasFocus()) $(el, '.field').dispatchEvent(new FocusEvent('blur'))
        await settle()
        if ('"abc"' !== text) z.click() // not lost, as all is still there
        await settle()
        assert.equal(`${hex_of(el)} ${el.selection.path} ${!!el.selection.end} ${!!$(el, '.field')} ${el.shadowRoot.activeElement}`, `8301${'"abc"' === text ? '63616263' : '02'}1803 ${path} ${4 === n && 'cbor-hex' !== tag} ${'zz' === text} null`, `${tag} ${n} ${text}`)
      }
    }
  },
  async 'a click elsewhere, or a key while the pointer is over an entry, selects nothing else'() {
    const { el, field, at, select, key, leave } = await editor('820102'), to = $(el, '.bar button')
    for (const act of [() => { pointer_down($$(find('cbor-hex'), 'b')[2]); return key('Tab') }, // the pointer went down there, and the field kept the focus
      () => { find('cbor-hex').hover = null; pointer_down(to) }]) {
      el.cbor = '820102'; await settle(); await select(1); await key('Enter')
      field().value = '77'
      await act(); await leave(to)
      assert.equal(`${hex_of(el)} ${at()}`, '82184d02 1')
    }
  },
  async 'only what was pressed while the field was open is a click that left it'() {
    const { el, field, at, select, key, leave } = await editor('820102'), to = $(el, '.bar button'), b = () => $$(find('cbor-hex'), 'b')[2]
    const open = async () => { el.cbor = '820102'; await settle(); await select(1); await key('Enter') }
    await open()
    field().value = '77'; pointer_down(b()); b().dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, composed: true })); await leave(to)
    assert.equal(`${hex_of(el)} ${at()}`, '82184d02 1', 'a finger that scrolled')
    el.cbor = '820102'; await settle(); await select(1); pointer_down(b()); await key('Enter')
    field().value = '77'; await leave(to)
    assert.equal(`${hex_of(el)} ${at()}`, '82184d02 1', 'before it was open')
    await open()
    find('cbor-hex').addEventListener('pointerdown', ev => ev.stopPropagation(), { once: true })
    field().value = '77'; pointer_down(b()); await leave(to)
    assert.equal(`${hex_of(el)} ${at()}`, '82184d02 2', 'also where the page keeps the event')
  },
  async 'keys in the field are not for the table'() {
    const { el, field, at, select, key } = await editor('820102')
    await select(1); await key('Enter')
    for (const name of ['ArrowDown', 'ArrowLeft', 'Delete', 'Backspace', 'Insert', 'F2']) await key(name)
    await key('z', { ctrlKey: true })
    const ev = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    field().dispatchEvent(ev)
    assert.ok(!ev.defaultPrevented)
    field().click(); await settle()
    assert.ok(el.shadowRoot.activeElement === field())
    assert.equal(`${at()} ${hex_of(el)}`, '1 820102')
  },
  async 'Insert adds and opens the field, and Delete and Backspace delete'() {
    const { el, field, at, select, key, type, has_focus, seen } = await editor('82a1616101f5')
    await select(1); await key('Insert')
    assert.equal(`${hex_of(el)} ${field().value} ${field().ariaLabel}`, '82a260f6616101f5 "" Key of $[0].key(0)')
    await type('"a"')
    assert.equal(`${hex_of(el)} ${$(el, '.note').textContent}`, '82a26161f6616101f5 same key as at 0005')
    await key('Delete')
    assert.equal(hex_of(el), '82a1616101f5')
    assert.ok(has_focus() && 2 === at())
    assert.equal(seen.length, 3)
    await select(5); await key('Insert'); await key('Escape')
    assert.equal(hex_of(el), '83a1616101f5f6')
    await key('Backspace')
    assert.equal(hex_of(el), '82a1616101f5')
  },
  async 'Ctrl+Enter and Cmd+Enter add too, and Shift adds after all of an array'() {
    for (const attrs of ['', 'hide-ends']) for (const [name, more] of [['Insert'], ['Enter', { ctrlKey: true }], ['Enter', { metaKey: true }], ['+']]) {
      for (const [shiftKey, n, hex] of [[false, 2, '828101' + '82f602'], [true, 2, '838101' + '8102' + 'f6'], [true, 1, '838101f6' + '8102'], [true, 0, '8281018102f6'], [false, 0, '83f681018102']]) {
        const { el, field, select, key } = await editor('8281018102', attrs)
        await select([0, 1, 4][n])
        if ('+' === name) { $(el, '.tools').children[1].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey })); await settle() }
        else await key(name, { ...more, shiftKey })
        assert.equal(`${hex_of(el)} ${field()?.value}`, `${hex} null`, `${attrs} ${name} ${shiftKey} ${n}`)
      }
    }
    const { el, field, select, key } = await editor('820102')
    await select(1)
    for (const [name, more] of [['Insert', { ctrlKey: true }], ['Insert', { altKey: true }], ['Enter', { shiftKey: true }], ['Enter', { ctrlKey: true, altKey: true }], ['Delete', { shiftKey: true }], ['F2', { ctrlKey: true }]]) await key(name, more)
    assert.equal(`${hex_of(el)} ${field()}`, '820102 null', 'no other keys')
    for (const more of [{ ctrlKey: true }, {}]) {
      el.cbor = '820102'; await settle(); await select(1)
      for (const repeat of [false, true, true, true]) await key('Enter', { ...more, repeat })
      assert.equal(`${hex_of(el)} ${field()?.value}`, more.ctrlKey ? '8301f602 null' : '820102 1', 'once while it is held')
    }
  },
  async 'undo and redo, by keys, buttons and methods, and what is selected with them'() {
    const { el, at, select, key, type, press, has_focus, seen } = await editor('820102'), off = () => $$(el, '.bar button').slice(0, 2).map(z => z.ariaDisabled).join()
    assert.equal(off(), 'true,true')
    el.undo(); el.redo()
    assert.equal(hex_of(el), '820102')
    await select(1); await key('Enter'); await type('7'); await key('ArrowDown'); await key('Delete')
    assert.equal(`${hex_of(el)} ${off()}`, '8107 ,true')
    await key('z', { ctrlKey: true })
    assert.equal(`${hex_of(el)} ${at()} ${has_focus()} ${off()}`, '820702 2 true ,')
    await key('Z', { metaKey: true })
    assert.equal(`${hex_of(el)} ${at()} ${has_focus()}`, '820102 1 true')
    await key('y', { ctrlKey: true }); await key('Z', { ctrlKey: true, shiftKey: true })
    assert.equal(hex_of(el), '8107')
    await press('Undo'); el.undo()
    assert.equal(hex_of(el), '820102')
    seen.length = 0
    el.redo()
    assert.equal(seen.join(), 'change 820702 cbor-edit')
    await settle(); await select(2); await key('Enter'); await type('8')
    assert.equal(off(), ',true', 'another change, so no redo')
  },
  async 'CBOR from elsewhere clears that, and a move in the page does not'() {
    const { el, select, key, type } = await editor('820102')
    await select(1); await key('Enter'); await type('7')
    stage.firstElementChild.append(el); await settle()
    el.undo()
    assert.equal(hex_of(el), '820102')
    el.redo(); find('cbor-hex').cbor = '8203' + '04'; el.undo()
    assert.equal(hex_of(el), '820304')
    await settle(); await select(1); await key('Enter'); await type('7')
    stage.firstElementChild.addEventListener('cbor-change', () => { el.cbor = '05' }, { once: true })
    await key('Delete'); el.undo()
    assert.equal(hex_of(el), '05', 'set by who hears of the change')
  },
  async 'two share the CBOR, and each has its own history'() {
    const box = await put('<div data-cbor="8101"><cbor-edit></cbor-edit><cbor-edit></cbor-edit></div>'), [a, b] = box.children
    await settle()
    for (const [el, text] of [[a, '2'], [b, '3']]) { el.selection = { i0: 1 }; await settle(); key(selected(el), 'Enter'); await settle(); $(el, '.field').value = text; key($(el, '.field'), 'Enter'); await settle() }
    a.undo()
    assert.equal(hex_of(a), '8103')
    b.undo()
    assert.equal(hex_of(a), '8102')
  },
  async 'a row stands for an empty document, and adds the first item'() {
    for (const attrs of ['', 'hide-ends', 'only="value"', 'hide-value']) {
      const { el, field, key, type, press, has_focus, seen } = await editor('', attrs)
      const row = () => $(el, '#empty'), is_focused = () => !!row() && el.shadowRoot.activeElement === row()
      assert.ok(row().checkVisibility() && /empty document/.test(row().textContent) && $(el, '.bar').checkVisibility() && 'true' === $(el, '.save').ariaDisabled && $(el, 'thead').checkVisibility() && !$(el, '[part=none]').checkVisibility())
      row().focus()
      for (const name of ['Enter', 'F2', 'Delete', 'Backspace', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) await key(name)
      row().click(); row().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle()
      assert.ok(is_focused() && !field() && !el.selection && !seen.length)
      await key('Insert')
      assert.equal(`${hex_of(el)} ${field().value} ${row()}`, 'f6 null null')
      await type('{}'); await key('Delete')
      assert.ok(undefined === el.cbor && is_focused())
      await key('z', { ctrlKey: true })
      assert.ok('a0' === hex_of(el) && has_focus() && !row())
      el.undo(); el.undo(); await settle(); await press('Add')
      assert.equal(`${hex_of(el)} ${field().value}`, 'f6 null')
    }
  },
  async 'what is loading or can\'t be read is no empty document'() {
    const { el } = await editor('zz')
    assert.ok(!$(el, '#empty') && $(el, '.error').checkVisibility())
    el.cbor = 'data:,%01'; await el.updateComplete
    assert.ok(!$(el, '#empty') && 'Loading…' === $(el, '[part=none]').textContent)
    await loaded(el); await settle()
    assert.ok(!$(el, '#empty') && '01' === hex_of(el))
    el.cbor = null; await settle()
    assert.ok($(el, '#empty'))
    el.tags = null; await settle()
    assert.equal($$(el, '#empty').length, 1)
    assert.ok(!$(await put('<cbor-table></cbor-table>'), 'thead').checkVisibility(), 'only here')
  },
  async 'nor is a link: that finds nothing'() {
    const el = await put('<cbor-edit data-cbor="link:#late"></cbor-edit>'), state = () => `${!!$(el, '#empty')} ${$(el, '[part=none]').checkVisibility()}`
    await settle()
    assert.equal(state(), 'false true')
    for (const spec of ['', 'link:#late', '', 'link:#late']) { // no bytes before or after
      el.dataset.cbor = spec; await settle()
      assert.equal(state(), spec ? 'false true' : 'true false', `"${spec}"`)
    }
    stage.insertAdjacentHTML('beforeend', '<i id="late" data-cbor=""></i>'); await settle()
    assert.equal(state(), 'true false', 'it is found, and empty')
    $(el, '#empty .tools button').click(); await settle()
    assert.equal(`${hex_of(el)} ${!!$(el, '.field')}`, 'f6 true')
    find('#late').remove(); await settle()
    assert.equal(state(), 'false true')
  },
  async 'undo, redo and help are in the header, with names, also where the value is hidden'() {
    for (const attrs of ['', 'hide="value"', 'style="width: 300px"']) {
      const { el } = await editor('82' + '0102', attrs), box = $(el, 'thead').getBoundingClientRect(), all = $$(el, '.bar button')
      assert.equal([...$(el, '.bar').children].map(z => `${z.textContent} ${z.ariaLabel ?? ''} ${z.title}`).join(),
        `Ends  ${ENDS},↶ Undo Undo: Ctrl+Z,↷ Redo Redo: Ctrl+Shift+Z,? Help ,  Save the bytes as a file`)
      for (const z of all) { const at = z.getBoundingClientRect(); assert.ok(at.top >= box.top && at.bottom <= box.bottom && at.right <= el.getBoundingClientRect().right) }
      assert.ok(!$(el, '#keys').checkVisibility() && /step; ←: .*; →: .*Insert: add below/.test($(el, '#keys').textContent))
      assert.equal($(el, 'table').getAttribute('aria-describedby'), 'keys')
    }
  },
  async 'tag(1) puts an array in a tag, and an empty field takes that away'() {
    const { el, field, select, key, type, at, has_focus } = await editor('82820102' + '03')
    await select(1); await key('Enter'); await type('tag(1)')
    assert.equal(hex_of(el), '82c182010203')
    await key('Enter')
    assert.equal(field().value, 'tag(1)')
    await type('')
    assert.ok('8282010203' === hex_of(el) && 1 === at() && has_focus())
    el.undo(); el.undo()
    assert.equal(hex_of(el), '8282010203')
    await settle(); await select(2); await key('Enter'); await type('')
    assert.ok(/^Not a value/.test($(el, '#why').textContent))
  },
  async 'a reason is beside the value, and goes with the selection, or is below where that is hidden'() {
    for (const attrs of ['', 'hide-value']) {
      const { el, select, key, note, far, status } = await editor('82c10102', attrs), why = 'A tag can\'t be without content: delete the tag'
      await select(2); await key('Delete')
      assert.equal([attrs ? far() : note(), attrs ? note() : far(), status()].join('|'), [why, '', why].join('|'))
      await key('F2')
      assert.equal(far(), '', 'nor with a field')
      await key('Escape'); await key('Delete'); await key('ArrowDown')
      assert.equal(note() + far(), '')
      assert.ok(!$(el, '[role=status]').checkVisibility({ visibilityProperty: true }) || $(el, '[role=status]').offsetWidth <= 1)
    }
    const { el, key, note } = await editor('1c')
    $$(el, 'tbody tr')[0].focus(); await key('Delete')
    assert.ok(/^Only raw:/.test(note()), 'also where the row was not selected yet')
  },
  async 'the selected row has buttons, which are off where nothing can be done'() {
    const { el, field, select, press, seen } = await editor('82c10142'), off = () => [...$(el, '.tools').children].map(z => 'true' === z.ariaDisabled ? 1 : 0).join('')
    for (const [n, expected] of [[0, '011'], [1, '011'], [2, '011'], [3, '111'], [4, '011']]) { await select(n); assert.equal(off(), expected, `${n}`) }
    assert.equal($$(el, '.tools').length, 1)
    await press('Add')
    assert.ok(/after an error/.test($(el, '.note').textContent))
    await press('Edit')
    assert.equal(field().value, 'raw: 42')
    assert.equal(seen.length, 0)
    el.cbor = '8101'; await settle(); await select(1); await press('Add')
    assert.equal(`${hex_of(el)} ${field().value}`, '8201f6 null')
    await select(1); await press('Delete')
    assert.equal(hex_of(el), '81f6')
  },
  async 'raw: repairs what is cut off, and breaks what is not'() {
    const { el, field, key, type, select } = await editor('8201')
    await select(2); await key('Enter')
    assert.equal(field().value, 'raw: ')
    await type('raw: 02')
    assert.equal(hex_of(el), '820102')
    await select(0); await key('Enter'); await type('raw: 83')
    assert.ok(/truncated/.test($$(el, 'tbody tr').at(-1).textContent))
    el.cbor = '01'; await settle(); await select(0); await key('Enter'); await type('raw:')
    assert.equal(el.cbor, undefined)
  },
  async 'works with any column hidden, and where ends are'() {
    const { el, field, key, select, type } = await editor('81820102', 'only="offset" hide-ends')
    await select(1); await key('Insert')
    assert.ok(field().checkVisibility() && field().offsetWidth > 50)
    await type('5')
    assert.equal(hex_of(el), '8183050102')
  },
  async 'reads on to find the end, and keeps the rows that are shown'() {
    const { el, key, select, field, far, has_focus, type } = await editor('')
    el.cbor = dense(5000); await settle()
    $$(el, 'button').at(-1).click(); await settle()
    assert.equal($$(el, 'tbody tr').length, 4000)
    await select(3499); await key('Enter')
    await type('[]')
    assert.ok(4000 === $$(el, 'tbody tr').length && has_focus())
    await key('Delete')
    assert.equal(el.cbor.subarray(0, 5).toHex(), '9a00001387')
    await select(0); await key('Insert')
    assert.ok('null' === field().value && 0xf6 === el.cbor[5], 'at the beginning')
    const u8 = new Uint8Array(20006)
    u8.set([0xc1, ...dense(20000).subarray(0, 5)])
    el.cbor = u8; await settle(); await select(0); await key('Insert')
    assert.ok(!field() && /further down/.test(far()))
    assert.equal(el.cbor.at(-1), 0xf6)
    await select(2)
    assert.equal(far(), '')
  },
  async 'its buttons are seen also where the table is wider than the page'() {
    const { el, select } = await editor('81781e' + '61'.repeat(30))
    el.style.width = '320px'; await select(1)
    const at = $(el, '.tools').getBoundingClientRect(), box = el.getBoundingClientRect(), tr = selected(el).getBoundingClientRect()
    assert.ok(at.right <= box.right && at.left > box.left && at.top >= tr.top - 2 && at.bottom <= tr.bottom + 2, `${at.left} ${at.right} ${at.top} ${tr.top} ${at.bottom} ${tr.bottom}`)
  },
}
export const cbor_edit_late = {
  async 'undo and redo do nothing to CBOR that came just before, or of another group'() {
    const ready = async () => { const z = await editor('820102'); await z.select(1); await z.key('Enter'); await z.type('7'); return z }
    for (const act of ['undo', 'redo']) for (const come of [
      (el, hex) => stage.firstElementChild.setAttribute('data-cbor', hex),
      (el, hex) => { find('cbor-hex').cbor = hex },
      (el, hex) => { el.remove(); find('cbor-hex').cbor = hex },
      (el, hex) => { const box = document.createElement('div'); box.dataset.cbor = hex; el.remove(); box.append(el) },
    ]) {
      const { el, seen } = await ready()
      if ('redo' === act) { el.undo(); await settle() }
      seen.length = 0
      come(el, '8568656c6c6f01020304')
      el[act](); await settle()
      assert.equal(hex_of(el), el.parentElement ? '8568656c6c6f01020304' : '', `${act} ${come}`) // alone, it has nothing
      assert.ok(!seen.join().includes('cbor-edit'))
      el[act](); stage.append(el.parentElement ?? el); await settle(); el[act]()
      assert.ok(!hex_of(el).startsWith('8501'))
    }
  },
  async 'a field is not for CBOR that came just before'() {
    for (const come of [el => { el.cbor = '846568656c6c6f0a0b0c' }, el => { el.cbor = '846568656c6c6f0a0b0c'; el.selection = { i0: 8 } },
      () => { stage.firstElementChild.dataset.cbor = '846568656c6c6f0a0b0c' }]) for (const by of ['leaving', 'Enter', 'Escape']) {
      const { el, field, select, key } = await editor('820102'), errors = [], on_error = ev => errors.push(ev.message)
      addEventListener('error', on_error)
      await select(2); await key('Enter')
      const input = field()
      input.value = '77'
      come(el)
      if ('leaving' === by) { const to = $(el, '.bar button'); to.focus(); input.dispatchEvent(new FocusEvent('blur', { relatedTarget: to })) }
      else input.dispatchEvent(new KeyboardEvent('keydown', { key: by, bubbles: true }))
      await settle()
      removeEventListener('error', on_error)
      assert.equal(`${hex_of(el)} ${field()} ${errors}`, '846568656c6c6f0a0b0c null ', by)
    }
  },
  async 'a field goes with its element, or what is around that, without a change'() {
    for (const remove of [el => el.remove(), el => el.parentElement.remove(), () => { stage.innerHTML = '' }]) {
      const { el, field, seen, select, key, type } = await editor('8201'), box = el.parentElement, hex = find('cbor-hex')
      await select(2); await key('Enter'); await type('raw: 02'); await select(1); await key('Enter')
      const input = field()
      input.value = '77'
      remove(el)
      if (!document.hasFocus()) input.dispatchEvent(new FocusEvent('blur'))
      await settle()
      assert.equal(`${hex_of(hex)} ${seen} ${field()}`, '820102  null')
      box.append(el); stage.append(box); await settle()
      assert.equal(`${hex_of(el)} ${field()} ${$$(el, 'tbody tr').length} ${$$(el, '.editing').length}`, '820102 null 4 0')
      el.undo()
      assert.equal(hex_of(el), '8201', 'the history is still there')
    }
    const { el, field, select, key } = await editor('820102')
    await select(1); await key('Enter')
    field().value = '77'
    stage.firstElementChild.prepend(el); await settle()
    assert.equal(`${hex_of(el)} ${field()}`, '820102 null', 'also when it only moves')
  },
  async 'Shift+Tab out of a field leaves the focus on a row'() {
    const { el, seen, field, at, select, key, leave, has_focus } = await editor('83010203')
    await select(2); await key('Enter')
    field().value = '77'
    await leave(selected(el))
    assert.equal(`${hex_of(el)} ${at()} ${has_focus()} ${seen}`, '8301184d03 2 true change 8301184d03 cbor-edit')
    await key('Enter'); field().value = 'zz'; await leave($(el, '.bar button')); await select(3); field().focus(); field().value = '5' // with another one selected
    await leave(selected(el))
    assert.equal(`${hex_of(el)} ${at()} ${has_focus()} ${seen}`, '83010503 3 true change 83010503 cbor-edit')
  },
  async 'the focus also stays if it was not there yet, as when a person moves it'() {
    const { el, field, at, select, key, has_focus } = await editor('83010203')
    await select(2); await key('Enter')
    const input = field(), leave = input.onblur
    input.value = '77'; input.onblur = null; input.blur()
    leave.call(input, new FocusEvent('blur', { relatedTarget: selected(el) })); await settle()
    assert.equal(`${hex_of(el)} ${at()} ${has_focus()}`, '8301184d03 2 true')
  },
  async 'keys work from a button that refused'() {
    const { el, at, select, key, type, has_focus, field } = await editor('82c10102')
    const refused = async () => { await select(2); const z = $(el, '.tools').children[2]; z.focus(); z.click(); await settle(); assert.ok(/without content/.test($(el, '.note').textContent)); return z }
    await select(4); await key('Enter'); await type('7')
    await refused(); await key('z', { ctrlKey: true })
    assert.equal(hex_of(el), '82c10102')
    await refused(); await key('ArrowUp')
    assert.ok(1 === at() && has_focus())
    await refused(); await key('Enter')
    assert.ok(!field(), 'Enter is for the button')
    await key('F2')
    assert.ok(field())
  },
  async 'the status is that of the CBOR that is there'() {
    const { el, field, select, key, status } = await editor('820102')
    stage.firstElementChild.addEventListener('cbor-change', () => { el.cbor = '8105' }, { once: true })
    await select(1); await key('Insert')
    assert.equal(`${hex_of(el)} ${status()} ${field()}`, '8105  null')
  },
  async 'keys act on the first row, which has the focus while none is selected'() {
    for (const [name, hex, value] of [['Enter', '820102', 'hex: 82 01 02'], ['Insert', '83f60102', 'null']]) {
      const { el, field, key, at } = await editor('820102')
      $$(el, 'tbody tr')[0].focus(); await key(name)
      assert.equal(`${hex_of(el)} ${field()?.value}`, `${hex} ${value}`)
    }
  },
  async 'other tags wait for the field to close'() {
    const { el, field, select, key, has_focus } = await editor('82c10102')
    await select(2); await key('Enter')
    field().value = '77'
    el.tags = { 1: 'mine' }; await settle()
    assert.ok('77' === field()?.value && el.shadowRoot.activeElement === field())
    await key('Escape')
    assert.ok(/tag\(1\) mine/.test($$(el, 'tbody tr')[1].textContent) && has_focus())
  },
  async 'a click on another row selects that, also where other tags waited'() {
    const { el, field, at, select, key, leave, has_focus } = await editor('82c10102')
    await select(2); await key('Enter')
    el.tags = { 1: 'mine' }; await settle()
    const tr = $$(el, 'tbody tr')[4]
    pointer_down(tr); await leave(tr)
    assert.ok(!field() && 4 === at() && has_focus() && /mine/.test($$(el, 'tbody tr')[1].textContent))
  },
  async 'the focus stays when other CBOR comes'() {
    for (const [cbor, selector] of [['8105', 'tbody tr'], [null, '#empty']]) for (const with_field of [false, true]) {
      const { el, select, key } = await editor('820102')
      await select(1)
      if (with_field) await key('Enter')
      el.cbor = cbor; await settle()
      assert.ok(el.shadowRoot.activeElement === $(el, selector), `${cbor} ${with_field}`)
    }
    const { el, select } = await editor('820102')
    await select(1); el.selection = null; await settle()
    assert.ok(el.shadowRoot.activeElement === $$(el, 'tbody tr')[1], 'and where it is, if only the selection goes')
    el.shadowRoot.activeElement.blur(); el.cbor = '05'; await settle()
    assert.equal(el.shadowRoot.activeElement, null)
  },
  async 'Enter that ends the input of a character, as for Japanese, is not for the field'() {
    const { el, field, select, key } = await editor('8101')
    await select(1); await key('Enter')
    field().value = '"か"'
    await key('Enter', { isComposing: true })
    assert.ok(field() && '8101' === hex_of(el))
    await key('Enter')
    assert.equal(hex_of(el), '8163e3818b')
  },
  async 'a field stays when only the window loses the focus'() {
    const { el, field, select, key } = await editor('8101')
    await select(1); await key('Enter')
    field().value = '77'
    field().dispatchEvent(new FocusEvent('blur')); await settle() // it still has it, in its document
    assert.ok('77' === field()?.value && '8101' === hex_of(el))
  },
  async 'Ctrl+Z in the field undoes only what was typed'() {
    const { el, field, select, key, type } = await editor('820102')
    await select(1); await key('Enter'); await type('7'); await select(2); await key('Enter')
    field().value = '99'
    for (const more of [{ ctrlKey: true }, { metaKey: true }]) {
      const ev = new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true, composed: true, ...more })
      field().dispatchEvent(ev); await settle()
      assert.ok(!ev.defaultPrevented && field() && '820702' === hex_of(el))
    }
  },
  async 'a field opens on the row that was just selected, once that is shown'() {
    const { el, field, select } = await editor('820102')
    await select(1)
    const tr = $$(el, 'tbody tr')[2]
    tr.click(); tr.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle()
    assert.ok('2' === field()?.value && el.shadowRoot.activeElement === field())
  },
  async 'give selects a place at once, also far away, and for the same CBOR'() {
    const box = await put('<div data-cbor=""><cbor-hex></cbor-hex><cbor-edit></cbor-edit></div>'), [hex, el] = box.children, seen = []
    for (const name of ['cbor-select', 'cbor-change']) box.addEventListener(name, () => seen.push(name))
    await settle()
    const u8 = dense(3000)
    let first
    box.addEventListener('cbor-change', () => { first = el.selection?.i0 }, { once: true })
    hex._link.give({ u8 }, { i0: 5006 })
    assert.equal(`${first} ${el.selection?.i0}`, '5006 5006')
    hex._link.give({ u8 }, { i0: 6 })
    assert.equal(`${el.selection?.i0} ${seen}`, '6 cbor-change')
  },
  async 'to select a key reads no more'() {
    const n = 30000, u8 = new Uint8Array(5 + 6*n), { el, select } = await editor('')
    u8.set([0xba, n >>> 24, n >> 16, n >> 8, n])
    for (let i = 0; i < n; i++) u8.set([0x1a, i >>> 24, i >> 16, i >> 8, i, 0], 5 + 6*i)
    el.cbor = u8; await settle()
    await select(1)
    assert.ok(el._rows.rows.length < 20000, `${el._rows.rows.length}`)
  },
}
/** The help of `<cbor-edit>`. What needs a pointer that moves is imitated. */
export const cbor_edit_help = {
  async 'a click keeps it open, until Escape or a pointer elsewhere'() {
    const { el, key } = await editor('820102'), button = $(el, '.bar .help'), help = $(el, '#help'), is_open = () => help.matches(':popover-open')
    assert.ok(!is_open())
    for (const close of [
      async () => { const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true }); document.body.dispatchEvent(ev); assert.ok(ev.defaultPrevented) },
      async () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })),
      async () => $$(el, 'tbody tr')[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })),
      async () => el.remove(),
    ]) {
      button.click(); button.click()
      button.dispatchEvent(new PointerEvent('pointerleave')); help.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }))
      await tick(350)
      assert.ok(is_open())
      await close()
      assert.ok(!is_open(), `${close}`)
    }
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true })
    document.body.dispatchEvent(ev)
    assert.ok(!ev.defaultPrevented, 'not its key any more')
  },
  async 'it shows while pointed at, also on itself'() {
    const { el } = await editor('820102'), button = $(el, '.bar .help'), help = $(el, '#help'), is_open = () => help.matches(':popover-open')
    const point = (z, type, more) => z.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', ...more }))
    point(button, 'pointermove', { pointerType: 'touch' }); point(button, 'pointerenter'); await tick(250)
    assert.ok(!is_open())
    point(button, 'pointermove'); await tick(250)
    assert.ok(is_open())
    point(button, 'pointerleave'); point(help, 'pointerenter'); await tick(400)
    assert.ok(is_open())
    point(help, 'pointerleave'); await tick(400)
    assert.ok(!is_open())
    point(button, 'pointermove'); point(button, 'pointerleave'); await tick(400)
    assert.ok(!is_open(), 'not when only passed')
  },
  async 'from a field, which stays as it is, and keeps the focus'() {
    const { el, field, select, key, seen } = await editor('820102'), help = $(el, '#help'), is_open = () => help.matches(':popover-open')
    await select(1); await key('Enter')
    const input = field(), button = $(el, '.entry .help')
    input.value = '77'
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button.dispatchEvent(down); button.click(); await settle()
    assert.ok(down.defaultPrevented && is_open() && el.shadowRoot.activeElement === input)
    button.focus(); input.dispatchEvent(new FocusEvent('blur', { relatedTarget: button })); await settle()
    for (const name of ['Delete', 'Insert', 'ArrowDown']) await key(name)
    assert.ok(field() === input && '77' === input.value && '820102' === hex_of(el), 'keys there are not for the table')
    await key('Escape')
    assert.ok(!is_open() && field() === input && el.shadowRoot.activeElement === input)
    button.click(); await key('Enter')
    assert.ok(!is_open() && '82184d02' === hex_of(el), 'it goes with the field')
    seen.length = 0
    await key('Enter'); $(el, '.entry .help').click(); el.cbor = '8105'; await settle()
    assert.ok(!is_open() && !field())
  },
  // Firefox has no focus without a window: see README.md
  'by the keyboard it shows while its button has the focus': (document.hasFocus() ? fn => fn : fn => skip('the page has no focus', fn))(async () => {
    const { el } = await editor('820102'), button = $(el, '.bar .help'), help = $(el, '#help'), is_open = () => help.matches(':popover-open')
    button.scrollIntoView({ block: 'center' })
    button.focus({ focusVisible: true }); await tick(400)
    assert.ok(is_open())
    button.blur(); await tick(400)
    assert.ok(!is_open())
  }),
  async 'it goes once its button is scrolled out of view'() {
    const box = await put('<div style="height: 120px; overflow: auto"><cbor-edit data-cbor="820102"></cbor-edit><p style="height: 900px"></p></div>'), el = find('cbor-edit'), is_open = () => $(el, '#help').matches(':popover-open')
    await settle(); box.scrollIntoView({ block: 'center' })
    $(el, '.bar .help').click(); await tick(100)
    box.scrollTop = 5; await tick(100)
    assert.ok(is_open(), 'not while it is seen')
    box.scrollTop = 600; await until(() => !is_open())
    assert.ok(!is_open())
    $(el, '.bar .help').click(); await tick(100) // as by the focus, where the page scrolls smoothly
    assert.ok(is_open(), 'not before it has come into view')
    box.scrollTop = 0; await tick(100)
    assert.ok(is_open())
    box.scrollTop = 600; await until(() => !is_open())
    assert.ok(!is_open())
  },
  async 'it goes with what is around it, and leaves Escape to others then'() {
    for (const [tag, open, close] of [['dialog', z => z.showModal(), z => z.close()], ['details', z => { z.open = true }, z => { z.open = false }], ['div', z => { z.hidden = false }, z => { z.hidden = true }]]) {
      const box = await put(`<${tag}><cbor-edit data-cbor="820102"></cbor-edit></${tag}>`), el = find('cbor-edit'), help = $(el, '#help'), is_open = () => help.matches(':popover-open')
      open(box); await settle(); $(el, '.bar .help').scrollIntoView({ block: 'center' }) // as where someone can click it
      const escape = () => { const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, composed: true }); document.body.dispatchEvent(ev); return ev.defaultPrevented }
      $(el, '.bar .help').click(); await tick(100)
      assert.ok(is_open(), tag)
      close(box)
      assert.ok(!escape(), `${tag}, at once`)
      assert.ok(!is_open(), tag)
      open(box); $(el, '.bar .help').click(); await tick(100)
      close(box); await until(() => !is_open())
      assert.ok(!is_open(), `${tag}, without a key`)
    }
  },
  async 'not for a ? that is gone when it would show'() {
    const { el, select, key } = await editor('820102'), help = $(el, '#help')
    await select(1); await key('Enter')
    const button = $(el, '.entry .help')
    $(el, '.bar .help').click() // so the timer stays
    const at = help.style.top
    button.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }))
    button.closest('.entry').remove(); await tick(250)
    const moved = Math.abs(parseFloat(at) - parseFloat(help.style.top)) // a little, where the page just scrolled
    assert.ok(help.matches(':popover-open') && moved < 5 && el._help.asked === $(el, '.bar .help'), `${moved}`)
  },
  async 'what to type has the color that it has in the table'() {
    const { el } = await editor('8701f94000616141' + '01f580c101'), color = z => getComputedStyle(z).color
    const seen = $$(el, 'tbody tr:not(.end) .value').slice(1, 8).map(color), help = [...$$(el, '#help dt')].slice(0, 7).map(color)
    assert.equal(help.join(), seen.join())
    assert.equal(new Set(help).size, 5, 'numbers are alike, and so are arrays and tags')
  },
  async 'it is all in the window, and not over its button'() {
    for (const style of ['', 'position: absolute; bottom: 0', 'width: 200px', 'position: absolute; right: 0; width: 60px; overflow: hidden; height: 60px']) {
      const { el } = await editor('01')
      stage.firstElementChild.style.cssText = style
      const button = $(el, '.bar .help'); button.scrollIntoView(); button.click()
      const at = $(el, '#help').getBoundingClientRect(), by = button.getBoundingClientRect(), { clientWidth, clientHeight } = document.documentElement
      assert.ok(at.left >= 0 && at.right <= clientWidth + 1 && at.top >= 0 && at.bottom <= clientHeight + 1, `${style}: ${JSON.stringify(at)} ${clientWidth} ${clientHeight}`)
      assert.ok(at.top >= by.bottom || at.bottom <= by.top, style)
      assert.ok(at.width > Math.min(500, clientWidth - 30) && at.height > 60, `${style}: as wide as it can be, not ${at.width}`)
      assert.equal(new Set($$(el, '#help dd').map(z => Math.round(z.getBoundingClientRect().left))).size, 1, `both lists are aligned, ${style}: ${$$(el, '#help dd').map(z => z.getBoundingClientRect().left)}`)
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }))
    }
  },
}
export const cbor_scan = {
  async 'shows each element, and where containers end'() {
    const el = await put('<cbor-scan data-cbor="82a1616101f5"></cbor-scan>')
    assert.expect(rows(el), ['0000 1 82  array(2)', '0001 1 a1 [0] map(1)', '0002 2 61 61 key "a"', '0004 1 01 value 1',
      '0005    end of map, 1 pair', '0005 1 f5 [1] true', '0006    end of item 1: array, 2 items'])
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
  async 'starts at the first entry, and the page can select none'() {
    const el = await put('<cbor-scan data-cbor="8201f5"></cbor-scan>')
    assert.equal(el.selection.text, 'array(2)')
    await set(el, { selection: null }); await settle()
    assert.equal(`${el.selection} ${selected(el)}`, 'null null')
    await set(el, { cbor: '01' })
    assert.equal(el.selection.text, '1')
    await set(el, { cbor: '02', selection: null }); await settle()
    assert.equal(el.selection, null)
    await set(el, { cbor: '' }); await set(el, { cbor: '8101', selection: { i0: 1 } })
    assert.equal(el.selection.text, '1')
  },
  async 'says what is wrong, and where'() {
    const el = await put('<cbor-scan data-cbor="8301820203"></cbor-scan>')
    assert.equal(status(el), '5 bytes. Stopped at 5 (0x0005): truncated: at least 1 more byte needed')
    assert.ok($(el, '#status').classList.contains('error'))
    await set(el, { cbor: '01820203' })
    assert.equal(status(el), '4 bytes, well-formed: a sequence of 2 items, which decode() rejects')
  },
  async 'reads large input in parts'() {
    const el = await put('<cbor-scan></cbor-scan>', { cbor: new Uint8Array(3000) }), more = $(table(el), '#box + button')
    assert.equal(rows(el).length, 2000)
    assert.equal(status(el), '3000 bytes, well-formed: a sequence of 3000 items, which decode() rejects') // the hex reads on
    more.click(); await el.updateComplete
    assert.equal(rows(el).length, 3000)
    assert.ok(more.hidden)
  },
  async 'fires cbor-change once for what someone types, chooses or drops'() {
    const el = await put(`<cbor-scan>${samples('8301820203')}</cbor-scan>`), seen = []
    el.addEventListener('cbor-change', ev => seen.push([ev.target === el && ev.detail.by === el, hex_of(el)].join()))
    type(el._input, '01')
    type_select(el.firstElementChild, '8301820203')
    const change = next_event(el, 'cbor-change')
    assert.ok(drop($(table(el), 'table'), new File([hex_u8('05')], 'a')))
    await change
    assert.equal(seen.join(' '), 'true,01 true,8301820203 true,05')
    await el.updateComplete
    assert.equal(rows(el).length, 1)
    seen.length = 0
    const again = next_event(el, 'cbor-change')
    drop($(el._input, 'textarea'), new File([hex_u8('06')], 'b')); await again; await tick(20)
    assert.equal(seen.join(' '), 'true,06')
  },
  async 'reads a dropped file once: in the input, and not also in what is around it'() {
    const el = await put('<cbor-scan></cbor-scan>'), { arrayBuffer } = Blob.prototype
    let reads = 0
    try {
      Blob.prototype.arrayBuffer = function () { reads++; return arrayBuffer.call(this) }
      for (const [place, hex] of [[$(el._input, 'textarea'), '05'], [$(table(el), 'table'), '06']]) {
        const change = next_event(el, 'cbor-change')
        reads = 0
        assert.ok(drop(place, new File([hex_u8(hex)], 'a')))
        await change
        assert.equal(`${hex_of(el)} ${reads}`, `${hex} 1`)
      }
    } finally { Blob.prototype.arrayBuffer = arrayBuffer }
  },
}

export const narrow = {
  async 'cbor-scan fits on a phone, whatever it shows'() {
    const el = await put('<div style="width: 328px"><cbor-scan data-cbor="a8646e616d656a63626f722d61746f6d736573697a657383013901f31b10000000000000006662795f696480"></cbor-scan></div>'), scan = el.firstElementChild
    await scan.updateComplete
    await tick(10)
    assert.ok(scan.scrollWidth <= 328, `${scan.scrollWidth} px`)
  },
}

/** What a place on a page has, in a group of its own. */
const settle = async () => { for (let i = 0; i < 4; i++) { await tick(5); await Promise.all([...stage.querySelectorAll('*')].map(el => el.updateComplete)) } }
const find = selector => stage.querySelector(selector)
export const data_cbor = {
  async 'is its own, or the nearest around it, and never beside it'() {
    stage.innerHTML = `<section data-cbor="01"><p><cbor-hex id="a"></cbor-hex></p></section>
      <section><cbor-hex id="b" data-cbor="02"></cbor-hex><div><cbor-table id="c"></cbor-table></div></section>
      <section data-cbor="03"><div><i data-cbor="04"></i><cbor-diag id="d"></cbor-diag></div><cbor-diag id="e" data-cbor="05"></cbor-diag></section>`
    await settle()
    assert.equal([...'abcde'].map(id => hex_of(find(`#${id}`))).join(), '01,02,,03,05')
    assert.ok([...'bce'].every(id => find(`#${id}`).cbor_link === find(`#${id}`)) && find('#d').cbor_link === stage.children[2])
  },
  async 'links what is dispersed at any depth, and an empty one marks a group too'() {
    for (const attr of ['data-cbor="82a1616101f5"', 'data-cbor']) {
      stage.innerHTML = `<main ${attr}><header><p><cbor-input></cbor-input></p></header><cbor-hex></cbor-hex>
        <ul><li><div><div><cbor-diag></cbor-diag></div></div></li></ul><aside><cbor-details></cbor-details></aside></main><cbor-hex id="out"></cbor-hex>`
      await settle()
      const all = [...stage.querySelectorAll('main :is(cbor-input, cbor-hex, cbor-diag, cbor-details)')]
      assert.ok(all.every(el => el.cbor_link === find('main')))
      for (const el of all) { // each writes for all
        const u8 = crypto.getRandomValues(new Uint8Array(4))
        el.cbor = u8
        assert.ok(all.every(el => el.cbor === u8))
      }
      assert.equal(hex_of(find('#out')) + find('main').dataset.cbor, attr.slice(11, -1))
    }
  },
  async 'two in separate places are not linked without it'() {
    stage.innerHTML = '<section><cbor-diag></cbor-diag></section><section><cbor-diag></cbor-diag></section>'
    await settle()
    const [a, b] = stage.querySelectorAll('cbor-diag')
    a.cbor = '01'; b.cbor = '02'
    assert.equal(hex_of(a) + hex_of(b), '0102')
  },
  async 'a nearer one that comes or goes counts at once'() {
    stage.innerHTML = '<div data-cbor="01"><p><cbor-hex></cbor-hex></p></div>'
    await settle()
    const el = find('cbor-hex'), p = find('p')
    p.dataset.cbor = '02'
    assert.ok('02' === hex_of(el) && el.cbor_link === p)
    el.dataset.cbor = '03'; await settle()
    assert.ok('03' === hex_of(el) && el.cbor_link === el)
    el.removeAttribute('data-cbor'); p.removeAttribute('data-cbor'); await settle()
    assert.ok('01' === hex_of(el) && el.cbor_link === find('div'))
    el.remove()
    assert.equal(`${el.cbor_link === el} ${el.cbor}`, 'true undefined')
    assert.throws(() => { el.cbor_link = null }, TypeError) // read-only
  },
  async 'the last one set wins, data-cbor or cbor, also with the same text'() {
    for (const html of ['<div data-cbor="01"><cbor-hex></cbor-hex></div>', '<cbor-hex data-cbor="01"></cbor-hex>']) {
      stage.innerHTML = html
      await settle()
      const el = find('cbor-hex'), box = stage.firstElementChild
      el.cbor = '02'; await settle()
      assert.equal(hex_of(el) + box.dataset.cbor, '0201')
      box.dataset.cbor = '01'; await settle() // the same text
      assert.equal(hex_of(el), '01')
      box.dataset.cbor = '03'; el.cbor = '04'; await settle() // at once
      assert.equal(hex_of(el), '04')
      el.cbor = '05'; box.dataset.cbor = '06'
      assert.equal(hex_of(el), '06')
      await settle()
      assert.equal(hex_of(el), '06')
    }
  },
  async 'changes made while it is out of the page count'() {
    for (const html of ['<div data-cbor="01"><cbor-hex></cbor-hex></div>', '<cbor-hex data-cbor="01"></cbor-hex>']) {
      stage.innerHTML = html
      await settle()
      const el = find('cbor-hex'), box = stage.firstElementChild, back = async () => { stage.append(box); await settle(); return hex_of(el) }
      box.remove(); await settle()
      box.dataset.cbor = '02'
      assert.equal(await back(), '02')
      el.cbor = '03'; box.remove(); await settle()
      assert.equal(await back(), '03') // as it was
      box.remove(); await settle(); box.dataset.cbor = '02' // the same text
      assert.equal(await back(), '02')
      box.remove(); el.cbor = '04'
      assert.equal(await back(), '04')
      box.remove(); el.cbor = '04'; box.dataset.cbor = '05'
      assert.equal(await back(), '05')
    }
  },
  async 'what is set before an element is added is for the group that it comes to'() {
    stage.innerHTML = '<div data-cbor="01"><cbor-diag></cbor-diag></div>'
    await settle()
    const el = document.createElement('cbor-hex')
    assert.equal(el.cbor, undefined)
    el.cbor = '05'
    stage.firstElementChild.append(el); await settle()
    assert.equal(hex_of(el) + hex_of(find('cbor-diag')), '0505')
    const other = document.createElement('cbor-hex')
    assert.equal(other.cbor, undefined)
    other.dataset.cbor = '02'
    stage.append(other); await settle()
    assert.equal(hex_of(other), '02')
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
    for (const url of [new URL('nowhere.cbor', location.href).href, 'nowhere.cbor', './nowhere.cbor']) {
      el.dataset.cbor = `url:${url}`
      await loaded(el)
      assert.equal(el.error, `Can't load url:${url}: HTTP 404`)
    }
    const blob = URL.createObjectURL(new Blob([Uint8Array.of(0x82, 3, 4)])), { fetch } = globalThis, asked = []
    try {
      globalThis.fetch = (spec, options) => { const { url } = new Request(spec); asked.push(url); return fetch(/^blob:/.test(url) ? url : 'data:,%06', options) }
      for (const [spec, url, hex] of [[blob, blob, '820304'], [`url:${blob}`, blob, '820304'], ['URL: ../a b.cbor?c#d', new URL('../a%20b.cbor?c#d', location.href).href, '06'],
        ['url://a.example/b', `${location.protocol}//a.example/b`, '06']]) {
        el.dataset.cbor = spec
        await loaded(el)
        assert.equal(`${asked.pop()} ${hex_of(el)}${el.error}`, `${url} ${hex}`)
      }
      const base = Object.assign(document.createElement('base'), { href: 'https://a.example/b/c' })
      document.head.prepend(base)
      try {
        el.dataset.cbor = 'url:d.cbor'
        await loaded(el)
        assert.equal(`${asked.pop()} ${hex_of(el)}`, 'https://a.example/b/d.cbor 06')
      } finally { base.remove() }
      for (const bad of ['https://a.example/b', 'http://a.example/b']) { // without url: that is no address
        el.dataset.cbor = bad; await settle()
        assert.ok(/^Not hex/.test(el.error) && !asked.length, el.error)
      }
      el.dataset.cbor = 'url:http://['
      await loaded(el)
      assert.ok(/^Can't load url:http:\/\/\[: /.test(el.error) && !asked.length, el.error)
    } finally { globalThis.fetch = fetch; URL.revokeObjectURL(blob) }
    el.dataset.cbor = 'data:,a'; await tick(0); el.dataset.cbor = '05' // the last one wins
    await tick(50)
    assert.equal(hex_of(el), '05')
  },
  async 'is taken from the address'() {
    const at = location.href
    try {
      history.replaceState(null, '', '?x=b64:_%2B8%3D&y=url:https://example.com/a&b=blob:https://example.com/a&z=01#82%2001')
      stage.innerHTML = '<p><cbor-hex data-cbor="#"></cbor-hex></p>' + [...'xyzb'].map(z => `<p><cbor-hex data-cbor="?${z}"></cbor-hex></p>`).join('')
      await settle()
      const [hash, x, y, z, b] = stage.querySelectorAll('cbor-hex')
      assert.equal([hash, x, z].map(el => hex_of(el) + el.error).join(), '8201,ffef,01')
      for (const el of [y, b]) assert.ok(/address can't name another/.test(el.error), el.error) // nothing is asked for
      history.replaceState(null, '', '#03'); dispatchEvent(new PopStateEvent('popstate'))
      assert.equal(hex_of(hash), '03')
      history.replaceState(null, '', '#stage'); dispatchEvent(new PopStateEvent('popstate'))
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
  async 'cbor-change is for each change, once it has loaded'() {
    stage.innerHTML = '<div data-cbor="01"><cbor-input></cbor-input><cbor-diag></cbor-diag></div>'
    const box = stage.firstElementChild, [input, diag] = box.children, seen = []
    for (const el of [box, input, diag]) el.addEventListener('cbor-change', ({ target, bubbles, composed, detail }) => seen.push(`${target.localName} ${bubbles && composed} ${detail.cbor?.toHex() ?? ''}${detail.by ? ` ${detail.by.localName}` : ''}`))
    await settle()
    assert.equal(seen.splice(0).join(), '') // not for what was there
    box.dataset.cbor = '02'; await settle()
    assert.equal(seen.splice(0).join(), 'div true 02')
    box.dataset.cbor = 'data:,%03'; await loaded(diag)
    assert.equal(seen.splice(0).join(), 'div true 03')
    type(input, '04'); await settle()
    assert.equal(seen.splice(0).join(), 'div true 04 cbor-input')
    diag.cbor = '05'; await settle()
    assert.equal(seen.splice(0).join(), 'div true 05')
    box.dataset.cbor = ''; await settle()
    assert.equal(seen.splice(0).join(), 'div true ')
    const alone = await put('<cbor-input></cbor-input>')
    alone.addEventListener('cbor-change', ({ detail: { cbor, error, by } }) => seen.push(`${cbor?.toHex()} ${error} ${by === alone}`))
    type(alone, '01'); alone.cbor = '02'; alone.cbor = 'zz'
    assert.ok(/^01  true,02  false,undefined Not hex: .* false$/.test(seen.join()), seen.join())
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
  async 'arrow keys in cbor-diag say what they select'() {
    const el = await put('<cbor-diag data-cbor="8201f5"></cbor-diag>'), said = () => $(el, '#said[role=status]').textContent
    assert.equal(said(), '')
    key($(el, 'pre'), 'ArrowRight')
    assert.equal(said(), 'array(2), at 0000')
    key($(el, 'pre'), 'ArrowRight')
    assert.equal(said(), '1, at 0001')
    await set(el, { cbor: '02' })
    assert.equal(said(), '')
  },
  async 'arrow keys select in cbor-diag'() {
    const el = await put('<cbor-diag data-cbor="8201f5"></cbor-diag>')
    for (const [name, text] of [['ArrowRight', 'array(2)'], ['ArrowRight', '1'], ['ArrowRight', 'true'], ['ArrowLeft', '1']]) {
      key($(el, 'pre'), name); await el.updateComplete
      assert.equal(el.selection.text, text)
    }
    assert.equal(marked(el, 'selected'), '1')
  },
  async 'the page can select in an element that is alone, and read it back at once'() {
    for (const tag of ['cbor-diag', 'cbor-hex', 'cbor-table', 'cbor-details', 'cbor-link']) for (const what of ['selection', 'hover']) {
      const el = await put(`<${tag}></${tag}>`)
      for (const event of ['cbor-select', 'cbor-hover']) el.addEventListener(event, () => assert.fail(event))
      el.cbor = '8201f5' // and no update since
      el[what] = { i0: 2 }
      assert.equal(`${el[what]?.path} ${el[what]?.text}`, '$[1] true', `${tag} ${what}`)
      await el.updateComplete
      if ('cbor-diag' === tag) assert.equal($$(el, 'selection' === what ? '.selected' : '.hover').map(span => span.textContent).join(), 'true')
      el[what] = null
      assert.equal(el[what], null)
      el[what] = { i0: 3 } // after the end
      assert.equal(el[what], null)
    }
    const link = new Linker(document.createElement('i'), () => {})
    link.cbor = '8201f5'; link.selection = { i0: 0, end: true }
    assert.equal(`${link.selection?.end} ${link.selection?.i1}`, 'true 3')
  },
  async 'nothing is under the pointer once that element is gone'() {
    const seen = [], on_hover = ({ target, detail: { entry, by } }) => seen.push(`${target.id} ${entry?.text ?? null} ${by.localName}`)
    stage.addEventListener('cbor-hover', on_hover)
    try {
      for (const go of [hex => hex.remove(), hex => { hex.dataset.cbor = '05' }, hex => find('#b').append(hex)]) {
        stage.innerHTML = '<div id="a" data-cbor="8201f5"><cbor-hex></cbor-hex><cbor-diag></cbor-diag></div><div id="b" data-cbor="06"></div>'
        const hex = find('cbor-hex'), other = find('cbor-diag'), over = () => $$(hex, 'b')[1].dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
        await settle()
        over()
        assert.equal(other.hover.text, '1')
        go(hex); await settle()
        assert.equal(`${other.hover} ${hex.hover} ${$$(other, '.hover').length}`, 'null null 0')
        assert.equal(seen.splice(0).join(), 'a 1 cbor-hex,a null cbor-hex')
      }
      // what the page set stays
      stage.innerHTML = '<div id="a" data-cbor="8201f5"><cbor-hex></cbor-hex><cbor-diag></cbor-diag></div>'
      await settle()
      find('cbor-diag').hover = { i0: 1 }
      find('cbor-hex').remove(); await settle()
      assert.equal(find('cbor-diag').hover.text + seen.length, '10')
    } finally { stage.removeEventListener('cbor-hover', on_hover) }
  },
  async 'the selection is the same in all, and fires from who made it'() {
    stage.innerHTML = '<div data-cbor="82a1616101f5"><cbor-hex></cbor-hex><cbor-table></cbor-table><cbor-diag></cbor-diag><cbor-details></cbor-details></div>'
    await settle()
    const box = stage.firstElementChild, [hex, table_, diag, info] = box.children, seen = []
    for (const el of box.children) el.addEventListener('cbor-select', ({ target }) => seen.push(target.localName))
    box.addEventListener('cbor-select', ({ target, detail: { by, entry } }) => { assert.ok(target === box); seen.push(`${by.localName} ${entry.path} ${entry.text}`) })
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
    assert.equal(seen.join(), 'cbor-hex $[0].key(0) "a",cbor-table $[1] true,cbor-diag $[0] map(1),cbor-details $ array(2)')
    diag.selection = { i0: 4 }; await settle()
    assert.equal(hex.selection.text + seen.length, '14')
  },
  async 'events bubble from the element with the data-cbor, once'() {
    const seen = [], on_event = ev => seen.push(`${ev.type} ${ev.target.id || ev.target.localName}`)
    for (const name of ['cbor-select', 'cbor-hover']) stage.addEventListener(name, on_event)
    try {
      for (const html of ['<div id="main" data-cbor="01"><cbor-hex></cbor-hex></div>', // around it
        '<p><cbor-table id="main" data-cbor="01"></cbor-table><cbor-hex data-cbor="link:cbor-table"></cbor-hex></p>',
        '<cbor-hex id="main" data-cbor="01"></cbor-hex>', // itself
        '<cbor-hex id="main"></cbor-hex>', // of its own
        '<cbor-scan id="main" data-cbor="01"></cbor-scan>', '<div id="main" data-cbor="01"><cbor-scan></cbor-scan></div>']) {
        stage.innerHTML = html
        await settle()
        const hex = find('cbor-hex') ?? $(find('cbor-scan'), 'cbor-hex'), main = find('#main'), by = []
        if (!find('[data-cbor]')) { hex.cbor = '01'; await settle() }
        main.addEventListener('cbor-select', ({ detail }) => by.push(detail.by === (find('cbor-hex') ?? find('cbor-scan'))))
        over($$(hex, 'b')[0]); $$(hex, 'b')[0].click(); await settle()
        assert.equal(seen.splice(0).join(), 'cbor-hover main,cbor-select main', html)
        assert.equal(by.join(), 'true', html) // not a part of cbor-scan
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
    box.addEventListener('cbor-hover', ({ detail: { entry, by } }) => seen.push(`${by.localName} ${entry?.text ?? null}`))
    const state = () => [classes(hex, 'hover'), $(table_, 'tr.hover')?.cells[4].textContent, marked(diag, 'hover')].join(' ')
    over($$(hex, 'b')[1]); await settle()
    assert.equal(state(), 'a1616101 map(1) {"a": 1}')
    over($$(table_, 'tbody td')[14]); await settle()
    assert.equal(state(), '6161 "a" "a"')
    over($$(diag, 'span').find(z => 'true' === z.textContent)); await settle()
    assert.equal(state(), 'f5 true true')
    $(diag, 'pre').dispatchEvent(new PointerEvent('pointerleave')); await settle()
    assert.equal(state(), '  ')
    assert.equal(seen.join(), 'cbor-hex map(1),cbor-table "a",cbor-diag true,cbor-diag null')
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
      link = new Linker(this, () => { this.textContent = this.link.selection?.path ?? this.link.cbor?.length ?? 'nothing' })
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

    const nearer = await put('<my-nearer data-cbor="01"></my-nearer>') // one beside it does not count
    await settle()
    assert.equal($$(nearer, 'cbor-hex, cbor-diag').map(el => hex_of(el)).join(), '01,01')

    stage.innerHTML = '<div data-cbor="01"><my-card><cbor-hex></cbor-hex></my-card></div>' // it is in the page, not in the card
    await settle()
    assert.equal(hex_of(find('cbor-hex')), '01')
  },
  async 'cbor-scan is linked with what is around it, and its events come out'() {
    stage.innerHTML = '<div data-cbor="820102"><cbor-scan></cbor-scan><cbor-diag></cbor-diag></div>'
    await settle()
    const [scan, diag] = stage.firstElementChild.children, seen = []
    stage.firstElementChild.addEventListener('cbor-select', ({ detail: { by, entry } }) => seen.push(by === scan, entry.text), { once: true })
    $$($(scan, 'cbor-hex'), 'b')[1].click(); await settle()
    assert.equal(seen.join() + marked(diag, 'selected'), 'true,11')
    type(scan._input, '05'); await settle()
    assert.equal(hex_of(diag), '05')
  },
}

/** Errors that nobody catches while `fn` runs, which are then not of the page. */
async function uncaught(fn) {
  const seen = [], on_error = ev => { seen.push(ev.error); ev.preventDefault() }
  addEventListener('error', on_error)
  try { await fn(); await tick(5) } finally { removeEventListener('error', on_error) }
  return seen
}
const changes = async (el, fn) => {
  const seen = [], on_change = ({ target, detail }) => seen.push(`${target.localName} ${detail.cbor?.toHex() ?? detail.error}`)
  el.addEventListener('cbor-change', on_change)
  try { await fn() } finally { el.removeEventListener('cbor-change', on_change) }
  return seen.join()
}
export const order = {
  async 'the last one set wins, also while out of the page'() {
    const make = (tag, attr) => { const el = document.createElement(tag); if (undefined !== attr) el.dataset.cbor = attr; return el }
    const shown = async () => { await settle(); return hex_of(stage.querySelector('cbor-hex')) }
    let el, box
    const start = () => { stage.replaceChildren(); el = make('cbor-hex'); el.cbor = '01' }
    start(); box = make('div'); box.append(el); box.dataset.cbor = '02'; stage.append(box)
    assert.equal(await shown(), '02')
    start(); box = make('div', ''); box.append(el); stage.append(box) // nothing to go first
    assert.equal(await shown(), '01')
    start(); box = make('div'); box.append(el); el.cbor = '03'; box.dataset.cbor = '02'; el.cbor = '04'; stage.append(box)
    assert.equal(await shown(), '04')
    for (const inside of ['', '<cbor-diag></cbor-diag>']) { // in the page before
      stage.innerHTML = `<div data-cbor="02">${inside}</div>`; await settle()
      box = stage.firstElementChild
      el = make('cbor-hex'); el.cbor = '01'; box.append(el)
      assert.equal(await shown(), '01')
      el.remove(); el.cbor = '03'; box.dataset.cbor = '04'; box.append(el)
      assert.equal(await shown(), '04')
      el.remove(); el.cbor = '05'; await tick(5); box.append(make('cbor-table'), el)
      assert.equal(await shown(), '05')
      for (const nothing of [undefined, null, '']) { el.remove(); el.cbor = nothing; box.append(el) }
      assert.equal(await shown(), '05')
    }
    stage.innerHTML = '<div data-cbor="02"><cbor-diag></cbor-diag></div>'; await settle()
    el = make('cbor-hex'); el.cbor = '01'; find('cbor-diag').cbor = '06'; stage.firstElementChild.append(el)
    assert.equal(await shown(), '06')
  },
  async 'a load is given up for what is set after it'() {
    const el = await put('<cbor-hex data-cbor="data:,%01"></cbor-hex>'), { fetch } = globalThis
    await loaded(el)
    try {
      globalThis.fetch = async () => { await tick(20); return new Response(Uint8Array.of(9)) } // as one that can't be stopped
      el.dataset.cbor = 'url:https://a.example/'; await tick(0)
      assert.ok(el._link.busy)
      el.cbor = '05'; await tick(40)
      assert.equal(hex_of(el), '05')
    } finally { globalThis.fetch = fetch }
  },
  async 'an element that was removed hears of nothing'() {
    let heard = 0
    customElements.define('my-ear', class extends HTMLElement {
      link = new Linker(this, () => heard++)
      connectedCallback() { this.link.connect() }
      disconnectedCallback() { this.link.disconnect() }
    })
    stage.innerHTML = '<div data-cbor="01"><my-ear></my-ear><cbor-hex></cbor-hex></div>'; await settle()
    const ear = find('my-ear'), box = find('div')
    ear.remove(); await settle(); heard = 0
    ear.dataset.cbor = 'link:cbor-hex'; box.dataset.cbor = '02'; find('cbor-hex').selection = { i0: 0 }; await settle()
    assert.equal(heard, 0)
  },
  async 'an error in one does not keep others from hearing'() {
    customElements.define('my-bad', class extends HTMLElement {
      link = new Linker(this, () => { throw new Error('mine') })
      connectedCallback() { this.link.connect() }
      disconnectedCallback() { this.link.disconnect() }
    })
    const errors = await uncaught(async () => {
      stage.innerHTML = '<div data-cbor="01"><my-bad></my-bad><cbor-input></cbor-input><cbor-hex></cbor-hex></div>'; await settle()
      const seen = await changes(stage, async () => { type(find('cbor-input'), '02'); find('div').dataset.cbor = '03'; await settle() })
      assert.equal(`${seen} ${hex_of(find('cbor-hex'))} ${$(find('cbor-input'), 'textarea').value}`, 'div 02,div 03 03 03')
    })
    assert.ok(errors.length >= 3 && errors.every(err => 'mine' === err.message))
  },
  async 'the address counts once for each change, also one while it was away'() {
    const at = location.href, moved = async fn => {
      let is_done = false
      addEventListener('hashchange', () => { is_done = true }, { once: true }) // after popstate
      fn(); await until(() => is_done); await tick(5)
    }
    try {
      await moved(() => { location.hash = '01' }) // an entry of its own to go back to: WebKit loses one of replaceState after iframes
      const box = await put('<div data-cbor="#"><cbor-hex></cbor-hex></div>'), el = box.firstElementChild
      assert.equal(await changes(box, () => moved(() => { location.hash = '02' })), 'div 02')
      assert.equal(await changes(box, () => moved(() => history.back())), 'div 01')
      box.remove(); await settle()
      await moved(() => { location.hash = '03' })
      stage.append(box); await settle()
      assert.equal(hex_of(el), '03')
      el.cbor = '04'; box.remove(); stage.append(box); await settle() // the same address
      assert.equal(hex_of(el), '04')
    } finally { history.replaceState(null, '', at) }
  },
  async 'the address is read again only if it gives other text'() {
    const at = location.href, pop = url => { history.replaceState(null, '', url); dispatchEvent(new PopStateEvent('popstate')) }
    try {
      history.replaceState(null, '', '?c=01#02')
      const box = await put('<div><cbor-hex data-cbor="?c"></cbor-hex><cbor-hex data-cbor=" # "></cbor-hex></div>'), [query, hash] = box.children
      query.cbor = '0a'; hash.cbor = '0b'
      const both = () => `${hex_of(query)} ${hex_of(hash)}`
      pop('?c=01#02'); assert.equal(both(), '0a 0b')
      pop('?c=01#stage'); assert.equal(both(), '0a 0b', 'a place on the page')
      pop('?c=01&d=5#%302'); assert.equal(both(), '0a 0b', 'the same, written otherwise')
      pop('?c=03#02'); assert.equal(both(), '03 0b')
      pop('?c=01#04'); assert.equal(both(), '01 04')
      query.cbor = '0a'; query.dataset.cbor = '?c'; await settle()
      assert.equal(both(), '01 04', 'to set data-cbor always reads it')
      query.cbor = '0a'; box.remove(); pop('?c=01#05'); stage.append(box); await settle()
      assert.equal(both(), '0a 05', 'and after it was away')
    } finally { history.replaceState(null, '', at) }
  },
  async 'taking data-cbor away is no change of the CBOR of those that leave'() {
    stage.innerHTML = '<div data-cbor="01"><p data-cbor="02"><cbor-hex></cbor-hex></p></div>'; await settle()
    assert.equal(await changes(stage, async () => { find('p').removeAttribute('data-cbor'); await settle() }), '')
    assert.equal(hex_of(find('cbor-hex')), '01')
  },
  async 'a bad cbor set before the tag is defined throws, and the element is still linked'() {
    for (const tag of ['cbor-hex', 'core-hex']) {
      const errors = await uncaught(async () => {
        const el = document.implementation.createHTMLDocument().createElement(tag), box = document.createElement('div')
        el.cbor = 5; el.dataset.cbor = '01'
        box.append(el); stage.replaceChildren(box); await settle()
        el.dataset.cbor = '02'; await settle()
        assert.equal(classes(el, 'k-uint'), '02', tag)
      })
      assert.equal(errors.map(err => err.name).join(), 'TypeError')
    }
  },
  async 'changes inside nested shadow roots are followed'() {
    const nest = (host, html) => { const root = host.attachShadow({ mode: 'open' }); root.innerHTML = html; return root }
    stage.innerHTML = '<div></div>'
    const middle = nest(find('div'), '<section data-cbor="01"><p></p></section>')
    const el = nest(middle.querySelector('p'), '<i><cbor-hex></cbor-hex></i>').querySelector('cbor-hex')
    await settle(); await el.updateComplete
    assert.equal(hex_of(el), '01')
    const sees = async hex => { await tick(5); assert.equal($$(el, 'b').map(b => b.textContent).join(''), hex) } // without asking it
    middle.querySelector('p').dataset.cbor = '02'; await sees('02')
    el.parentElement.dataset.cbor = '03'; await sees('03')
  },
  async 'errors and tooltips are only text'() {
    const el = await put('<cbor-hex></cbor-hex>', { cbor: encode({ '<img src=x>': '<img src=x>' }) })
    over($$(el, 'b').at(-1)); await el.updateComplete
    assert.ok(tip(el).includes('"<img src=x>"') && tip(el).includes('$["<img src=x>"]') && !$(el, '#tip img'), tip(el).join())
    for (const tag of ['cbor-hex', 'cbor-input']) {
      const bad = await put(`<${tag} data-cbor="link:<img src=x>"></${tag}>`)
      assert.ok(text_of(bad).includes('<img src=x>') && !$(bad, 'img'), tag)
    }
  },
}

export const links = {
  'find_near looks outward for the first match, but never gives the element itself'() {
    stage.innerHTML = '<ul class="x" id="0"><li><b class="x" id="1"></b><p><i class="x" id="2"><u class="x" id="3"></u></i></p></li><li><b class="x" id="4"></b><s id="5"></s></li></ul>'
    const at = (id, selector) => find_near(document.getElementById(id), selector)?.id ?? null
    assert.equal([at(2, '.x'), at(3, '.x'), at(4, '.x'), at(5, '.x'), at(5, 'b, ul'), at(1, 'i'), at(5, 'u'), at(1, 'html')?.length, at(1, 'nav.none')].join(), '3,2,0,4,4,2,3,0,')
    assert.equal(assert.throws(() => at(1, '<')).name, 'SyntaxError')
    const host = document.createElement('div'), inner = document.createElement('p')
    host.attachShadow({ mode: 'closed' }).append(inner)
    stage.append(host)
    assert.ok(find_near(inner, 's') === document.getElementById('5') && find_near(inner, 'div') === host)
    assert.equal(find_near(document.createElement('a'), 'p'), null)
  },
  async 'cards that repeat each have their own, by link:cbor-input'() {
    const card = '<section data-cbor="link:cbor-input"><p><cbor-hex></cbor-hex></p><div><cbor-input></cbor-input></div><cbor-diag></cbor-diag></section>'
    const loose = '<section><cbor-hex data-cbor="link:cbor-input"></cbor-hex><p><cbor-input></cbor-input></p></section>'
    for (const html of [card, loose]) {
      stage.innerHTML = html.repeat(3)
      await settle()
      const inputs = [...stage.querySelectorAll('cbor-input')], hexes = [...stage.querySelectorAll('cbor-hex')], seen = []
      for (const [i, el] of inputs.entries()) type(el, `0${i}`)
      assert.equal(hexes.map(hex_of).join(), '00,01,02')
      assert.ok(hexes.every((el, i) => el.cbor_link === inputs[i]) && inputs.every(el => el.cbor_link === el))
      const on_change = ({ target, detail }) => seen.push(`${inputs.indexOf(target)} ${detail.by?.localName}`)
      stage.addEventListener('cbor-change', on_change)
      hexes[1].cbor = '05'; type(inputs[2], '06') // writes for its own card
      stage.removeEventListener('cbor-change', on_change)
      assert.equal(inputs.map(hex_of).join() + seen.join(), '00,05,061 undefined,2 cbor-input')
    }
  },
  async 'link: to an element in a group is to that group'() {
    stage.innerHTML = '<div data-cbor="01"><cbor-input></cbor-input></div><p><cbor-hex data-cbor="link:cbor-input"></cbor-hex><cbor-diag data-cbor="LINK: div[data-cbor]"></cbor-diag></p>'
    await settle()
    assert.ok([find('cbor-hex'), find('cbor-diag')].every(el => el.cbor_link === find('div') && '01' === hex_of(el)))
  },
  async 'waits for a match, and looks again when it goes away'() {
    stage.innerHTML = '<div data-cbor="01"><cbor-hex data-cbor="link:#late"></cbor-hex></div>'
    const el = find('cbor-hex'), box = find('div'), state = () => `${hex_of(el)}${el.error}|${el.cbor_link?.id ?? null}|${$(el, '.none')?.textContent}`
    await settle()
    assert.equal(state(), '|null|No CBOR yet') // not 01, which is around it
    box.insertAdjacentHTML('afterend', '<p><i id="late" data-cbor="02"></i></p>'); await settle()
    assert.equal(state(), '02|late|')
    const late = find('#late'), p = find('p')
    late.dataset.cbor = '03'; await settle()
    assert.equal(state(), '03|late|')
    p.remove(); await settle()
    assert.equal(state(), '|null|No CBOR yet')
    box.append(p); await settle()
    assert.equal(state(), '03|late|')
    p.remove(); box.insertAdjacentHTML('afterend', '<cbor-input id="late"></cbor-input>'); await settle() // another
    type(find('#late'), '04'); await settle()
    assert.equal(state(), '04|late|')
    el.dataset.cbor = '05'; await settle()
    assert.equal(hex_of(el), '05')
    el.dataset.cbor = 'link:#late'; await settle()
    assert.equal(state(), '04|late|')
  },
  async 'two are followed; a third, or a circle, throws, and the others go on'() {
    const errors = [], on_error = ev => { errors.push(ev.error?.message); ev.preventDefault() }
    addEventListener('error', on_error)
    try {
      stage.innerHTML = `<cbor-hex id="c" data-cbor="link:#b"></cbor-hex><cbor-hex id="b" data-cbor="link:#a"></cbor-hex><cbor-hex id="a" data-cbor="link:#z"></cbor-hex><i id="z" data-cbor="01"></i>
        <cbor-hex id="x" data-cbor="link:#y"></cbor-hex><cbor-hex id="y" data-cbor="link:#x"></cbor-hex><cbor-diag id="last" data-cbor="link:#z"></cbor-diag>`
      await settle()
      const all = [...'cbaxy', 'last'].map(id => find(`#${id}`))
      assert.equal(all.map(hex_of).join(), ',01,01,,,01')
      for (const i of [0, 3, 4]) assert.ok(/^More than two link:/.test(all[i].error) && text_of(all[i]).includes(all[i].error) && null === all[i].cbor_link)
      assert.equal(errors.join(), Array(3).fill('More than two link: to follow').join())
      find('#z').dataset.cbor = '02'; await settle()
      assert.equal(all.map(hex_of).join() + errors.length, ',02,02,,,023') // once each
      find('#b').dataset.cbor = 'link:#z'; await settle()
      assert.equal(hex_of(all[0]) + all[0].error, '02')
    } finally { removeEventListener('error', on_error) }
  },
  async 'a bad selector shows an error'() {
    for (const bad of ['link:', 'link:<', 'link:..a']) {
      const el = await put(`<cbor-hex data-cbor="${bad}"></cbor-hex>`)
      assert.ok(/^Not a selector: /.test(el.error) && text_of(el).includes(el.error), bad)
    }
  },
  async 'link: is only for data-cbor, and not from the address'() {
    const at = location.href
    try {
      history.replaceState(null, '', '?x=link:i#link:i')
      stage.innerHTML = '<i data-cbor="01"></i><cbor-hex data-cbor="#"></cbor-hex><cbor-hex data-cbor="?x"></cbor-hex><cbor-hex></cbor-hex><core-hex data-cbor="link:i"></core-hex>'
      await settle()
      const all = [...stage.children].slice(1)
      all[2].cbor = 'link:i'
      for (const el of all) assert.ok(/^Not hex/.test(el.error), el.error)
    } finally { history.replaceState(null, '', at) }
  },
  async 'link: goes out of shadow roots, and works on a host'() {
    customElements.define('my-far', class extends HTMLElement {
      constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<p><cbor-hex data-cbor="link:#far"></cbor-hex></p><cbor-diag></cbor-diag>' }
    })
    stage.innerHTML = '<my-far data-cbor="link:cbor-input"></my-far><div><cbor-input></cbor-input></div>'
    await settle()
    const [hex, diag] = $$(find('my-far'), 'cbor-hex, cbor-diag')
    type(find('cbor-input'), '05')
    assert.equal(`${hex_of(diag)} ${hex.cbor_link}`, '05 null')
    stage.insertAdjacentHTML('beforeend', '<i id="far" data-cbor="06"></i>'); await settle()
    assert.equal(hex_of(hex), '06')
  },
  async 'link: to cbor-scan, and from it'() {
    stage.innerHTML = '<cbor-scan data-cbor="link:cbor-link"></cbor-scan><cbor-diag data-cbor="link:cbor-scan"></cbor-diag><cbor-link data-cbor="01"></cbor-link><p><cbor-scan id="alone"></cbor-scan></p>'
    await settle()
    type(find('cbor-scan')._input, '0505'); await settle()
    assert.equal(hex_of(find('cbor-diag')) + hex_of(find('cbor-link')) + hex_of($(find('cbor-scan'), 'cbor-hex')), '050505050505')
    type(find('#alone')._input, '07')
    assert.equal(hex_of(find('#alone')), '07')
  },
}

export const cbor_link = {
  async 'holds CBOR for what is in it, or links to it'() {
    stage.innerHTML = '<div data-cbor="01" style="display: grid"><cbor-link data-cbor="8202f5"><cbor-hex></cbor-hex><p><cbor-diag></cbor-diag></p></cbor-link><cbor-hex id="out"></cbor-hex><cbor-hex id="far" data-cbor="link:cbor-link"></cbor-hex></div>'
    await settle()
    const link = find('cbor-link'), [hex, diag, far] = ['cbor-hex', 'cbor-diag', '#far'].map(find), seen = []
    assert.equal(getComputedStyle(link).display + [link, hex, diag, far].map(hex_of).join(), 'contents8202f5,8202f5,8202f5,8202f5')
    assert.ok(hex.offsetWidth > 0 && hex.cbor_link === link && far.cbor_link === link && link.cbor_link === link && '01' === hex_of(find('#out')))
    link.addEventListener('cbor-select', ({ detail }) => seen.push(detail.by === far, detail.entry.text))
    $$(far, 'b')[2].click(); await settle()
    assert.equal(seen.join() + link.selection.text + marked(diag, 'selected'), 'true,truetruetrue')
    link.selection = { i0: 1 }; await settle()
    assert.equal(classes(hex, 'selected') + seen.length, '022')
    link.cbor = '05'
    assert.equal(hex_of(far), '05')
    link.hidden = true
    assert.equal(hex.offsetWidth, 0)
  },
  async 'complains at its first update when blank or with link:, and those linked to it show that'() {
    const { error } = console, seen = []
    console.error = (...args) => seen.push(args[0])
    try {
      for (const attr of ['', 'data-cbor', 'data-cbor=" "', 'data-cbor="link:i"']) {
        stage.innerHTML = `<div data-cbor="01"><i data-cbor="02"></i><cbor-link ${attr}><cbor-hex></cbor-hex></cbor-link><cbor-hex data-cbor="link:cbor-link"></cbor-hex></div>`
        await settle()
        const all = [...stage.querySelectorAll('cbor-hex, cbor-link')], why = attr.includes('link:') ? /can't have a link:/ : /has no data-cbor/
        assert.ok(all.every(el => why.test(el.error) && undefined === el.cbor && el.cbor_link === find('cbor-link')), `${attr}: ${all.map(el => el.error)}`)
        assert.ok(1 === seen.length && why.test(seen.pop()), attr)
        find('cbor-link').cbor = '03'; await settle()
        assert.equal(all.map(hex_of).join() + seen.length, '03,03,030')
      }
      const late = document.createElement('cbor-link'), by_cbor = document.createElement('cbor-link'), before = document.createElement('cbor-link')
      before.cbor = '07'
      stage.replaceChildren(late, by_cbor, before)
      late.dataset.cbor = '05'; by_cbor.cbor = '06'
      await settle()
      assert.equal([late, by_cbor, before].map(hex_of).join() + seen.join(), '05,06,07')
      late.dataset.cbor = '8'; await settle()
      assert.equal(seen.join(), '') // bad hex is for who shows it
    } finally { console.error = error }
  },
  async 'is found when its tag is defined after those of the others'() {
    customElements.define('late-hex', class extends Hex {})
    stage.innerHTML = '<div data-cbor="01"><late-link><late-hex></late-hex></late-link></div>'
    await settle()
    assert.equal(hex_of(find('late-hex')), '01')
    find('late-link').cbor = '05'
    customElements.define('late-link', class extends Link {}); await settle()
    assert.ok(find('late-hex').cbor_link === find('late-link') && '05' === hex_of(find('late-hex')))
  },
}

// COSE_Sign1: the protected header and the payload, at 3 and 12, are CBOR in byte strings
const SIGNED = 'd28443a10126a10442313147a2616101616202420506'
/** A message and a part of it, in `<cbor-hex id="all">` and `<cbor-hex id="some">`. */
const put_part = async (at, { hex = SIGNED, more = '' } = {}) => {
  stage.innerHTML = `<main data-cbor="${hex}"><cbor-hex id="all"></cbor-hex><cbor-link><cbor-hex id="some"></cbor-hex>${more}</cbor-link></main>`
  find('cbor-link').at = at
  await settle()
  return ['cbor-link', '#all', '#some'].map(find)
}
const part_done = link => until(() => !link._link.busy)

export const cbor_link_part = {
  async 'at is an offset or a path, also into byte strings, and shows the whole entry there'() {
    const [link, all, some] = await put_part('$')
    const expect = async (hex, list) => {
      all.cbor = hex
      for (const [at, part, size] of list) {
        Object.assign(link, { at, byteLength: size })
        assert.equal(`${hex_of(some)} ${some.error}`, `${part} `, `${hex} at ${at}, ${size}`)
      }
    }
    await expect(SIGNED, [
      ['$', SIGNED], [0, SIGNED], ['$.content', SIGNED.slice(2)], [1, SIGNED.slice(2)], [' 2 ', '43a10126'], ['$.content[0]', '43a10126'],
      [3, 'a10126'], ['$.content[0].cbor', 'a10126'], [4, '01'], ['$.content[0].cbor.key(0)', '01'], [5, '26'], ['$.content[0].cbor[1]', '26'],
      ['$.content[1][4]', '423131'], ['$.content[2].cbor["b"]', '02'], [18, '02'], [19, '420506'],
      // nothing: in the middle of an entry, past the end, no such step, not in a byte string, and what is no path
      ...[14, 22, 1e9, 1e99, -1, '', ' ', '1.5', '0x1', '$x', '$.contents', '$.content[9]', '$["a"]', '$.cbor', '$.content.cbor', '$.content[0].cborx', '$.content[0][0]',
        '$.content[0].cbor[1][0]', '$.content[0].cbor[1].cbor', '$.content[2].cbor["b"].cbor', 'item 2', 'content'].map(at => [at, '']),
      // byteLength, which may cut an entry, and ends at the end of the message at most
      [1, '8443', 2], ['$.content[0]', '43a1', 2], ['$.content[0].cbor', 'a1', 1], [3, 'a10126a104', 5], [19, '420506', 99], [0, '', 0], [14, '', 2],
      ['$', SIGNED, 'x'], ['$', SIGNED, -1], ['$', SIGNED, 1.5],
    ])
    // without an end, in chunks, a break, tag 24, CBOR in that in CBOR, and an empty byte string
    await expect('9f5f4101420203ff7f61616162ffd81844d818410740ff', [
      ['$', '9f5f4101420203ff7f61616162ffd81844d818410740ff'], ['$[0]', '5f4101420203ff'], [2, '4101'], ['$[0].chunk(1)', '420203'], ['$[0].chunk(1).cbor', '0203'],
      [6, '03'], [7, ''], ['$[0].cbor', ''], ['$[1]', '7f61616162ff'], [22, ''],
    ])
    await expect('82d81844d818410740', [['$[0]', 'd81844d8184107'], ['$[0].content', '44d8184107'], ['$[0].content.cbor', 'd8184107'], ['$[0].content.cbor.content.cbor', '07'], [7, '07'], ['$[1]', '40'], ['$[1].cbor', ''], [9, '']])
    // a sequence of 20, also as the content of a byte string, and the first of two with the same key
    await expect('01'.repeat(19) + '8102', [['$', '01'], ['item 2', '01'], ['item 20', '8102'], ['item 20[0]', '02'], ['item 21', '']])
    await expect('a24161438101056161f5', [[`$[h'61']`, '43810105'], [`$[h'61'].cbor`, '810105'], [`$[h'61'].cbor[0]`, '01'], ['$["a"]', 'f5']])
    await expect('a2616101616102', [['$["a"]', '01']])
  },
  async 'takes any path that an entry has'() {
    const deep = encode({ a: [1, { 'b"][."': new Uint8Array([1]), 2: [-1, 1.5, null] }], ['x'.repeat(60)]: new Map([[new Uint8Array([5]), 1], [[1], 2], [false, 3]]) })
    const [link, all, some] = await put_part('$', { hex: deep.toHex() })
    const { rows } = all._link._rows, seen = new Set
    all._link._read(1e4)
    for (const { i0, i1, i_end, start } of rows) {
      if (start) continue
      all.selection = { i0 }
      const { path } = all.selection
      assert.ok(!seen.has(path), path)
      seen.add(path)
      link.at = path
      assert.equal(hex_of(some), deep.slice(i0, i_end ?? i1).toHex(), path)
    }
    assert.ok(seen.size > 15)
  },
  async 'in malformed CBOR, a part goes on to the end, and shows the error'() {
    const [link, all, some] = await put_part('$[0]', { more: '<cbor-diag></cbor-diag>' }), diag = find('cbor-diag')
    for (const [hex, at, part, why] of [
      ['8282011c05', '$[0]', '82011c05', /reserved/i], ['8282011c05', '$[0][1]', '1c05', /reserved/i], ['8282011c05', '$[0][0]', '01', /^1 /], ['8282011c05', 4, '', /^$/],
      ['8201', '$', '8201', /truncated/], ['8201', '$[1]', '', /^$/], ['820163', 2, '63', /truncated/], ['8143820118', '$[0].cbor', '820118', /truncated/], ['ff', 0, 'ff', /./],
    ]) {
      all.cbor = hex
      link.at = at
      await settle()
      assert.equal(hex_of(some), part, `${hex} at ${at}`)
      assert.ok(why.test(text(diag)), `${hex} at ${at}: ${text(diag)}`)
    }
    all.cbor = '8201820203'; Object.assign(link, { at: 2, byteLength: 2 }); await settle()
    assert.ok(/truncated/.test(text(diag)), text(diag))
  },
  async 'random bytes at any offset throw nothing'() {
    const [link, all, some] = await put_part(0)
    for (let i = 0; i < 300; i++) {
      const u8 = crypto.getRandomValues(new Uint8Array(1 + i % 40))
      all.cbor = u8
      for (let at = 0; at <= u8.length; at++) {
        link.at = at
        if (some.cbor) assert.ok(u8.toHex().startsWith(hex_of(some), 2*at), `${u8.toHex()} at ${at}: ${hex_of(some)}`)
        some.selection = { i0: 0 }
      }
    }
  },
  async 'is as if that were all: offsets and paths, arrow keys, and what is saved'() {
    const [link, , some] = await put_part('$.content[2].cbor', { more: '<cbor-table></cbor-table>' })
    assert.equal(hex_of(some) + hex_of(link), 'a2616101616202a2616101616202')
    assert.ok(some.cbor_link === link && link.cbor_link === link)
    assert.equal($(some, 'i').textContent + $$(find('cbor-table'), '.offset').slice(1, 4).map(td => td.textContent), '00000000,0001,0003')
    some.selection = { i0: 6 }
    assert.equal(`${some.selection.i0} ${some.selection.path}`, '6 $["b"]')
    key($(some, '.panel'), 'ArrowRight')
    assert.equal(some.selection.i0, 6)
    for (let i = 0; i < 9; i++) key($(some, '.panel'), 'ArrowLeft')
    assert.equal(some.selection.i0, 0)
    assert.equal(some._u8.toHex(), 'a2616101616202') // what the button saves
  },
  async 'selecting and pointing go both ways'() {
    const [link, all, some] = await put_part('$.content[1]')
    for (const what of ['selection', 'hover']) {
      some[what] = { i0: 2 }
      assert.equal(`${all[what].i0} ${all[what].path}`, '8 $.content[1][4]')
      all[what] = { i0: 7 }
      assert.equal(some[what].path, '$.key(0)')
      all[what] = { i0: 11 }
      assert.equal(some[what], null)
      assert.equal(all[what].i0, 11, 'that the part has none takes nothing away')
      all[what] = { i0: 6, end: true }
      assert.equal(`${some[what].i0} ${some[what].end}`, '0 true')
      some[what] = null
      assert.equal(all[what], null)
      // in a byte string, it is all of that
      link.at = '$.content[2].cbor'
      some[what] = { i0: 3 }
      assert.equal(`${some[what].path} ${all[what].i0} ${all[what].path}`, '$["a"] 11 $.content[2]')
      all[what] = { i0: 11 }
      assert.equal(some[what], null)
      all[what] = null
      link.at = '$.content[1]'
    }
    $$(some, 'b')[3].click(); await settle()
    assert.equal(classes(all, 'selected') + classes(some, 'selected'), '423131423131')
    $$(all, 'b')[7].click(); await settle()
    assert.equal(classes(all, 'selected') + classes(some, 'selected'), '0404')
    over($$(some, 'b')[2]); await settle()
    assert.equal(classes(all, 'hover'), '423131')
    some.remove(); await settle() // from under the pointer
    assert.equal(all.hover, null)
  },
  async 'the error where CBOR is cut off is only in the part, unless both end there'() {
    const [link, all, some] = await put_part('$[0]', { hex: '82820102f5' })
    link.byteLength = 2 // 8201
    some.selection = { i0: 2 }
    assert.equal(`${some.selection.kind} ${all.selection}`, 'error null')
    all.cbor = '828201'; link.byteLength = null
    some.selection = { i0: 2 }
    assert.equal(`${hex_of(some)} ${some.selection.kind} ${all.selection.kind}`, '8201 error error')
  },
  async 'an event is once, from the part, and about it'() {
    const [link, all, some] = await put_part('$.content[2].cbor'), main = find('main'), seen = []
    const on_event = ({ type, target, detail: { entry, cbor, by } }) => seen.push(`${type.slice(5)} ${target.localName} ${entry?.path ?? cbor?.toHex()} ${by?.id}`)
    for (const name of ['cbor-select', 'cbor-hover', 'cbor-change']) main.addEventListener(name, on_event)
    $$(some, 'b')[3].click()
    over($$(some, 'b')[3])
    $(some, '.panel').dispatchEvent(new PointerEvent('pointerleave'))
    $$(all, 'b')[2].click()
    assert.equal(seen.splice(0).join(), 'select cbor-link $["a"] some,hover cbor-link $["a"] some,hover cbor-link undefined some,select main $.content[0] all')
    all.cbor = '8100'
    assert.equal(seen.splice(0).join(), 'change cbor-link undefined undefined,change main 8100 undefined')
    link.at = '$[0]'
    assert.equal(seen.splice(0).join(), 'change cbor-link 00 undefined')
    await settle()
    over($$(some, 'b')[0]); seen.length = 0
    link.remove() // from under the pointer
    assert.equal(`${seen} ${all.hover}`, 'hover main undefined  null')
  },
  async 'follows the message, and what at says, and is quiet while nothing is there'() {
    const [link, all, some] = await put_part('$[1]', { hex: '8201820203' })
    assert.equal(hex_of(some), '820203')
    some.selection = { i0: 1 }
    all.cbor = '83018205060a'
    assert.equal(hex_of(some) + some.selection, '820506null')
    some.selection = { i0: 2 }
    assert.equal(all.selection.path, '$[1][1]')
    for (const v of ['8101', null, 'zz']) {
      all.cbor = v; await settle()
      assert.equal(hex_of(some) + some.error + $(some, '.none').textContent, 'No CBOR yet')
    }
    find('main').dataset.cbor = '820102'; await settle()
    assert.equal(hex_of(some), '02')
    link.setAttribute('bytelength', '0'); await settle()
    assert.equal(hex_of(some) + link.byteLength, '0')
    link.byteLength = null; link.at = 0
    assert.equal(hex_of(some) + link.getAttribute('at') + link.hasAttribute('bytelength'), '8201020false')
    all.cbor = 'url:data:,%82%05%06'
    assert.ok(some._link.busy && undefined === some.cbor)
    await loaded(all)
    assert.equal(hex_of(some), '820506')
  },
  async 'is only to look at: setters throw, and what someone gives it is ignored, and never changes the message'() {
    const [link, all, some] = await put_part('$.content[1]', { more: '<cbor-input><select slot="samples"><option value=""></option><option value="05">5</option><option value="url:none">none</option></select></cbor-input>' })
    const input = find('cbor-input'), select = find('select'), events = [], same = async what => {
      await settle()
      assert.equal(`${[all, link, some, input].map(hex_of)} ${$(input, 'textarea').value} ${select.value}${input.error} ${events}`, `${SIGNED},a104423131,a104423131,a104423131 a1 04 42 31 31  `, what)
    }
    stage.addEventListener('cbor-change', ({ target }) => events.push(target.localName), { once: true })
    await same('at the start')
    link.insertAdjacentHTML('afterend', '<cbor-diag data-cbor="link:cbor-link"></cbor-diag>'); await settle()
    const mine = new Linker(link.appendChild(document.createElement('i')), () => {})
    mine.connect()
    for (const el of [link, some, input, find('cbor-diag'), mine]) for (const v of ['05', hex_u8('05'), null, 'zz', 'url:none', 5]) {
      assert.throws(() => { el.cbor = v }, TypeError)
      await same(`cbor = ${v}`)
    }
    mine.disconnect()
    some._link.give({ u8: hex_u8('05') }); await same('give')
    type(input, '05'); await same('typed')
    type(input, 'zz'); await same('typed, and bad')
    type_select(select, '05'); await same('a sample')
    type_select(select, 'url:none'); await same('a sample to load')
    await input.open_file(new Blob([hex_u8('05')])); await same('a file')
    const late = document.createElement('cbor-hex')
    late.cbor = '05'
    link.append(late); await same('set before it came')
    assert.equal(hex_of(late), 'a104423131')
    const bound = elements_with({ Hex }, { encode, decode }), early = document.createElement('early-hex')
    Object.assign(early, { cbor: '05', value: 5, tags: null })
    link.append(early)
    bound.define({ Hex: 'early-hex' }); await same('set before its tag was defined, which does not throw')
    assert.equal(hex_of(early) + early.tags, 'a104423131null') // the others are set
    assert.throws(() => { early.value = 5 }, TypeError)
    assert.equal(JSON.stringify(early.value), '{}') // a Map
    await same('value')
    const made = Object.assign(document.createElement('cbor-link'), { at: 0 })
    assert.throws(() => { made.cbor = '05' }, TypeError)
    link.dataset.cbor = 'link:main'; await same('a link: to the same')
  },
  async 'at may come and go'() {
    const { error } = console, seen = []
    console.error = (...args) => seen.push(args[0])
    try {
      stage.innerHTML = '<main data-cbor="820102"><cbor-link data-cbor="05"><cbor-hex></cbor-hex></cbor-link></main>'
      await settle()
      const link = find('cbor-link'), hex = find('cbor-hex')
      assert.equal(hex_of(hex) + link.at + link.byteLength, '05nullnull')
      link.removeAttribute('data-cbor'); link.at = '$[1]'; await settle()
      assert.equal(hex_of(hex), '02')
      link.dataset.cbor = '06'; await settle() // its own can't be both
      assert.ok(/^With at, /.test(hex.error) && undefined === hex.cbor, hex.error)
      link.at = null; await settle()
      assert.equal(hex_of(hex), '06')
      link.cbor = '07'
      assert.equal(hex_of(hex) + hex_of(find('main cbor-hex')), '0707')
      assert.ok(1 === seen.length && /With at/.test(seen[0]), seen.join())
    } finally { console.error = error }
  },
  async 'complains if there is nothing it could be a part of, also in a circle'() {
    const { error } = console, seen = []
    console.error = (...args) => seen.push(args[0])
    try {
      for (const html of ['<cbor-link at="0"><cbor-hex></cbor-hex></cbor-link>', '<cbor-link at="0" data-cbor="05"><cbor-hex></cbor-hex></cbor-link>',
        '<main data-cbor="05"><cbor-link at="0" data-cbor><cbor-hex></cbor-hex></cbor-link></main>',
        '<i><cbor-link at="0" id="a" data-cbor="link:#b"><cbor-hex></cbor-hex></cbor-link></i><i><cbor-link id="b" at="0" data-cbor="link:#a"></cbor-link></i>']) {
        stage.innerHTML = html; await settle()
        assert.ok(/^With at, /.test(find('cbor-hex').error) && seen.length && seen.every(s => /^cbor-link: With at, /.test(s)), `${html}: ${seen}`)
        seen.length = 0
      }
      // a circle that closes while there is something in it
      stage.innerHTML = '<cbor-link id="a" data-cbor="05"></cbor-link><cbor-link id="b" at="0" data-cbor="link:#a"></cbor-link>'; await settle()
      assert.equal(hex_of(find('#b')), '05')
      Object.assign(find('#a'), { at: 0 }).dataset.cbor = 'link:#b'; await settle()
      assert.ok(['#a', '#b'].every(id => /^With at/.test(find(id).error)))
      find('#a').at = null; find('#a').dataset.cbor = '06'; await settle()
      assert.equal(hex_of(find('#b')), '06')
      seen.length = 0
      stage.innerHTML = '<cbor-link at="0" data-cbor="link:<"></cbor-link>'; await settle()
      assert.ok(/^Not a selector/.test(find('cbor-link').error) && 1 === seen.length)
    } finally { console.error = error }
  },
  async 'by link:, a part is of what is elsewhere, and waits for it'() {
    stage.innerHTML = '<div data-cbor="05"><cbor-link at="$[1]" data-cbor="link:#message"><cbor-hex></cbor-hex></cbor-link></div><cbor-diag data-cbor="link:cbor-link"></cbor-diag>'
    await settle()
    const hex = find('cbor-hex'), diag = find('cbor-diag')
    assert.equal(hex_of(hex) + hex.error + $(hex, '.none').textContent, 'No CBOR yet')
    stage.insertAdjacentHTML('beforeend', '<cbor-input id="message" data-cbor="8201820203"></cbor-input>'); await settle()
    assert.equal(hex_of(hex) + hex_of(diag), '820203820203')
    type(find('#message'), '820506')
    assert.equal(hex_of(hex), '06')
    diag.selection = { i0: 0 }
    assert.equal(find('#message').selection.path, '$[1]')
    find('#message').remove(); await settle()
    assert.equal(hex_of(hex) + hex.error, '')
  },
  async 'a part may be in a part'() {
    const [, all, some] = await put_part('$.content[2]', { more: '<cbor-link id="in" at="$.cbor"><cbor-link id="inner" at=\'$["b"]\'><cbor-hex id="last"></cbor-hex></cbor-link></cbor-link>' })
    const last = find('#last'), seen = []
    assert.equal([all, some, find('#in'), last].map(hex_of).join(), `${SIGNED},47a2616101616202,a2616101616202,02`)
    stage.addEventListener('cbor-select', ({ target }) => seen.push(target.id), { once: true })
    last._link.select({ i0: 0 })
    assert.equal(`${find('#in').selection.path} ${some.selection.path} ${all.selection.path} ${seen}`, '$["b"] $ $.content[2] inner')
    all.selection = { i0: 15 }
    assert.equal(`${find('#in').selection.path} ${last.selection}`, '$["a"] null')
    assert.throws(() => { last.cbor = '05' }, TypeError)
    all.cbor = 'd28443a10126a10442313147a2616101616203420506'
    assert.equal(hex_of(last), '03')
  },
  async 'a cbor-scan in a part starts at its first entry, unless something else is selected'() {
    const [link, all] = await put_part('$.content[1]', { more: '<cbor-scan></cbor-scan>' }), scan = find('cbor-scan')
    assert.equal(`${scan.selection.path} ${all.selection.path}`, '$ $.content[1]')
    all.selection = { i0: 2 }
    link.at = '$.content[2].cbor'; await settle()
    assert.equal(`${scan.selection} ${all.selection.path}`, 'null $.content[0]')
  },
  async 'is never all of the message, when its tag is defined after those of the others'() {
    for (const tag of ['late-part', 'late-other']) {
      const shown = []
      customElements.define(`${tag}-hex`, class extends Hex { _update() { shown.push(hex_of(this)); super._update() } })
      stage.innerHTML = `<main data-cbor="820102"><${tag} at="$[1]"><${tag}-hex></${tag}-hex></${tag}><${tag} at="$[0]" data-cbor=" link:main"><${tag}-hex></${tag}-hex></${tag}></main>`
      await settle()
      assert.equal(`${[...new Set(shown)]}${find(`${tag}-hex`).error}`, '')
      if ('late-part' === tag) customElements.define(tag, class extends Link {})
      else customElements.define(tag, class extends HTMLElement {}) // then `at` is something of its own
      await settle()
      assert.equal([...new Set(shown)].join(), 'late-part' === tag ? ',02,01' : ',820102')
    }
    // `at` of cbor-details is something else
    stage.innerHTML = '<late-details id="own" data-cbor="820102" at="1"></late-details><p data-cbor="05"><late-details id="none" at="0"></late-details></p><cbor-hex data-cbor="link:#own"></cbor-hex><cbor-diag data-cbor="link:#none"></cbor-diag>'
    await settle()
    customElements.define('late-details', class extends Details {}); await settle()
    assert.equal(['#own', '#none', 'cbor-hex', 'cbor-diag'].map(id => hex_of(find(id))).join(), '820102,05,820102,05')
  },
  async 'is the same by any order of changes at once'() {
    const steps = {
      message: main => { main.dataset.cbor = '830102820506' }, cbor: main => { main.cbor = '83010282050607' }, b: () => { find('#b').dataset.cbor = '830405820708' },
      link: (_, link) => { link.dataset.cbor = 'link:#b' }, at: (_, link) => { link.at = '$[2]' }, size: (_, link) => { link.setAttribute('bytelength', '2') },
    }, names = Object.keys(steps)
    for (const a of names) for (const b of names) for (const c of ['', ...names]) {
      if (a === b || b === c || a === c) continue
      stage.innerHTML = '<cbor-hex id="main" data-cbor="820102"></cbor-hex><i id="b" data-cbor="83090a8207"></i><cbor-link at="$[1]" data-cbor="link:#main"><cbor-diag></cbor-diag></cbor-link>'
      const link = find('cbor-link'), diag = find('cbor-diag'), shown = async el => { await tick(0); await el.updateComplete; return `${hex_of(el)} ${text(el)}` }
      await shown(diag)
      for (const name of [a, b, c]) steps[name]?.(find('#main'), link)
      const at_once = hex_of(diag)
      const then = await shown(diag), fresh = link.cloneNode(true) // finds it anew
      stage.append(fresh)
      assert.equal(`${at_once} ${then}`, `${hex_of(fresh)} ${await shown(fresh.firstChild)}`, [a, b, c].join())
      assert.ok(hex_of(fresh) || ![a, b, c].some(name => ['message', 'cbor', 'link'].includes(name)), [a, b, c].join())
    }
  },
  async 'an earlier lookup that goes on is given up'() {
    const big = dense(3e5), [link, all, some] = await put_part('$[1]')
    stage.insertAdjacentHTML('beforeend', '<cbor-link id="other" at="$" data-cbor="link:main"></cbor-link>')
    const other = find('#other')
    const expect = async (change, hex) => {
      all.cbor = big
      link.at = '$[299999]'; other.at = '$'; other.at = '$[299999]' // the last takes as long, and begins later
      assert.ok(link._link.busy && other._link.busy)
      change()
      assert.equal(hex_of(some), hex)
      await part_done(other); await tick(30)
      assert.equal(hex_of(other) + hex_of(some), `8101${hex}`)
    }
    await expect(() => { link.at = '$[1]' }, '8101')
    await expect(() => { link.at = '$[9].x' ; link.at = 1e9 }, '')
    await expect(() => { link.dataset.cbor = '05'; link.at = null }, '05')
    stage.replaceChildren()
  },
  async 'what was under the pointer is so no longer once at changes'() {
    const [link, all, some] = await put_part('$.content[1]')
    over($$(some, 'b')[2])
    assert.equal(all.hover.path, '$.content[1][4]')
    link.at = '$.content[0]'
    assert.equal(`${some.hover} ${all.hover}`, 'null null')
    all.hover = { i0: 2 }; link.at = '$.content[0].cbor' // that of the page stays
    assert.equal(all.hover.path, '$.content[0]')
  },
  async 'what is selected in the part before it follows the message is no place in that'() {
    customElements.define('my-eager', class extends HTMLElement {
      link = new Linker(this, what => { if ('bytes' === what && 4 === this.link.cbor?.length) find('cbor-hex').selection = { i0: 0 } })
      connectedCallback() { this.link.connect() }
      disconnectedCallback() { this.link.disconnect() }
    })
    stage.innerHTML = '<main data-cbor="820102"><my-eager></my-eager><cbor-link at="$[1]"><cbor-hex></cbor-hex></cbor-link></main>'; await settle()
    find('my-eager').link.cbor = '83010203' // it hears of that first
    assert.equal(`${hex_of(find('cbor-hex'))} ${find('my-eager').link.selection} ${find('cbor-hex').selection}`, '02 null null')
  },
  async 'at of an element of your own is not for a part'() {
    customElements.define('my-src', class extends HTMLElement {
      link = new Linker(this, () => {}, true)
      connectedCallback() { this.link.connect() }
      disconnectedCallback() { this.link.disconnect() }
    })
    stage.innerHTML = '<main data-cbor="820102"><my-src at="$[1]" data-cbor="05"><cbor-hex></cbor-hex></my-src></main>'; await settle()
    const hex = find('cbor-hex')
    assert.equal(hex_of(hex), '05')
    hex.cbor = '06'
    assert.equal(hex_of(hex) + find('my-src').link.cbor.toHex(), '0606')
  },
  async 'cbor-edit in a part is only a cbor-table'() {
    const [link, all] = await put_part('$.content[1]', { more: '<cbor-edit></cbor-edit><cbor-table></cbor-table>' }), el = find('cbor-edit'), table = find('cbor-table'), events = []
    const rows = z => $$(z, 'tbody tr').map(tr => tr.textContent).join('|'), seen = z => $$(z, 'button, #keys, .note, #far, #help, #empty').filter(y => y.checkVisibility() && 'far' !== y.id).map(y => y.className || y.id || y.textContent).join() + ($(z, '#far')?.textContent ?? '')
    const same = what => {
      assert.equal(`${hex_of(all)} ${rows(el)} ${seen(el)} ${events}`, `${SIGNED} ${rows(table)} ${seen(table)} `, what)
      assert.equal(`${$(el, '.field')} ${$(el, '[role=status]').textContent} ${$$(el, '.cell, .tools').length}`, 'null  0', what)
    }
    stage.firstElementChild.addEventListener('cbor-change', ({ target }) => events.push(target.localName))
    same('at the start')
    assert.ok(/: step/.test($(table, '#keys').textContent) && $(table, '#keys').textContent === $(el, '#keys').textContent)
    const help = [el, table].map(z => { $(z, '.help').click(); const text = $(z, '#help').innerText; document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return text.replace(/\s+/g, ' ').trim() })
    assert.ok(/^Keys ↑ ↓ step .* Ends Show/.test(help[1]) && help[0] === help[1], help.join('|'))
    $$(el, 'tbody tr')[2].click(); await settle()
    assert.equal(`${selected(el)?.rowIndex} ${table.selection.path} ${all.selection.path}`, '3 $[4] $.content[1][4]')
    same('selected')
    for (const name of ['Enter', 'F2', 'Insert', 'Delete', 'Backspace']) { assert.ok(key(selected(el), name), 'left to the page'); await settle(); same(name) }
    for (const more of [{ key: 'z' }, { key: 'z', shiftKey: true }, { key: 'y' }]) { selected(el).dispatchEvent(new KeyboardEvent('keydown', { ctrlKey: true, bubbles: true, cancelable: true, ...more })); await settle(); same(more.key) }
    selected(el).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle(); same('a double click')
    for (const button of $$(el, '.bar button').slice(0, 2)) button.click()
    el.undo(); el.redo(); el._add(); el._remove(); await settle(); same('by a script')
    key(selected(el), 'ArrowUp'); await settle()
    assert.equal(all.selection.path, '$.content[1].key(0)')
    over($$(el, 'tbody tr')[2]); await settle()
    assert.equal(all.hover.path, '$.content[1][4]')
    link.at = '$.nowhere'; await settle()
    assert.equal(`${$(el, '[part=none]').checkVisibility()} ${$(el, '[part=none]').textContent} ${seen(el)}`, 'true No CBOR yet ', 'no empty document, to add to')
  },
  async 'cbor-edit can change again what is no longer a part, and the other way around'() {
    stage.innerHTML = '<main data-cbor="820102"><cbor-link data-cbor="820304"><cbor-edit></cbor-edit></cbor-link></main>'; await settle()
    const link = find('cbor-link'), el = find('cbor-edit'), main = find('main'), can = () => `${$(el, '.bar button').checkVisibility()} ${$$(el, '.tools').length} ${hex_of(el)}`
    const open = async () => { el.selection = { i0: 1 }; await settle(); key(selected(el), 'Enter'); await settle(); return $(el, '.field') }
    const write = async text => { const field = await open(); field.value = text; key(field, 'Enter'); await settle() }
    await write('7')
    assert.equal(can(), 'true 1 820704')
    ;(await open()).value = '8'
    $(el, '.bar .help').click()
    link.at = '$'; link.removeAttribute('data-cbor') // also while its field is open, and with a history
    await settle(); el.undo(); await settle()
    assert.equal(`${await open()} ${can()} ${$(el, '#help').matches(':popover-open')} ${main.dataset.cbor}`, 'null false 0 820102 false 820102')
    link.dataset.cbor = '820506'; link.at = null; await settle()
    await write('9')
    assert.equal(can(), 'true 1 820906')
    el.undo(); await settle()
    assert.equal(can(), 'true 1 820506')
    // moved out of a part, and into it
    link.removeAttribute('data-cbor'); link.at = '$[1]'; await settle()
    assert.equal(can(), 'false 0 02')
    main.append(el); await settle()
    await write('3')
    assert.equal(`${can()} ${hex_of(link)}`, 'true 1 820302 02')
    ;(await open()).value = '4'
    link.append(el); await settle(); el.undo(); await settle()
    assert.equal(`${$(el, '.field')} ${can()} ${hex_of(main.appendChild(document.createElement('cbor-hex')))}`, 'null false 0 02 820302')
  },
  async 'each edit of the message beside it updates the part, and what is selected next is so in both'() {
    for (const more of ['', '<cbor-scan></cbor-scan>']) {
      const [link, all, some] = await put_part('$[2]', { hex: '8300a1616101820506', more })
      find('main').append(document.createElement('cbor-edit')); await settle()
      const el = find('main > cbor-edit'), state = () => `${hex_of(all)} ${hex_of(some)} ${el.selection?.path ?? null} ${some.selection?.path ?? null} ${$$(el, 'tbody tr').indexOf(selected(el))}`
      const write = async (i0, text) => {
        el.selection = { i0 }; await settle()
        key(selected(el), 'Enter'); await settle()
        Object.assign($(el, '.field'), { value: text }); key($(el, '.field'), 'Enter'); await settle()
      }
      const press = async name => { key(selected(el), name); await settle() }
      await write(1, '"ab"') // before it, which moves it
      assert.equal(state(), '83626162a1616101820506 820506 $[0] null 1')
      await write(9, '300') // in it
      assert.equal(state(), '83626162a16161018219012c06 8219012c06 $[2][0] $[0] 7')
      el.undo(); await settle()
      assert.equal(state(), '83626162a1616101820506 820506 $[2][0] $[0] 7')
      el.undo(); await settle()
      assert.equal(state(), '8300a1616101820506 820506 $[0] null 1')
      el.redo(); el.redo(); await settle()
      assert.equal(state(), '83626162a16161018219012c06 8219012c06 $[2][0] $[0] 7')
      el.undo(); el.undo(); await settle()
      el.selection = { i0: 6 }; await settle(); await press('Delete') // what it shows
      assert.equal(`${hex_of(all)} ${hex_of(some)} ${some.error} ${some.selection}`, '8200a1616101   null')
      el.undo(); await settle()
      assert.equal(state(), '8300a1616101820506 820506 $[2] $ 6')
      el.selection = { i0: 2 }; await settle(); await press('Delete') // another is there now
      assert.equal(`${hex_of(all)} ${hex_of(some)}`, '8200820506 ')
      el.undo(); await settle()
      link.at = 6 // by an offset, which may now be that of nothing
      await write(1, '"abcd"')
      assert.equal(state(), '83' + '6461626364' + 'a1616101820506 a1616101 $[0] null 1')
      el.undo(); await settle()
      assert.equal(state(), '8300a1616101820506 820506 $[0] null 1')
      some.selection = { i0: 2 }; await settle() // and from the part to the editor
      await press('Backspace')
      assert.equal(state(), '8300a16161018105 8105 ' + state().split(' ').slice(2).join(' '))
      assert.equal(some.selection?.path ?? null, el.selection?.path.startsWith('$[2]') ? '$' + el.selection.path.slice(4) : null)
    }
  },
  async 'cbor-edit by a link: that finds nothing yet, in a part and beside it'() {
    stage.innerHTML = '<cbor-link data-cbor="link:#late" at="$[1]"><cbor-edit></cbor-edit></cbor-link><cbor-edit data-cbor="link:#late"></cbor-edit>'
    await settle()
    const [part, el] = stage.querySelectorAll('cbor-edit')
    const state = () => [part, el].map(z => `${hex_of(z)} ${!!$(z, '#empty')} ${$(z, '[part=none]').checkVisibility()} ${$(z, '.bar button').checkVisibility()}`).join(', ')
    const nothing = ' false true false,  false true true'
    assert.equal(state(), nothing)
    stage.insertAdjacentHTML('beforeend', '<i id="late" data-cbor=""></i>'); await settle()
    assert.equal(state(), ' false true false,  true false true', 'only what can be changed has the row to add to')
    $(el, '#empty .tools button').click(); await settle()
    const write = async text => { $(el, '.field').value = text; key($(el, '.field'), 'Enter'); await settle() }
    await write('hex:820102')
    assert.equal(state(), '02 false false false, 820102 false false true')
    el.selection = { i0: 2 }; await settle(); key(selected(el), 'Enter'); await settle()
    await write('zz') // no value: it stays open, and changes nothing
    assert.equal(`${state()} ${$(el, '.field').value} ${part.selection.path} ${$(part, '.field')}`, '02 false false false, 820102 false false true zz $ null')
    key(selected(el), 'Escape'); await settle()
    key(selected(el), 'Enter'); await settle(); await write('7')
    assert.equal(hex_of(part), '07')
    el.undo(); await settle()
    assert.equal(hex_of(part), '02')
    selected(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true })); await settle()
    assert.equal(hex_of(part), '07')
    find('#late').remove(); await settle()
    assert.equal(state(), nothing)
  },
  async 'moved or taken out, it follows again once it is back'() {
    const [link, all, some] = await put_part('$.content[1]')
    const rows = some._link._rows
    find('main').append(link); await settle()
    assert.ok(rows === some._link._rows, 'the same, so its elements stay as they are')
    some.selection = { i0: 1 }
    link.remove()
    all.cbor = 'd28443a10126a104426162'; await settle()
    assert.equal(hex_of(link), 'a104423131')
    stage.append(link); link.dataset.cbor = 'link:main'; await settle()
    assert.equal(hex_of(some), 'a104426162')
    const made = document.createElement('cbor-link')
    Object.assign(made, { at: '$.content[0].cbor', byteLength: 2 })
    find('main').append(made)
    assert.equal(hex_of(made), 'a101')
  },
  async 'a large message leaves the page responsive'() {
    const big = dense(3e5), [link, all, some] = await put_part('$[299999]')
    all.cbor = big
    assert.ok(some._link.busy)
    let longest = 0, turns = 0
    for (let t = performance.now(); some._link.busy; t = performance.now()) { await tick(0); turns++; longest = Math.max(longest, performance.now() - t) }
    assert.equal(hex_of(some), '8101')
    assert.ok(turns > 3 && longest < MAX_BLOCKED, `in ${turns} parts, and ${Math.round(longest)} ms at once`)
    all.cbor = '8101' // given up
    link.at = '$'; all.cbor = big; all.cbor = '05'
    assert.equal(hex_of(some), '05')
    all.cbor = big; await part_done(link)
    assert.equal(some.cbor?.length, big.length)
    all.cbor = encode([new Uint8Array(4e6), 1]); link.at = 4000006; await part_done(link)
    assert.equal(hex_of(some), '01')
    stage.replaceChildren()
  },
}

export const example = {
  async 'examples/cbor_scan.html opens what is after the #'() {
    stage.innerHTML = '<iframe src="../examples/cbor_scan.html#8201f5" width="1200" height="800"></iframe>'
    const frame = stage.firstElementChild
    await next_event(frame, 'load')
    await frame.contentWindow.customElements.whenDefined('cbor-scan') // define.js may take longer than the page
    const el = frame.contentDocument.querySelector('cbor-scan')
    await el.updateComplete
    assert.equal(status(el), '3 bytes, well-formed')
    frame.contentWindow.location.hash = '#b64:_-8='
    await until(() => 'ffef' === hex_of(el))
    assert.equal(hex_of(el), 'ffef')
    frame.contentWindow.location.hash = '#%zz'
    await until(() => el.error)
    assert.ok(/^Not hex/.test(el.error), el.error)
    stage.replaceChildren()
  },
}

const plain = el => $$(el, 'b').map(b => b.className)
export const cores = {
  'importing an element defines no tag'() { assert.equal(defined_by_import.join(), '') },
  async 'show their own data-cbor, and take cbor'() {
    for (const tag in CORES) {
      const box = await put(`<div data-cbor="05"><${tag} data-cbor=" 82 01 f5"></${tag}><${tag}></${tag}></div>`), [el, other] = box.children
      await set(el); await set(other)
      assert.equal(`${hex_of(el)} ${other.cbor}`, '8201f5 undefined', tag) // linked with nothing
      await set(el, { cbor: Uint8Array.of(7) })
      assert.equal(hex_of(el) + el.dataset.cbor, '07 82 01 f5')
      await set(el, { cbor: 'b64:_-8' })
      assert.bytes(el.cbor, 'ffef')
      for (const bad of ['8', 'b64:!!']) {
        await set(el, { cbor: bad })
        assert.ok(/^Not (hex|base64)/.test(el.error) && text_of(el).includes(el.error) && !el.cbor, tag)
      }
      for (const none of [null, undefined, '', 'hex:', '# 01', new Uint8Array(0)]) {
        await set(el, { cbor: none })
        assert.equal(`${el.error}${el.cbor}`, 'undefined')
      }
      assert.throws(() => { el.cbor = 5 }, TypeError)
      for (let i = 0; i < 100; i++) await set(el, { cbor: crypto.getRandomValues(new Uint8Array(1 + i % 60)) }) // bad CBOR throws nothing
    }
  },
  async 'properties set before the tag is defined are kept'() {
    for (const tag in CORES) {
      const el = document.implementation.createHTMLDocument().createElement(tag)
      el.cbor = hex_u8('8105')
      stage.replaceChildren(el)
      await el.updateComplete
      assert.bytes(el.cbor, '8105', tag)
    }
  },
  async 'bytes look as in the linked cbor-hex'() {
    for (const hex of ['82a1616101f5', '9f01616102ff', '8301a1616b1c02', '01820203a1616104', 'd8184382f505', '5f4101420203ff', 'ff', '8301', 'bf6161f97e00ff', '5f01ff'])
      assert.expect(plain(await put(`<core-hex data-cbor="${hex}"></core-hex>`)), plain(await put(`<cbor-hex data-cbor="${hex}"></cbor-hex>`)), hex)
  },
  async 'large input in parts, and responsive'() {
    const el = await put('<core-hex></core-hex>', { cbor: new Uint8Array(5000) }), [before, after] = $$(el, 'button')
    after.click(); await el.updateComplete
    assert.equal($$(el, 'b.k-uint.first').length, 5000 - 4096)
    assert.ok(!before.hidden && after.hidden)
    for (const tag in CORES) {
      const el = await put(`<${tag}></${tag}>`), t0 = performance.now()
      await set(el, { cbor: new Uint8Array(4e6).fill(0x81) })
      stage.getBoundingClientRect()
      assert.ok(performance.now() - t0 < MAX_BLOCKED, tag)
    }
    stage.replaceChildren()
  },
  async 'have the names of tags only if tags is set'() {
    const bytes = encode([new Date(0), new Uint8Array(100)]), el = await put('<core-diag max-bytes="4"></core-diag>', { cbor: bytes })
    assert.equal(text(el), diag(bytes, { max_bytes: 4 }))
    await set(el, { tags: { 0: 'mine' } })
    assert.equal(text(el), diag(bytes, { max_bytes: 4, tags: { 0: 'mine' } }))
    const table = await put('<core-table data-cbor="c001"></core-table>'), shown = () => $(table, 'tbody .value').textContent
    assert.equal(shown(), 'tag(0)')
    await set(table, { tags: diag_tags })
    assert.equal(shown(), 'tag(0) date and time string')
    await set(table, { tags: new Map([[0, 'mine']]) })
    assert.equal(shown(), 'tag(0) mine')
  },
  async 'table as the linked one'() {
    const look = el => $$(el, 'tbody tr').map(tr => tr.innerText).join('\n')
    assert.equal(look(await put('<core-table data-cbor="82a1616101f5"></core-table>')), look(await put('<cbor-table data-cbor="82a1616101f5"></cbor-table>')))
    const el = await put('<core-table data-cbor="8101" hide-ends></core-table>')
    assert.equal(getComputedStyle($(el, 'tr.end')).display, 'none')
  },
  async 'input fires cbor-change for what someone gives it'() {
    const el = await put('<core-input data-cbor="01"></core-input>')
    let changes = 0
    el.addEventListener('cbor-change', () => changes++)
    type(el, '82 01 f5 # yes'); await el.updateComplete
    assert.equal(hex_of(el) + changes + $(el, 'textarea').value, '8201f5182 01 f5 # yes')
    await el.open_file(new Blob([Uint8Array.of(5)])); await el.updateComplete
    assert.equal(hex_of(el) + changes + $(el, 'textarea').value, '05205')
    await set(el, { cbor: '01' }) // as data-cbor says already
    assert.equal(hex_of(el) + changes, '012')
    el.dataset.cbor = '01'; el.cbor = '02'; el.dataset.cbor = '01'
    assert.equal(hex_of(el), '01')
  },
}

export const updates = {
  async 'are made once for many changes, and not while out of the page'() {
    const el = await put('<cbor-hex data-cbor="01"></cbor-hex>'), { _update } = el
    let n = 0
    el._update = function () { n++; _update.call(this) }
    el.cbor = '02'; el.cbor = '03'; el.selection = { i0: 0 }; await settle()
    assert.equal(n, 1)
    el.cbor = '04'; el.remove(); await settle()
    assert.equal(n, 1)
    stage.append(el); await settle()
    assert.equal(n + classes(el, 'first'), '204')
  },
  async 'an element that is moved in the page shows the same part'() {
    stage.innerHTML = '<div><p></p><cbor-hex></cbor-hex></div>'
    const el = find('cbor-hex')
    await set(el, { cbor: new Uint8Array(9000) })
    $$(el, 'button')[1].click(); await el.updateComplete
    find('p').append(el); await settle()
    assert.equal($(el, 'b').dataset.i, '4096')
  },
  async 'the step of a path that someone chose keeps the focus'() {
    const el = await put('<cbor-details data-cbor="818101" at="2"></cbor-details>'), step = $$(el, 'button')[1]
    step.focus(); step.click(); await el.updateComplete
    assert.equal(el.selection.path + el.shadowRoot.activeElement?.textContent, '$[0][0]')
  },
  async 'details stay as they are while nothing in them changes'() {
    const el = await put('<cbor-details data-cbor="8101"></cbor-details>'), dd = $(el, 'dd')
    await set(el, { hover: { i0: 1 } })
    assert.ok($(el, 'dd') === dd)
    await set(el, { selection: { i0: 1 } })
    assert.ok($(el, 'dd') !== dd)
  },
}

const BOTH = ['cbor-hex', 'core-hex', 'cbor-diag', 'core-diag']
const panel_of = el => $(el, '.panel')
export const inline = {
  async 'is part of a sentence, in the size of its text'() {
    for (const tag of BOTH) {
      const p = await put(`<p style="font: 30px/2 serif">In CBOR, <${tag} inline data-cbor="8201f5"></${tag}>, and so on.</p>`), el = p.firstElementChild
      await settle()
      assert.ok(p.offsetHeight < 75, `${tag} ${p.offsetHeight}`) // one line, of 60 or a little more by another font
      assert.equal(getComputedStyle(panel_of(el)).fontSize, '30px')
      assert.ok(/mono/.test(getComputedStyle(panel_of(el)).fontFamily))
      for (const z of panel_of(el).querySelectorAll('b, span, div')) assert.equal(getComputedStyle(z).lineHeight, '60px', tag)
      assert.equal(panel_of(el).innerText.replaceAll('\u200b', ''), tag.endsWith('hex') ? '8201f5' : '[1, true]')
    }
  },
  async 'wraps with the text, after any byte but the last'() {
    for (const tag of BOTH) {
      const p = await put(`<p style="width: 300px; font: 16px serif">In CBOR, <${tag} inline></${tag}>, and so on.</p>`), el = p.firstElementChild
      await set(el, { cbor: encode(Array(40).fill(7)) }); await settle()
      assert.ok(panel_of(el).getClientRects().length > 3, tag)
      assert.ok(p.scrollWidth <= p.clientWidth, tag)
      if (!tag.endsWith('hex')) continue
      for (const b of $$(el, 'b')) assert.equal(b.getClientRects().length, 1)
      const range = document.createRange(), comma = el.nextSibling
      range.setStart(comma, 0); range.setEnd(comma, 1)
      for (let width = 100; width < 200; width++) { // the comma stays with the last byte
        p.style.width = `${width}px`
        assert.ok(Math.abs(range.getBoundingClientRect().bottom - $$(el, 'b').at(-1).getBoundingClientRect().bottom) < 10, `${tag} ${width}`)
      }
    }
  },
  async 'notation is on one line, without comments on where items end'() {
    const el = await put('<core-diag inline width="5"></core-diag>')
    for (const [hex, expected] of [['01820203a1616104', '1, [2, 3], {"a": 4}'], ['8118ff', '[255]'], ['d8184382f505', '/tag/ 24 (<< /embedded CBOR, 3 bytes/ [true, 5] >>)'],
      ['8301820203', '[1, [2, 3], /error at byte 5: truncated: at least 1 more byte needed/'], ['011c', '1, /error at byte 1: ']]) {
      await set(el, { cbor: hex })
      assert.ok('011c' === hex ? text(el).startsWith(expected) : expected === text(el), text(el))
    }
    await set(el, { cbor: dense(9000) })
    assert.ok(text(el).endsWith('…') && !$(el, 'button').hidden)
    await set(el, { cbor: encode(Array(60).fill(1000)) })
    assert.ok(!text(el).includes('\n'))
    el.removeAttribute('inline'); await el.updateComplete
    assert.equal(text(el), diag(encode(Array(60).fill(1000)), { width: 5 }))
  },
  async 'can be set and removed later'() {
    for (const tag of BOTH) {
      const el = await put(`<${tag} data-cbor="8201f5"></${tag}>`), look = () => [el, panel_of(el)].map(z => getComputedStyle(z).display).join() + $$(el, 'i').filter(i => i.offsetWidth).length + text_of(el)
      const all = () => [...panel_of(el).attributes].map(z => `${z.name}=${z.value}`).sort().join() + panel_of(el).innerHTML
      const before = look(), html = all()
      el.setAttribute('inline', ''); await el.updateComplete
      assert.ok(look().startsWith('inline,inline0'), look())
      el.removeAttribute('inline'); await el.updateComplete
      assert.equal(look(), before)
      assert.equal(all(), html, tag)
    }
  },
  async 'says in the sentence that there is nothing, or what is wrong'() {
    for (const tag of BOTH) for (const [attr, expected] of [['', 'No CBOR yet'], ['data-cbor="8"', 'Not hex: odd number of digits']]) {
      const p = await put(`<p style="font: 16px/2 serif">See <${tag} inline ${attr}></${tag}>.</p>`)
      await settle()
      assert.equal(`${p.offsetHeight} ${text_of(p.firstElementChild).slice(0, expected.length)}`, `32 ${expected}`) // one line
      assert.ok(panel_of(p.firstElementChild).hidden)
    }
  },
  async 'leaves its content to the name of a heading or link, by its role and without a label'() {
    for (const tag of ['cbor-hex', 'cbor-diag']) {
      const el = await put(`<${tag} inline data-cbor="8201f5"></${tag}>`), attrs = () => ['aria-label', 'aria-description'].map(name => /arrows select/.test(panel_of(el).getAttribute(name))).join()
      assert.equal(attrs(), 'false,true', tag)
      assert.ok(!panel_of(el).hasAttribute('aria-label') && 'code' === panel_of(el).role, 'Chrome takes nothing from inside a group')
      el.removeAttribute('inline'); await el.updateComplete
      assert.equal(attrs(), 'true,false', tag)
    }
  },
  async 'is a tab stop only where it takes keys'() {
    for (const tag of BOTH) for (const attr of ['', 'inline']) {
      const panel = panel_of(await put(`<${tag} ${attr} data-cbor="8201f5"></${tag}>`)), is_text = attr && tag.startsWith('core')
      assert.equal(`${panel.tabIndex} ${panel.getAttribute('role')} ${panel.hasAttribute('aria-label')}`, attr ? `${is_text ? -1 : 0} code false` : '0 group true', `${tag} ${attr}`)
      panel.focus()
      assert.equal(!!stage.firstElementChild.shadowRoot.activeElement, !is_text)
    }
  },
  async 'selection, arrow keys, the tooltip and the outline still work'() {
    const el = await put('<cbor-hex inline data-cbor="8201820203"></cbor-hex>'), at = name => $$(el, 'b').flatMap((b, i) => b.classList.contains(name) ? i : []).join()
    $$(el, 'b')[1].click(); await el.updateComplete
    key(panel_of(el), 'ArrowRight'); await el.updateComplete
    assert.equal(classes(el, 'selected') + classes(el, 'within'), '820203')
    over($$(el, 'b')[3]); await el.updateComplete
    assert.equal(tip(el)[1], '2')
    over($$(el, 'b')[2]); await el.updateComplete
    assert.equal(['top', 'bottom', 'left', 'right'].map(at).join('|'), '2,3,4|2,3,4|2|4')
  },
}

/** Clicks the button that saves, and gives what was downloaded, without a file: where there is no dialog, unless there is a `picker`. */
async function saved_by(el, picker) {
  const { createObjectURL, revokeObjectURL } = URL, { click } = HTMLAnchorElement.prototype, { setTimeout, showSaveFilePicker } = globalThis, log = []
  let blob, later
  try {
    URL.createObjectURL = z => { blob = z; log.push('made'); return 'blob:mine' }
    URL.revokeObjectURL = href => log.push(`revoked ${href}`)
    HTMLAnchorElement.prototype.click = function () { log.push(`${this.download} ${this.href}`) }
    globalThis.setTimeout = (fn, ms) => 6e4 === ms ? (later = fn, log.push('later')) : setTimeout(fn, ms)
    globalThis.showSaveFilePicker = picker
    $(el, '.save').click(); await until(() => later)
    later?.()
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL }); HTMLAnchorElement.prototype.click = click; Object.assign(globalThis, { setTimeout, showSaveFilePicker })
  }
  assert.equal(log.join(), 'made,data.cbor blob:mine,later,revoked blob:mine')
  assert.equal(blob.type, 'application/cbor')
  return new Uint8Array(await blob.arrayBuffer())
}
const has_save = el => !!$(el, '.save')?.checkVisibility()
export const save = {
  async 'saves all the bytes, also those not shown, and of malformed CBOR'() {
    for (const tag of ['cbor-hex', 'cbor-table']) {
      const el = await put(`<${tag}></${tag}>`)
      for (const bytes of [hex_u8('8201f5'), hex_u8('82011c'), hex_u8('000105').subarray(1, 2), dense(9000)]) {
        await set(el, { cbor: bytes })
        assert.bytes(await saved_by(el), bytes.toHex(), tag)
      }
    }
  },
  async 'selects nothing, and fires nothing'() {
    const box = await put('<div data-cbor="8201f5"><cbor-hex></cbor-hex><cbor-table></cbor-table></div>'), seen = []
    for (const name of ['cbor-select', 'cbor-change', 'cbor-hover']) box.addEventListener(name, () => seen.push(name))
    await settle()
    for (const el of box.children) { await saved_by(el); await settle(); assert.equal(`${el.selection} ${seen}`, 'null ') }
    box.firstElementChild.selection = { i0: 1 }
    for (const el of box.children) { await saved_by(el); await settle(); assert.equal(`${el.selection.i0} ${seen}`, '1 ') }
  },
  async 'keys on a button select nothing'() {
    for (const tag of ['cbor-hex', 'cbor-table']) {
      const el = await put(`<${tag}></${tag}>`, { cbor: new Uint8Array(9000) }), buttons = $$(el, 'button')
      el.addEventListener('cbor-select', () => assert.ok(false, tag))
      for (const z of buttons) for (const name of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) assert.ok(key(z, name), 'the page may scroll')
      await el.updateComplete
      assert.equal(el.selection, null)
      assert.ok(buttons.length > 1)
    }
  },
  async 'asks where to save, if the browser can'() {
    const { showSaveFilePicker } = globalThis, { createObjectURL } = URL, log = [], on_unhandled = ev => { ev.preventDefault(); log.push(`uncaught ${ev.reason.name}`) }
    addEventListener('unhandledrejection', on_unhandled)
    try {
      URL.createObjectURL = () => { log.push('downloaded'); return '#' }
      for (const tag of ['cbor-hex', 'cbor-table']) {
        const el = await put(`<${tag}></${tag}>`)
        let refuses, fails
        const picker = async ({ suggestedName, startIn }) => {
          assert.equal(startIn, 'downloads')
          log.push(suggestedName)
          await tick(1)
          el.cbor = '05' // while the dialog is open
          if (refuses) throw new DOMException('', refuses)
          const write = async blob => { if (fails) throw new DOMException('', fails); log.push(new Uint8Array(await blob.arrayBuffer()).toHex()) }
          return { createWritable: async () => ({ write, close: async () => { log.push('closed') } }) }
        }
        const click = async (expected, note) => {
          el.cbor = '8201f5'; log.length = 0
          globalThis.showSaveFilePicker = picker
          $(el, '.save').click()
          assert.equal(log.join(), 'data.cbor', 'asked at once, as that needs the click')
          await until(() => log.length >= expected.split(',').length)
          await tick(30) // nothing else comes
          assert.equal(log.join(), expected, note)
        }
        await click('data.cbor,8201f5,closed')
        fails = 'QuotaExceededError'
        await click('data.cbor,uncaught QuotaExceededError')
        for (refuses of ['AbortError', 'NotAllowedError']) await click('data.cbor', 'cancelled, or open already')
        refuses = 'SecurityError'
        el.cbor = '8201f5'
        assert.bytes(await saved_by(el, picker), '8201f5', 'downloaded')
      }
    } finally { removeEventListener('unhandledrejection', on_unhandled); globalThis.showSaveFilePicker = showSaveFilePicker; URL.createObjectURL = createObjectURL }
  },
  async 'does not follow a link around it'() {
    const a = await put('<a href="#nowhere"><cbor-hex inline show-save data-cbor="01"></cbor-hex></a>')
    let ev
    a.addEventListener('click', z => { ev = z })
    await settle(); await saved_by(a.firstElementChild)
    assert.ok(ev.defaultPrevented && '#nowhere' !== location.hash)
  },
  async 'saves what is in shared memory'() {
    const bytes = new Uint8Array(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer, 0, 3) // also in a page that is not isolated
    bytes.set([0x82, 1, 0xf5])
    assert.bytes(await saved_by(await put('<cbor-hex></cbor-hex>', { cbor: bytes })), '8201f5')
  },
  async 'is there by default, but not inline, nor without CBOR, and hide-save wins'() {
    for (const tag of ['cbor-hex', 'cbor-table']) for (const [attrs, shown] of [['', true], ['hide-save', false], ['show-save', true], ['show-save hide-save', false]]) {
      const el = await put(`<${tag} data-cbor="01" ${attrs}></${tag}>`)
      assert.equal(has_save(el), shown, `${tag} ${attrs}`)
      await set(el, { cbor: null })
      assert.ok(!has_save(el), tag)
    }
    for (const [attrs, shown] of [['', false], ['show-save', true], ['show-save hide-save', false]])
      assert.equal(has_save(await put(`<cbor-hex inline data-cbor="01" ${attrs}></cbor-hex>`)), shown, attrs)
    for (const tag of Object.keys(CORES)) assert.ok(!$(await put(`<${tag} data-cbor="01"></${tag}>`), '.save'), tag)
  },
  async 'has a name, a title and a part, and is large enough to hit'() {
    for (const html of ['<cbor-hex data-cbor="01"></cbor-hex>', '<cbor-table data-cbor="01"></cbor-table>', '<p style="font: 16px serif"><cbor-hex inline show-save data-cbor="01"></cbor-hex></p>']) {
      const el = await put(html), z = $(el.shadowRoot ? el : el.firstElementChild, '.save') ?? (await settle(), $(el.firstElementChild, '.save')), { width, height } = z.getBoundingClientRect()
      assert.ok(Math.min(width, height) >= 24, `${html} ${width} ${height}`)
      assert.equal([z.localName, z.type, z.textContent, z.title, z.getAttribute('part')].join(), 'button,button,,Save the bytes as a file,save')
    }
  },
  async 'in cbor-hex, covers no byte, does not scroll away, and takes no row'() {
    const el = await put('<cbor-hex hide-save data-cbor="8201f5"></cbor-hex>'), low = panel_of(el).offsetHeight
    el.removeAttribute('hide-save')
    if (!matchMedia('(pointer: coarse)').matches) assert.equal(panel_of(el).offsetHeight, low)
    for (const size of [5000, 0x10001]) for (const width of [0, 250, 300, 340, 400, 440, 470, 700]) {
      el.style.width = `${width}px`
      await set(el, { cbor: new Uint8Array(size) })
      $$(el, 'button')[1].click(); await el.updateComplete // with a button before the bytes
      const panel = panel_of(el), button = $(el, '.save'), box = panel.getBoundingClientRect(), icon = $(el, '.save span'), places = []
      for (panel.scrollTop = 0; ; panel.scrollTop += 150) {
        const at = button.getBoundingClientRect()
        places.push(Math.round(at.top - box.top))
        assert.ok(at.right <= box.left + panel.clientLeft + panel.clientWidth, `beside the scrollbar, ${width}`)
        assert.ok($$(el, 'b').every(b => b.getBoundingClientRect().right <= icon.getBoundingClientRect().left), `${width}`)
        if (places.length > 4) break
      }
      assert.equal(new Set(places).size, 1, places.join())
      assert.ok(places[0] < 10)
    }
  },
  async 'in cbor-table and cbor-edit, is last in the header, whatever its width'() {
    for (const tag of ['cbor-table', 'cbor-edit']) for (const width of [340, 1000]) {
      const el = await put(`<${tag} style="width: ${width}px" data-cbor="8201f5"></${tag}>`)
      const at = $(el, '.save').getBoundingClientRect(), box = el.getBoundingClientRect()
      assert.ok(at.right <= box.right && at.right > box.right - 8 && at.top >= box.top && at.bottom <= $(el, 'thead').getBoundingClientRect().bottom, `${tag} ${width}`)
      assert.ok([...$(el, '.bar').children].slice(0, -1).every(z => z.getBoundingClientRect().right <= at.left))
    }
  },
  async 'inline, is right after the bytes, and no line is higher'() {
    const p = await put('<p style="font: 16px/1.6 serif">See <cbor-hex inline data-cbor="8201f5"></cbor-hex>.</p>'), el = p.firstElementChild
    await settle()
    const high = p.offsetHeight
    el.setAttribute('show-save', '')
    const [at, last] = [$(el, '.save'), $$(el, 'b').at(-1)].map(z => z.getBoundingClientRect())
    assert.ok(at.left >= last.right && at.left < last.right + 5 && at.top < last.bottom && at.bottom > last.top)
    assert.ok(p.offsetHeight <= high + 1, `${p.offsetHeight} ${high}`)
    for (let z = $(el, '.save'); z !== panel_of(el); z = z.parentElement) assert.equal(getComputedStyle(z).position, 'static') // it scrolls with the text
    assert.bytes(await saved_by(el), '8201f5')
  },
  async 'cbor-scan has only that of the bytes, and takes hide-save'() {
    const el = await put('<cbor-scan data-cbor="8201f5"></cbor-scan>'), both = () => ['cbor-hex', 'cbor-table'].map(tag => has_save($(el, tag))).join()
    await settle()
    assert.equal(both(), 'true,false')
    el.setAttribute('hide-save', '')
    assert.equal(both(), 'false,false')
    el.removeAttribute('hide-save')
    assert.equal(both(), 'true,false')
    const hidden = await put('<cbor-scan data-cbor="01" hide-save></cbor-scan>'); await settle()
    assert.ok(!has_save($(hidden, 'cbor-hex')))
  },
}

const MINE = { 0: 'mine' }
const my = elements_with({ Scan, Input, Hex, Details, Diag, HexCore }, { encode, decode, tags: MINE })
const others = elements_with({ Scan, Hex, Table, DiagCore, InputCore }, { tags: null })
stage.innerHTML = '<with-scan data-cbor="c001"></with-scan>' // in the page before its parts have tags
const early_scan = stage.firstElementChild
my.define({ Scan: 'with-scan', Input: 'with-input', Hex: 'with-hex', Details: 'with-details', Diag: 'with-diag', HexCore: 'with-hex-core' })
others.define({ Hex: 'other-hex', DiagCore: 'other-diag', InputCore: 'other-input' })
export const bound = {
  async 'value encodes and decodes'() {
    for (const tag of ['with-input', 'with-hex', 'with-details', 'with-diag', 'with-scan', 'with-hex-core']) {
      const el = await put(`<${tag}></${tag}>`)
      assert.equal(el.value, undefined)
      const v = { a: [1, new Date(5)], b: new Set([2n]) }
      await set(el, { value: v })
      assert.bytes(el.cbor, encode(v).toHex(), tag)
      assert.ok(!el.hasAttribute('data-cbor'))
      assert.expect(el.value, decode(encode(v)))
      assert.ok(el.value !== el.value)
      await set(el, { value: null })
      assert.equal(`${hex_of(el)} ${el.value}`, 'f6 null')
      await set(el, { cbor: null })
      assert.equal(`${el.cbor} ${el.value}`, 'undefined undefined')
    }
  },
  async 'value is undefined for what can not be decoded, without an error'() {
    for (const hex of ['8201', '1c', '0102', 'ff']) {
      const el = await put(`<with-diag data-cbor="${hex}"></with-diag>`)
      assert.equal(`${hex_of(el)} ${el.value} ${el.error}`, `${hex} undefined `)
    }
    const el = await put('<with-diag data-cbor="8"></with-diag>')
    assert.ok(undefined === el.value && /^Not hex/.test(el.error))
  },
  async 'value needs an encoder, and a decoder'() {
    for (const tag of ['other-hex', 'other-diag', 'other-input']) for (const cbor of ['01', '']) {
      const el = await put(`<${tag} data-cbor="${cbor}"></${tag}>`)
      assert.throws(() => el.value, TypeError)
      assert.throws(() => { el.value = 1 }, TypeError)
      assert.equal(el.dataset.cbor, cbor)
    }
  },
  async 'value of a linked element is for the group, as cbor is'() {
    const box = await put('<div data-cbor="05"><with-diag></with-diag><cbor-hex></cbor-hex></div>'), [el, hex] = box.children
    assert.equal(el.value, 5)
    el.value = [6]
    assert.equal(hex_of(hex), '8106')
    const input = await put('<with-input></with-input>')
    type(input, '82 01 02')
    assert.expect(input.value, [1, 2]) // what someone typed
  },
  async 'value set before the tag is defined is kept'() {
    const el = document.implementation.createHTMLDocument().createElement('with-hex')
    el.value = [5]
    stage.replaceChildren(el)
    await el.updateComplete
    assert.bytes(el.cbor, '8105')
  },
  async 'the originals stay as they are, and two configurations share a page'() {
    stage.innerHTML = '<div data-cbor="c001"><cbor-hex></cbor-hex><with-hex></with-hex><other-hex></other-hex></div>'
    await settle()
    const [original, one, two] = stage.firstElementChild.children
    one.selection = { i0: 0 }
    assert.equal([original, one, two].map(el => el.selection.text).join(), 'tag(0) date and time string,tag(0) mine,tag(0)') // linked
    over($$(one, 'b')[0]); await settle()
    assert.equal(tip(one)[1], 'tag(0) mine')
    assert.ok(!('value' in original) && original.tags === diag_tags && null === two.tags)
    assert.ok(one instanceof Hex && one instanceof my.Hex && !(two instanceof my.Hex))
  },
  async 'Scan is made of those given with it, or else of the original ones'() {
    const scan = await put('<with-scan data-cbor="c001"></with-scan>'), names = el => $$(el, '[part]').filter(z => z.shadowRoot).map(z => z.localName).join()
    assert.equal(names(scan), 'with-input,with-hex,with-details,cbor-table')
    assert.ok(details($(scan, 'with-details')).endsWith('tag(0) mine'))
    assert.equal(rows(scan)[0], '0000 1 c0  tag(0) mine') // that of the original has the names too
    assert.equal(names(await put('<cbor-scan></cbor-scan>')), 'cbor-input,cbor-hex,cbor-details,cbor-table')
    assert.ok(Scan.parts.Hex === Hex && my.Scan.parts.Hex === my.Hex && my.Scan.parts.Table === Table && 'Details,Hex,Input,Table' === Object.keys(my.Scan.parts).sort().join() && others.Scan.parts.Table === others.Table)
    assert.throws(() => new others.Scan, TypeError) // without a tag
  },
  async 'define gives the parts of Scan their tags first'() {
    stage.replaceChildren(early_scan); await settle()
    assert.ok(early_scan._parts?.length === 4, 'it could not be constructed')
    assert.equal(rows(early_scan)[0], '0000 1 c0  tag(0) mine')
  },
  async 'define throws for a tag that is taken, and for no such class'() {
    assert.equal(assert.throws(() => others.define({ Scan: 'cbor-scan' })).name, 'NotSupportedError')
    assert.ok(!customElements.getName(others.Scan) && customElements.get('cbor-scan') === Scan && !customElements.get('cbor-scan-2'))
    assert.throws(() => others.define({ Hx: 'my-hx' }), TypeError)
  },
}

/** In a frame, as it has no tags yet: what each `define.js?query` gives, one after the other. Its URLs are relative to this page. */
// By a full URL, as WebKitGTK 2.52 can't resolve a relative one in a srcdoc
async function in_frame(html, ...queries) {
  stage.innerHTML = '<iframe width="1200" height="800"></iframe>'
  const frame = stage.firstElementChild
  frame.srcdoc = `<!DOCTYPE html>${html}<script type="module">
    window.seen = []
    for (const query of ${JSON.stringify(queries)}) window.seen.push(await import('${new URL('../src/elements/define.js', import.meta.url)}' + query).then(() => 'ok', err => err.name))
    window.done = true
  </script>`
  await next_event(frame, 'load')
  const page = frame.contentWindow
  await until(() => page.done)
  const tags = [...TAGS, ...queries.flatMap(query => [...new URLSearchParams(query).values()])].filter(tag => tag && page.customElements.get(tag))
  return { page, seen: page.seen.join(), tags: [...new Set(tags)].sort().join(),
    files: page.performance.getEntriesByType('resource').map(({ name }) => name.split('/').at(-1)).filter(name => /^(details|diag|edit|hex|input|scan|table|with)(_core)?\.js$/.test(name)).sort().join() }
}
export const define_js = {
  async 'defines only the elements that are named, and loads no others'() {
    const { page, seen, tags, files } = await in_frame('<cbor-hex data-cbor="8201f5"></cbor-hex><my-diag data-cbor="05"></my-diag>', '?hex&diag=my-diag')
    assert.equal(`${seen} ${tags} ${files}`, 'ok cbor-hex,my-diag diag.js,diag_core.js,hex.js,hex_core.js')
    const [hex, diag] = ['cbor-hex', 'my-diag'].map(tag => page.document.querySelector(tag))
    await hex.updateComplete; await diag.updateComplete
    assert.equal(hex_of(hex) + hex_of(diag), '8201f505')
  },
  async 'has the -core elements too'() {
    const { page, seen, files } = await in_frame('', '?hex-core=my-hex&input-core')
    assert.equal(`${seen} ${files}`, 'ok hex_core.js,input_core.js')
    assert.ok(page.customElements.get('my-hex') && page.customElements.get('cbor-input-core'))
  },
  async 'scan brings the others that it needs'() {
    const { page, seen, tags } = await in_frame('<cbor-scan data-cbor="82a1616101f5"></cbor-scan>', '?scan')
    assert.equal(`${seen} ${tags}`, 'ok cbor-details,cbor-hex,cbor-input,cbor-scan,cbor-table')
    const el = page.document.querySelector('cbor-scan')
    await el.updateComplete
    assert.equal(status(el), '6 bytes, well-formed')
    $$(table(el), 'tbody tr')[3].click(); await tick(10)
    assert.equal(classes($(el, '[part=hex]'), 'selected'), '01')
  },
  async 'scan leaves names that are given, by the same script or one before it'() {
    assert.equal((await in_frame('', '?scan=my-scan&hex=my-hex')).tags, 'cbor-details,cbor-input,cbor-table,my-hex,my-scan')
    const { seen, tags } = await in_frame('', '?hex&table=my-table', '?scan')
    assert.equal(`${seen} ${tags}`, 'ok,ok cbor-details,cbor-hex,cbor-input,cbor-scan,my-table')
  },
  async 'without names, defines all, by their own tags'() {
    const all = [...TAGS, 'cbor-link', ...['diag', 'hex', 'input', 'table'].map(name => `cbor-${name}-core`)]
    for (const query of ['', '?']) {
      const { page, seen } = await in_frame('<div data-cbor="8201f5"><cbor-hex></cbor-hex><cbor-scan></cbor-scan></div>', query)
      assert.equal(`${seen} ${all.filter(tag => !page.customElements.get(tag))}`, 'ok ')
      assert.equal(status(page.document.querySelector('cbor-scan')), '3 bytes, well-formed')
    }
  },
  async 'without names, skips what is taken'() {
    const taken = tag => `<script>customElements.define("${tag}", class extends HTMLElement {})</script>`
    const missing = ({ page }) => [...TAGS, 'cbor-link', ...['diag', 'hex', 'input', 'table'].map(name => `cbor-${name}-core`)].filter(tag => !page.customElements.get(tag)).join()
    let z = await in_frame(taken('cbor-diag') + '<cbor-scan data-cbor="8201f5"></cbor-scan>', '')
    assert.equal(`${z.seen} ${missing(z)}`, 'ok ')
    assert.equal(status(z.page.document.querySelector('cbor-scan')), '3 bytes, well-formed')
    z = await in_frame(taken('cbor-hex'), '')
    assert.equal(`${z.seen} ${missing(z)}`, 'ok cbor-scan', 'it needs a tag for Hex')
    z = await in_frame('<cbor-scan data-cbor="8201f5"></cbor-scan>', '?hex=my-hex', '') // a class has only one tag
    assert.equal(`${z.seen} ${missing(z)}`, 'ok,ok cbor-hex')
    assert.equal(status(z.page.document.querySelector('cbor-scan')), '3 bytes, well-formed')
    z = await in_frame('', '', '?')
    assert.equal(`${z.seen} ${missing(z)}`, 'ok,ok ', 'loaded twice')
  },
  async 'throws for a wrong name, one twice, and a tag that is taken'() {
    for (const query of ['?hx', '?hex&hx', '?toString', '?hex=a-a&hex=b-b']) {
      const { seen, tags, files } = await in_frame('', query)
      assert.equal(`${seen} ${tags}${files}`, 'TypeError ', query)
    }
    const { page, seen, tags } = await in_frame('<script>customElements.define("cbor-hex", class extends HTMLElement {})</script>', '?hex', '?scan', '?diag=my-diag')
    assert.equal(`${seen} ${tags}`, 'NotSupportedError,NotSupportedError,ok cbor-hex,my-diag')
    assert.ok(!page.customElements.get('cbor-hex-2'))
    stage.replaceChildren()
  },
}
