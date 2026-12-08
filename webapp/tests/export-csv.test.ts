import { describe, expect, it } from 'vitest'
import {
  buildSlidesOcclusionCsv,
  OCCLUSION_CSV_HEADER,
  OCCLUSION_CSV_TAGS_COLUMN,
  unmaskedOcclusionPlaceholder,
} from '@/lib/export-csv'
import { buildBackExtra } from '@/lib/image-occlusion/occlusion-string'
import type { OcclusionMask } from '@/lib/image-occlusion/types'

// 最小的 CSV 解析（我們的輸出每欄都有引號、"" 代表一個 "）
function parseCsvRows(body: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (inQuotes) {
      if (ch === '"' && body[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') inQuotes = false
      else field += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  return rows
}

const masks: OcclusionMask[] = [
  { id: 'a', left: 0.1, top: 0.1, width: 0.2, height: 0.1, label: 'Blastocyst' },
  { id: 'b', left: 0.4, top: 0.4, width: 0.2, height: 0.1, label: 'Morula' },
  { id: 'c', left: 0.7, top: 0.7, width: 0.2, height: 0.1, label: 'blastocyst' },
]

describe('Image Occlusion CSV', () => {
  it('檔頭：#separator、#html、#tags column（Anki text import file headers）', () => {
    const csv = buildSlidesOcclusionCsv([{ filename: 'a.png', notes: '', masks }])
    expect(OCCLUSION_CSV_TAGS_COLUMN).toBe(6)
    expect(csv.startsWith('#separator:Comma\n#html:true\n#tags column:6\n')).toBe(true)
    expect(csv.startsWith(OCCLUSION_CSV_HEADER)).toBe(true)
    // 檔頭只出現一次，資料列都不是以 # 開頭
    const lines = csv.split('\n').filter(Boolean)
    expect(lines.filter((l) => l.startsWith('#'))).toHaveLength(3)
  })

  it('每列 6 欄：Occlusion、Image、Header、Back Extra、Comments、Tags', () => {
    const csv = buildSlidesOcclusionCsv(
      [
        { filename: 'a.png', notes: 'note', masks },
        { filename: 'b "x".png', notes: '', masks: [] },
      ],
      { mode: 'hide-one-guess-one', includeLabels: true, tags: ['Bio::Ch20', 'embryo logy', 'bio::ch20'] }
    )
    const rows = parseCsvRows(csv.slice(OCCLUSION_CSV_HEADER.length))
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.length === 6)).toBe(true)
    const [first, second] = rows
    // 同名自動群組：c1 兩個矩形、c2 一個，只遮一個模式不帶 oi
    expect(first[0]).toBe(
      '{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1}}<br>' +
        '{{c1::image-occlusion:rect:left=.7:top=.7:width=.2:height=.1}}<br>' +
        '{{c2::image-occlusion:rect:left=.4:top=.4:width=.2:height=.1}}<br>'
    )
    expect(first[1]).toBe('<img src="a.png">')
    expect(first[2]).toBe('')
    expect(first[3]).toBe(buildBackExtra('note', masks, true))
    expect(first[4]).toBe('')
    // tags 欄：空白分隔（Anki gather_tags 用 split_whitespace），清理後去重
    expect(first[5]).toBe('Bio::Ch20 embryo_logy')
    // 沒畫遮罩的圖片：英文佔位文字、檔名 escape
    expect(second[0]).toBe(unmaskedOcclusionPlaceholder('b "x".png'))
    expect(second[0]).toBe('No masks drawn yet: b "x".png')
    expect(second[1]).toBe('<img src="b &quot;x&quot;.png">')
    expect(second[5]).toBe('Bio::Ch20 embryo_logy')
  })

  it('沒有 tags 時 tags 欄是空的；卡片自己的 tags（歷史紀錄）優先於預設', () => {
    const noTags = parseCsvRows(
      buildSlidesOcclusionCsv([{ filename: 'a.png', notes: '', masks }]).slice(OCCLUSION_CSV_HEADER.length)
    )
    expect(noTags[0][5]).toBe('')
    const own = parseCsvRows(
      buildSlidesOcclusionCsv([{ filename: 'a.png', notes: '', masks, tags: ['mine'] }], { tags: ['default'] }).slice(
        OCCLUSION_CSV_HEADER.length
      )
    )
    expect(own[0][5]).toBe('mine')
  })

  it('寫進卡片的固定文字沒有中文', () => {
    const csv = buildSlidesOcclusionCsv(
      [
        { filename: 'a.png', notes: '', masks },
        { filename: 'b.png', notes: '', masks: [] },
      ],
      { includeLabels: true }
    )
    expect(csv).not.toMatch(/[　-〿一-鿿＀-￯]/)
  })
})
