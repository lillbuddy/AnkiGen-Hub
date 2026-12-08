// Anki 內建「Image Occlusion」筆記類型的完整定義（schema 11 JSON，也就是
// .apkg 裡 col.models 存的格式）。
//
// 每一個值都是照 Anki 官方原始碼（ankitects/anki，26.09.5 tag）逐字核對：
// - rslib/src/image_occlusion/notetype.rs  image_occlusion_notetype()：
//     NotetypeKind::Cloze、OriginalStockKind::ImageOcclusion、CSS 直接用 notetype.css
//     （會蓋掉預設 CSS）、5 個欄位與各自的 tag / prevent_deletion、qfmt / afmt 模板。
// - rslib/src/image_occlusion/notetype.css：CSS 全文。
// - rslib/src/notetype/stock.rs empty_stock() + mod.rs new_config()：latexPre/latexPost
//   預設值（rslib/src/notetype/header.tex 與 "\end{document}"）。
// - rslib/src/notetype/fields.rs NoteField::new()：欄位預設 font=Arial、size=20。
// - rslib/src/notetype/schema11.rs：JSON 欄位名稱（type、sortf、tmpls、flds、
//   originalStockKind、tag、preventDeletion...）。
// - proto/anki/notetypes.proto：ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION = 6、
//   ImageOcclusionField：OCCLUSIONS=0、IMAGE=1、HEADER=2、BACK_EXTRA=3、COMMENTS=4。
// - ftl/core/notetypes.ftl（en-US）：欄位與筆記類型名稱、錯誤訊息、Toggle Masks。
//
// 注意：欄位名稱用英文（Anki 預設語系），跟既有 CSV / AnkiConnect 匯出用的順序
// 一致：Occlusion、Image、Header、Back Extra、Comments。

export const IO_NOTETYPE_NAME = 'Image Occlusion'

export const IO_FIELD_NAMES = ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'] as const

// proto/anki/notetypes.proto StockNotetype.OriginalStockKind
export const ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION = 6

// schema11 的 type：0 = Standard、1 = Cloze
export const NOTETYPE_KIND_CLOZE = 1

// 固定的 ID：同一個使用者重複匯入我們產生的 .apkg 時，Anki 會認得是同一個筆記類型，
// 不會每次都多出一個新的 Image Occlusion 筆記類型。
//
// 為什麼匯入後會叫「Image Occlusion+」（已查 Anki 26.09.5 原始碼，沒有不 hack 的解法）：
// - rslib/src/import_export/package/apkg/import/notes.rs import_notetypes() /
//   get_target_notetype()：.apkg 的筆記類型「只用 id」對應到使用者現有的筆記類型，
//   不看名稱、欄位、originalStockKind 或 originalId（originalId 還會被覆寫成這裡的 id）。
// - 使用者自己的 stock Image Occlusion 是建立 collection 時產生的，id 是時間戳、欄位
//   id 是隨機的，每個 collection 都不同，.apkg 不可能事先知道。
// - 所以第一次匯入時 id 找不到 → add_notetype() → rslib/src/notetype/mod.rs
//   ensure_notetype_name_unique() 發現名稱（不分大小寫）跟使用者的「Image Occlusion」
//   撞名，就在後面加 "+"。
// - 之後再匯入（同一個 id）會沿用同一個「Image Occlusion+」，不會變成「++」；但如果
//   改了欄位/模板的數量或 id（schema 不同），Anki 會另外建立「Image Occlusion++」。
//   所以下面這些 id、欄位與模板數量都要視為「凍結」，不要改。
// originalStockKind = 6 仍然要保留：Anki 的 IO 編輯器靠它（加上欄位數）認得這是
// Image Occlusion 筆記類型（rslib/src/image_occlusion/notetype.rs），「Image Occlusion+」
// 才能在 Anki 裡繼續用遮罩編輯器編輯。
// 想要直接用使用者自己的 Image Occlusion 筆記類型，請用「存入 Anki」（AnkiConnect）。
export const IO_NOTETYPE_ID = 1733616000001
const IO_TEMPLATE_ID = 1733616000101
const IO_FIELD_IDS = [1733616000201, 1733616000202, 1733616000203, 1733616000204, 1733616000205]

// 筆記類型在 .apkg 裡的 mod（修改時間，秒）。這是「notetype 結構版本」，刻意固定成一個
// 很舊的時間（2023-11-14），不要用匯出當下的時間。
//
// 原因（rslib/src/import_export/package/apkg/import/notes.rs，Anki 26.09.5）：
// - import_notetypes()：本機已經有同 id 的筆記類型 → update_or_duplicate_notetype()
//   （預設沒勾「合併筆記類型」時）。欄位/模板 schema 相同的話，
//   should_update(update_notetypes, existing.mtime_secs, incoming.mtime_secs) 決定要不要
//   覆蓋；預設 UpdateCondition::IfNewer 就是 existing.mtime_secs < incoming.mtime_secs。
//   （有勾合併時走 update_or_merge_notetype() → should_update_notetype()，同樣是比 mtime。）
// - 以前 mod = 匯出時間，每次匯入都「比較新」，使用者在 Anki 裡改過的 CSS / 模板就被蓋掉。
//   固定成舊值後，本機的 mtime 一定比它新（第一次匯入時 add_notetype() 會把 mtime 設成
//   「匯入當下」——已用 Anki 26.09.5 後端實測；使用者改過 CSS 就是改的時間），所以不會被覆蓋。
// - 第一次匯入（本機沒有這個 id）走 add_notetype()，跟 mtime 無關，照常新增。
//
// 之後如果真的改了模板或 CSS 要推給使用者：刻意把這個常數調新（例如改成發布當天的
// Unix 秒數）。本機 mtime 比它舊的使用者（在那之前第一次匯入、或在那之前改過）會被更新，
// 包含他們自己改過的 CSS 也會被蓋掉；在那之後才匯入或才改過的使用者保留本機版本——
// 這是 Anki IfNewer 的語意，沒辦法只更新「沒改過的人」。
// 注意：只有內容（CSS、模板文字）能這樣更新；上面的筆記類型 / 欄位 / 模板 id 與數量
// 仍然凍結，改了會讓 schema 不同，Anki 會另外建一個「Image Occlusion++」，舊筆記也對不上。
export const IO_NOTETYPE_MOD = 1_700_000_000

