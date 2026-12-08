// 「存入 Anki」（AnkiConnect）走 Image Occlusion 時用的純函式：從使用者 Anki 裡的
// 筆記類型清單挑出 stock Image Occlusion、把欄位值對應到欄位名稱、組出 addNote 的
// payload。全部不碰網路，方便測試；真正呼叫 AnkiConnect 的部分在 lib/anki-connect.ts。
//
// 為什麼不用名稱找：Anki 建立 stock 筆記類型時，名稱與欄位名稱都是用當下的介面語言
// 翻譯（rslib/src/image_occlusion/notetype.rs 用 tr.notetypes_image_occlusion_name()、
// tr.notetypes_occlusion()...）。繁體中文介面的 Anki 叫「影像遮擋」，欄位是
// 遮擋／影像／頁首／背面額外內容／註解（anki-core-i18n core/zh-TW/notetypes.ftl），
// 所以名稱與欄位名稱都不能寫死。
//
// 不會被翻譯、可以拿來判斷的特徵：
// - 模板 qfmt 一定有 `<div id="image-occlusion-container">` 與
//   `anki.imageOcclusion.setup()`（notetype.rs 的 qfmt）。
// - schema11 JSON 的 originalStockKind = 6（ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION）；
//   AnkiConnect 的 findModelsById 會原樣回傳 schema11 JSON，所以有這個欄位，
//   舊版 AnkiConnect 沒有 findModelsById 時就只靠模板判斷。
// - 欄位的 tag：notetype.rs 給 5 個欄位 tag 0~4（ImageOcclusionField：OCCLUSIONS、
//   IMAGE、HEADER、BACK_EXTRA、COMMENTS），使用者就算調整過欄位順序也對得上。
import { DEFAULT_OCCLUSION_MODE, type OcclusionMask, type OcclusionMode } from './types'
import { buildBackExtra, buildOcclusionField } from './occlusion-string'
import { ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION } from './notetype'
import { parseTags } from './tags'

export const STOCK_IO_NAME = 'Image Occlusion'
const IO_TEMPLATE_MARKERS = ['image-occlusion-container', 'anki.imageOcclusion.setup']
// Occlusion、Image、Header、Back Extra 不能刪（preventDeletion），Comments 可以刪，
// 所以至少要有 4 個欄位。
const MIN_IO_FIELDS = 4

export interface IoModelCandidate {
  id: number
  name: string
  fields: { name: string; tag?: number | null }[]
  // 每個卡片模板的正面（qfmt）
  questionTemplates: string[]
  originalStockKind?: number
}

export interface ImageOcclusionModelInfo {
  name: string
  // 依 ImageOcclusionField 順序（Occlusion、Image、Header、Back Extra、Comments）
  // 對應到使用者 Anki 裡真正的欄位名稱；欄位被刪掉（只有 Comments 可以）就是 undefined。
  fieldNames: (string | undefined)[]
}

export function isImageOcclusionModel(model: IoModelCandidate): boolean {
  if (model.fields.length < MIN_IO_FIELDS) return false
  return model.questionTemplates.some((q) => IO_TEMPLATE_MARKERS.some((marker) => q.includes(marker)))
}

// 依 ImageOcclusionField 順序回傳欄位名稱。欄位有 tag（findModelsById 才拿得到）
// 而且 0~3 都在的話用 tag 對應，否則照欄位順序。
export function mapIoFieldNames(fields: IoModelCandidate['fields']): (string | undefined)[] {
  const byTag = new Map<number, string>()
  for (const f of fields) {
    if (typeof f.tag === 'number' && f.tag >= 0 && f.tag <= 4 && !byTag.has(f.tag)) byTag.set(f.tag, f.name)
  }
  if ([0, 1, 2, 3].every((t) => byTag.has(t))) {
    return [0, 1, 2, 3, 4].map((t) => byTag.get(t))
  }
  return [0, 1, 2, 3, 4].map((i) => fields[i]?.name)
}

