import { describe, expect, it } from 'vitest'
import {
  assignOrdinals,
  buildBackExtra,
  buildOcclusionField,
  countOcclusionCards,
  floatToDisplay,
  normalizeRect,
  parseOcclusionField,
  pixelRectToNormalized,
  normalizeLabelKey,
  rectToCloze,
} from '@/lib/image-occlusion/occlusion-string'
import type { OcclusionMask } from '@/lib/image-occlusion/types'

const mask = (id: string, left: number, top: number, width: number, height: number, extra: Partial<OcclusionMask> = {}) => ({
  id,
  left,
  top,
  width,
  height,
  ...extra,
})

describe('floatToDisplay（與 Anki shapes/lib.ts 相同）', () => {
  it('去掉前後的 0、最多 4 位小數', () => {
    expect(floatToDisplay(0.32)).toBe('.32')
    expect(floatToDisplay(0.18)).toBe('.18')
    expect(floatToDisplay(0.123456)).toBe('.1235')
    expect(floatToDisplay(0.05)).toBe('.05')
    expect(floatToDisplay(1)).toBe('1.')
  })
  it('0 與 NaN 寫成 .0000', () => {
    expect(floatToDisplay(0)).toBe('.0000')
    expect(floatToDisplay(Number.NaN)).toBe('.0000')
  })
})

describe('座標正規化', () => {
  it('像素座標換成以原始尺寸為準的 0–1 比例', () => {
    const r = pixelRectToNormalized({ left: 320, top: 90, width: 120, height: 25 }, { width: 1000, height: 500 })
    expect(r.left).toBeCloseTo(0.32, 10)
    expect(r.top).toBeCloseTo(0.18, 10)
    expect(r.width).toBeCloseTo(0.12, 10)
    expect(r.height).toBeCloseTo(0.05, 10)
    // 浮點誤差不影響輸出到 Anki 的字串
    expect(rectToCloze(r, 1, 'hide-all-guess-one')).toBe(
      '{{c1::image-occlusion:rect:left=.32:top=.18:width=.12:height=.05:oi=1}}<br>'
    )
  })
  it('反方向拖曳（負寬高）會翻正', () => {
    const r = normalizeRect({ left: 0.5, top: 0.5, width: -0.2, height: -0.1 })
    expect(r.left).toBeCloseTo(0.3)
    expect(r.top).toBeCloseTo(0.4)
    expect(r.width).toBeCloseTo(0.2)
    expect(r.height).toBeCloseTo(0.1)
  })
  it('超出圖片邊界的部分會被裁掉', () => {
    const r = normalizeRect({ left: -0.1, top: 0.9, width: 0.3, height: 0.5 })
    expect(r.left).toBe(0)
    expect(r.top).toBe(0.9)
    expect(r.width).toBeCloseTo(0.2)
    expect(r.height).toBeCloseTo(0.1)
  })
  it('圖片尺寸為 0 時丟出錯誤', () => {
    expect(() => pixelRectToNormalized({ left: 0, top: 0, width: 1, height: 1 }, { width: 0, height: 10 })).toThrow()
  })
})

