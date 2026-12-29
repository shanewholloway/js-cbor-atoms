// Download the CBOR test vectors for RFC 8949 Appendix A, and the COSE_Sign1,
// COSE_Mac0 and COSE_Encrypt0 examples of the COSE working group.
//
//   mise run vectors     (or: node scripts/fetch-test-vectors.mjs)
//
// Writes:
//   test/vectors/appendix_a.json
//   test/vectors/cose_examples.json    {[path]: example}
//   test/vectors/cose_encrypt0_examples.json    the same
//
// Attribution:
//   Test vectors are from https://github.com/cbor/test-vectors, maintained by
//   the CBOR community (Carsten Bormann et al.). The examples themselves are
//   from RFC 8949, "Concise Binary Object Representation (CBOR)", Appendix A,
//   by C. Bormann and P. Hoffman (https://www.rfc-editor.org/rfc/rfc8949).
//   The upstream repository carries no license file; the vectors are
//   downloaded on demand rather than redistributed with this library.
//
//   COSE examples are from https://github.com/cose-wg/Examples, by
//   the COSE working group, dedicated to the public domain (Unlicense).

import * as path from 'node:path'
import * as fsp from 'node:fs/promises'

const CBOR_TESTVECTORS = {repo:'cbor/test-vectors', ref:'master'}
const COSE_EXAMPLES = {repo:'cose-wg/Examples', ref:'53c9d634333bb4f529d78f5980fffa2667ee2c12'}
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

// Every example there with a COSE_Sign1 or COSE_Mac0; and one of COSE_Mac, given tag 17
const COSE_PATHS = `
  CWT/A_3.json CWT/A_4.json CWT/A_7.json
  RFC8152/Appendix_C_2_1.json RFC8152/Appendix_C_6_1.json
  cbc-mac-examples/cbc-mac-enc-01.json cbc-mac-examples/cbc-mac-enc-02.json cbc-mac-examples/cbc-mac-enc-03.json
  cbc-mac-examples/cbc-mac-enc-04.json
  countersign/mac0-01.json countersign/mac0-02.json countersign/signed1-01.json
  countersign/signed1-02.json
  countersign1/mac0-01.json countersign1/signed1-01.json
  ecdsa-examples/ecdsa-sig-01.json ecdsa-examples/ecdsa-sig-02.json ecdsa-examples/ecdsa-sig-03.json
  ecdsa-examples/ecdsa-sig-04.json
  eddsa-examples/eddsa-sig-01.json eddsa-examples/eddsa-sig-02.json
  hashsig/hsssig-sig-01.json
  hmac-examples/HMac-enc-01.json hmac-examples/HMac-enc-02.json hmac-examples/HMac-enc-03.json
  hmac-examples/HMac-enc-04.json hmac-examples/HMac-enc-05.json
  mac-tests/mac-fail-01.json
  mac0-tests/HMac-01.json mac0-tests/mac-fail-01.json mac0-tests/mac-fail-02.json
  mac0-tests/mac-fail-03.json mac0-tests/mac-fail-04.json mac0-tests/mac-fail-06.json
  mac0-tests/mac-fail-07.json mac0-tests/mac-pass-01.json mac0-tests/mac-pass-02.json
  mac0-tests/mac-pass-03.json
  sign1-tests/sign-fail-01.json sign1-tests/sign-fail-02.json sign1-tests/sign-fail-03.json
  sign1-tests/sign-fail-04.json sign1-tests/sign-fail-06.json sign1-tests/sign-fail-07.json
  sign1-tests/sign-pass-01.json sign1-tests/sign-pass-02.json sign1-tests/sign-pass-03.json
`.trim().split(/\s+/)

// Every example there with a COSE_Encrypt0
const COSE_ENCRYPT0_PATHS = `
  CWT/A_5.json CWT/A_6.json
  RFC8152/Appendix_C_4_1.json RFC8152/Appendix_C_4_2.json
  aes-ccm-examples/aes-ccm-enc-01.json aes-ccm-examples/aes-ccm-enc-02.json
  aes-ccm-examples/aes-ccm-enc-03.json aes-ccm-examples/aes-ccm-enc-04.json
  aes-ccm-examples/aes-ccm-enc-05.json aes-ccm-examples/aes-ccm-enc-06.json
  aes-ccm-examples/aes-ccm-enc-07.json aes-ccm-examples/aes-ccm-enc-08.json
  aes-gcm-examples/aes-gcm-enc-01.json aes-gcm-examples/aes-gcm-enc-02.json
  aes-gcm-examples/aes-gcm-enc-03.json aes-gcm-examples/aes-gcm-enc-04.json
  chacha-poly-examples/chacha-poly-enc-01.json
  countersign/Encrypt-01.json countersign/Encrypt-02.json
  countersign1/Encrypt-01.json
  encrypted-tests/aes-gcm-01.json
  encrypted-tests/enc-fail-01.json encrypted-tests/enc-fail-02.json encrypted-tests/enc-fail-03.json
  encrypted-tests/enc-fail-04.json encrypted-tests/enc-fail-06.json encrypted-tests/enc-fail-07.json
  encrypted-tests/enc-pass-01.json encrypted-tests/enc-pass-02.json encrypted-tests/enc-pass-03.json
`.trim().split(/\s+/)

async function download_cose_examples(paths, kw) {
  let base_url = raw_gh_url({...COSE_EXAMPLES, ...kw})
  return Object.fromEntries(await Promise.all(paths.map(async p => {
    let req = await fetch(new URL(p, base_url))
    if (!req.ok) throw new Error(`HTTP ${req.status} for ${p}`)
    let example = await req.json()
    if (typeof example.output?.cbor !== 'string') throw new Error(`Unexpected example format: ${p}`)
    return [p, example]
  })))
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

  for (const [name, paths] of [['cose_examples', COSE_PATHS], ['cose_encrypt0_examples', COSE_ENCRYPT0_PATHS]]) {
    const out_cose = path.join(out_dir, `${name}.json`)
    await fsp.writeFile(out_cose,
      JSON.stringify(await download_cose_examples(paths), null, 2))
    console.log("Wrote %s", out_cose)
  }
}

