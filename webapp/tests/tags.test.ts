import { describe, expect, it } from 'vitest'
import { joinTagsForNotesTable, MAX_TAGS, parseTags, sanitizeTag } from '@/lib/image-occlusion/tags'
import { sanitizeMasks, sanitizeTags } from '@/lib/image-occlusion/sanitize'

describe('parseTags（使用者輸入）', () => {
  it('用空白、逗號（半形/全形）、頓號分隔', () => {
    expect(parseTags('Bio::Ch20 embryology,  week3，HoxA、midterm')).toEqual([
      'Bio::Ch20',
      'embryology',
      'week3',
      'HoxA',
      'midterm',
    ])
  })
  it('trim、去掉空的、不分大小寫去重（保留第一次的寫法）', () => {
    expect(parseTags('  Embryo  embryo EMBRYO ,, ')).toEqual(['Embryo'])
  })
  it('保留 :: 階層，空的階層段落去掉', () => {
    expect(parseTags('Bio::Ch20::HOX ::lead a:: a::::b')).toEqual(['Bio::Ch20::HOX', 'lead', 'a', 'a::b'])
  })
  it('全形空白也是分隔字元（Anki is_tag_separator）', () => {
    expect(parseTags('A　B')).toEqual(['A', 'B'])
  })
  it('空輸入', () => {
    expect(parseTags('')).toEqual([])
    expect(parseTags('   ')).toEqual([])
    expect(parseTags(null)).toEqual([])
    expect(parseTags(undefined)).toEqual([])
  })
  it('陣列：每個元素就是一個 tag，元素裡的空白換成 _，非字串略過', () => {
    expect(parseTags(['AnkiGen Hub', 'x', 3, null, '  ', 'X'])).toEqual(['AnkiGen_Hub', 'x'])
  })
  it('最多 MAX_TAGS 個', () => {
    const many = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `t${i}`).join(' ')
    expect(parseTags(many)).toHaveLength(MAX_TAGS)
  })
})

describe('sanitizeTag', () => {
  it('刪掉控制字元、tab 視為空白', () => {
    expect(sanitizeTag('a\u0007b')).toBe('ab')
    expect(sanitizeTag('a\tb')).toBe('a_b')
  })
  it('清完是空的回傳 null', () => {
    expect(sanitizeTag(' :: ')).toBeNull()
    expect(sanitizeTag('\u0001')).toBeNull()
  })
})

describe('joinTagsForNotesTable（Anki notes.tags 格式）', () => {
  it('前後各一個空白', () => {
    expect(joinTagsForNotesTable(['a', 'b::c'])).toBe(' a b::c ')
    expect(joinTagsForNotesTable([])).toBe('')
  })
})

describe('伺服器端驗證（歷史紀錄 JSONB）', () => {
  it('sanitizeTags 只接受字串或字串陣列', () => {
    expect(sanitizeTags(['Bio::Ch20', 'bio::ch20', 5])).toEqual(['Bio::Ch20'])
    expect(sanitizeTags('a b')).toEqual(['a', 'b'])
    expect(sanitizeTags({ a: 1 })).toEqual([])
    expect(sanitizeTags(undefined)).toEqual([])
  })
  it('sanitizeMasks 保留 noAutoGroup: true，其他值丟掉；舊資料（沒有這個欄位）照常讀', () => {
    const result = sanitizeMasks([
      { id: 'a', left: 0.1, top: 0.1, width: 0.1, height: 0.1, label: 'X', noAutoGroup: true },
      { id: 'b', left: 0.2, top: 0.2, width: 0.1, height: 0.1, label: 'X', noAutoGroup: 'yes' },
      { id: 'c', left: 0.3, top: 0.3, width: 0.1, height: 0.1, label: 'X' },
    ])
    expect(result.map((m) => m.noAutoGroup)).toEqual([true, undefined, undefined])
    expect('noAutoGroup' in result[1]).toBe(false)
    expect('noAutoGroup' in result[2]).toBe(false)
  })
})
