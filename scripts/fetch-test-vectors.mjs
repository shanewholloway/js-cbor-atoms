// Download the CBOR test vectors for RFC 8949 Appendix A.
//
//   mise run vectors     (or: node scripts/fetch-test-vectors.mjs)
//
// Writes:
//   test/vectors/appendix_a.json
//
// Attribution:
//   Test vectors are from https://github.com/cbor/test-vectors, maintained by
//   the CBOR community (Carsten Bormann et al.). The examples themselves are
//   from RFC 8949, "Concise Binary Object Representation (CBOR)", Appendix A,
//   by C. Bormann and P. Hoffman (https://www.rfc-editor.org/rfc/rfc8949).
//   The upstream repository carries no license file; the vectors are
//   downloaded on demand rather than redistributed with this library.

import * as path from 'node:path'
import * as fsp from 'node:fs/promises'

const CBOR_TESTVECTORS = {repo:'cbor/test-vectors', ref:'master'}
const raw_gh_url = ns => new URL(`https://raw.githubusercontent.com/${ns.repo}/${ns.ref}/`)

async function download_appendix_a(kw) {
  let base_url = raw_gh_url({...CBOR_TESTVECTORS, ...kw})
  let req = await fetch(new URL('appendix_a.json', base_url))
  let test_vectors = await req.json()

  if (!Array.isArray(test_vectors) || !test_vectors.every(v => typeof v.hex === 'string')) {
    throw new Error('Unexpected test vector format')
  }
  return test_vectors
}


if (import.meta.main) {
  const test_vectors = await download_appendix_a()
  console.log("Test Vectors", test_vectors)

  const out_dir = path.resolve(import.meta.dirname, '../test/vectors')
  await fsp.mkdir(out_dir, {recursive:true})
  const out_appendix_a = path.join(out_dir, 'appendix_a.json')
  await fsp.writeFile(out_appendix_a,
    JSON.stringify(test_vectors, null, 2))

  console.log("\nWrote %s", out_appendix_a)
}

