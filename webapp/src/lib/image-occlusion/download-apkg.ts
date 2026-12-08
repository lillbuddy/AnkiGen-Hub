// 「下載 .apkg」按鈕共用的流程：讀取每張圖片的 bytes → 在瀏覽器裡組 .apkg → 觸發下載。
// 圖片工具頁（本機 File / Drive 沿用）與歷史紀錄頁（Drive）都用這一個函式，
// 圖片怎麼讀由呼叫端的 loadBytes 決定。
import { downloadBlob } from '@/lib/download-file'
import type { BuildApkgResult } from './apkg'
import type { OcclusionMask, OcclusionMode } from './types'

export interface ApkgDownloadImage {
  filename: string
  notes: string
  masks: OcclusionMask[]
  loadBytes: () => Promise<Uint8Array>
}

export async function fetchImageBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`圖片下載失敗（${response.status}）`)
  return new Uint8Array(await response.arrayBuffer())
}

export async function downloadOcclusionApkg(options: {
  deckName: string
  mode: OcclusionMode
  includeLabels: boolean
  tags?: string[]
  images: ApkgDownloadImage[]
  downloadFilename: string
}): Promise<BuildApkgResult> {
  // 只帶有遮罩的圖片進來，沒遮罩的不用白白下載圖片
  const withMasks = options.images.filter((img) => img.masks.length > 0)
  if (withMasks.length === 0) {
    throw new Error('還沒有任何圖片畫了遮罩。請先在遮罩編輯器裡至少畫一個遮罩，再匯出 .apkg。')
  }
  const [{ buildImageOcclusionApkgInBrowser }, images] = await Promise.all([
    import('./apkg-browser'),
    Promise.all(
      withMasks.map(async (img) => ({
        filename: img.filename,
        notes: img.notes,
        masks: img.masks,
        data: await img.loadBytes(),
      }))
    ),
  ])
  const result = await buildImageOcclusionApkgInBrowser({
    deckName: options.deckName,
    mode: options.mode,
    includeLabelsInBackExtra: options.includeLabels,
    tags: options.tags ?? [],
    images,
  })
  const skipped = options.images.filter((img) => img.masks.length === 0).map((img) => img.filename)
  downloadBlob(new Blob([result.data as BlobPart], { type: 'application/octet-stream' }), options.downloadFilename)
  return { ...result, skippedImages: [...skipped, ...result.skippedImages] }
}