// 從使用者所有筆記類型裡挑出要用的 Image Occlusion 筆記類型；沒有就回傳 null。
// 排序（越前面越優先）：
// 1. 名稱就是 stock 的英文名稱「Image Occlusion」（不分大小寫）
// 2. originalStockKind = 6（Anki 自己建立的 stock IO，或從 stock 複製的）
// 3. 名稱不是以 "+" 結尾（匯入 .apkg 撞名時 Anki 會自動加 "+"，那是我們匯入的副本）
// 4. 欄位名稱剛好是英文的 Occlusion/Image/Header/Back Extra/Comments
// 5. id 較小（較早建立，stock 通常是 collection 建立時就有）
export function pickImageOcclusionModel(models: IoModelCandidate[]): ImageOcclusionModelInfo | null {
  const englishFields = ['occlusion', 'image', 'header', 'back extra', 'comments']
  const score = (m: IoModelCandidate) => [
    m.name.trim().toLowerCase() === STOCK_IO_NAME.toLowerCase() ? 0 : 1,
    m.originalStockKind === ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION ? 0 : 1,
    m.name.trim().endsWith('+') ? 1 : 0,
    englishFields.every((name, i) => m.fields[i]?.name.trim().toLowerCase() === name) ? 0 : 1,
  ]
  const ranked = models
    .filter(isImageOcclusionModel)
    .map((m) => ({ m, s: score(m) }))
    .sort((a, b) => {
      for (let i = 0; i < a.s.length; i++) if (a.s[i] !== b.s[i]) return a.s[i] - b.s[i]
      return a.m.id - b.m.id
    })
  const best = ranked[0]?.m
  return best ? { name: best.name, fieldNames: mapIoFieldNames(best.fields) } : null
}

export const IMAGE_OCCLUSION_MODEL_MISSING_MESSAGE =
  '在你的 Anki 裡找不到內建的 Image Occlusion（影像遮擋）筆記類型。這個筆記類型是 Anki 23.10 才加入的，請先把 Anki 更新到 23.10（含）以上的版本；如果你刪除或改過它的模板，請在 Anki 的「管理筆記類型」→「新增」選「Image Occlusion／影像遮擋」重新建立一個。'

export interface AnkiOcclusionCardInput {
  filename: string
  notes: string
  image: { filename: string; base64: string }
  // 在網站上畫好的遮罩；有的話直接寫進 Occlusion 欄位，存進 Anki 就是完成的卡片
  masks?: OcclusionMask[]
  occlusionMode?: OcclusionMode
  includeLabels?: boolean
}

// 沒有在網站上畫遮罩時，先給一個置中、佔一半大小的預設遮罩，讓使用者在 Anki 裡
// 打開筆記時看到看得見、位置合理的起點，再自己調整。（Occlusion 是 cloze 欄位，
// 沒有 {{c1::...}} 的話 Anki 會直接拒收整則筆記。）
const DEFAULT_OCCLUSION_SHAPE = buildOcclusionField(
  [{ id: 'default', left: 0.25, top: 0.25, width: 0.5, height: 0.5 }],
  DEFAULT_OCCLUSION_MODE
)

// 寫進 Header 的提示（會出現在卡片正面）。寫進卡片的固定文字一律英文。
export function unmaskedHeaderText(filename: string): string {
  return `No masks drawn yet for "${filename}". Adjust the position and size of this placeholder mask in Anki.`
}

// 組出一則 addNote 的 payload（AnkiConnect 的 note 物件）。
export function buildOcclusionNotePayload(
  card: AnkiOcclusionCardInput,
  deckName: string,
  model: ImageOcclusionModelInfo,
  tags: readonly string[] = []
) {
  const masks = card.masks ?? []
  const occlusion = buildOcclusionField(masks, card.occlusionMode ?? DEFAULT_OCCLUSION_MODE)
  // 有遮罩：Occlusion 放遮罩資料，Header 留空（Header 會顯示在正面，不能放任何可能
  // 洩題的文字），答案只依使用者設定放進 Back Extra（只在背面）。
  // 沒有遮罩：放一個預設的遮罩範圍，Header 提示使用者自己在 Anki 裡調整。
  const values = occlusion
    ? [occlusion, '', '', buildBackExtra(card.notes, masks, card.includeLabels ?? false), '']
    : [DEFAULT_OCCLUSION_SHAPE, '', unmaskedHeaderText(card.filename), card.notes, '']
  const fields: Record<string, string> = {}
  model.fieldNames.forEach((name, i) => {
    if (name) fields[name] = values[i] ?? ''
  })
  const imageFieldName = model.fieldNames[1] ?? 'Image'
  return {
    deckName,
    modelName: model.name,
    fields,
    tags: parseTags(tags),
    options: { allowDuplicate: true },
    picture: [{ filename: card.image.filename, data: card.image.base64, fields: [imageFieldName] }],
  }
}
