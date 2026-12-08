import type { OcclusionCard } from '@/lib/history-types'
import OcclusionPreview from '@/components/occlusion-preview'
import { countOcclusionCards } from '@/lib/image-occlusion/occlusion-string'
import { DEFAULT_OCCLUSION_MODE } from '@/lib/image-occlusion/types'

export default function OcclusionCardItem({ card }: { card: OcclusionCard }) {
  const masks = card.masks ?? []
  return (
    <div className="flex gap-4 card-panel p-3">
      <div className="w-24 flex-shrink-0">
        {/* 預覽圖跟原圖同比例縮小，遮罩用 0–1 比例座標疊上去就會對齊 */}
        <OcclusionPreview
          url={`/api/google-drive/image/${card.drivePreviewFileId}`}
          masks={masks}
          mode={card.occlusionMode ?? DEFAULT_OCCLUSION_MODE}
          side="all"
          imgClassName="rounded"
        />
      </div>
      <div className="flex flex-1 flex-col gap-1">
        <div className="text-sm font-medium">{card.filename}</div>
        <div className="text-xs text-text-secondary">
          {masks.length > 0
            ? `${masks.length} 個遮罩、${countOcclusionCards(masks)} 張卡（${
                card.occlusionMode === 'hide-one-guess-one' ? '只遮一個' : '全部遮、只考一個'
              }）`
            : '尚未畫遮罩'}
        </div>
        <div className="text-xs text-text-secondary">{card.notes || '（無備註）'}</div>
        {card.tags && card.tags.length > 0 && (
          <div className="text-xs text-text-secondary">Tags：{card.tags.join(' ')}</div>
        )}
        <a
          href={`/api/google-drive/image/${card.driveFileId}`}
          download={card.filename}
          className="mt-1 self-start text-xs text-primary underline"
        >
          下載原始圖片
        </a>
      </div>
    </div>
  )
}
