// On every page: the library for the console, the switch between light and dark, and the components of Web Awesome.

const old = [
  ['Uint8Array.fromHex', Uint8Array.fromHex], ['Uint8Array.fromBase64', Uint8Array.fromBase64],
  ['DataView.prototype.getFloat16', DataView.prototype.getFloat16],
].flatMap(([name, has]) => has ? [] : name)
if (old.length) {
  let note = document.getElementById('old')
  note.textContent = `This browser is too old for some of cbor-atoms: it has no ${old.join(', ')}. The library needs Chrome 140, Firefox 133 or Safari 18.2.`
  note.hidden = false
}

// Without await, so that nothing waits for it
globalThis.cbor_atoms = import('cbor-atoms')

console.log(`%ccbor-atoms%c is on this page. Try:

  const { encode, decode, diag } = await cbor_atoms
  encode({ a: [1, true] }).toHex()
  diag.diag_log(encode(new Set([1, 'two'])))

COSE has modules of its own:

  const { cose_sign1, cose_verify1 } = await import('cbor-atoms/cose/tag_18_COSE_Sign1.js')
`, 'font-weight: bold', '')

import('../vendor/webawesome.js')

//////////////////////////////////////////////////////
// Light and dark

const THEMES = ['', 'light', 'dark'], button = document.getElementById('theme')
let theme = ''
try { theme = localStorage.getItem('cbor-atoms-theme') ?? '' } catch {} // throws where storage is blocked

function show_theme() {
  button.textContent = `Theme: ${theme || 'auto'}`
  button.title = `Colors: ${{light: 'light', dark: 'dark'}[theme] ?? 'as the system has them'}. Click to change`
}
button.onclick = () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
  globalThis.set_theme(theme)
  try { theme ? localStorage.setItem('cbor-atoms-theme', theme) : localStorage.removeItem('cbor-atoms-theme') } catch {}
  show_theme()
}
show_theme()
button.hidden = false
