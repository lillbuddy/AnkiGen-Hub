// 在瀏覽器（或 Node）裡直接組出一個 Anki 可以匯入的 .apkg。
//
// .apkg 是一個 zip：
// - collection.anki21 / collection.anki2：schema 11 的 SQLite 資料庫（Anki 的
//   rslib/src/import_export/package/meta.rs：有 collection.anki21 就當 Legacy2 讀，
//   否則讀 collection.anki2，兩者都是 SchemaVersion::V11）。兩個檔案內容相同，
//   新舊版本的 Anki 都讀得到。
// - media：JSON，{"0": "實際檔名.jpg", ...}
// - 0、1、2...：媒體檔本體（檔名就是 media 對照表的 key）
//
// 資料表結構照 rslib/src/storage/schema11.sql。
import { strToU8, zipSync, type Zippable } from 'fflate'
import type { SqlJsStatic } from 'sql.js'
import {
  BASE91_CHARS,
  imageContentIdentity,
  noteKeyIdentity,
  occurrenceIndexes,
  stableOcclusionGuid,
} from './guid'
import { buildImageOcclusionNotetype, IO_NOTETYPE_ID, IO_NOTETYPE_MOD } from './notetype'
import {
  buildBackExtra,
  buildOcclusionField,
  assignOrdinals,
  escapeHtml,
} from './occlusion-string'
import { joinTagsForNotesTable, parseTags } from './tags'
import type { OcclusionMask, OcclusionMode } from './types'

export interface ApkgOcclusionImageInput {
  filename: string
  data: Uint8Array
  masks: OcclusionMask[]
  header?: string
  notes?: string
  comments?: string
  // 選填：這張圖的穩定來源身分（例如歷史紀錄 id + 圖片序號）。有的話用它算 guid，
  // 取代預設的「圖片位元組 sha256」。目前呼叫端都沒有傳（圖片工具頁存進歷史紀錄前
  // 沒有穩定 id，而且同一張圖從工具頁和歷史紀錄頁匯出要得到同一個 guid，內容雜湊
  // 兩邊都拿得到），見 guid.ts。
  noteKey?: string
}

export interface BuildApkgOptions {
  deckName: string
  mode: OcclusionMode
  images: ApkgOcclusionImageInput[]
  // 是否把遮罩的答案文字列在 Back Extra（只會出現在背面）
  includeLabelsInBackExtra?: boolean
  // 每則筆記都會帶上的 Anki tags（會經過 parseTags 清理：去空白、去重、保留 ::）
  tags?: string[]
  // 方便測試固定時間
  now?: Date
}

export interface BuildApkgResult {
  data: Uint8Array
  noteCount: number
  cardCount: number
  skippedImages: string[]
}

const SCHEMA11_SQL = `
CREATE TABLE col (
  id integer PRIMARY KEY,
  crt integer NOT NULL,
  mod integer NOT NULL,
  scm integer NOT NULL,
  ver integer NOT NULL,
  dty integer NOT NULL,
  usn integer NOT NULL,
  ls integer NOT NULL,
  conf text NOT NULL,
  models text NOT NULL,
  decks text NOT NULL,
  dconf text NOT NULL,
  tags text NOT NULL
);
CREATE TABLE notes (
  id integer PRIMARY KEY,
  guid text NOT NULL,
  mid integer NOT NULL,
  mod integer NOT NULL,
  usn integer NOT NULL,
  tags text NOT NULL,
  flds text NOT NULL,
  sfld integer NOT NULL,
  csum integer NOT NULL,
  flags integer NOT NULL,
  data text NOT NULL
);
CREATE TABLE cards (
  id integer PRIMARY KEY,
  nid integer NOT NULL,
  did integer NOT NULL,
  ord integer NOT NULL,
  mod integer NOT NULL,
  usn integer NOT NULL,
  type integer NOT NULL,
  queue integer NOT NULL,
  due integer NOT NULL,
  ivl integer NOT NULL,
  factor integer NOT NULL,
  reps integer NOT NULL,
  lapses integer NOT NULL,
  left integer NOT NULL,
  odue integer NOT NULL,
  odid integer NOT NULL,
  flags integer NOT NULL,
  data text NOT NULL
);
CREATE TABLE revlog (
  id integer PRIMARY KEY,
  cid integer NOT NULL,
  usn integer NOT NULL,
  ease integer NOT NULL,
  ivl integer NOT NULL,
  lastIvl integer NOT NULL,
  factor integer NOT NULL,
  time integer NOT NULL,
  type integer NOT NULL
);
CREATE TABLE graves (
  usn integer NOT NULL,
  oid integer NOT NULL,
  type integer NOT NULL
);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);
`