describe('occlusion 字串', () => {
  it('全部遮、只考一個：帶 oi=1，格式與 Anki to-cloze.ts 一致', () => {
    expect(rectToCloze({ left: 0.32, top: 0.18, width: 0.12, height: 0.05 }, 1, 'hide-all-guess-one')).toBe(
      '{{c1::image-occlusion:rect:left=.32:top=.18:width=.12:height=.05:oi=1}}<br>'
    )
  })
  it('只遮一個：不帶 oi', () => {
    expect(rectToCloze({ left: 0.32, top: 0.18, width: 0.12, height: 0.05 }, 2, 'hide-one-guess-one')).toBe(
      '{{c2::image-occlusion:rect:left=.32:top=.18:width=.12:height=.05}}<br>'
    )
  })
  it('多個遮罩：每個遮罩一個編號、一張卡', () => {
    const masks = [mask('a', 0.1, 0.1, 0.1, 0.1), mask('b', 0.3, 0.3, 0.1, 0.1), mask('c', 0.5, 0.5, 0.2, 0.1)]
    const field = buildOcclusionField(masks, 'hide-all-guess-one')
    const parsed = parseOcclusionField(field)
    expect(parsed.map((p) => p.ordinal)).toEqual([1, 2, 3])
    expect(parsed.every((p) => p.shape === 'rect' && p.props.oi === '1')).toBe(true)
    expect(countOcclusionCards(masks)).toBe(3)
    expect(field.split('<br>').filter(Boolean)).toHaveLength(3)
  })
  it('群組：同一個 groupId 的矩形共用同一個 cloze 編號（合成一張卡）', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { groupId: 'g1' }),
      mask('b', 0.3, 0.3, 0.1, 0.1),
      mask('c', 0.5, 0.5, 0.1, 0.1, { groupId: 'g1' }),
    ]
    const ordinals = assignOrdinals(masks).map((m) => [m.mask.id, m.ordinal])
    expect(ordinals).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 1],
    ])
    const field = buildOcclusionField(masks, 'hide-one-guess-one')
    // 同編號的矩形相鄰輸出
    expect(parseOcclusionField(field).map((p) => p.ordinal)).toEqual([1, 1, 2])
    expect(field).not.toContain('oi=')
    expect(countOcclusionCards(masks)).toBe(2)
  })
  it('太小的遮罩會被忽略、不佔編號', () => {
    const masks = [mask('a', 0.1, 0.1, 0.001, 0.2), mask('b', 0.3, 0.3, 0.1, 0.1)]
    expect(parseOcclusionField(buildOcclusionField(masks, 'hide-all-guess-one'))).toEqual([
      { ordinal: 1, shape: 'rect', props: { left: '.3', top: '.3', width: '.1', height: '.1', oi: '1' } },
    ])
  })
  it('沒有遮罩時是空字串', () => {
    expect(buildOcclusionField([], 'hide-all-guess-one')).toBe('')
    expect(countOcclusionCards([])).toBe(0)
  })
  it('occlusion 欄位不含任何標籤文字', () => {
    const masks = [mask('a', 0.1, 0.1, 0.1, 0.1, { label: '左心室' })]
    expect(buildOcclusionField(masks, 'hide-all-guess-one')).not.toContain('左心室')
  })
})

// 從 Back Extra 解析出 <style> 規則與每個答案元素，用來驗證「card{N} 只顯示第 N 張卡的答案」
function parseBackExtra(html: string) {
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? ''
  const items = [...html.matchAll(/<div class="ankigen-ans ankigen-ans-(\d+)"><span class="ankigen-ans-num">\1\. <\/span>([\s\S]*?)<\/div>/g)].map(
    (m) => ({ ordinal: Number(m[1]), text: m[2] })
  )
  return { style, items }
}

// 依照 buildBackExtra 產生的規則，模擬 body 有 card{n} class 時哪些答案看得到
function visibleAnswers(html: string, cardN: number | null) {
  const { style, items } = parseBackExtra(html)
  if (cardN === null) return items.map((i) => `${i.ordinal}. ${i.text}`)
  const hidesOthers = style.includes(`.card${cardN} .ankigen-ans:not(.ankigen-ans-${cardN})`)
  const hidesNum = style.includes(`.card${cardN} .ankigen-ans-num{display:none}`)
  return items
    .filter((i) => !hidesOthers || i.ordinal === cardN)
    .map((i) => (hidesNum ? i.text : `${i.ordinal}. ${i.text}`))
}

