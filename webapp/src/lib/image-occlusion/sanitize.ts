// 伺服器端收到歷史紀錄的遮罩資料時用：只留下格式正確的欄位，避免奇怪的資料
// 被存進 history_records.cards（JSONB）。
import { normalizeRect } from './occlusion-string'
import type { OcclusionMask, OcclusionMode } from './types'

const MAX_MASKS_PER_IMAGE = 300

export function sanitizeMasks(raw: unknown): OcclusionMask[] {
  if (!Array.isArray(raw)) return []
  const result: OcclusionMask[] = []
  for (const item of raw.slice(0, MAX_MASKS_PER_IMAGE)) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    const nums = [m.left, m.top, m.width, m.height]
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) continue
    const rect = normalizeRect({
      left: m.left as number,
      top: m.top as number,
      width: m.width as number,
      height: m.height as number,
    })
    const mask: OcclusionMask = {
      id: typeof m.id === 'string' && m.id ? m.id.slice(0, 64) : `m${result.length + 1}`,
      ...rect,
    }
    if (typeof m.groupId === 'string' && m.groupId) mask.groupId = m.groupId.slice(0, 64)
    if (typeof m.label === 'string' && m.label.trim()) mask.label = m.label.slice(0, 200)
    result.push(mask)
  }
  return result
}

export function sanitizeOcclusionMode(raw: unknown): OcclusionMode | undefined {
  return raw === 'hide-all-guess-one' || raw === 'hide-one-guess-one' ? raw : undefined
}
