// 把瀏覽器端需要、但打包工具不會自動處理的靜態檔，從 node_modules 複製到 public/vendor/：
// - sql.js 的 WebAssembly 檔（瀏覽器端組 .apkg 用的 SQLite）
// - pdf.js 的 worker（PDF 轉圖片、取得文字座標用）
// 由 package.json 的 predev / prebuild 自動執行；public/vendor/ 已加進 .gitignore，
// 每次都從目前安裝的版本重新複製，版本不會跟 node_modules 不一致。
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'public', 'vendor')
mkdirSync(outDir, { recursive: true })

const files = [
  ['node_modules/sql.js/dist/sql-wasm-browser.wasm', 'sql-wasm-browser.wasm'],
  ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
]

for (const [from, to] of files) {
  copyFileSync(join(root, from), join(outDir, to))
}
console.log(`[copy-static-assets] 已複製 ${files.length} 個檔案到 public/vendor/`)
