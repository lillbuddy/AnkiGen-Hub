'use client'

// 在圖片上畫出遮罩的預覽（給模擬器與歷史紀錄用）。顏色與顯示規則照 Anki
// 官方 Image Occlusion 的 review.ts / cloze.rs：
// - 正面：要考的遮罩（active）用 --active-shape-color #ff8e8e；其他遮罩只有在
//   「全部遮、只考一個」(oi=1) 時才用 --inactive-shape-color #ffeba2 蓋著。
// - 背面：要考的遮罩變成只有外框的 highlight（露出答案），其他遮罩跟正面一樣。
import { assignOrdinals } from '@/lib/image-occlusion/occlusion-string'
import type { OcclusionMask, OcclusionMode } from '@/lib/image-occlusion/types'

export type OcclusionPreviewSide = 'front' | 'back' | 'all'

export default function OcclusionPreview({
  url,
  fallbackUrl,
  masks,
  mode,
  activeOrdinal,
  side,
  className,
  imgClassName,
}: {
  url: string
  fallbackUrl?: string
  masks: OcclusionMask[]
  mode: OcclusionMode
  activeOrdinal?: number
  side: OcclusionPreviewSide
  className?: string
  imgClassName?: string
}) {
  const shapes = assignOrdinals(masks).flatMap(({ mask, ordinal }) => {
    let kind: 'active' | 'inactive' | 'highlight' | null
    if (side === 'all') kind = 'inactive'
    else if (ordinal === activeOrdinal) kind = side === 'front' ? 'active' : 'highlight'
    else kind = mode === 'hide-all-guess-one' ? 'inactive' : null
    return kind ? [{ mask, kind }] : []
  })

  return (
    <div className={`occ-preview-frame ${className ?? ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        className={imgClassName}
        onError={(e) => {
          if (fallbackUrl && !e.currentTarget.src.endsWith(fallbackUrl)) {
            e.currentTarget.src = fallbackUrl
          }
        }}
      />
      {shapes.map(({ mask, kind }) => (
        <div
          key={mask.id}
          className={`occ-preview-mask ${kind}`}
          style={{
            left: `${mask.left * 100}%`,
            top: `${mask.top * 100}%`,
            width: `${mask.width * 100}%`,
            height: `${mask.height * 100}%`,
          }}
        />
      ))}
    </div>
  )
}
