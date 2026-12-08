// 產生 Anki 內建 Image Occlusion 筆記類型 Occlusion 欄位的內容。
//
// 格式完全照 Anki 官方原始碼（ankitects/anki，26.09.5 tag）：
// - ts/routes/image-occlusion/shapes/to-cloze.ts 的 shapeOrShapesToCloze()：
//     `{{c${ordinal}::image-occlusion:${type}${":key=value"...}}}<br>`
//   屬性順序是 left、top、(angle)、width、height、(fill)，最後在「Hide All, Guess One」
//   模式時加上 `:oi=1`。
// - ts/routes/image-occlusion/shapes/lib.ts 的 floatToDisplay()：
//     number.toFixed(4) 後去掉開頭與結尾的 0，0 或 NaN 一律寫成 ".0000"。
// - rslib/src/image_occlusion/imageocclusion.rs 的 get_image_cloze_data()：
//   "oi" 會被轉成 data-occludeInactive，ts/routes/image-occlusion/review.ts 只認
//   `"1"` 這個值（occludeInactive === "1"）；沒有 oi 就是「Hide One, Guess One」。
//   原始碼裡沒有 oi=2 這個值。
import type { OcclusionMask, OcclusionMode } from './types'

// 太小的矩形（例如只是點一下）不算遮罩。Anki 編輯器會丟掉寬或高小於 5px 的形狀，
// 這裡用比例表示：小於圖片寬/高的 0.5% 視為無效。
export const MIN_MASK_SIZE = 0.005

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

// 把任意矩形（可能是反方向拖曳得到的負寬高、或超出圖片邊界）整理成落在 0–1
// 範圍內、寬高為正的矩形。
export function normalizeRect<T extends { left: number; top: number; width: number; height: number }>(
  rect: T
): T {
  let { left, top, width, height } = rect
  if (width < 0) {
    left += width
    width = -width
  }
  if (height < 0) {
    top += height
    height = -height
  }
  const x1 = clamp01(left)
  const y1 = clamp01(top)
  const x2 = clamp01(left + width)
  const y2 = clamp01(top + height)
  return { ...rect, left: x1, top: y1, width: x2 - x1, height: y2 - y1 }
}

// 像素座標 → 0–1 比例（以圖片原始尺寸為準）。
export function pixelRectToNormalized(
  rect: { left: number; top: number; width: number; height: number },
  imageSize: { width: number; height: number }
): { left: number; top: number; width: number; height: number } {
  if (imageSize.width <= 0 || imageSize.height <= 0) {
    throw new Error('圖片尺寸必須大於 0')
  }
  return normalizeRect({
    left: rect.left / imageSize.width,
    top: rect.top / imageSize.height,
    width: rect.width / imageSize.width,
    height: rect.height / imageSize.height,
  })
}

export function isUsableMask(mask: { width: number; height: number }): boolean {
  return mask.width >= MIN_MASK_SIZE && mask.height >= MIN_MASK_SIZE
}

// 跟 Anki 的 floatToDisplay 一模一樣。
export function floatToDisplay(value: number): string {
  if (Number.isNaN(value) || value == 0) return '.0000'
  return value.toFixed(4).replace(/^0+|0+$/g, '')
}

export interface OrdinalMask {
  mask: OcclusionMask
  ordinal: number
}

// 依照遮罩的順序分配 cloze 編號（c1、c2...）：沒有 groupId 的矩形各自一個編號，
// 同一個 groupId 的矩形共用第一次出現時拿到的編號（＝合成同一張卡）。無效的
// （太小的）遮罩會被略過，不佔編號。
export function assignOrdinals(masks: OcclusionMask[]): OrdinalMask[] {
  const groupOrdinals = new Map<string, number>()
  let next = 1
  const result: OrdinalMask[] = []
  for (const raw of masks) {
    const mask = normalizeRect(raw)
    if (!isUsableMask(mask)) continue
    let ordinal: number
    if (mask.groupId) {
      const existing = groupOrdinals.get(mask.groupId)
      if (existing !== undefined) {
        ordinal = existing
      } else {
        ordinal = next++
        groupOrdinals.set(mask.groupId, ordinal)
      }
    } else {
      ordinal = next++
    }
    result.push({ mask, ordinal })
  }
  return result
}

export function rectToCloze(
  mask: { left: number; top: number; width: number; height: number },
  ordinal: number,
  mode: OcclusionMode
): string {
  const props = [
    `left=${floatToDisplay(mask.left)}`,
    `top=${floatToDisplay(mask.top)}`,
    `width=${floatToDisplay(mask.width)}`,
    `height=${floatToDisplay(mask.height)}`,
  ]
  if (mode === 'hide-all-guess-one') props.push('oi=1')
  return `{{c${ordinal}::image-occlusion:rect:${props.join(':')}}}<br>`
}

// 組出整個 Occlusion 欄位。同一張卡（同一個編號）的多個矩形會相鄰輸出，跟 Anki
// 編輯器把群組（fabric group）拆成多個同編號 cloze 的做法一致。
export function buildOcclusionField(masks: OcclusionMask[], mode: OcclusionMode): string {
  const ordered = assignOrdinals(masks)
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => a.ordinal - b.ordinal || a.index - b.index)
  return ordered.map(({ mask, ordinal }) => rectToCloze(mask, ordinal, mode)).join('')
}

// 一張筆記會產生幾張卡片（＝不重複的 cloze 編號數）。
export function countOcclusionCards(masks: OcclusionMask[]): number {
  return new Set(assignOrdinals(masks).map((m) => m.ordinal)).size
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// Back Extra 欄位：原本的備註，加上（使用者有勾選時）每張卡對應的答案文字。
// Back Extra 只會出現在卡片背面（官方模板：afmt 才有 {{#Back Extra}}），所以
// 答案文字絕對不會出現在正面。
export function buildBackExtra(notes: string, masks: OcclusionMask[], includeLabels: boolean): string {
  const base = notes ?? ''
  if (!includeLabels) return base
  const byOrdinal = new Map<number, string[]>()
  for (const { mask, ordinal } of assignOrdinals(masks)) {
    const label = mask.label?.trim()
    if (!label) continue
    const list = byOrdinal.get(ordinal) ?? []
    list.push(label)
    byOrdinal.set(ordinal, list)
  }
  if (byOrdinal.size === 0) return base
  const lines = [...byOrdinal.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ordinal, labels]) => `${ordinal}. ${escapeHtml(labels.join('、'))}`)
  const answers = lines.join('<br>')
  return base ? `${base}<br><br>${answers}` : answers
}

export interface ParsedOcclusion {
  ordinal: number
  shape: string
  props: Record<string, string>
}

// 反向解析（給測試與歷史紀錄預覽用），只處理我們自己產生的 rect 格式。
export function parseOcclusionField(field: string): ParsedOcclusion[] {
  const result: ParsedOcclusion[] = []
  const re = /\{\{c(\d+)::image-occlusion:([a-z]+)((?::[a-zA-Z]+=[^:}]*)*)\}\}/g
  let match: RegExpExecArray | null
  while ((match = re.exec(field)) !== null) {
    const props: Record<string, string> = {}
    match[3]
      .split(':')
      .filter(Boolean)
      .forEach((pair) => {
        const eq = pair.indexOf('=')
        props[pair.slice(0, eq)] = pair.slice(eq + 1)
      })
    result.push({ ordinal: Number(match[1]), shape: match[2], props })
  }
  return result
}
