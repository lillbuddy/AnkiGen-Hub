// 瀏覽器端用 pdf.js 把 PDF 每一頁轉成 JPEG 圖片，同時用 getTextContent() 拿到
// 文字座標，換算成「建議遮罩」。只有使用者真的選了 PDF 才會動態載入 pdf.js。
//
// 注意：轉出來的圖片就是 PDF 頁面本身的樣子，我們不會在圖片上另外畫任何文字；
// 建議遮罩只是一組座標，要使用者接受後才會變成真正的遮罩。
import { textItemsToSuggestions, type PdfTextItemLike } from './pdf-text-suggestions'
import type { MaskSuggestion } from './types'

export interface PdfPageImage {
  file: File
  pageNumber: number
  suggestions: MaskSuggestion[]
}

// 轉出來的圖片長邊大約這麼多像素：夠清楚，又不會讓 .apkg 太大。
const TARGET_LONG_EDGE = 2000
const MAX_PAGES = 60

export async function convertPdfToImages(
  file: File,
  onProgress?: (done: number, total: number) => void
): Promise<{ pages: PdfPageImage[]; truncated: boolean }> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs'

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const doc = await loadingTask.promise
  const baseName = file.name.replace(/\.pdf$/i, '') || 'pdf'
  const numPages = doc.numPages
  const total = Math.min(numPages, MAX_PAGES)
  const pages: PdfPageImage[] = []

  try {
    for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
      const page = await doc.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(4, Math.max(1, TARGET_LONG_EDGE / Math.max(base.width, base.height)))
      const viewport = page.getViewport({ scale })

      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('瀏覽器不支援 canvas，無法轉換 PDF')
      // JPEG 沒有透明度，先鋪白底，避免透明背景的 PDF 轉出來變黑
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: context, viewport }).promise

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PDF 頁面轉圖片失敗'))), 'image/jpeg', 0.9)
      )

      let suggestions: MaskSuggestion[] = []
      try {
        const content = await page.getTextContent()
        const items: PdfTextItemLike[] = content.items.flatMap((it) =>
          'str' in it ? [{ str: it.str, transform: it.transform, width: it.width, height: it.height }] : []
        )
        suggestions = textItemsToSuggestions(items, {
          width: canvas.width,
          height: canvas.height,
          transform: viewport.transform,
        })
      } catch (error) {
        // 拿不到文字（例如掃描檔）就沒有建議遮罩，不影響轉圖片
        console.warn('[pdf-to-images] 取得文字座標失敗', error)
      }

      const pageLabel = String(pageNumber).padStart(String(total).length, '0')
      pages.push({
        file: new File([blob], `${baseName}_p${pageLabel}.jpg`, { type: 'image/jpeg' }),
        pageNumber,
        suggestions,
      })
      page.cleanup()
      onProgress?.(pageNumber, total)
    }
  } finally {
    await loadingTask.destroy()
  }

  return { pages, truncated: numPages > MAX_PAGES }
}
