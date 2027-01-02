// The button of `<cbor-hex>` and `<cbor-table>` that saves the bytes as a file. Each puts it where it has room.
import { h } from './core.js'

/** @import { Core } from './core.js' */

/** The icon, an arrow down to a line, is a border, as those also show in forced colors. Needs the variables of `linked_css`. */
export const save_css = `
  :host { --_save: 1.75rem; }
  @media (pointer: coarse) { :host { --_save: 2.5rem; } }
  .save { width: var(--_save); height: var(--_save); padding: 0; border: 0; border-radius: var(--_radius); background: none;
    color: var(--_dim); font-size: 1rem; cursor: pointer; }
  .save:hover { color: var(--_fg); background: var(--_within); }
  .save span { display: block; width: .9em; margin: auto; border-top: .9em solid; clip-path: polygon(43% 0, 57% 0, 57% 40%, 80% 40%, 50% 72%,
    50% 86%, 95% 86%, 95% 100%, 5% 100%, 5% 86%, 50% 86%, 50% 72%, 20% 40%, 43% 40%); }
  :host([hide-save]) { --_save: 0rem; .save { display: none; } }
`

/**
 * Asks where to save, where the browser can, or else downloads. Rejects if the file can't be written.
 * @param {Uint8Array<ArrayBuffer>} u8
 */
async function _save(u8) {
  let blob = new Blob([u8], {type: 'application/cbor'}), name = 'data.cbor', file
  try { file = await /** @type {any} */ (globalThis).showSaveFilePicker?.({suggestedName: name, startIn: 'downloads'}) }
  // cancelled, or there is a dialog already; else refused, as in a frame of another site
  catch (err) { if (/^(Abort|NotAllowed)Error$/.test(/** @type {Error} */ (err).name)) return }
  if (file) {
    let to = await file.createWritable()
    await to.write(blob)
    return to.close()
  }
  let href = URL.createObjectURL(blob)
  h('a', {href, download: name}).click()
  setTimeout(() => URL.revokeObjectURL(href), 6e4) // not at once, as a browser may ask first
}

/** Saves all that `el` has, also what it does not show. @param {Core} el */
export const save_button = el => h('button', {type: 'button', className: 'save', part: 'save', title: 'Save the bytes as a file', onclick(/** @type {Event} */ ev) {
  ev.preventDefault() // or a link around it is followed
  if (el._u8.length) _save(el._u8.slice()) // a copy, as a Blob takes no shared memory
}}, h('span'))
