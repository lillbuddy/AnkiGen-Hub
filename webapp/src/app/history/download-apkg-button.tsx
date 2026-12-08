'use client'

import { useState } from 'react'
import type { OcclusionCard } from '@/lib/history-types'
import { downloadOcclusionApkg, fetchImageBytes } from '@/lib/image-occlusion/download-apkg'
import { DEFAULT_OCCLUSION_MODE } from '@/lib/image-occlusion/types'

// 歷史紀錄的 Image Occlusion 卡組：從 Google Drive 抓原始圖片，在瀏覽器裡組 .apkg 下載。
// 一筆紀錄是同一次存的，出題方式、「背面列出答案」與 tags 設定都一樣，取第一張的設定即可
// （舊紀錄沒有 tags，就是空的）。
export default function DownloadApkgButton({
  cards,
  deckName,
}: {
  cards: OcclusionCard[]
  deckName: string
}) {
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)
  const hasMasks = cards.some((c) => (c.masks?.length ?? 0) > 0)

  async function handleClick() {
    setWorking(true)
    setMessage(null)
    try {
      const first = cards.find((c) => (c.masks?.length ?? 0) > 0)
      const result = await downloadOcclusionApkg({
        deckName,
        mode: first?.occlusionMode ?? DEFAULT_OCCLUSION_MODE,
        includeLabels: first?.includeLabels ?? false,
        tags: (first ?? cards[0])?.tags ?? [],
        downloadFilename: `ankigen_image_occlusion_${Date.now()}.apkg`,
        images: cards.map((card) => ({
          filename: card.filename,
          notes: card.notes,
          masks: card.masks ?? [],
          loadBytes: () => fetchImageBytes(`/api/google-drive/image/${card.driveFileId}`),
        })),
      })
      setMessage({ type: 'ok', text: `已匯出 ${result.noteCount} 則筆記、${result.cardCount} 張卡片` })
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="flex flex-col items-end">
      <button
        onClick={() => void handleClick()}
        disabled={working || !hasMasks}
        title={hasMasks ? undefined : '這筆紀錄沒有在網站上畫遮罩，無法匯出 .apkg'}
        className="btn btn-secondary btn-sm"
      >
        {working ? '匯出中...' : '下載 .apkg'}
      </button>
      {message && (
        <span className={`mt-1 text-xs ${message.type === 'ok' ? 'text-success' : 'text-danger'}`}>
          {message.text}
        </span>
      )}
    </div>
  )
}
