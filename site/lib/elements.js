// components.html: in each .try, a link to a page of examples/elements/ becomes an editor with that page, beside what it shows.
//
// Each runs in an iframe, as a tag can only be defined once in a page. It has no Run button: an edit shows soon after.
import { create_editor } from './editor.js'

const WAIT = 500 // ms after the last key
const CDN = document.getElementById('cdn').textContent, OURS = import.meta.resolve('cbor-atoms/')

/**
 * The page for the frame. In front, without a new line, so that lines keep their numbers: a base, for links as `#x`, which else lead to
 * the page here; and what tells of errors there, with `run`, as the last ones may come once the next page is on its way.
 */
const for_frame = (code, run) => {
  let doctype = /^\s*<!doctype[^>]*>/i.exec(code)?.[0] ?? ''
  return `${doctype}<base href="about:srcdoc"><script>for (let type of ['error', 'unhandledrejection']) addEventListener(type, ev => frameElement.on_problem(ev, ${run}), true)</script>`
    + code.slice(doctype.length).replaceAll(CDN, OURS)
}

async function start(box) {
  let link = box.querySelector('a'), name = link.textContent
  let response = await fetch(link.href)
  if (!response.ok) return // the link stays
  // there the library is beside it, so that the file also works by itself
  let source = (await response.text()).trimEnd().replaceAll('../../src/', CDN), timer, runs = 0

  box.innerHTML = `<div class="bar"><button type="button" aria-label="Reset ${name}">Reset</button><wa-copy-button copy-label="Copy ${name}"></wa-copy-button></div>
    <div class="editor"></div>
    <div class="shown"><iframe loading="lazy" title="What ${name} shows"></iframe><p class="error" role="alert" hidden></p></div>`
  let [bar, reset, copy, side, frame, problem] = box.querySelectorAll('.bar, button, wa-copy-button, .editor, iframe, .error')
  bar.prepend(link)

  function run() {
    clearTimeout(timer)
    problem.hidden = true
    frame.srcdoc = for_frame(editor.code, ++runs)
  }
  frame.onload = () => fit(frame)
  frame.on_problem = ({ type, message, reason, target }, run) => {
    if (run !== runs || !problem.hidden) return // the first is usually the cause of the others
    problem.textContent = ('error' !== type ? `Uncaught ${reason}` : message ?? `Can't load ${target.src || target.href || 'what the script imports'}`).replaceAll(OURS, CDN)
    problem.hidden = false
  }
  reset.onclick = () => { editor.code = source; run() }

  const editor = create_editor(side, { code: source, label: `HTML of ${name}`, kind: 'html', on_change(code) {
    copy.value = code
    clearTimeout(timer)
    timer = setTimeout(run, WAIT)
  } })
  copy.value = source
  run()
  await new Promise(ok => frame.addEventListener('load', ok, { once: true }))
}

/** Gives the frame the height of its page, and our choice of light or dark. */
function fit(frame) {
  let { contentDocument: doc, contentWindow: win } = frame, timer
  if (!doc?.documentElement) return // it went to another site, or has nothing left
  frame.has_both = /light dark|dark light/.test(getComputedStyle(doc.documentElement).colorScheme)
  set_scheme(frame)
  // so that contents.js knows that the reader is busy
  for (let type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) win.addEventListener(type, () => dispatchEvent(new Event(type)), { passive: true })
  const set = () => { if (doc === frame.contentDocument) frame.style.height = `${Math.ceil(doc.documentElement.getBoundingClientRect().height)}px` }
  new win.ResizeObserver(() => {
    clearTimeout(timer)
    // less only after a while: a page is low until its elements are defined, and all below it would jump
    if (doc.documentElement.offsetHeight > frame.clientHeight) requestAnimationFrame(set) // not now, as that is an error for a page that is as high as its window
    else timer = setTimeout(set, 200)
  }).observe(doc.documentElement)
}

/** Only for a page that has both. Most browsers do this by the color-scheme of the iframe, but Safari doesn't. */
function set_scheme(frame) {
  let root = frame.contentDocument?.documentElement
  if (root && frame.has_both) root.style.colorScheme = getComputedStyle(frame).colorScheme
}
new MutationObserver(() => document.querySelectorAll('.try iframe').forEach(set_scheme))
  .observe(document.documentElement, { attributeFilter: ['class'] })

Promise.allSettled([...document.querySelectorAll('.try')].map(start))
