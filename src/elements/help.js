// The `?` of `<cbor-table>` and `<cbor-edit>`, and the help that it shows
import { h } from './core.js'

/** What can be typed or pressed, what that is or does, and the kind whose color it has. @typedef {[term: string, what: string, kind?: string]} HelpItem */

/** @type {(text: string, title: string, onclick: (ev: MouseEvent) => void, name?: string) => HTMLButtonElement} */
export const button_of = (text, title, onclick, name = text) => h('button', {type: 'button', textContent: text, title, ariaLabel: name, onclick})

/** @param {HelpItem[]} list */
export const terms_of = list => list.flatMap(([term, what, kind]) => [h('dt', {className: kind ? `k-${kind}` : '', textContent: term}), h('dd', {textContent: what})])

/** The same in one text, for a screen reader. @param {HelpItem[]} list */
export const line_of = list => list.map(([term, what]) => `${term}: ${what}`).join('; ')

// `#help` is in the top layer, or what scrolls around it would cut it off
export const help_css = `
  #help { position: fixed; inset: auto; margin: 0; padding: .5rem .75rem; box-sizing: border-box; width: min(32rem, 100vw - 8px); overflow: auto;
    color: var(--_fg); background: var(--_panel); border: 1px solid var(--_dim); border-radius: var(--_radius); box-shadow: 0 2px 10px #0004; }
  #help strong { display: block; margin-bottom: .25rem; border-bottom: 1px solid var(--_dim); }
  #help p { margin: 0; }
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); overflow-wrap: anywhere; gap: .1rem .75rem; align-items: baseline; margin: 0 0 .5rem; }
  dt { font: var(--_mono); } dd { margin: 0; }
`

/** One popup, which any of its buttons shows, beside that button. */
export class Help {
  /**
   * @param {ShadowRoot} root
   * @param {() => void} on_press   after a click on a button, and before Escape hides the help
   * @param {Node[]} children
   */
  constructor(root, on_press, ...children) {
    this._root = root
    this._on_press = on_press
    /** @type {HTMLElement | undefined} the button whose help is there */
    this.asked = undefined
    this._pinned = false // whether that stays, by a click
    this._timer = 0
    this._off = new AbortController
    this.el = h('div', {id: 'help', part: 'help', popover: 'manual', onmousedown: (/** @type {Event} */ ev) => ev.preventDefault(), // the focus stays
      onpointerenter: () => clearTimeout(this._timer), onpointerleave: () => this._hide_soon()}, ...children)
    root.append(this.el)
  }

  /** It shows the help while it is pointed at or has the focus by a key, and keeps it after a click. */
  button() {
    let button = button_of('?', '', () => {
      this._show(button)
      this._pinned = true
      this._on_press()
    }, 'Help')
    button.className = 'help'
    button.setAttribute('aria-describedby', 'help')
    return Object.assign(button, {
      onmousedown: (/** @type {Event} */ ev) => ev.preventDefault(), // the focus stays, as in a field
      // Once the pointer rests here, and only if it moved: a field may open right below it
      onpointermove: (/** @type {PointerEvent} */ ev) => {
        if ('touch' === ev.pointerType) return
        clearTimeout(this._timer)
        this._timer = setTimeout(() => { if (button.checkVisibility()) this._show(button) }, 150) // it may be gone with its field
      },
      onpointerleave: () => this._hide_soon(),
      onfocus: () => { if (button.matches(':focus-visible')) this._show(button) },
      onblur: () => this._hide_soon(),
    })
  }

  /** @param {HTMLElement} button */
  _show(button) {
    clearTimeout(this._timer)
    if (button === this.asked) return
    this.hide()
    this.asked = button
    this.el.showPopover()
    this.place()
    let {signal} = this._off = new AbortController, options = {signal, capture: true}
    document.addEventListener('keydown', ev => { // the focus may be anywhere. Nothing else is closed by this key
      if ('Escape' !== ev.key || ev.isComposing) return
      if (!button.checkVisibility()) return this.hide() // the key is for something else
      ev.preventDefault()
      ev.stopImmediatePropagation()
      this._on_press()
      this.hide()
    }, options)
    document.addEventListener('pointerdown', ev => {
      let path = ev.composedPath()
      if (!path.includes(button) && !path.includes(this.el)) this.hide()
    }, options)
    // It goes once the button is out of view, also with what is around that, such as a dialog that closes
    let was_seen = false // it may still have to scroll into view, by the focus
    let seen = new IntersectionObserver(list => {
      if (list.at(-1)?.isIntersecting) was_seen = true
      else if (was_seen || !button.checkVisibility()) this.hide()
    })
    seen.observe(button)
    signal.addEventListener('abort', () => seen.disconnect())
    for (let type of ['scroll', 'resize']) addEventListener(type, () => this.place(), options)
  }

  /** Below the button, or above it where there is more room, and never over it. */
  place() {
    let button = this.asked, {style} = this.el
    if (!button) return
    style.maxHeight = ''
    let {top, bottom, right} = button.getBoundingClientRect(), {width, height} = this.el.getBoundingClientRect()
    let {offsetTop, height: seen} = /** @type {VisualViewport} */ (visualViewport) // without the keyboard of a phone
    let above = top - offsetTop - 8, below = offsetTop + seen - bottom - 8, is_above = height > below && above > below
    let room = Math.max(64, Math.min(height, is_above ? above : below))
    style.maxHeight = `${room}px`
    style.top = `${is_above ? top - 4 - room : bottom + 4}px`
    style.left = `${Math.max(4, Math.min(right, document.documentElement.clientWidth - 4) - width)}px`
  }

  /** Unless the pointer comes to it, or back. */
  _hide_soon() {
    clearTimeout(this._timer)
    this._timer = setTimeout(() => { if (!this._pinned && this._root.activeElement !== this.asked) this.hide() }, 300)
  }
  hide() {
    clearTimeout(this._timer)
    this._off.abort()
    this.asked = undefined
    this._pinned = false
    this.el.hidePopover()
  }
  /** If its button is gone. */
  hide_lost() { if (!this.asked?.isConnected) this.hide() }
}
