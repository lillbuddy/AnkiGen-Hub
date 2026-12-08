// 產生範例 Image Occlusion .apkg（在 Node 執行：npm run sample:apkg）。
//
// 用程式畫一張 800x500 的測試圖片（白底＋三個色塊，沒有任何文字），加上 3 個遮罩，
// 兩種出題方式各產生一份：
//   tmp-sample/sample-image-occlusion.apkg           全部遮、只考一個（oi=1）
//   tmp-sample/sample-image-occlusion-hide-one.apkg  只遮一個（不帶 oi）
// 用 Anki 23.10+ 打開這兩個檔案即可檢查匯入結果。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import initSqlJs from 'sql.js'
import { buildImageOcclusionApkg } from '../src/lib/image-occlusion/apkg'
import type { OcclusionMask, OcclusionMode } from '../src/lib/image-occlusion/types'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'tmp-sample')

// ---- 最小 PNG 編碼器（RGB、無壓縮濾波）----
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function encodePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y)
      raw[row + 1 + x * 3] = r
      raw[row + 2 + x * 3] = g
      raw[row + 3 + x * 3] = b
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const W = 800
const H = 500
// 三個色塊（像素座標），遮罩剛好蓋住它們
const blocks = [
  { x: 80, y: 80, w: 200, h: 90, color: [59, 111, 196] as [number, number, number] },
  { x: 420, y: 160, w: 260, h: 70, color: [22, 163, 74] as [number, number, number] },
  { x: 200, y: 330, w: 320, h: 80, color: [220, 38, 38] as [number, number, number] },
]
const png = encodePng(W, H, (x, y) => {
  for (const b of blocks) {
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return b.color
  }
  // 淡淡的格線，方便在 Anki 裡目測遮罩位置
  return x % 50 === 0 || y % 50 === 0 ? [226, 232, 240] : [255, 255, 255]
})

const masks: OcclusionMask[] = blocks.map((b, i) => ({
  id: `sample-${i + 1}`,
  left: b.x / W,
  top: b.y / H,
  width: b.w / W,
  height: b.h / H,
  label: ['藍色區塊', '綠色區塊', '紅色區塊'][i],
}))

async function main() {
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'sample-image.png'), png)
  const SQL = await initSqlJs()
  const variants: [OcclusionMode, string][] = [
    ['hide-all-guess-one', 'sample-image-occlusion.apkg'],
    ['hide-one-guess-one', 'sample-image-occlusion-hide-one.apkg'],
  ]
  for (const [mode, filename] of variants) {
    const result = await buildImageOcclusionApkg(SQL, {
      deckName: mode === 'hide-all-guess-one' ? 'AnkiGen Hub 範例::全部遮只考一個' : 'AnkiGen Hub 範例::只遮一個',
      mode,
      includeLabelsInBackExtra: true,
      images: [
        {
          filename: `ankigen-sample-${mode}.png`,
          data: new Uint8Array(png),
          masks,
          notes: 'AnkiGen Hub 範例卡片',
        },
      ],
    })
    const outPath = join(outDir, filename)
    writeFileSync(outPath, result.data)
    console.log(`✔ ${outPath}（${result.noteCount} 則筆記、${result.cardCount} 張卡片，${result.data.length} bytes）`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
