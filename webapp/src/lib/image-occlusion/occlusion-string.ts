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
  // 這個遮罩是否因為「同名」被自動跟其他遮罩合成同一張卡（給 UI 顯示用）
  autoGrouped: boolean
}

// 比對「同名」用的 key：去掉頭尾空白、把連續空白縮成一個、忽略大小寫。label 是
// 空的（或只有空白）就不算，回傳 null。
export function normalizeLabelKey(label: string | undefined | null): string | null {
  if (!label) return null
  const key = label.trim().replace(/\s+/g, ' ').toLowerCase()
  return key ? key : null
}

// 會參加自動群組的 key：有 label、而且使用者沒有讓它退出自動群組。
export function autoGroupKey(mask: Pick<OcclusionMask, 'label' | 'noAutoGroup'>): string | null {
  if (mask.noAutoGroup) return null
  return normalizeLabelKey(mask.label)
}

// 依照遮罩的順序分配 cloze 編號（c1、c2...）。這是 .apkg、CSV、AnkiConnect、
// 模擬器預覽、歷史紀錄共用的唯一入口，所有「哪些遮罩是同一張卡」的規則都在這裡：
// - 同一個 groupId 的矩形是同一張卡（使用者手動「合併成同一張卡」）。
// - label 相同（normalizeLabelKey）的矩形也是同一張卡（自動群組），除非該遮罩
//   設了 noAutoGroup。空 label 不參加。
// - 兩種規則會遞移合併（union-find）：A、B 同 groupId，B、C 同名 → A、B、C 同一張卡；
//   一個矩形只會有一個編號。
// - 編號依「該群組第一個矩形出現的順序」從 1 開始連號。
// 無效的（太小的）遮罩會被略過，不佔編號、也不會把別人連在一起。
export function assignOrdinals(masks: OcclusionMask[]): OrdinalMask[] {
  const usable = masks.map((raw) => normalizeRect(raw)).filter(isUsableMask)

  const parent = usable.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    // 永遠讓較早出現的當根，編號順序才會穩定
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }

  const firstByGroup = new Map<string, number>()
  const firstByLabel = new Map<string, number>()
  const labelCount = new Map<string, number>()
  usable.forEach((mask, i) => {
    if (mask.groupId) {
      const first = firstByGroup.get(mask.groupId)
      if (first === undefined) firstByGroup.set(mask.groupId, i)
      else union(first, i)
    }
    const key = autoGroupKey(mask)
    if (key) {
      labelCount.set(key, (labelCount.get(key) ?? 0) + 1)
      const first = firstByLabel.get(key)
      if (first === undefined) firstByLabel.set(key, i)
      else union(first, i)
    }
  })

  const ordinalByRoot = new Map<number, number>()
  let next = 1
  return usable.map((mask, i) => {
    const root = find(i)
    let ordinal = ordinalByRoot.get(root)
    if (ordinal === undefined) {
      ordinal = next++
      ordinalByRoot.set(root, ordinal)
    }
    const key = autoGroupKey(mask)
    return { mask, ordinal, autoGrouped: key !== null && (labelCount.get(key) ?? 0) > 1 }
  })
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

// 每個 cloze 編號（＝每張卡）的答案文字，依編號排序。同一張卡多個 label 去重後
// 用 ", " 連接（寫進卡片的固定文字一律英文標點）。沒有 label 的編號不列。
export function answersByOrdinal(masks: OcclusionMask[]): { ordinal: number; labels: string[] }[] {
  const byOrdinal = new Map<number, string[]>()
  for (const { mask, ordinal } of assignOrdinals(masks)) {
    const label = mask.label?.trim().replace(/\s+/g, ' ')
    if (!label) continue
    const list = byOrdinal.get(ordinal) ?? []
    // 同名自動群組的遮罩 label 一樣，只列一次（比對方式跟自動群組相同）
    if (!list.some((l) => normalizeLabelKey(l) === normalizeLabelKey(label))) list.push(label)
    byOrdinal.set(ordinal, list)
  }
  return [...byOrdinal.entries()].sort((a, b) => a[0] - b[0]).map(([ordinal, labels]) => ({ ordinal, labels }))
}

// Back Extra 欄位：使用者的備註放最前面，再加上（使用者有勾選時）答案文字。
//
// Back Extra 是「筆記層級」欄位：同一則筆記的每一張卡都顯示同一份內容，Anki 也
// 不會對它做 cloze 處理（官方 afmt 只是 {{#Back Extra}}<div>{{Back Extra}}</div>{{/Back Extra}}，
// 見 rslib/src/image_occlusion/notetype.rs；qfmt 沒有 Back Extra，所以只會出現在背面）。
// 為了讓每張卡只看到「自己的」答案，每個編號的答案放進各自的元素，再用一段
// <style> 依 body 上的 card{N} class 把其他編號藏起來：
// - Anki 桌面版：qt/aqt/theme.py body_classes_for_card_ord() 回傳
//   `card card{ord + 1} ...`，reviewer / previewer / 卡片版型編輯器都用它設 body class；
//   cloze 類型的 card.ord = cloze 編號 − 1，所以 c3 那張卡的 body 有 card3。
// - AnkiDroid：CardAppearance.getCardClass() / PreviewerHelpers.bodyClassForCardOrd()
//   也是 `card card{ord + 1}`。
// - AnkiMobile 是閉源，無法從原始碼確認；Anki 手冊（templates/styling）把 .card1
//   這類 card-specific styling 當成通用功能說明。
// 沒有 card{N} class 的環境（例如只看欄位內容、或匯入到其他工具）不會套用任何隱藏
// 規則，就退回成「列出全部答案、前面有編號」，不會壞掉；有 card{N} 時連編號也一併
// 藏起來，只剩這張卡的答案。
export function buildBackExtra(notes: string, masks: OcclusionMask[], includeLabels: boolean): string {
  const base = notes ?? ''
  if (!includeLabels) return base
  const answers = answersByOrdinal(masks)
  if (answers.length === 0) return base
  // 隱藏規則要涵蓋「每一個」編號（包含沒有 label 的），否則沒有答案的那張卡背面會
  // 把其他卡的答案全部列出來。
  const allOrdinals = [...new Set(assignOrdinals(masks).map((m) => m.ordinal))].sort((a, b) => a - b)
  const rules = allOrdinals
    .map(
      (n) =>
        `.card${n} .ankigen-ans:not(.ankigen-ans-${n}),.card${n} .ankigen-ans-num{display:none}`
    )
    .join('')
  const items = answers
    .map(
      ({ ordinal, labels }) =>
        `<div class="ankigen-ans ankigen-ans-${ordinal}"><span class="ankigen-ans-num">${ordinal}. </span>${escapeHtml(
          labels.join(', ')
        )}</div>`
    )
    .join('')
  const block = `<div class="ankigen-answers"><style>${rules}</style>${items}</div>`
  return base ? `${base}<br><br>${block}` : block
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