const FIELD_SEPARATOR = '\x1f'

// Anki 的 guid 是 base91 字元組成的字串（rslib/src/notes/mod.rs 用隨機 64-bit 數字做
// base91 編碼，長度約 10 個字元）。.apkg 匯出已改用 guid.ts 的確定性 guid（重複匯出
// 會更新同一則筆記），這個隨機版本只是保留給需要「一定是新筆記」的情境。
export function randomGuid(): string {
  const bytes = new Uint8Array(10)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => BASE91_CHARS[b % BASE91_CHARS.length]).join('')
}

// 跟 Anki 的 strip_html_preserving_media_filenames 一樣的精神：<img src="x"> 換成
// 檔名，其他標籤拿掉，常見的 HTML entity 還原。用來算 sfld / csum。
export function stripHtmlPreservingMediaFilenames(html: string): string {
  return html
    .replace(/<img[^>]*src=["']?([^"'>\s]+)["']?[^>]*>/gi, ' $1 ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

// Anki 的 field_checksum：sha1(去掉 HTML 的第一個欄位) 取前 8 個 hex 字元轉成整數。
export async function fieldChecksum(text: string): Promise<number> {
  const digest = await globalThis.crypto.subtle.digest('SHA-1', strToU8(stripHtmlPreservingMediaFilenames(text)))
  const hex = Array.from(new Uint8Array(digest).slice(0, 4))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return parseInt(hex, 16)
}

// 牌組 ID：用牌組名稱算一個穩定的數字（同名牌組重複匯入時 ID 一致）。
export function deckIdFromName(name: string): number {
  let hash = 0x811c9dc5
  for (const ch of name) {
    hash ^= ch.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return 1_500_000_000_000 + (hash % 1_000_000_000)
}

// 同一個 .apkg 裡媒體檔名必須唯一；遇到重複就加 _2、_3。
function uniqueFilename(name: string, used: Set<string>): string {
  const safe = name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'image.jpg'
  if (!used.has(safe)) {
    used.add(safe)
    return safe
  }
  const dot = safe.lastIndexOf('.')
  const base = dot > 0 ? safe.slice(0, dot) : safe
  const ext = dot > 0 ? safe.slice(dot) : ''
  let n = 2
  while (used.has(`${base}_${n}${ext}`)) n++
  const result = `${base}_${n}${ext}`
  used.add(result)
  return result
}

function sqlInt(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`不是有效的整數：${n}`)
  return String(Math.trunc(n))
}

export async function buildImageOcclusionApkg(
  SQL: SqlJsStatic,
  options: BuildApkgOptions
): Promise<BuildApkgResult> {
  const now = options.now ?? new Date()
  const nowMs = now.getTime()
  const nowSecs = Math.floor(nowMs / 1000)
  const deckName = options.deckName.trim() || 'AnkiGen Hub'
  const deckId = deckIdFromName(deckName)
  const tagsField = joinTagsForNotesTable(parseTags(options.tags ?? []))

  const db = new SQL.Database()
  try {
    db.run(SCHEMA11_SQL)

    // notetype 的 mod 固定（IO_NOTETYPE_MOD），不跟著匯出時間走，這樣重新匯入不會蓋掉
    // 使用者在 Anki 裡改過的 CSS / 模板（見 notetype.ts）。col、deck 的 mod 照舊。
    const notetype = buildImageOcclusionNotetype({ mod: IO_NOTETYPE_MOD, deckId })
    const conf = {
      activeDecks: [1],
      addToCur: true,
      collapseTime: 1200,
      curDeck: 1,
      curModel: String(IO_NOTETYPE_ID),
      dueCounts: true,
      estTimes: true,
      newBury: true,
      newSpread: 0,
      nextPos: 1,
      sortBackwards: false,
      sortType: 'noteFld',
      timeLim: 0,
    }
    const deckBase = {
      usn: -1,
      lrnToday: [0, 0],
      revToday: [0, 0],
      newToday: [0, 0],
      timeToday: [0, 0],
      collapsed: false,
      browserCollapsed: false,
      desc: '',
      dyn: 0,
      conf: 1,
      extendNew: 0,
      extendRev: 0,
    }
    const decks: Record<string, unknown> = {
      '1': { ...deckBase, id: 1, name: 'Default', mod: nowSecs },
      [String(deckId)]: { ...deckBase, id: deckId, name: deckName, mod: nowSecs },
    }
    const dconf = {
      '1': {
        id: 1,
        name: 'Default',
        mod: 0,
        usn: 0,
        maxTaken: 60,
        autoplay: true,
        timer: 0,
        replayq: true,
        dyn: false,
        new: {
          bury: false,
          delays: [1, 10],
          initialFactor: 2500,
          ints: [1, 4, 0],
          order: 1,
          perDay: 20,
        },
        lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
        rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
      },
    }

    db.run(
      `INSERT INTO col VALUES (1, ${sqlInt(nowSecs - (nowSecs % 86400))}, ${sqlInt(nowMs)}, ${sqlInt(
        nowMs
      )}, 11, 0, 0, 0, ?, ?, ?, ?, '{}')`,
      [
        JSON.stringify(conf),
        JSON.stringify({ [String(IO_NOTETYPE_ID)]: notetype }),
        JSON.stringify(decks),
        JSON.stringify(dconf),
      ]
    )

    const zipEntries: Zippable = {}
    const mediaMap: Record<string, string> = {}
    const usedFilenames = new Set<string>()
    const skippedImages: string[] = []
    let noteId = nowMs
    let cardId = nowMs
    let duePosition = 1
    let noteCount = 0
    let cardCount = 0

    // guid 的身分與出現序號：對「所有」輸入圖片（包含沒遮罩、會被跳過的）依序計算，
    // 這樣某張重複圖片暫時沒畫遮罩時，其他張的序號不會跟著位移。
    const identities = await Promise.all(
      options.images.map((image) =>
        image.noteKey != null && image.noteKey !== ''
          ? noteKeyIdentity(image.noteKey)
          : imageContentIdentity(image.data)
      )
    )
    const occurrences = occurrenceIndexes(identities)

    for (const [index, image] of options.images.entries()) {
      const ordinals = [...new Set(assignOrdinals(image.masks).map((m) => m.ordinal))].sort((a, b) => a - b)
      if (ordinals.length === 0) {
        // Image Occlusion 是 cloze 類型，沒有任何 cloze 編號的筆記不會產生卡片，
        // Anki 匯入時會被丟掉，這裡直接跳過並回報給呼叫端。
        skippedImages.push(image.filename)
        continue
      }

      const filename = uniqueFilename(image.filename, usedFilenames)
      const mediaKey = String(Object.keys(mediaMap).length)
      mediaMap[mediaKey] = filename
      zipEntries[mediaKey] = [image.data, { level: 0 }]

      const occlusionField = buildOcclusionField(image.masks, options.mode)
      const fields = [
        occlusionField,
        `<img src="${escapeHtml(filename)}">`,
        image.header ?? '',
        buildBackExtra(image.notes ?? '', image.masks, options.includeLabelsInBackExtra ?? false),
        image.comments ?? '',
      ]
      const sortField = stripHtmlPreservingMediaFilenames(fields[0])
      const csum = await fieldChecksum(fields[0])

      // 確定性 guid（guid.ts）：同一張圖、同一個 mode 重複匯出 → 同一個 guid，Anki 匯入時
      // 會更新既有筆記而不是新增。note 的 mod 仍然是匯出當下（nowSecs），要比使用者上次
      // 匯入的那份新，Anki（IfNewer）才會更新欄位。
      const guid = await stableOcclusionGuid({
        identity: identities[index],
        mode: options.mode,
        occurrence: occurrences[index],
      })

      noteId += 1
      db.run(
        `INSERT INTO notes VALUES (${sqlInt(noteId)}, ?, ${sqlInt(IO_NOTETYPE_ID)}, ${sqlInt(
          nowSecs
        )}, -1, ?, ?, ?, ${sqlInt(csum)}, 0, '')`,
        [guid, tagsField, fields.join(FIELD_SEPARATOR), sortField]
      )
      noteCount++

      for (const ordinal of ordinals) {
        cardId += 1
        db.run(
          `INSERT INTO cards VALUES (${sqlInt(cardId)}, ${sqlInt(noteId)}, ${sqlInt(deckId)}, ${sqlInt(
            ordinal - 1
          )}, ${sqlInt(nowSecs)}, -1, 0, 0, ${sqlInt(duePosition)}, 0, 0, 0, 0, 0, 0, 0, 0, '')`
        )
        cardCount++
      }
      duePosition++
    }

    if (noteCount === 0) {
      throw new Error('沒有任何圖片畫了遮罩，無法產生卡片。請至少在一張圖片上畫一個遮罩。')
    }

    const collection = db.export()
    zipEntries['collection.anki21'] = collection
    zipEntries['collection.anki2'] = collection
    zipEntries['media'] = strToU8(JSON.stringify(mediaMap))

    return { data: zipSync(zipEntries), noteCount, cardCount, skippedImages }
  } finally {
    db.close()
  }
}
