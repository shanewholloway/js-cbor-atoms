// scan.html: <cbor-scan> itself takes what is after the `#`. A file may be dropped anywhere on the page.
import 'cbor-atoms/elements/define.js?scan'

const scan = document.querySelector('cbor-scan')

document.ondragover = ev => ev.preventDefault()
document.ondrop = ev => {
  if (ev.defaultPrevented) return // the element took it
  ev.preventDefault()
  if (ev.dataTransfer.files[0]) scan.open_file(ev.dataTransfer.files[0])
}
