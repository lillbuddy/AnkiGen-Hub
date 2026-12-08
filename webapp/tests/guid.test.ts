import { describe, expect, it } from 'vitest'
import {
  BASE91_CHARS,
  base91U64,
  filenameIdentity,
  imageContentIdentity,
  noteKeyIdentity,
  occurrenceIndexes,
  sha256Hex,
  stableOcclusionGuid,
} from '@/lib/image-occlusion/guid'

describe('base91（跟 Anki rslib/src/notes/mod.rs anki_base91 一致）', () => {
  it('字母表：91 個不重複字元，順序跟 Anki 一樣', () => {
    expect(BASE91_CHARS).toHaveLength(91)
    expect(new Set(BASE91_CHARS).size).toBe(91)
    expect(BASE91_CHARS).toBe(
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~'
    )
  })

  it('Anki test_base91 的測試向量', () => {
    expect(base91U64(BigInt(1))).toBe('b')
    expect(base91U64(BigInt('18446744073709551615'))).toBe('Rj&Z5m[>Zp')
    expect(base91U64(BigInt(1234567890))).toBe('saAKk')
    // Anki 的 0 是空字串；guid 不能空，所以這裡回傳 'a'
    expect(base91U64(BigInt(0))).toBe('a')
    expect(() => base91U64(BigInt(-1))).toThrow(RangeError)
    expect(() => base91U64(BigInt('18446744073709551616'))).toThrow(RangeError)
  })
})

describe('stableOcclusionGuid', () => {
  it('sha256Hex 正確（abc 的已知值）', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  it('同樣輸入 → 同樣 guid；字元都在 base91 字母表、長度最多 10', async () => {
    const identity = await imageContentIdentity(Uint8Array.from([1, 2, 3]))
    expect(identity).toBe('sha256:039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81')
    const a = await stableOcclusionGuid({ identity, mode: 'hide-all-guess-one' })
    const b = await stableOcclusionGuid({ identity, mode: 'hide-all-guess-one', occurrence: 0 })
    expect(a).toBe(b)
    expect(a.length).toBeGreaterThanOrEqual(1)
    expect(a.length).toBeLessThanOrEqual(10)
    expect([...a].every((c) => BASE91_CHARS.includes(c))).toBe(true)
  })

  it('身分、mode、出現序號任一不同 → guid 不同', async () => {
    const id1 = await imageContentIdentity(Uint8Array.from([1, 2, 3]))
    const id2 = await imageContentIdentity(Uint8Array.from([1, 2, 4]))
    const guids = await Promise.all([
      stableOcclusionGuid({ identity: id1, mode: 'hide-all-guess-one' }),
      stableOcclusionGuid({ identity: id2, mode: 'hide-all-guess-one' }),
      stableOcclusionGuid({ identity: id1, mode: 'hide-one-guess-one' }),
      stableOcclusionGuid({ identity: id1, mode: 'hide-all-guess-one', occurrence: 1 }),
      stableOcclusionGuid({ identity: noteKeyIdentity('rec-1:0'), mode: 'hide-all-guess-one' }),
      stableOcclusionGuid({ identity: filenameIdentity('a.png'), mode: 'hide-all-guess-one' }),
    ])
    expect(new Set(guids).size).toBe(guids.length)
  })

  it('occurrenceIndexes：同一個身分依序 0、1、2', () => {
    expect(occurrenceIndexes(['a', 'b', 'a', 'a', 'c', 'b'])).toEqual([0, 0, 1, 2, 0, 1])
    expect(occurrenceIndexes([])).toEqual([])
  })
})
