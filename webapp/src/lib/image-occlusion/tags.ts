// 匯出筆記用的 Anki tags：解析使用者輸入、清理成 Anki 接受的格式。
// .apkg（notes.tags）、CSV（#tags column）、AnkiConnect（addNote 的 tags）、
// 伺服器端存歷史紀錄時都用這一套，結果才會一致。
//
// Anki 的規則（ankitects/anki 26.09.5）：
// - rslib/src/tags/mod.rs is_tag_separator()：空白（' '）與全形空白（U+3000）是
//   tag 之間的分隔字元，所以單一 tag 裡不能有空白。
// - rslib/src/tags/register.rs invalid_char_for_tag()：ASCII 控制字元與分隔字元會被
//   刪掉；normalized_tag_name_component() 會把 `::` 分出來的每一段 trim，空的段落
//   變成 "blank"。階層用 `::`（例如 Bio::Ch20）。
// - tag 比對不分大小寫（UniCase），所以去重也不分大小寫，保留第一次出現的寫法。

export const MAX_TAGS = 30
export const MAX_TAG_LENGTH = 100

// 使用者輸入時用來分隔多個 tag 的字元：任何空白、半形/全形逗號、頓號、分號。
const SEPARATORS = /[\s,，、;；]+/u
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g

// 清理單一 tag；清完是空的就回傳 null。
export function sanitizeTag(raw: string): string | null {
  // 階層：每一段頭尾空白去掉、中間的空白換成 "_"（單一 tag 不能有空白）、控制字元刪掉；
  // 空的段落（a::::b、::a、a::、只有空白）直接去掉，不讓 Anki 補成 "blank"。
  const parts = raw
    .normalize('NFC')
    .split('::')
    .map((p) => p.trim().replace(/\s+/gu, '_').replace(CONTROL_CHARS, ''))
    .filter(Boolean)
  if (parts.length === 0) return null
  const tag = parts.join('::').slice(0, MAX_TAG_LENGTH).replace(/:+$/, '')
  return tag || null
}

// 解析 tags → 清理、不分大小寫去重。
// - 字串（使用者輸入框）：用空白、逗號等分隔成多個 tag。
// - 陣列（已經是一個一個的 tag，例如程式內部傳遞、歷史紀錄 JSONB）：每個元素就是
//   一個 tag，元素裡的空白會換成 "_"（不會被拆成兩個），非字串元素略過。
export function parseTags(input: string | readonly unknown[] | null | undefined): string[] {
  if (input == null) return []
  const pieces =
    typeof input === 'string'
      ? input.split(SEPARATORS)
      : input.filter((item): item is string => typeof item === 'string')
  const seen = new Set<string>()
  const result: string[] = []
  for (const piece of pieces) {
    const tag = sanitizeTag(piece)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(tag)
    if (result.length >= MAX_TAGS) break
  }
  return result
}

// Anki notes.tags 欄位的格式：前後各一個空白、中間用空白分隔（rslib/src/notes/mod.rs
// join_tags）；沒有 tag 就是空字串。
export function joinTagsForNotesTable(tags: readonly string[]): string {
  return tags.length > 0 ? ` ${tags.join(' ')} ` : ''
}

// ---- 最近用過的 tags（只存在瀏覽器 localStorage，非必要功能，失敗就略過） ----

const RECENT_TAGS_KEY = 'ankigen.occlusion.recentTags'
const MAX_RECENT_TAGS = 12

export function loadRecentTags(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(RECENT_TAGS_KEY)
    return raw ? parseTags(JSON.parse(raw) as unknown[]).slice(0, MAX_RECENT_TAGS) : []
  } catch {
    return []
  }
}

// 把這次匯出用的 tags 放到最前面，回傳更新後的清單。
export function rememberRecentTags(tags: readonly string[]): string[] {
  const merged = parseTags([...tags, ...loadRecentTags()]).slice(0, MAX_RECENT_TAGS)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_TAGS_KEY, JSON.stringify(merged))
    } catch {
      // localStorage 可能被停用或滿了，不影響匯出
    }
  }
  return merged
}
