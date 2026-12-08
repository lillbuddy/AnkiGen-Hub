import { describe, expect, it } from 'vitest'
import { textItemsToSuggestions } from '@/lib/image-occlusion/pdf-text-suggestions'

// 600x800 pt 的頁面、scale 2 → 1200x1600 px；pdf.js 未旋轉頁面的 viewport.transform
const viewport = { width: 1200, height: 1600, transform: [2, 0, 0, -2, 0, 1600] }

describe('PDF 文字座標 → 建議遮罩', () => {
  it('同一行相鄰的文字合併成一個標籤，座標換成 0–1 比例並加邊距', () => {
    const suggestions = textItemsToSuggestions(
      [
        { str: 'Left', transform: [12, 0, 0, 12, 100, 700], width: 22 },
        { str: 'ventricle', transform: [12, 0, 0, 12, 125, 700], width: 45 },
      ],
      viewport
    )
    expect(suggestions).toHaveLength(1)
    const [s] = suggestions
    expect(s.text).toBe('Left ventricle')
    expect(s.left).toBeCloseTo((200 - 3.6) / 1200, 6)
    expect(s.top).toBeCloseTo((200 - 24) / 1600, 6)
    expect(s.width).toBeCloseTo((140 + 7.2) / 1200, 6)
    expect(s.height).toBeCloseTo((24 * 1.3) / 1600, 6)
  })

  it('不同行、距離遠的文字分開；過長段落、旋轉文字、純符號、空白都略過', () => {
    const suggestions = textItemsToSuggestions(
      [
        { str: 'Aorta', transform: [10, 0, 0, 10, 300, 500], width: 28 },
        { str: 'Vena cava', transform: [10, 0, 0, 10, 50, 500], width: 45 },
        { str: 'This is a long body paragraph that is clearly not a label at all.', transform: [10, 0, 0, 10, 50, 300], width: 300 },
        { str: 'Rotated', transform: [0, 10, -10, 0, 200, 200], width: 30 },
        { str: '•', transform: [10, 0, 0, 10, 20, 100], width: 5 },
        { str: '   ', transform: [10, 0, 0, 10, 20, 90], width: 5 },
      ],
      viewport
    )
    expect(suggestions.map((s) => s.text)).toEqual(['Vena cava', 'Aorta'])
    for (const s of suggestions) {
      expect(s.left).toBeGreaterThanOrEqual(0)
      expect(s.top).toBeGreaterThanOrEqual(0)
      expect(s.left + s.width).toBeLessThanOrEqual(1)
      expect(s.top + s.height).toBeLessThanOrEqual(1)
    }
  })

  it('遵守數量上限', () => {
    const items = Array.from({ length: 20 }, (_, i) => ({
      str: `L${i}`,
      transform: [10, 0, 0, 10, 50, 780 - i * 30],
      width: 15,
    }))
    expect(textItemsToSuggestions(items, viewport, { maxSuggestions: 5 })).toHaveLength(5)
  })
})
