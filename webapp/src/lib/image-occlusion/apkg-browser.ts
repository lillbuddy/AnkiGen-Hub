// 瀏覽器端載入 sql.js（SQLite 的 WebAssembly 版）並組出 .apkg。只有使用者按下
// 「匯出 .apkg」時才動態載入，不會拖慢頁面一開始的載入速度。
import type { SqlJsStatic } from 'sql.js'
import { buildImageOcclusionApkg, type BuildApkgOptions, type BuildApkgResult } from './apkg'

let sqlPromise: Promise<SqlJsStatic> | null = null

function loadSqlJs(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = import('sql.js/dist/sql-wasm-browser.js')
      .then((mod) => mod.default({ locateFile: () => '/vendor/sql-wasm-browser.wasm' }))
      .catch((error) => {
        sqlPromise = null
        throw error
      })
  }
  return sqlPromise
}

export async function buildImageOcclusionApkgInBrowser(options: BuildApkgOptions): Promise<BuildApkgResult> {
  const SQL = await loadSqlJs()
  return buildImageOcclusionApkg(SQL, options)
}
