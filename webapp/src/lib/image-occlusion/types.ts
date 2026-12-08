// Image Occlusion 遮罩的共用型別。座標一律以「圖片原始尺寸」的 0–1 比例儲存
// （跟 Anki 內建 Image Occlusion 存進 Occlusion 欄位的格式一致），畫面縮放、
// 手機/桌機切換時只要用百分比定位，遮罩就會跟圖片對齊。

export interface OcclusionMask {
  id: string
  left: number
  top: number
  width: number
  height: number
  // 同一個 groupId 的矩形會合成同一張卡（同一個 cloze 編號）。沒有 groupId
  // 的矩形各自一張卡。
  groupId?: string
  // 遮罩底下的答案文字（例如 PDF 建議遮罩帶進來的文字，或使用者自己填的）。
  // 只在使用者勾選「在背面列出答案」時才會寫進 Back Extra，絕不會進 Occlusion
  // 欄位、也不會畫到圖片上。
  label?: string
  // 預設會把 label 相同（忽略大小寫、頭尾與重複空白）的遮罩自動合成同一張卡，
  // 避免「只遮一個」模式下另一個同名標籤露在圖上、直接洩漏答案。使用者在遮罩清單
  // 按「取消群組／退出群組」後會設成 true，這個遮罩就不參加自動群組（明確的
  // groupId 仍然有效）。
  noAutoGroup?: boolean
}

// 'hide-all-guess-one'：全部遮、只考一個（Anki 編輯器的 Hide All, Guess One，
//   每個形狀帶 oi=1，其他卡片的遮罩在正面也會蓋著）。
// 'hide-one-guess-one'：只遮一個（Hide One, Guess One，不帶 oi，正面只蓋要考的那一個）。
export type OcclusionMode = 'hide-all-guess-one' | 'hide-one-guess-one'

export const DEFAULT_OCCLUSION_MODE: OcclusionMode = 'hide-all-guess-one'

// PDF 文字座標推導出來的「建議遮罩」，使用者可以逐一接受或拒絕。
export interface MaskSuggestion {
  id: string
  left: number
  top: number
  width: number
  height: number
  text: string
}
