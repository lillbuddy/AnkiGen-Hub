// sql.js 的瀏覽器專用版本（不含任何 Node 內建模組 require），型別跟主套件相同。
declare module 'sql.js/dist/sql-wasm-browser.js' {
  import initSqlJs from 'sql.js'
  export default initSqlJs
}