// rslib/src/image_occlusion/notetype.css（逐字）
export const IO_CSS = `#image-occlusion-canvas {
    --inactive-shape-color: #ffeba2;
    --active-shape-color: #ff8e8e;
    --inactive-shape-border: 1px #212121;
    --active-shape-border: 1px #212121;
    --highlight-shape-color: #ff8e8e00;
    --highlight-shape-border: 1px #ff8e8e;
}

.card {
    font-family: arial;
    font-size: 20px;
    text-align: center;
    color: black;
    background-color: white;
}
`

const ERR_LOADING = 'Error loading image occlusion. Is your Anki version up to date?'
const TOGGLE_MASKS = 'Toggle Masks'

// notetype.rs 的 qfmt（Rust format! 展開後的結果）
export const IO_QFMT = `{{#Header}}<div>{{Header}}</div>{{/Header}}
<div style="display: none">{{cloze:Occlusion}}</div>
<div id="err"></div>
<div id="image-occlusion-container">
    {{Image}}
    <canvas id="image-occlusion-canvas"></canvas>
</div>
<script>
try {
    anki.imageOcclusion.setup();
} catch (exc) {
    document.getElementById("err").innerHTML = \`${ERR_LOADING}<br><br>\${exc}\`;
}
</script>
`

// notetype.rs 的 afmt：`{qfmt}\n<div><button id="toggle">…</button></div>\n{{#Back Extra}}…\n`
export const IO_AFMT = `${IO_QFMT}
<div><button id="toggle">${TOGGLE_MASKS}</button></div>
{{#Back Extra}}<div>{{Back Extra}}</div>{{/Back Extra}}
`

// rslib/src/notetype/header.tex
export const DEFAULT_LATEX_PRE = `\\documentclass[12pt]{article}
\\special{papersize=3in,5in}
\\usepackage[utf8]{inputenc}
\\usepackage{amssymb,amsmath}
\\pagestyle{empty}
\\setlength{\\parindent}{0in}
\\begin{document}
`
export const DEFAULT_LATEX_POST = '\\end{document}'

// notetype.rs：Occlusion / Image / Header / Back Extra 都是 prevent_deletion = true，
// Comments 是 false；tag 依序是 ImageOcclusionField 0~4。
const FIELD_PREVENT_DELETION = [true, true, true, true, false]

export interface NotetypeSchema11Json {
  id: number
  name: string
  type: number
  mod: number
  usn: number
  sortf: number
  did: number | null
  tmpls: Record<string, unknown>[]
  flds: Record<string, unknown>[]
  css: string
  latexPre: string
  latexPost: string
  latexsvg: boolean
  req: [number, string, number[]][]
  originalStockKind: number
  [key: string]: unknown
}

// mod 預設是固定的 IO_NOTETYPE_MOD（見上面的說明），只有測試才需要傳別的值。
export function buildImageOcclusionNotetype(
  opts: { mod?: number; deckId?: number | null } = {}
): NotetypeSchema11Json {
  return {
    id: IO_NOTETYPE_ID,
    name: IO_NOTETYPE_NAME,
    type: NOTETYPE_KIND_CLOZE,
    mod: opts.mod ?? IO_NOTETYPE_MOD,
    usn: -1,
    sortf: 0,
    did: opts.deckId ?? null,
    tmpls: [
      {
        name: IO_NOTETYPE_NAME,
        ord: 0,
        qfmt: IO_QFMT,
        afmt: IO_AFMT,
        bqfmt: '',
        bafmt: '',
        did: null,
        bfont: '',
        bsize: 0,
        id: IO_TEMPLATE_ID,
      },
    ],
    flds: IO_FIELD_NAMES.map((name, ord) => ({
      name,
      ord,
      sticky: false,
      rtl: false,
      font: 'Arial',
      size: 20,
      description: '',
      plainText: false,
      collapsed: false,
      excludeFromSearch: false,
      id: IO_FIELD_IDS[ord],
      tag: ord,
      preventDeletion: FIELD_PREVENT_DELETION[ord],
    })),
    css: IO_CSS,
    latexPre: DEFAULT_LATEX_PRE,
    latexPost: DEFAULT_LATEX_POST,
    latexsvg: false,
    // 模板的 requirements（rslib/src/template.rs requirements()）：Header、Occlusion、
    // Image 任一個有內容就會 render → Any [0, 1, 2]。Cloze 類型其實是用 cloze 編號
    // 決定產生哪些卡，Anki 匯入時也會重算，這裡只是照實填上。
    req: [[0, 'any', [0, 1, 2]]],
    originalStockKind: ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION,
  }
}
