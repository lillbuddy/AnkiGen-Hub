// 產生 Anki 可以匯入的 CSV（逗號分隔、每欄都加引號），純前端組字串，
// 不需要額外打伺服器 API——歷史紀錄頁面本來就已經有完整的卡片資料。
import type { ClozeCard, McqCard, SlidesMcqCard } from '@/lib/history-types'
import { convertMathDelimiters } from '@/lib/convert-math-delimiters'
import { buildBackExtra, buildOcclusionField, escapeHtml } from '@/lib/image-occlusion/occlusion-string'
import {
  DEFAULT_OCCLUSION_MODE,
  type OcclusionMask,
  type OcclusionMode,
} from '@/lib/image-occlusion/types'

function escapeCsvField(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '')
  return `"${str.replace(/"/g, '""')}"`
}

function csvRow(fields: (string | number | boolean | null | undefined)[]): string {
  return fields.map(escapeCsvField).join(',') + '\n'
}

// 純文字選擇題（沒有圖片）：[題目, 選項A~F, 答案, 是否多選, 備註]，題目和備註要先轉換數學公式分隔符號。
export function buildMcqCsv(cards: McqCard[]): string {
  return cards
    .map((card) =>
      csvRow([
        convertMathDelimiters(card.questionText),
        card.optionA,
        card.optionB,
        card.optionC,
        card.optionD,
        card.optionE,
        card.optionF,
        card.answer,
        card.isMultiple ? '1' : '',
        convertMathDelimiters(card.notes),
      ])
    )
    .join('')
}

// 圖片選擇題：[題目(含<img>), 選項A~F, 答案, 是否多選, 備註]
export function buildSlidesMcqCsv(cards: SlidesMcqCard[]): string {
  return cards
    .map((card) => {
      const questionHtml = `<img src="${card.filename}"><br>${card.questionText}`
      return csvRow([
        questionHtml,
        card.optionA,
        card.optionB,
        card.optionC,
        card.optionD,
        card.optionE,
        card.optionF,
        card.answer,
        card.isMultiple ? '1' : '',
        card.notes,
      ])
    })
    .join('')
}

// Image Occlusion（Anki 原生筆記類型）：[Occlusion, Image, Header, Back Extra, Comments]
// 有畫遮罩的圖片：Occlusion 欄位直接是 Anki 格式的遮罩資料（{{c1::image-occlusion:rect:...}}），
// 匯入後就有卡片、不用再進 Anki 畫。沒有遮罩的圖片維持舊行為：放「尚未框選」佔位字串
// （Occlusion 欄位一定要有非空字串，Anki 的匯入規則是第一欄空白就會整筆跳過）。
// 答案文字（遮罩的 label）只在 includeLabels 時放進 Back Extra，不會出現在正面。
export function buildSlidesOcclusionCsv(
  cards: {
    filename: string
    notes: string
    masks?: OcclusionMask[]
    occlusionMode?: OcclusionMode
    includeLabels?: boolean
  }[],
  defaults: { mode?: OcclusionMode; includeLabels?: boolean } = {}
): string {
  return cards
    .map((card) => {
      const masks = card.masks ?? []
      const mode = card.occlusionMode ?? defaults.mode ?? DEFAULT_OCCLUSION_MODE
      const occlusion = buildOcclusionField(masks, mode)
      if (!occlusion) {
        return csvRow([`尚未框選：${card.filename}`, `<img src="${card.filename}">`, '', card.notes, ''])
      }
      const includeLabels = card.includeLabels ?? defaults.includeLabels ?? false
      return csvRow([
        occlusion,
        `<img src="${escapeHtml(card.filename)}">`,
        '',
        buildBackExtra(card.notes, masks, includeLabels),
        '',
      ])
    })
    .join('')
}

// 克漏字卡片（AnkiGen Hub 自訂筆記類型）：[Sentence(含 **word** 原文標記), Word, Explanation]
export function buildClozeCsv(cards: ClozeCard[]): string {
  return cards.map((card) => csvRow([card.sentence, card.word, card.notes])).join('')
}

export function downloadCsv(filename: string, content: string) {
  const blob = new Blob(['\ufeff' + content], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.visibility = 'hidden'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
