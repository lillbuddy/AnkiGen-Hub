'use client'

import {
  buildClozeCsv,
  buildMcqCsv,
  buildSlidesMcqCsv,
  buildSlidesOcclusionCsv,
  downloadCsv,
} from '@/lib/export-csv'
import type { AnyCard, ClozeCard, McqCard, OcclusionCard, SlidesMcqCard } from '@/lib/history-types'

export default function DownloadCsvButton({
  source,
  cards,
}: {
  source: string
  cards: AnyCard[]
}) {
  // Image Occlusion 的 CSV 要用 Web Crypto 算 guid（非同步），所以整個流程是 async。
  async function handleDownload() {
    let content: string
    if (source === 'mcq') {
      content = buildMcqCsv(cards as McqCard[])
    } else if (source === 'slides-occlusion') {
      content = await buildSlidesOcclusionCsv(cards as OcclusionCard[])
    } else if (source === 'cloze') {
      content = buildClozeCsv(cards as ClozeCard[])
    } else {
      content = buildSlidesMcqCsv(cards as SlidesMcqCard[])
    }
    const filename = `ankigen_${source}_${Date.now()}.csv`
    downloadCsv(filename, content)
  }

  return (
    <button onClick={() => void handleDownload().catch((error) => console.error('[download-csv]', error))} className="btn btn-secondary btn-sm">
      下載 CSV
    </button>
  )
}
