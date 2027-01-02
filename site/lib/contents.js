// For {{contents}}, the links to the headings of the page: marks where one is, and closes the list after a choice.

const box = document.querySelector('.contents details'), [summary, current] = box.querySelectorAll('summary, summary span')
const list = box.querySelector('ul'), links = [...list.querySelectorAll('a')], headings = links.map(a => document.getElementById(a.hash.slice(1)))

const wide = matchMedia(document.body.matches('.page-components') ? 'not all' : '(min-width: 98rem)') // as in contents.css
wide.onchange = () => { box.open = wide.matches }
wide.onchange()
addEventListener('click', ev => { if (!wide.matches && !summary.contains(ev.target)) box.open = false })
addEventListener('keydown', ev => {
  if ('Escape' !== ev.key || wide.matches || !box.open) return
  box.open = false
  summary.focus()
})

/** Marks the section that one is in. Near the end of the page that is ever lower in the window, as the last headings can't get to its top. */
function mark() {
  let { scrollHeight, clientHeight } = document.documentElement, limit = Math.max(100, clientHeight - (scrollHeight - clientHeight - scrollY))
  let at = is_there && links.find(a => a.hash === location.hash) || links[headings.findLastIndex(h => h.getBoundingClientRect().top < limit)]
  if (at?.ariaCurrent) return
  for (let a of links) a.ariaCurrent = a === at ? 'location' : null
  current.textContent = at?.textContent ?? ''
  show()
}
/** Scrolls the list, but not the page, to the marked link. */
function show() {
  let at = list.querySelector('[aria-current]')
  if (at) list.scrollTop = at.offsetTop - list.clientHeight / 2
}
box.addEventListener('toggle', show)

// What is above a heading may get another height after one went there, as while the editors load. Then go there again, once that is over,
// unless the reader did something since. What they do inside a frame is not heard here: elements.js passes that on.
let is_there = !!location.hash && 'navigate' === performance.getEntriesByType('navigation')[0]?.type, timer // after a reload the browser knows the place
function settle() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (is_there) document.querySelector(':target')?.scrollIntoView()
    mark()
  }, 300)
}
for (let type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(type, () => { is_there = false }, { passive: true })
addEventListener('click', ev => {
  if (!ev.target.closest('a[href^="#"]') || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
  is_there = true
  settle()
})
addEventListener('scroll', mark, { passive: true })
new ResizeObserver(settle).observe(document.querySelector('main'))
mark()
