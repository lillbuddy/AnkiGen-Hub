// 把 pdf.js getTextContent() 拿到的文字項目（含 PDF 座標）換算成「建議遮罩」：
// 每一段短文字（例如圖上的標籤）一個矩形，座標是 0–1 比例（相對於轉出來的
// 頁面圖片）。純函式、不依賴 pdf.js 本身，方便測試。
import { normalizeRect, isUsableMask } from './occlusion-string'
import type { MaskSuggestion } from './types'

export interface PdfTextItemLike {
  str: string
  transform: number[]
  width: number
  height?: number
  hasEOL?: boolean
}

export interface PdfViewportLike {
  width: number
  height: number
  transform: number[]
}

export interface SuggestionOptions {
  // 超過這個字數的文字比較像內文段落、不像標籤，不建議遮
  maxChars?: number
  maxSuggestions?: number
}

// pdf.js Util.transform：兩個 2D 仿射矩陣相乘
function multiply(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

interface Box {
  x1: number
  y1: number
  x2: number
  baseline: number
  fontHeight: number
  text: string
}

const PUNCTUATION_ONLY = /^[\s\p{P}\p{S}]+$/u

export function textItemsToSuggestions(
  items: PdfTextItemLike[],
  viewport: PdfViewportLike,
  options: SuggestionOptions = {}
): MaskSuggestion[] {
  const maxChars = options.maxChars ?? 40
  const maxSuggestions = options.maxSuggestions ?? 150
  const scaleX = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1

  // 1) 每個文字項目換算成畫面（viewport）座標的方框
  const boxes: Box[] = []
  for (const item of items) {
    const text = item.str ?? ''
    if (!text.trim()) continue
    if (!Array.isArray(item.transform) || item.transform.length < 6) continue
    const tx = multiply(viewport.transform, item.transform)
    // 旋轉的文字（直書、斜放）先不處理，矩形遮罩蓋不準
    const angle = Math.atan2(tx[1], tx[0])
    if (Math.abs(angle) > 0.05) continue
    const fontHeight = Math.hypot(tx[2], tx[3])
    if (!(fontHeight > 0)) continue
    const width = item.width * scaleX
    if (!(width > 0)) continue
    boxes.push({
      x1: tx[4],
      x2: tx[4] + width,
      baseline: tx[5],
      y1: tx[5] - fontHeight,
      fontHeight,
      text,
    })
  }

  // 2) 先依基線分行（基線差距小於字高 30% 視為同一行），每行內由左到右排序，
  //    再把間距很小的相鄰項目合併成一個標籤（pdf.js 常把一個詞組拆成好幾段）
  boxes.sort((a, b) => a.baseline - b.baseline)
  const lines: Box[][] = []
  for (const box of boxes) {
    const line = lines[lines.length - 1]
    if (line && Math.abs(line[0].baseline - box.baseline) < Math.min(line[0].fontHeight, box.fontHeight) * 0.3) {
      line.push(box)
    } else {
      lines.push([box])
    }
  }
  const merged: Box[] = []
  for (const line of lines) {
    line.sort((a, b) => a.x1 - b.x1)
    let current: Box | null = null
    for (const box of line) {
      if (
        current &&
        Math.abs(current.fontHeight - box.fontHeight) < Math.max(current.fontHeight, box.fontHeight) * 0.3 &&
        box.x1 - current.x2 < Math.max(current.fontHeight, box.fontHeight) * 0.6
      ) {
        const gap = box.x1 - current.x2
        current.text =
          gap > current.fontHeight * 0.15 && !current.text.endsWith(' ') && !box.text.startsWith(' ')
            ? `${current.text} ${box.text}`
            : `${current.text}${box.text}`
        current.x2 = Math.max(current.x2, box.x2)
        current.y1 = Math.min(current.y1, box.y1)
        current.baseline = Math.max(current.baseline, box.baseline)
        current.fontHeight = Math.max(current.fontHeight, box.fontHeight)
        continue
      }
      current = { ...box }
      merged.push(current)
    }
  }

  // 3) 過濾＋加一點邊距（確保字的上下緣、降部都被完整蓋住），轉成 0–1 比例
  const result: MaskSuggestion[] = []
  for (const box of merged) {
    const text = box.text.trim().replace(/\s+/g, ' ')
    if (!text || text.length > maxChars || PUNCTUATION_ONLY.test(text)) continue
    const padX = box.fontHeight * 0.15
    const top = box.baseline - box.fontHeight * 1.0
    const bottom = box.baseline + box.fontHeight * 0.3
    const rect = normalizeRect({
      left: (box.x1 - padX) / viewport.width,
      top: top / viewport.height,
      width: (box.x2 - box.x1 + padX * 2) / viewport.width,
      height: (bottom - top) / viewport.height,
    })
    if (!isUsableMask(rect)) continue
    result.push({ id: `s${result.length + 1}`, ...rect, text })
    if (result.length >= maxSuggestions) break
  }
  return result
}