describe('Back Extra', () => {
  const masks = [
    mask('a', 0.1, 0.1, 0.1, 0.1, { label: '左心室', groupId: 'g' }),
    mask('b', 0.3, 0.3, 0.1, 0.1, { label: '<Aorta> & "x"' }),
    mask('c', 0.5, 0.5, 0.1, 0.1, { label: '右心室', groupId: 'g' }),
  ]
  it('沒有勾選時只放備註', () => {
    expect(buildBackExtra('備註', masks, false)).toBe('備註')
    expect(buildBackExtra('', masks, false)).toBe('')
  })
  it('單卡：只有一個編號，card1 只看到自己的答案', () => {
    const html = buildBackExtra('', [mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Blastocyst' })], true)
    expect(html).toBe(
      '<div class="ankigen-answers"><style>.card1 .ankigen-ans:not(.ankigen-ans-1),.card1 .ankigen-ans-num{display:none}</style>' +
        '<div class="ankigen-ans ankigen-ans-1"><span class="ankigen-ans-num">1. </span>Blastocyst</div></div>'
    )
    expect(visibleAnswers(html, 1)).toEqual(['Blastocyst'])
    expect(visibleAnswers(html, null)).toEqual(['1. Blastocyst'])
  })
  it('多卡＋群組：每張卡只顯示自己的答案，群組內用 ", " 連接', () => {
    const html = buildBackExtra('', masks, true)
    expect(parseBackExtra(html).items).toEqual([
      { ordinal: 1, text: '左心室, 右心室' },
      { ordinal: 2, text: '&lt;Aorta&gt; &amp; &quot;x&quot;' },
    ])
    expect(visibleAnswers(html, 1)).toEqual(['左心室, 右心室'])
    expect(visibleAnswers(html, 2)).toEqual(['&lt;Aorta&gt; &amp; &quot;x&quot;'])
    // 沒有 card class 的環境：全部列出、前面有編號
    expect(visibleAnswers(html, null)).toEqual(['1. 左心室, 右心室', '2. &lt;Aorta&gt; &amp; &quot;x&quot;'])
  })
  it('HTML 特殊字元會被跳脫，不會變成真的標籤', () => {
    const html = buildBackExtra('', [mask('a', 0.1, 0.1, 0.1, 0.1, { label: '<script>alert(1)</script>' })], true)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
  it('沒有 label 的編號不列，但編號照舊（不會錯位）', () => {
    const html = buildBackExtra(
      '',
      [mask('a', 0.1, 0.1, 0.1, 0.1), mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'Morula' })],
      true
    )
    expect(parseBackExtra(html).items).toEqual([{ ordinal: 2, text: 'Morula' }])
    expect(visibleAnswers(html, 1)).toEqual([])
    expect(visibleAnswers(html, 2)).toEqual(['Morula'])
  })
  it('全部都沒有 label 時只放備註', () => {
    expect(buildBackExtra('備註', [mask('a', 0.1, 0.1, 0.1, 0.1)], true)).toBe('備註')
    expect(buildBackExtra('', [mask('a', 0.1, 0.1, 0.1, 0.1, { label: '   ' })], true)).toBe('')
  })
  it('備註非空時放最前面，後面接答案區塊', () => {
    const html = buildBackExtra('My <b>note</b>', masks, true)
    expect(html.startsWith('My <b>note</b><br><br><div class="ankigen-answers">')).toBe(true)
  })
  it('同名自動群組的答案只列一次', () => {
    const html = buildBackExtra(
      '',
      [mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Blastocyst' }), mask('b', 0.3, 0.3, 0.1, 0.1, { label: ' blastocyst ' })],
      true
    )
    expect(parseBackExtra(html).items).toEqual([{ ordinal: 1, text: 'Blastocyst' }])
  })
  it('寫進卡片的固定文字沒有中文標點', () => {
    const html = buildBackExtra('', masks, true)
    expect(html).not.toMatch(/[、，。：「」]/)
  })
})

describe('同名自動群組', () => {
  const ids = (masks: OcclusionMask[]) => assignOrdinals(masks).map((m) => [m.mask.id, m.ordinal])

  it('label 相同（忽略大小寫、頭尾與重複空白）會合成同一張卡', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Inner Cell Mass' }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'Trophoblast' }),
      mask('c', 0.5, 0.5, 0.1, 0.1, { label: '  inner   cell mass ' }),
    ]
    expect(ids(masks)).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 1],
    ])
    expect(assignOrdinals(masks).map((m) => m.autoGrouped)).toEqual([true, false, true])
    expect(countOcclusionCards(masks)).toBe(2)
  })
  it('空 label（或只有空白）不會被群組', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: '' }),
      mask('c', 0.5, 0.5, 0.1, 0.1, { label: '   ' }),
    ]
    expect(ids(masks).map(([, o]) => o)).toEqual([1, 2, 3])
    expect(assignOrdinals(masks).some((m) => m.autoGrouped)).toBe(false)
  })
  it('取消群組（noAutoGroup）後各自成卡', () => {
    const all = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Blastocyst', noAutoGroup: true }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'Blastocyst', noAutoGroup: true }),
    ]
    expect(ids(all)).toEqual([
      ['a', 1],
      ['b', 2],
    ])
    // 只有一個退出：剩下的同名遮罩繼續合併，退出的那個獨立
    const one = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Blastocyst' }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'Blastocyst', noAutoGroup: true }),
      mask('c', 0.5, 0.5, 0.1, 0.1, { label: 'blastocyst' }),
    ]
    expect(ids(one)).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 1],
    ])
    expect(assignOrdinals(one).map((m) => m.autoGrouped)).toEqual([true, false, true])
  })
  it('與明確 groupId 遞移合併：A、B 手動同組，B、C 同名 → 三個同一張卡', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { groupId: 'g', label: 'X' }),
      mask('d', 0.7, 0.7, 0.1, 0.1, { label: 'Other' }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { groupId: 'g', label: 'Y' }),
      mask('c', 0.5, 0.5, 0.1, 0.1, { label: 'y' }),
    ]
    expect(ids(masks)).toEqual([
      ['a', 1],
      ['d', 2],
      ['b', 1],
      ['c', 1],
    ])
    // 一個矩形只有一個編號
    const field = buildOcclusionField(masks, 'hide-all-guess-one')
    expect(parseOcclusionField(field)).toHaveLength(4)
    expect(countOcclusionCards(masks)).toBe(2)
  })
  it('同名遮罩與後面才出現的 groupId 也會合併（不論順序）', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Hox' }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'Pax' }),
      mask('c', 0.5, 0.5, 0.1, 0.1, { label: 'hox', groupId: 'g' }),
      mask('d', 0.7, 0.7, 0.1, 0.1, { label: 'Pax', groupId: 'g' }),
    ]
    expect(new Set(ids(masks).map(([, o]) => o))).toEqual(new Set([1]))
    expect(countOcclusionCards(masks)).toBe(1)
  })
  it('兩種模式下 Occlusion 欄位的 cloze 編號正確', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'Blastocyst' }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'Morula' }),
      mask('c', 0.5, 0.5, 0.1, 0.1, { label: 'BLASTOCYST' }),
    ]
    const all = parseOcclusionField(buildOcclusionField(masks, 'hide-all-guess-one'))
    expect(all.map((p) => p.ordinal)).toEqual([1, 1, 2])
    expect(all.map((p) => p.props.left)).toEqual(['.1', '.5', '.3'])
    expect(all.every((p) => p.props.oi === '1')).toBe(true)
    const one = parseOcclusionField(buildOcclusionField(masks, 'hide-one-guess-one'))
    expect(one.map((p) => p.ordinal)).toEqual([1, 1, 2])
    expect(one.every((p) => p.props.oi === undefined)).toBe(true)
  })
  it('太小的遮罩不會把同名的其他遮罩連在一起，也不佔編號', () => {
    const masks = [
      mask('a', 0.1, 0.1, 0.1, 0.1, { label: 'A' }),
      mask('tiny', 0.2, 0.2, 0.001, 0.001, { label: 'A' }),
      mask('b', 0.3, 0.3, 0.1, 0.1, { label: 'B' }),
    ]
    expect(ids(masks)).toEqual([
      ['a', 1],
      ['b', 2],
    ])
    expect(assignOrdinals(masks)[0].autoGrouped).toBe(false)
  })
  it('normalizeLabelKey', () => {
    expect(normalizeLabelKey('  Hox  A ')).toBe('hox a')
    expect(normalizeLabelKey('')).toBeNull()
    expect(normalizeLabelKey('  ')).toBeNull()
    expect(normalizeLabelKey(undefined)).toBeNull()
  })
})
