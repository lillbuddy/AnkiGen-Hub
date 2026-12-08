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
export const IO_NOTETYPE_ID = 1733616000001
const IO_TEMPLATE_ID = 1733616000101
const IO_FIELD_IDS = [1733616000201, 1733616000202, 1733616000203, 1733616000204, 1733616000205]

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

export function buildImageOcclusionNotetype(opts: { mod: number; deckId?: number | null }): NotetypeSchema11Json {
  return {
    id: IO_NOTETYPE_ID,
    name: IO_NOTETYPE_NAME,
    type: NOTETYPE_KIND_CLOZE,
    mod: opts.mod,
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
