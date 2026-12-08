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

describe('Back Extra', () => {
  const masks = [
    mask('a', 0.1, 0.1, 0.1, 0.1, { label: '左心室', groupId: 'g' }),
    mask('b', 0.3, 0.3, 0.1, 0.1, { label: '<主動脈>' }),
    mask('c', 0.5, 0.5, 0.1, 0.1, { label: '右心室', groupId: 'g' }),
  ]
  it('沒有勾選時只放備註', () => {
    expect(buildBackExtra('備註', masks, false)).toBe('備註')
  })
  it('勾選時依卡片編號列出答案、群組合併、HTML 跳脫', () => {
    expect(buildBackExtra('備註', masks, true)).toBe('備註<br><br>1. 左心室、右心室<br>2. &lt;主動脈&gt;')
    expect(buildBackExtra('', masks, true)).toBe('1. 左心室、右心室<br>2. &lt;主動脈&gt;')
  })
})
