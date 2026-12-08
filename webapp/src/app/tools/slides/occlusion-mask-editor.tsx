'use client'

// Image Occlusion 遮罩編輯器：在圖片上畫、移動、縮放、刪除矩形遮罩。
//
// - 滑鼠與觸控共用 Pointer Events（pointerdown/move/up + setPointerCapture），
//   編輯區域設 touch-action: none，手指拖曳時不會捲動頁面。
// - 遮罩座標一律存成「圖片原始尺寸」的 0–1 比例，畫面上用百分比定位在一個
//   跟圖片同大小的容器裡，所以不管螢幕多寬、圖片縮放成多大，遮罩都會對齊。
// - PDF 來源的圖片會有「建議遮罩」（虛線框），可以逐一接受或拒絕。
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  assignOrdinals,
  isUsableMask,
  normalizeLabelKey,
  normalizeRect,
  clamp01,
} from '@/lib/image-occlusion/occlusion-string'
import type { MaskSuggestion, OcclusionMask } from '@/lib/image-occlusion/types'

type Corner = 'nw' | 'ne' | 'sw' | 'se'

type Interaction =
  | { kind: 'draw'; pointerId: number; startX: number; startY: number }
  | { kind: 'move'; pointerId: number; id: string; startX: number; startY: number; origin: OcclusionMask }
  | { kind: 'resize'; pointerId: number; id: string; corner: Corner; origin: OcclusionMask }

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `m-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function pct(n: number): string {
  return `${(n * 100).toFixed(4)}%`
}

export default function OcclusionMaskEditor({
  imageUrl,
  fallbackUrl,
  masks,
  suggestions,
  onMasksChange,
  onSuggestionsChange,
}: {
  imageUrl: string
  fallbackUrl?: string
  masks: OcclusionMask[]
  suggestions: MaskSuggestion[]
  onMasksChange: (masks: OcclusionMask[]) => void
  onSuggestionsChange: (suggestions: MaskSuggestion[]) => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const interactionRef = useRef<Interaction | null>(null)
  const [draft, setDraftState] = useState<Rect | null>(null)
  // pointerup 時要拿到最後一次 pointermove 的草稿，存一份在 ref 裡
  const draftRef = useRef<Rect | null>(null)
  const setDraft = (rect: Rect | null) => {
    draftRef.current = rect
    setDraftState(rect)
  }
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [multiSelect, setMultiSelect] = useState(false)
  const [showSuggestions, setShowSuggestions] = useState(true)

  // 最新的 masks 放進 ref，pointermove 時才不會拿到舊的陣列
  const masksRef = useRef(masks)
  useEffect(() => {
    masksRef.current = masks
  }, [masks])

  const assigned = assignOrdinals(masks)
  const ordinals = new Map(assigned.map((m) => [m.mask.id, m.ordinal]))
  const autoGroupedIds = new Set(assigned.filter((m) => m.autoGrouped).map((m) => m.mask.id))
  // 同名（不管有沒有退出自動群組）的遮罩數，用來判斷「已退出的遮罩可以恢復」
  const labelKeyCounts = new Map<string, number>()
  for (const { mask } of assigned) {
    const key = normalizeLabelKey(mask.label)
    if (key) labelKeyCounts.set(key, (labelKeyCounts.get(key) ?? 0) + 1)
  }
  const cardCount = new Set(ordinals.values()).size
  const validSelected = selectedIds.filter((id) => masks.some((m) => m.id === id))

  const toNormalized = useCallback((clientX: number, clientY: number) => {
    const rect = stageRef.current!.getBoundingClientRect()
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01((clientY - rect.top) / rect.height),
    }
  }, [])

  function updateMask(id: string, patch: Partial<OcclusionMask>) {
    onMasksChange(masksRef.current.map((m) => (m.id === id ? { ...m, ...patch } : m)))
  }

  function startInteraction(e: PointerEvent, interaction: Interaction) {
    e.preventDefault()
    e.stopPropagation()
    stageRef.current?.setPointerCapture(e.pointerId)
    stageRef.current?.focus({ preventScroll: true })
    interactionRef.current = interaction
  }

  // 所有按下的動作都由編輯區統一處理（事件委派）：點到縮放把手就縮放、點到遮罩就
  // 選取／移動，其他地方就開始畫新的遮罩。
  function handleStagePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (interactionRef.current) return
    const target = e.target as HTMLElement
    const handleEl = target.closest<HTMLElement>('[data-corner]')
    const maskEl = target.closest<HTMLElement>('[data-mask-id]')
    const mask = maskEl ? masks.find((m) => m.id === maskEl.dataset.maskId) : undefined
    if (mask && handleEl) {
      handleResizePointerDown(e, mask, handleEl.dataset.corner as Corner)
      return
    }
    if (mask) {
      handleMaskPointerDown(e, mask)
      return
    }
    const { x, y } = toNormalized(e.clientX, e.clientY)
    if (!multiSelect && !e.shiftKey) setSelectedIds([])
    startInteraction(e, { kind: 'draw', pointerId: e.pointerId, startX: x, startY: y })
    setDraft({ left: x, top: y, width: 0, height: 0 })
  }

  function handleMaskPointerDown(e: PointerEvent<HTMLDivElement>, mask: OcclusionMask) {
    const additive = multiSelect || e.shiftKey || e.metaKey || e.ctrlKey
    if (additive) {
      e.preventDefault()
      e.stopPropagation()
      setSelectedIds((prev) => (prev.includes(mask.id) ? prev.filter((id) => id !== mask.id) : [...prev, mask.id]))
      return
    }
    setSelectedIds([mask.id])
    const { x, y } = toNormalized(e.clientX, e.clientY)
    startInteraction(e, { kind: 'move', pointerId: e.pointerId, id: mask.id, startX: x, startY: y, origin: mask })
  }

  function handleResizePointerDown(e: PointerEvent<HTMLDivElement>, mask: OcclusionMask, corner: Corner) {
    setSelectedIds([mask.id])
    startInteraction(e, { kind: 'resize', pointerId: e.pointerId, id: mask.id, corner, origin: mask })
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const it = interactionRef.current
    if (!it || it.pointerId !== e.pointerId) return
    const { x, y } = toNormalized(e.clientX, e.clientY)

    if (it.kind === 'draw') {
      setDraft(normalizeRect({ left: it.startX, top: it.startY, width: x - it.startX, height: y - it.startY }))
    } else if (it.kind === 'move') {
      const o = it.origin
      const left = Math.min(Math.max(0, o.left + (x - it.startX)), 1 - o.width)
      const top = Math.min(Math.max(0, o.top + (y - it.startY)), 1 - o.height)
      updateMask(it.id, { left, top })
    } else {
      const o = it.origin
      let x1 = o.left
      let y1 = o.top
      let x2 = o.left + o.width
      let y2 = o.top + o.height
      if (it.corner.includes('w')) x1 = x
      if (it.corner.includes('e')) x2 = x
      if (it.corner.includes('n')) y1 = y
      if (it.corner.includes('s')) y2 = y
      const r = normalizeRect({ left: x1, top: y1, width: x2 - x1, height: y2 - y1 })
      updateMask(it.id, { left: r.left, top: r.top, width: r.width, height: r.height })
    }
  }

  function finishInteraction(e: PointerEvent<HTMLDivElement>) {
    const it = interactionRef.current
    if (!it || it.pointerId !== e.pointerId) return
    interactionRef.current = null
    if (stageRef.current?.hasPointerCapture(e.pointerId)) stageRef.current.releasePointerCapture(e.pointerId)

    if (it.kind === 'draw') {
      const rect = draftRef.current
      setDraft(null)
      // 太小（例如只是點一下）就不新增，當成「取消選取」
      if (rect && rect.width >= 0.01 && rect.height >= 0.01) {
        const mask: OcclusionMask = { id: newId(), ...rect }
        onMasksChange([...masksRef.current, mask])
        setSelectedIds([mask.id])
      }
    } else {
      // 縮放到太小的遮罩直接刪掉，避免留下看不到、但會產生卡片的遮罩
      const mask = masksRef.current.find((m) => m.id === it.id)
      if (mask && !isUsableMask(mask)) {
        onMasksChange(masksRef.current.filter((m) => m.id !== it.id))
        setSelectedIds([])
      }
    }
  }

  function deleteSelected() {
    if (validSelected.length === 0) return
    onMasksChange(masks.filter((m) => !validSelected.includes(m.id)))
    setSelectedIds([])
  }

  function groupSelected() {
    if (validSelected.length < 2) return
    const groupId = newId()
    onMasksChange(masks.map((m) => (validSelected.includes(m.id) ? { ...m, groupId } : m)))
  }

  // 同名自動群組：只讓這一個遮罩退出（獨立成卡）、整組一起取消，或恢復參加。
  function setNoAutoGroup(ids: string[], value: boolean) {
    onMasksChange(
      masksRef.current.map((m) => {
        if (!ids.includes(m.id)) return m
        const next = { ...m }
        if (value) next.noAutoGroup = true
        else delete next.noAutoGroup
        return next
      })
    )
  }

  function cancelAutoGroupFor(mask: OcclusionMask) {
    const key = normalizeLabelKey(mask.label)
    if (!key) return
    setNoAutoGroup(
      masksRef.current.filter((m) => !m.noAutoGroup && normalizeLabelKey(m.label) === key).map((m) => m.id),
      true
    )
  }

  function ungroupSelected() {
    onMasksChange(masks.map((m) => (validSelected.includes(m.id) ? { ...m, groupId: undefined } : m)))
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && validSelected.length > 0) {
      e.preventDefault()
      deleteSelected()
    } else if (e.key === 'Escape') {
      setSelectedIds([])
    }
  }

  function acceptSuggestion(s: MaskSuggestion) {
    onMasksChange([
      ...masks,
      { id: newId(), left: s.left, top: s.top, width: s.width, height: s.height, label: s.text },
    ])
    onSuggestionsChange(suggestions.filter((x) => x.id !== s.id))
  }

  function rejectSuggestion(s: MaskSuggestion) {
    onSuggestionsChange(suggestions.filter((x) => x.id !== s.id))
  }

  function acceptAllSuggestions() {
    onMasksChange([
      ...masks,
      ...suggestions.map((s) => ({
        id: newId(),
        left: s.left,
        top: s.top,
        width: s.width,
        height: s.height,
        label: s.text,
      })),
    ])
    onSuggestionsChange([])
  }

  const selectedGrouped = validSelected.some((id) => masks.find((m) => m.id === id)?.groupId)

  return (
    <div className="occ-editor">
      <div className="occ-toolbar">
        <span className="count-pill">
          {masks.length} 個遮罩 · {cardCount} 張卡
        </span>
        <label className="occ-toggle">
          <input type="checkbox" checked={multiSelect} onChange={(e) => setMultiSelect(e.target.checked)} />
          多選
        </label>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          onClick={groupSelected}
          disabled={validSelected.length < 2}
          title="把選取的多個遮罩合成同一張卡（同一個 cloze 編號）"
        >
          🔗 合併成同一張卡
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          onClick={ungroupSelected}
          disabled={!selectedGrouped}
        >
          取消合併
        </button>
        <button
          type="button"
          className="btn btn-danger-outline btn-xs"
          onClick={deleteSelected}
          disabled={validSelected.length === 0}
        >
          🗑️ 刪除選取
        </button>
        <button
          type="button"
          className="btn btn-danger-outline btn-xs"
          onClick={() => {
            if (masks.length > 0 && window.confirm('確定要清除這張圖片的所有遮罩嗎？')) {
              onMasksChange([])
              setSelectedIds([])
            }
          }}
          disabled={masks.length === 0}
        >
          清除全部
        </button>
      </div>

      {suggestions.length > 0 && (
        <div className="occ-suggestion-bar">
          <span>
            📄 從 PDF 文字位置找到 <strong>{suggestions.length}</strong> 個建議遮罩（虛線框），點框上的 ✓ 接受、✕ 拒絕。
          </span>
          <div className="row-actions">
            <label className="occ-toggle">
              <input
                type="checkbox"
                checked={showSuggestions}
                onChange={(e) => setShowSuggestions(e.target.checked)}
              />
              顯示建議
            </label>
            <button type="button" className="btn btn-secondary btn-xs" onClick={acceptAllSuggestions}>
              ✓ 全部接受
            </button>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => onSuggestionsChange([])}>
              ✕ 全部拒絕
            </button>
          </div>
        </div>
      )}

      <div className="occ-stage-scroll">
        <div
          ref={stageRef}
          className="occ-stage"
          tabIndex={0}
          role="application"
          aria-label="遮罩編輯區：在圖片上拖曳即可新增遮罩"
          onPointerDown={handleStagePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishInteraction}
          onPointerCancel={finishInteraction}
          onKeyDown={handleKeyDown}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt=""
            draggable={false}
            className="occ-stage-img"
            onError={(e) => {
              if (fallbackUrl && e.currentTarget.src !== new URL(fallbackUrl, window.location.href).href) {
                e.currentTarget.src = fallbackUrl
              }
            }}
          />

          {showSuggestions &&
            suggestions.map((s) => (
              <div
                key={s.id}
                className="occ-suggestion"
                style={{ left: pct(s.left), top: pct(s.top), width: pct(s.width), height: pct(s.height) }}
                title={s.text}
              >
                <div className="occ-suggestion-actions">
                  <button
                    type="button"
                    className="occ-suggestion-btn accept"
                    aria-label={`接受建議遮罩：${s.text}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => acceptSuggestion(s)}
                  >
                    ✓
                  </button>
                  <button
                    type="button"
                    className="occ-suggestion-btn reject"
                    aria-label={`拒絕建議遮罩：${s.text}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => rejectSuggestion(s)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}

          {masks.map((m) => {
            const selected = validSelected.includes(m.id)
            const ordinal = ordinals.get(m.id)
            return (
              <div
                key={m.id}
                className={`occ-mask ${selected ? 'selected' : ''} ${
                  m.groupId || autoGroupedIds.has(m.id) ? 'grouped' : ''
                }`}
                style={{ left: pct(m.left), top: pct(m.top), width: pct(m.width), height: pct(m.height) }}
                data-mask-id={m.id}
              >
                {ordinal !== undefined && <span className="occ-mask-ordinal">{ordinal}</span>}
                {selected &&
                  !multiSelect &&
                  (['nw', 'ne', 'sw', 'se'] as Corner[]).map((corner) => (
                    <div key={corner} className={`occ-handle occ-handle-${corner}`} data-corner={corner} />
                  ))}
              </div>
            )
          })}

          {draft && (
            <div
              className="occ-mask draft"
              style={{ left: pct(draft.left), top: pct(draft.top), width: pct(draft.width), height: pct(draft.height) }}
            />
          )}
        </div>
      </div>

      <p className="field-hint mt-2">
        在圖片上拖曳畫出遮罩；拖曳遮罩可以移動，選取後拖四個角可以縮放，按 Delete 鍵或「刪除選取」刪除。
        勾選「多選」（或按住 Shift 點選）可以一次選取多個遮罩，再按「合併成同一張卡」。遮罩上的數字是卡片編號。
        答案文字相同（不分大小寫、忽略多餘空白）的遮罩會<strong>自動合成同一張卡</strong>，避免考其中一個時另一個同名標籤露在圖上洩漏答案；
        不想合併的話，在下方清單按「退出」或「取消整組」。
      </p>

      {masks.length > 0 && (
        <div className="occ-mask-list">
          {masks.map((m) => (
            <div
              key={m.id}
              className={`occ-mask-row ${validSelected.includes(m.id) ? 'selected' : ''}`}
              onClick={() => setSelectedIds([m.id])}
            >
              <span className="occ-mask-row-badge">#{ordinals.get(m.id) ?? '–'}</span>
              <input
                type="text"
                className="cell-input"
                placeholder="答案（選填，只會出現在卡片背面）"
                value={m.label ?? ''}
                onChange={(e) => updateMask(m.id, { label: e.target.value })}
              />
              {m.groupId && <span className="occ-group-tag">合併</span>}
              {autoGroupedIds.has(m.id) && (
                <>
                  <span
                    className="occ-group-tag occ-auto-group-tag"
                    title="答案文字相同的遮罩會自動合成同一張卡（同一個編號）"
                  >
                    自動群組：同名
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    title="只讓這個遮罩退出自動群組，獨立成一張卡"
                    onClick={(e) => {
                      e.stopPropagation()
                      setNoAutoGroup([m.id], true)
                    }}
                  >
                    退出
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    title="取消這一組同名遮罩的自動群組，每個遮罩各自成卡"
                    onClick={(e) => {
                      e.stopPropagation()
                      cancelAutoGroupFor(m)
                    }}
                  >
                    取消整組
                  </button>
                </>
              )}
              {m.noAutoGroup && (labelKeyCounts.get(normalizeLabelKey(m.label) ?? '') ?? 0) > 1 && (
                <>
                  <span className="occ-group-tag occ-auto-group-off" title="這個遮罩不參加同名自動群組，獨立成卡">
                    已取消同名群組
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    title="重新跟同名的遮罩合成同一張卡"
                    onClick={(e) => {
                      e.stopPropagation()
                      setNoAutoGroup([m.id], false)
                    }}
                  >
                    恢復
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-danger-outline btn-xs"
                aria-label="刪除這個遮罩"
                onClick={(e) => {
                  e.stopPropagation()
                  onMasksChange(masks.filter((x) => x.id !== m.id))
                }}
              >
                🗑️
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
