// Any value, much like JSON.stringify and JSON.parse
import { encode, decode } from 'cbor-atoms'

export const bytes = encode({
  name: 'Ada',
  scores: [1, 2.5, 2n ** 60n],
  born: new Date('1815-12-10'),
  roles: new Set(['author', 'admin']),
})

export const value = decode(bytes)
