// Image Occlusion 筆記的「確定性 guid」。
//
// Anki 用 notes.guid 判斷「是不是同一則筆記」：
// - .apkg 匯入（rslib/src/import_export/package/apkg/import/notes.rs import_notes()）：
//   guid 已存在 → maybe_update_existing_note()：筆記類型相同、而且匯入的 note mtime
//   比本機新（預設 UpdateCondition::IfNewer：existing.mtime < incoming.mtime）才用
//   update_note_inner_without_cards() 更新欄位與 tags；不新就記成 duplicate 跳過。
//   卡片（cards.rs import_cards()）：同一則筆記已經有的 (nid, ord) 不會動（既有排程保留），
//   新出現的 cloze 編號會新增卡片；被拿掉的編號，舊卡片會留在 Anki（變成空卡，可用
//   「工具 → 檢查空白卡片」清掉）。
// - CSV 文字匯入（rslib/src/import_export/text/import.rs find_duplicates()）：有 guid 就
//   只用 guid 找重複，不再比第一欄。
//
// 以前每次匯出都用隨機 guid，同一組圖重複匯出再匯入就會多一份筆記。現在 guid 由
// 「穩定身分」算出來：
//
//   sha256(NAMESPACE ␟ 身分 ␟ mode ␟ 同一次匯出內相同身分的出現序號) 的前 64 bit
//   → Anki 的 base91 編碼（跟 rslib/src/notes/mod.rs anki_base91() 同一個字母表與演算法，
//     約 10 個字元）
//
// 身分（identity）：
// - .apkg 預設是「圖片位元組的 sha256」；呼叫端可以傳 noteKey 取代（例如之後有穩定的
//   歷史紀錄 id + 圖片序號）。
// - CSV 拿不到圖片位元組，用檔名（見 export-csv.ts）。
//
// 刻意「不」放進 guid 的東西：
// - 遮罩座標、label、Back Extra、tags：編輯遮罩或答案後重新匯出，要更新同一則筆記，
//   而不是多出一則。
// - 牌組名稱：改牌組名稱不該產生重複筆記。代價：同一張圖、同一個 mode 匯到兩個不同
//   牌組，第二次匯入會「更新」第一次那則筆記（Anki 匯入不會搬動既有卡片的牌組），
//   而不是兩個牌組各一份。
// 刻意「放進」guid 的東西：
// - mode（hide-all-guess-one / hide-one-guess-one）：Anki 一個 guid 只能對應一則筆記，
//   同一張圖用兩種出題方式匯到不同牌組時，如果 guid 相同，第二次匯入會把第一則筆記的
//   Occlusion 欄位改成另一種模式。放進 mode，兩種模式就是兩則獨立的筆記。
// - 出現序號：同一次匯出裡有兩張位元組完全一樣的圖（例如重複加入同一頁），否則 guid
//   會撞在一起，Anki 只會留下一則。序號是「同一個身分在這次匯出中第幾次出現」（從 0 起算）。
//
// 已知限制：PDF 轉出來的 JPEG（pdf-to-images.ts，canvas.toBlob）在同一個瀏覽器、同一個
// PDF 通常位元組完全一樣，但不同瀏覽器 / 版本 / 裝置的 JPEG 編碼器不保證相同；換了瀏覽器
// 重新從 PDF 轉圖再匯出，就會被當成新筆記。從歷史紀錄（Google Drive 存的原始檔）匯出則
// 一定是同一份位元組。
import { strToU8 } from 'fflate'
import type { OcclusionMode } from './types'

// rslib/src/notes/mod.rs anki_base91() 的字母表（91 個字元，順序一樣）
export const BASE91_CHARS =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~'

// 名稱空間：之後如果要刻意換掉所有 guid（例如身分的定義改了），改這個版本字串。
export const IO_GUID_NAMESPACE = 'ankigen-hub/image-occlusion/v1'

const SEP = '\x1f'

// 跟 rslib/src/notes/mod.rs to_base_n() 一樣：反覆取餘數、最後反轉。
// 注意 Anki 的 anki_base91(0) 是空字串；guid 不能是空的，0 的時候回傳第一個字元
// （機率 2^-64，只是防呆）。
// （tsconfig target 是 ES2017，不能寫 0n 這種 BigInt literal，所以用 BigInt() 建常數。）
const ZERO = BigInt(0)
const EIGHT = BigInt(8)
const U64_MAX = BigInt('0xffffffffffffffff')

export function base91U64(n: bigint): string {
  if (n < ZERO || n > U64_MAX) throw new RangeError('base91U64 只接受 0 ~ 2^64-1')
  const table = BigInt(BASE91_CHARS.length)
  let out = ''
  let rest = n
  while (rest > ZERO) {
    out = BASE91_CHARS[Number(rest % table)] + out
    rest /= table
  }
  return out || BASE91_CHARS[0]
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data as BufferSource))
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  return Array.from(await sha256(data), (b) => b.toString(16).padStart(2, '0')).join('')
}

// 圖片內容的身分字串（.apkg 預設用這個）
export async function imageContentIdentity(data: Uint8Array): Promise<string> {
  return `sha256:${await sha256Hex(data)}`
}

// 呼叫端提供的來源身分（例如歷史紀錄 id + 圖片序號）
export function noteKeyIdentity(noteKey: string): string {
  return `key:${noteKey}`
}

// CSV 用的身分：只有檔名（見 export-csv.ts 的說明）
export function filenameIdentity(filename: string): string {
  return `filename:${filename}`
}

export async function stableOcclusionGuid(input: {
  identity: string
  mode: OcclusionMode
  // 同一次匯出中，同一個 identity 第幾次出現（從 0 起算）
  occurrence?: number
}): Promise<string> {
  const occurrence = input.occurrence ?? 0
  const digest = await sha256(
    strToU8([IO_GUID_NAMESPACE, input.identity, input.mode, String(occurrence)].join(SEP))
  )
  // 前 8 個位元組當成 big-endian 的 u64
  let n = ZERO
  for (const byte of digest.slice(0, 8)) n = (n << EIGHT) | BigInt(byte)
  return base91U64(n)
}

// 依序替每個身分配出現序號：['a','b','a'] → [0, 0, 1]
export function occurrenceIndexes(identities: readonly string[]): number[] {
  const seen = new Map<string, number>()
  return identities.map((id) => {
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    return n
  })
}
