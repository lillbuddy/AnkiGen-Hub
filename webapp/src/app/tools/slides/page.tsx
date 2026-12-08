'use client'

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import Link from 'next/link'
import Script from 'next/script'
import { createPreviewBlob } from '@/lib/create-preview-blob'
import { clearDrawer, getDrawerCards, syncDrawerOwner } from '@/lib/drawer-storage'
import { useCurrentUser } from '@/lib/use-current-user'
import { getSavedGeminiApiKey, saveGeminiApiKey } from '@/lib/gemini-key-storage'
import { callGeminiJson } from '@/lib/gemini-client'
import { buildDistractorPrompt, getGlossaryPoolExcluding, parseGlossaryMarkdown } from '@/lib/glossary'
import { buildSlidesMcqCsv, buildSlidesOcclusionCsv, downloadCsv } from '@/lib/export-csv'
import { computeUniqueFilename, getFileExtension, stripExtension } from '@/lib/slide-filename'
import { downloadBlob, downloadUrl } from '@/lib/download-file'
import {
  addCardsToAnki,
  addOcclusionCardsToAnki,
  ensureAnkiGenModelExists,
  ensureDeckExists,
  ensureImageOcclusionModelAvailable,
  fetchImageAsBase64,
  fileToBase64,
  type AnkiCardInput,
  type AnkiOcclusionCardInput,
} from '@/lib/anki-connect'
import SlideCard from './slide-card'
import McqEditPanel from './mcq-edit-panel'
import SlidesSimulator from './slides-simulator'
import SaveToAnkiButton from '@/components/save-to-anki-button'
import AnkiOpenHint from '@/components/anki-open-hint'
import OcclusionMaskEditor from './occlusion-mask-editor'
import { buildBackExtra, countOcclusionCards } from '@/lib/image-occlusion/occlusion-string'
import {
  DEFAULT_OCCLUSION_MODE,
  type MaskSuggestion,
  type OcclusionMask,
  type OcclusionMode,
} from '@/lib/image-occlusion/types'
import { downloadOcclusionApkg, fetchImageBytes } from '@/lib/image-occlusion/download-apkg'
import { loadRecentTags, parseTags, rememberRecentTags } from '@/lib/image-occlusion/tags'

const DISTRACTOR_TARGET_FIELDS = ['optionB', 'optionC', 'optionD'] as const
const DEFAULT_PROMPT = '這張圖片顯示的是什麼？'

interface SlideImage {
  localId: string
  kind: 'new' | 'reused'
  file?: File
  ext: string
  url: string
  filename: string
  notes: string
  included: boolean
  questionText: string
  optionA: string
  optionB: string
  optionC: string
  optionD: string
  optionE: string
  optionF: string
  answer: string
  isMultiple: boolean
  driveFileId?: string
  drivePreviewFileId?: string
  // Image Occlusion 模式用：已畫好的遮罩（0–1 比例座標），以及 PDF 來源的建議遮罩
  masks: OcclusionMask[]
  suggestions: MaskSuggestion[]
}

function makeNewImage(
  file: File,
  sharedPrompt: string,
  existing: SlideImage[],
  suggestions: MaskSuggestion[] = []
): SlideImage {
  const filename = computeUniqueFilename(
    file.name,
    existing.map((i) => i.filename)
  )
  const ext = getFileExtension(file.name) || 'jpg'
  return {
    localId: crypto.randomUUID(),
    kind: 'new',
    file,
    ext,
    url: URL.createObjectURL(file),
    filename,
    notes: '',
    included: true,
    questionText: sharedPrompt.trim() || DEFAULT_PROMPT,
    optionA: stripExtension(filename),
    optionB: '',
    optionC: '',
    optionD: '',
    optionE: '',
    optionF: '',
    answer: 'A',
    isMultiple: false,
    driveFileId: undefined,
    drivePreviewFileId: undefined,
    masks: [],
    suggestions,
  }
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function getDuplicateFilenameSet(imgs: SlideImage[]): Set<string> {
  const counts = new Map<string, number>()
  imgs.forEach((img) => counts.set(img.filename, (counts.get(img.filename) ?? 0) + 1))
  const dupes = new Set<string>()
  counts.forEach((count, fn) => {
    if (fn && count > 1) dupes.add(fn)
  })
  return dupes
}

export default function SlidesWizardPage() {
  const { user, ready: userReady } = useCurrentUser()
  const [step, setStep] = useState<'label' | 'export'>('label')
  const [mode, setMode] = useState<'mcq' | 'occlusion'>('mcq')
  const [images, setImages] = useState<SlideImage[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [sharedPrompt, setSharedPrompt] = useState(DEFAULT_PROMPT)
  const [fromDrawer, setFromDrawer] = useState(false)

  const [purpose, setPurpose] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)
  const lastSavedMcqSignatureRef = useRef<string | null>(null)
  const lastSavedOcclusionSignatureRef = useRef<string | null>(null)
  const hasLoadedFromDrawerRef = useRef(false)

  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('gemini-3.5-flash')
  const [glossary, setGlossary] = useState<string[]>([])
  const [glossaryStatus, setGlossaryStatus] = useState('尚未上傳，AI 會憑空生成干擾選項')
  const [generatingFor, setGeneratingFor] = useState<string | null>(null)

  const [occlusionMode, setOcclusionMode] = useState<OcclusionMode>(DEFAULT_OCCLUSION_MODE)
  const [includeLabels, setIncludeLabels] = useState(false)
  const [pdfProgress, setPdfProgress] = useState<string | null>(null)
  const [exportingApkg, setExportingApkg] = useState(false)
  // 匯出筆記的 Anki tags（.apkg、CSV、存入 Anki 都會帶），原始輸入字串＋解析結果
  const [tagsInput, setTagsInput] = useState('')
  const [recentTags, setRecentTags] = useState<string[]>([])
  const exportTags = parseTags(tagsInput)

  useEffect(() => {
    // localStorage 只在瀏覽器端讀得到，故意等 mount 後才讀，讓使用者用過一次的
    // key 之後打開頁面就自動帶出來，不用每次都重打。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setApiKey(getSavedGeminiApiKey())
  }, [])

  useEffect(() => {
    // 最近用過的 tags 存在 localStorage，一樣等 mount 後才讀。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRecentTags(loadRecentTags())
  }, [])

  useEffect(() => {
    // 用 ref 確保這段「從抽屜載入」的邏輯只在 userReady 第一次變成 true 時執行一次，
    // 不會因為之後 user 物件參照變動（例如 token 自動刷新）又重新觸發、蓋掉使用者
    // 已經在編輯的內容。
    if (!userReady || hasLoadedFromDrawerRef.current) return
    hasLoadedFromDrawerRef.current = true

    const params = new URLSearchParams(window.location.search)
    if (params.get('from') !== 'drawer') return

    // 先確認抽屜還是不是屬於目前這個使用者，再讀取內容，避免看到上一個
    // 使用者留下的卡片。
    syncDrawerOwner(user?.id ?? null)
    // 抽屜同一時間只會裝一種類型的卡片，這裡只認圖片選擇題（slides-mcq），
    // 防呆用：理論上抽屜不會混到文字選擇題卡片，但還是明確篩選一次比較保險。
    const drawerCards = getDrawerCards().filter((c) => c.cardType === 'slides-mcq')
    if (drawerCards.length === 0) return

    // 同上：window.location 和抽屜的 localStorage 都只在瀏覽器端讀得到，故意等 mount 後才讀。
    // 故意停在步驟一（而不是直接跳到匯出設定），讓使用者檢視完抽屜裡沿用的卡片後，
    // 還可以在同一個地方直接補選新的照片，一起納入這次的匯出批次。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFromDrawer(true)
    setImages(
      drawerCards.map((c) => ({
        localId: crypto.randomUUID(),
        kind: 'reused' as const,
        ext: '',
        url: `/api/google-drive/image/${c.drivePreviewFileId}`,
        filename: c.filename,
        notes: c.notes,
        included: true,
        questionText: c.questionText,
        optionA: c.optionA,
        optionB: c.optionB,
        optionC: c.optionC,
        optionD: c.optionD,
        optionE: c.optionE,
        optionF: c.optionF,
        answer: c.answer,
        isMultiple: c.isMultiple,
        driveFileId: c.driveFileId,
        drivePreviewFileId: c.drivePreviewFileId,
        masks: [],
        suggestions: [],
      }))
    )
  }, [userReady, user])

  const effectiveActiveId = activeId ?? images[0]?.localId ?? null
  const activeImage = images.find((img) => img.localId === effectiveActiveId) ?? null
  const dupes = getDuplicateFilenameSet(images)
  const includedImages = images.filter((img) => img.included)
  // Image Occlusion 模式只處理有勾「納入匯出」的圖片；目前選的圖片如果沒有勾，就改用第一張
  const occlusionImage = activeImage?.included ? activeImage : (includedImages[0] ?? null)
  const focusImage = mode === 'occlusion' ? occlusionImage : activeImage
  const occlusionImageIndex = occlusionImage
    ? includedImages.findIndex((img) => img.localId === occlusionImage.localId)
    : -1
  const totalMaskCount = includedImages.reduce((sum, img) => sum + img.masks.length, 0)
  const totalOcclusionCards = includedImages.reduce((sum, img) => sum + countOcclusionCards(img.masks), 0)

  // 從抽屜沿用的卡片，img.url 平常指向縮圖用的壓縮預覽圖（給步驟一的小格子、表格縮圖用，
  // 載入快就好）；但放進模擬器裡顯示時看得比較明顯，改用原始檔案，畫質才不會比新選的
  // 圖片明顯差一截。新選的圖片本來就還沒壓縮，url 已經是原始檔案，不用特別處理。
  // fallbackUrl 保留原本的縮圖網址：萬一原始檔案讀不到（例如很久以前的舊資料），
  // 模擬器裡的 <img> 會自動改用這個保底網址，不會直接顯示破圖。
  const simulatorCard =
    focusImage && focusImage.kind === 'reused' && focusImage.driveFileId
      ? {
          ...focusImage,
          url: `/api/google-drive/image/${focusImage.driveFileId}`,
          fallbackUrl: focusImage.url,
        }
      : focusImage

  // 給「存入 Anki」按鈕用：新選的圖片直接用瀏覽器裡的 File（還沒壓縮，本來就是原始畫質）；
  // 從抽屜沿用的圖片已經在 Google Drive 上，透過同源 proxy route 抓原始檔案的 bytes。
  async function getAnkiCardsForSlides(): Promise<AnkiCardInput[]> {
    return Promise.all(
      includedImages.map(async (img) => ({
        questionText: img.questionText,
        optionA: img.optionA,
        optionB: img.optionB,
        optionC: img.optionC,
        optionD: img.optionD,
        optionE: img.optionE,
        optionF: img.optionF,
        answer: img.answer,
        isMultiple: img.isMultiple,
        notes: img.notes,
        image: {
          filename: img.filename,
          base64:
            img.kind === 'new' && img.file
              ? await fileToBase64(img.file)
              : await fetchImageAsBase64(`/api/google-drive/image/${img.driveFileId}`),
        },
      }))
    )
  }

  // Image Occlusion 模式用：跟上面 getAnkiCardsForSlides 同一套圖片來源邏輯，
  // 只是卡片資料只有檔名和備註，沒有題目/選項/答案。
  async function getAnkiCardsForOcclusion(): Promise<AnkiOcclusionCardInput[]> {
    return Promise.all(
      includedImages.map(async (img) => ({
        filename: img.filename,
        notes: img.notes,
        masks: img.masks,
        occlusionMode,
        includeLabels,
        image: {
          filename: img.filename,
          base64:
            img.kind === 'new' && img.file
              ? await fileToBase64(img.file)
              : await fetchImageAsBase64(`/api/google-drive/image/${img.driveFileId}`),
        },
      }))
    )
  }

  function updateImage(localId: string, patch: Partial<SlideImage>) {
    setImages((prev) => prev.map((img) => (img.localId === localId ? { ...img, ...patch } : img)))
  }

  function removeImage(localId: string) {
    setImages((prev) => {
      const img = prev.find((i) => i.localId === localId)
      if (img?.kind === 'new') URL.revokeObjectURL(img.url)
      return prev.filter((i) => i.localId !== localId)
    })
    if (activeId === localId) setActiveId(null)
  }

  function handleFilesAdded(fileList: FileList | null) {
    const all = Array.from(fileList ?? [])
    const files = all.filter((f) => f.type.startsWith('image/'))
    const pdfs = all.filter(isPdfFile)

    if (files.length > 0) {
      setImages((prev) => {
        let running = [...prev]
        files.forEach((file) => {
          running = [...running, makeNewImage(file, sharedPrompt, running)]
        })
        return running
      })
    }

    if (pdfs.length > 0) void addPdfFiles(pdfs)
  }

  // PDF：每一頁轉成一張 JPEG 圖片加進來；拿得到文字座標的話，順便帶上「建議遮罩」，
  // 之後在 Image Occlusion 模式的遮罩編輯器裡可以逐一接受或拒絕。
  async function addPdfFiles(pdfs: File[]) {
    if (pdfProgress) return
    setMessage(null)
    try {
      const { convertPdfToImages } = await import('@/lib/image-occlusion/pdf-to-images')
      for (const pdf of pdfs) {
        setPdfProgress(`正在轉換「${pdf.name}」...`)
        const { pages, truncated } = await convertPdfToImages(pdf, (done, total) =>
          setPdfProgress(`正在轉換「${pdf.name}」：第 ${done} / ${total} 頁`)
        )
        setImages((prev) => {
          let running = [...prev]
          pages.forEach((page) => {
            running = [...running, makeNewImage(page.file, sharedPrompt, running, page.suggestions)]
          })
          return running
        })
        if (truncated) {
          setMessage({ type: 'error', text: `「${pdf.name}」頁數太多，只轉換了前 ${pages.length} 頁。` })
        }
      }
    } catch (error) {
      setMessage({
        type: 'error',
        text: `PDF 轉換失敗：${error instanceof Error ? error.message : String(error)}`,
      })
    } finally {
      setPdfProgress(null)
    }
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    handleFilesAdded(e.target.files)
    e.target.value = ''
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    handleFilesAdded(e.dataTransfer.files)
  }

  function clearAllSlides() {
    if (images.length === 0) return
    images.forEach((img) => {
      if (img.kind === 'new') URL.revokeObjectURL(img.url)
    })
    setImages([])
    setActiveId(null)
  }

  function setAllIncluded(included: boolean) {
    setImages((prev) => prev.map((img) => ({ ...img, included })))
  }

  function applyPromptToAll() {
    if (images.length === 0) return
    const prompt = sharedPrompt.trim() || DEFAULT_PROMPT
    setImages((prev) => prev.map((img) => ({ ...img, questionText: prompt })))
  }

  // 下載重新命名後的圖片副本（內容跟原始檔案一模一樣，只有檔名改成步驟二設定好的名稱）；
  // 沿用的舊卡片圖片已經在 Drive 上、檔名也已經確認過，不需要重新下載。
  function downloadRenamedImages() {
    const rows = images.filter((img) => img.included && img.kind === 'new')
    if (rows.length === 0) return

    rows.forEach((img, idx) => {
      setTimeout(() => downloadUrl(img.url, img.filename), idx * 250)
    })
  }

  // 單張圖片的下載：新選的圖片本來就有本機的 blob URL，直接下載；沿用的舊卡片
  // 圖片已經在 Google Drive 上，透過同源 proxy route 抓「原始檔案」（不是畫面上
  // 顯示用的低畫質預覽圖）的 bytes 再下載，跟「存入 Anki」抓圖片的邏輯一致。
  async function downloadSlideImage(img: SlideImage) {
    if (img.kind === 'new') {
      downloadUrl(img.url, img.filename)
      return
    }
    if (!img.driveFileId) return
    try {
      const response = await fetch(`/api/google-drive/image/${img.driveFileId}`)
      if (!response.ok) throw new Error(`圖片下載失敗（${response.status}）`)
      downloadBlob(await response.blob(), img.filename)
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }

  // 一鍵下載這批卡片目前所有的圖片；瀏覽器對連續觸發的下載有防跳窗限制，
  // 用跟 downloadRenamedImages 一樣的錯開時間方式，避免只有第一張真的下載到。
  function handleDownloadAllImages() {
    const rows = includedImages
    if (rows.length === 0) return
    rows.forEach((img, idx) => {
      setTimeout(() => void downloadSlideImage(img), idx * 250)
    })
  }

  function goToExportStep() {
    if (images.filter((img) => img.included).length === 0) {
      setMessage({ type: 'error', text: '請先選取至少一張圖片，並確認「納入匯出」有勾選！' })
      return
    }
    setMessage(null)
    setStep('export')
  }

  async function handleGlossaryFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    try {
      const text = await file.text()
      const terms = parseGlossaryMarkdown(text)
      setGlossary(terms)
      setGlossaryStatus(
        terms.length > 0
          ? `已載入 ${terms.length} 個詞彙（${file.name}）`
          : `「${file.name}」裡沒有解析到任何詞彙，請確認格式（一行一個詞彙，或用逗號、頓號分隔）`
      )
    } catch {
      setGlossaryStatus('讀取檔案失敗，請確認檔案格式是否正確。')
    }
  }

  async function handleGenerateDistractors() {
    const img = activeImage
    if (!img) return

    if (!apiKey.trim()) {
      setMessage({ type: 'error', text: '請先輸入 Gemini API Key' })
      return
    }
    if (!img.optionA.trim()) {
      setMessage({ type: 'error', text: '請先在選項 A 填入正確答案，AI 才知道要根據什麼產生干擾選項' })
      return
    }
    const emptyFields = DISTRACTOR_TARGET_FIELDS.filter((field) => !img[field].trim())
    if (emptyFields.length === 0) {
      setMessage({
        type: 'error',
        text: '選項 B、C、D 都已經有內容了。如果想讓 AI 重新產生，請先清空想要覆蓋的欄位',
      })
      return
    }

    setGeneratingFor(img.localId)
    setMessage(null)
    try {
      const pool = getGlossaryPoolExcluding(glossary, img.optionA)
      const prompt = buildDistractorPrompt(img.questionText, img.optionA, emptyFields.length, pool)
      const distractors = await callGeminiJson(apiKey.trim(), model, prompt)
      if (!Array.isArray(distractors)) throw new Error('Gemini 回傳的格式不是陣列')

      const patch: Partial<SlideImage> = {}
      emptyFields.forEach((field, idx) => {
        if (distractors[idx]) patch[field] = String(distractors[idx]).trim()
      })
      updateImage(img.localId, patch)
    } catch (error) {
      setMessage({
        type: 'error',
        text: `AI 產生干擾選項失敗：${error instanceof Error ? error.message : String(error)}`,
      })
    } finally {
      setGeneratingFor(null)
    }
  }

  function buildMcqHistorySignature() {
    return JSON.stringify({
      purpose,
      rows: includedImages.map((c) => ({
        filename: c.filename,
        questionText: c.questionText,
        optionA: c.optionA,
        optionB: c.optionB,
        optionC: c.optionC,
        optionD: c.optionD,
        optionE: c.optionE,
        optionF: c.optionF,
        answer: c.answer,
        isMultiple: c.isMultiple,
        notes: c.notes,
        kind: c.kind,
        driveFileId: c.driveFileId,
        drivePreviewFileId: c.drivePreviewFileId,
      })),
    })
  }

  // 不管使用者是按「存入紀錄」、「匯出 CSV」還是「存入 Anki」，都應該順手把這批卡片
  // 存進歷史紀錄，不用另外再點一次。用內容的簽章判斷「這批卡片跟上次存的一不一樣」，
  // 一樣就跳過（避免同一批卡片因為連續按了兩個按鈕而存成兩筆重複的歷史紀錄）。
  async function ensureSavedToHistoryMcq(): Promise<{
    ok: boolean
    alreadySaved: boolean
    error?: string
  }> {
    const rows = includedImages
    if (!user) return { ok: false, alreadySaved: false, error: '請先登入才能存入歷史紀錄' }
    if (rows.length === 0) return { ok: false, alreadySaved: false, error: '請先選取並勾選至少一張圖片' }
    if (rows.some((c) => !c.questionText.trim() || !c.answer.trim())) {
      return { ok: false, alreadySaved: false, error: '每張卡片都要填提問文字和答案' }
    }

    const signature = buildMcqHistorySignature()
    if (signature === lastSavedMcqSignatureRef.current) {
      return { ok: true, alreadySaved: true }
    }

    try {
      const formData = new FormData()
      formData.append('purpose', purpose)
      formData.append(
        'meta',
        JSON.stringify(
          rows.map((c) => ({
            filename: c.filename,
            questionText: c.questionText,
            optionA: c.optionA,
            optionB: c.optionB,
            optionC: c.optionC,
            optionD: c.optionD,
            optionE: c.optionE,
            optionF: c.optionF,
            answer: c.answer,
            isMultiple: c.isMultiple,
            notes: c.notes,
            ...(c.kind === 'reused'
              ? { driveFileId: c.driveFileId, drivePreviewFileId: c.drivePreviewFileId }
              : {}),
          }))
        )
      )
      await Promise.all(
        rows.map(async (c, i) => {
          if (c.kind === 'new' && c.file) {
            formData.append(`original_${i}`, c.file, c.file.name)
            formData.append(`preview_${i}`, await createPreviewBlob(c.file), 'preview.jpg')
          }
        })
      )

      const response = await fetch('/api/history/slides-mcq', { method: 'POST', body: formData })
      const data = await response.json()
      if (!response.ok) return { ok: false, alreadySaved: false, error: data.error ?? '存入歷史紀錄失敗' }
      lastSavedMcqSignatureRef.current = signature
      if (fromDrawer) clearDrawer()
      return { ok: true, alreadySaved: false }
    } catch (error) {
      return { ok: false, alreadySaved: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async function handleSaveMcq() {
    setSaving(true)
    setMessage(null)
    const result = await ensureSavedToHistoryMcq()
    setSaving(false)
    if (!result.ok) {
      setMessage({ type: 'error', text: result.error ?? '存入歷史紀錄失敗' })
      return
    }
    setMessage({
      type: 'ok',
      text: result.alreadySaved ? '這份卡組已經存入歷史紀錄囉！' : '已成功存入歷史紀錄！',
    })
  }

  function buildOcclusionHistorySignature() {
    return JSON.stringify({
      purpose,
      occlusionMode,
      includeLabels,
      tags: exportTags,
      rows: includedImages.map((c) => ({
        filename: c.filename,
        notes: c.notes,
        masks: c.masks,
        kind: c.kind,
        driveFileId: c.driveFileId,
        drivePreviewFileId: c.drivePreviewFileId,
      })),
    })
  }

  async function ensureSavedToHistoryOcclusion(): Promise<{
    ok: boolean
    alreadySaved: boolean
    error?: string
  }> {
    const rows = includedImages
    if (!user) return { ok: false, alreadySaved: false, error: '請先登入才能存入歷史紀錄' }
    if (rows.length === 0) return { ok: false, alreadySaved: false, error: '請先選取並勾選至少一張圖片' }

    const signature = buildOcclusionHistorySignature()
    if (signature === lastSavedOcclusionSignatureRef.current) {
      return { ok: true, alreadySaved: true }
    }

    try {
      const formData = new FormData()
      formData.append('purpose', purpose)
      formData.append(
        'meta',
        JSON.stringify(
          rows.map((c) => ({
            filename: c.filename,
            notes: c.notes,
            masks: c.masks,
            occlusionMode,
            includeLabels,
            tags: exportTags,
            ...(c.kind === 'reused'
              ? { driveFileId: c.driveFileId, drivePreviewFileId: c.drivePreviewFileId }
              : {}),
          }))
        )
      )
      await Promise.all(
        rows.map(async (c, i) => {
          if (c.kind === 'new' && c.file) {
            formData.append(`original_${i}`, c.file, c.file.name)
            formData.append(`preview_${i}`, await createPreviewBlob(c.file), 'preview.jpg')
          }
        })
      )

      const response = await fetch('/api/history/slides-occlusion', { method: 'POST', body: formData })
      const data = await response.json()
      if (!response.ok) return { ok: false, alreadySaved: false, error: data.error ?? '存入歷史紀錄失敗' }
      lastSavedOcclusionSignatureRef.current = signature
      return { ok: true, alreadySaved: false }
    } catch (error) {
      return { ok: false, alreadySaved: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async function handleSaveOcclusion() {
    setSaving(true)
    setMessage(null)
    const result = await ensureSavedToHistoryOcclusion()
    setSaving(false)
    if (!result.ok) {
      setMessage({ type: 'error', text: result.error ?? '存入歷史紀錄失敗' })
      return
    }
    setMessage({
      type: 'ok',
      text: result.alreadySaved ? '這份卡組已經存入歷史紀錄囉！' : '已成功存入歷史紀錄！',
    })
  }

  function handleDownloadMcqCsv() {
    if (includedImages.length === 0) {
      setMessage({ type: 'error', text: '請先選取並勾選至少一張圖片' })
      return
    }
    downloadCsv(
      `ankigen_slides_mcq_${formattedDate()}.csv`,
      buildSlidesMcqCsv(
        includedImages.map((c) => ({
          ...c,
          driveFileId: c.driveFileId ?? '',
          drivePreviewFileId: c.drivePreviewFileId ?? '',
        }))
      )
    )
    void ensureSavedToHistoryMcq()
  }

  async function handleDownloadOcclusionCsv() {
    if (includedImages.length === 0) {
      setMessage({ type: 'error', text: '請先選取並勾選至少一張圖片' })
      return
    }
    // buildSlidesOcclusionCsv 用 Web Crypto 算每則筆記的 guid，是非同步的
    let content: string
    try {
      content = await buildSlidesOcclusionCsv(includedImages, { mode: occlusionMode, includeLabels, tags: exportTags })
    } catch (error) {
      setMessage({ type: 'error', text: `CSV 產生失敗：${error instanceof Error ? error.message : String(error)}` })
      return
    }
    downloadCsv(`ankigen_slides_image_occlusion_${formattedDate()}.csv`, content)
    setRecentTags(rememberRecentTags(exportTags))
    void ensureSavedToHistoryOcclusion()
  }

  async function handleDownloadApkg() {
    if (includedImages.length === 0) {
      setMessage({ type: 'error', text: '請先選取並勾選至少一張圖片' })
      return
    }
    setExportingApkg(true)
    setMessage(null)
    try {
      const result = await downloadOcclusionApkg({
        deckName: purpose.trim() || 'AnkiGen Hub',
        mode: occlusionMode,
        includeLabels,
        tags: exportTags,
        downloadFilename: `ankigen_image_occlusion_${formattedDate()}.apkg`,
        images: includedImages.map((img) => ({
          filename: img.filename,
          notes: img.notes,
          masks: img.masks,
          loadBytes: async () =>
            img.kind === 'new' && img.file
              ? new Uint8Array(await img.file.arrayBuffer())
              : fetchImageBytes(`/api/google-drive/image/${img.driveFileId}`),
        })),
      })
      const skippedText =
        result.skippedImages.length > 0
          ? `（${result.skippedImages.length} 張圖片沒有畫遮罩，沒有放進 .apkg：${result.skippedImages.join('、')}）`
          : ''
      setMessage({
        type: 'ok',
        text: `已匯出 .apkg：${result.noteCount} 則筆記、${result.cardCount} 張卡片${skippedText}。用 Anki 打開這個檔案即可匯入。`,
      })
      setRecentTags(rememberRecentTags(exportTags))
      void ensureSavedToHistoryOcclusion()
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setExportingApkg(false)
    }
  }

  return (
    <>
      <Script id="mathjax-config" strategy="afterInteractive">
        {`window.MathJax = { tex: { inlineMath: [['\\\\(', '\\\\)']], displayMath: [['\\\\[', '\\\\]']] }, svg: { fontCache: 'global' } };`}
      </Script>
      <Script
        src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"
        strategy="afterInteractive"
      />

      {step === 'label' && (
        <div className="wizard-single-col">
          <div className="card-panel">
            <div className="panel-header">
              <h2>
                <span className="step-badge">1</span>
                選取圖片
              </h2>
              <button onClick={clearAllSlides} className="btn btn-danger-outline btn-sm">
                🗑️ 全部清除
              </button>
            </div>
            <div className="panel-body">
              <p className="instruction-text">
                選取本機的圖片檔案（可一次選取多張），也可以選 PDF：每一頁會轉成一張圖片，PDF
                裡的文字位置會變成 Image Occlusion 模式的「建議遮罩」。所有檔案只會留在你的瀏覽器分頁內處理。
              </p>
              {fromDrawer && (
                <div className="notice-box">
                  <div>
                    已經從抽屜載入 {images.length} 張卡片。如果檢視完之後想幫這份卡組再補充新的照片，直接在下面選取新圖片即可，會跟抽屜裡的卡片一起納入這次的匯出。
                  </div>
                </div>
              )}
              <div
                className={`slide-dropzone ${dragOver ? 'drag-over' : ''}`}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return
                  document.getElementById('slide-file-input')?.click()
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
              >
                <input
                  type="file"
                  id="slide-file-input"
                  accept="image/*,application/pdf,.pdf"
                  multiple
                  hidden
                  onChange={handleFileInputChange}
                />
                <p>拖曳圖片或 PDF 到這裡，或</p>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!!pdfProgress}
                  onClick={() => document.getElementById('slide-file-input')?.click()}
                >
                  選擇圖片 / PDF
                </button>
              </div>
              {pdfProgress && <p className="mt-3 text-sm text-text-secondary">⏳ {pdfProgress}</p>}
            </div>
          </div>

          {images.length > 0 && (
            <div className="card-panel mt-4">
              <div className="panel-header">
                <h2>
                  <span className="step-badge">2</span>
                  重新命名檔案與選取
                  <span className="count-pill">{images.length} 張</span>
                </h2>
                <div className="row-actions">
                  <button onClick={() => setAllIncluded(true)} className="btn btn-secondary btn-sm">
                    全選
                  </button>
                  <button onClick={() => setAllIncluded(false)} className="btn btn-secondary btn-sm">
                    取消全選
                  </button>
                  <button onClick={downloadRenamedImages} className="btn btn-secondary btn-sm">
                    ⬇️ 下載重新命名的圖片
                  </button>
                </div>
              </div>
              <div className="panel-body">
                <p className="instruction-text">
                  「檔案名稱」預設取自原始檔名，可以直接改成這張圖片的正式名稱（例如：封面.jpg）。就算你沒有加副檔名，系統也會自動幫你補上原始的圖片格式，確保匯入
                  Anki 後圖片一定讀得到。改好之後，請按右上角「下載重新命名的圖片」，把下載下來的檔案複製進 Anki
                  媒體庫即可。
                </p>
                <div className="slide-grid">
                  {images.map((img) => (
                    <SlideCard
                      key={img.localId}
                      card={img}
                      isDuplicate={dupes.has(img.filename)}
                      onUpdate={(patch) => updateImage(img.localId, patch)}
                      onRemove={() => removeImage(img.localId)}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {message && (
            <p className={`mt-3 text-sm ${message.type === 'ok' ? 'text-success' : 'text-danger'}`}>
              {message.text}
            </p>
          )}

          <div className="wizard-nav flex justify-end mt-4">
            <button onClick={goToExportStep} className="btn btn-primary btn-lg">
              下一步：設定匯出內容 →
            </button>
          </div>
        </div>
      )}

      {step === 'export' && (
        <>
          <button
            onClick={() => setStep('label')}
            className="btn btn-secondary btn-xs fixed right-8 top-[60px] z-40 shadow-md"
          >
            ← 上一步：繼續標記圖片
          </button>

          <div className="app-container">
            <section className="panel-left">
              <div className="card-panel">
                <div className="panel-header">
                  <h2>
                    <span className="step-badge">3</span>
                    匯出模式
                  </h2>
                </div>
                <div className="panel-body">
                  <div className="mode-tabs">
                    <button
                      className={`mode-tab-btn ${mode === 'mcq' ? 'active' : ''}`}
                      onClick={() => setMode('mcq')}
                    >
                      ✅ 選擇題模式
                    </button>
                    <button
                      className={`mode-tab-btn ${mode === 'occlusion' ? 'active' : ''}`}
                      onClick={() => setMode('occlusion')}
                    >
                      🗂️ Image Occlusion 模式
                    </button>
                  </div>

                  {mode === 'mcq' && (
                    <div>
                      <div className="api-key-wrapper mb-3">
                        <span title="Gemini API Key">🔑</span>
                        <input
                          type="password"
                          className="api-key-input"
                          placeholder="輸入您的 Gemini API Key（用於 AI 產生干擾選項）"
                          value={apiKey}
                          onChange={(e) => {
                            setApiKey(e.target.value)
                            saveGeminiApiKey(e.target.value.trim())
                          }}
                        />
                        <span className="api-key-divider">|</span>
                        <span title="選擇 AI 模型">🤖</span>
                        <select
                          className="model-select"
                          value={model}
                          onChange={(e) => setModel(e.target.value)}
                        >
                          <option value="gemini-3.5-flash">gemini-3.5-flash（推薦）</option>
                          <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite（極速）</option>
                          <option value="gemini-3.1-pro-preview">gemini-3.1-pro-preview（深度解析）</option>
                        </select>
                        <a
                          href="https://aistudio.google.com/"
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-primary underline whitespace-nowrap"
                        >
                          ❓ 獲取 Key
                        </a>
                      </div>
                      <p className="instruction-text mb-3">
                        💡 如果你的 API Key 是免費申請的，建議選用 <strong>gemini-3.1-flash-lite</strong>
                        （額度限制較寬鬆）；但 lite 版本能處理的資料量較小，單次上傳的圖片不要太多，以免生成失敗或跑不出結果，建議分批處理。
                      </p>

                      <div className="field-row">
                        <label>干擾選項詞彙表 (.md，選填)</label>
                        <div className="field-row-inline">
                          <label className="btn btn-secondary btn-sm cursor-pointer">
                            ⬆️ 上傳詞彙表 (.md)
                            <input
                              type="file"
                              accept=".md,.markdown,text/markdown,text/plain"
                              hidden
                              onChange={handleGlossaryFile}
                            />
                          </label>
                          <span className="field-hint">{glossaryStatus}</span>
                        </div>
                        <p className="field-hint">
                          上傳一份 .md 文字檔，條列這份牌組相關的詞彙。產生干擾選項時會優先從清單裡挑選同類別、容易混淆的項目。
                        </p>
                      </div>

                      <div className="field-row">
                        <label>套用到每張圖片的提問文字</label>
                        <div className="field-row-inline">
                          <input
                            type="text"
                            className="cell-input"
                            value={sharedPrompt}
                            onChange={(e) => setSharedPrompt(e.target.value)}
                          />
                          <button onClick={applyPromptToAll} className="btn btn-secondary btn-sm" type="button">
                            🔄 套用到全部題目
                          </button>
                        </div>
                      </div>

                      {activeImage && (
                        <McqEditPanel
                          card={activeImage}
                          onUpdate={(patch) => updateImage(activeImage.localId, patch)}
                          onGenerateDistractors={handleGenerateDistractors}
                          generating={generatingFor === activeImage.localId}
                        />
                      )}

                      <div className="table-container mt-3">
                        <table className="editable-table">
                          <thead>
                            <tr>
                              <th style={{ width: '12%' }}>圖片</th>
                              <th style={{ width: '43%' }}>提問文字</th>
                              <th style={{ width: '13%' }}>類型</th>
                              <th style={{ width: '12%' }}>答案</th>
                              <th style={{ width: '20%' }}>操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {includedImages.map((img) => (
                              <tr
                                key={img.localId}
                                className={img.localId === effectiveActiveId ? 'table-row-active' : ''}
                              >
                                <td>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img className="mcq-table-thumb" src={img.url} alt="" title={img.filename} />
                                </td>
                                <td>
                                  <div className="compact-question-preview">{img.questionText}</div>
                                </td>
                                <td>{img.isMultiple ? '多選題' : '單選題'}</td>
                                <td>{img.answer}</td>
                                <td>
                                  <div className="row-actions">
                                    <button
                                      onClick={() => setActiveId(img.localId)}
                                      className="btn btn-secondary btn-xs"
                                    >
                                      編輯
                                    </button>
                                    <button
                                      onClick={() => void downloadSlideImage(img)}
                                      className="btn btn-secondary btn-xs"
                                      title="下載這張圖片檔案"
                                    >
                                      ⬇️
                                    </button>
                                    <button
                                      onClick={() => removeImage(img.localId)}
                                      className="btn btn-danger-outline btn-xs"
                                    >
                                      🗑️
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="mt-3">
                        <label className="field-label">🏷️ 這批卡片的用途標籤</label>
                        <input
                          placeholder="方便日後在歷史紀錄搜尋，也是存入 Anki 時的牌組名稱"
                          value={purpose}
                          onChange={(e) => setPurpose(e.target.value)}
                          className="field-input mb-3"
                        />
                      </div>

                      <div className="flex items-center justify-between flex-wrap gap-3">
                        <span className="instruction-text">
                          {includedImages.length === 0
                            ? '先選取圖片並勾選納入匯出，這裡就會自動整理成選擇題。'
                            : ''}
                        </span>
                        <div className="row-actions">
                          <button
                            onClick={handleSaveMcq}
                            disabled={saving || (userReady && !user)}
                            title={userReady && !user ? '登入後才能存入歷史紀錄' : undefined}
                            className="btn btn-secondary"
                          >
                            {userReady && !user ? '🔒' : '🔖'} {saving ? '存入中...' : '存入紀錄'}
                          </button>
                          <button onClick={handleDownloadAllImages} className="btn btn-secondary">
                            ⬇️ 下載全部圖片
                          </button>
                          <button onClick={handleDownloadMcqCsv} className="btn btn-success">
                            📄 匯出 Anki 匯入檔 (CSV)
                          </button>
                          <SaveToAnkiButton
                            saveCards={async (deckName) => {
                              const cards = await getAnkiCardsForSlides()
                              await ensureAnkiGenModelExists()
                              await ensureDeckExists(deckName)
                              await addCardsToAnki(deckName, cards)
                            }}
                            defaultDeckName={purpose || 'AnkiGen Hub'}
                            size="md"
                            onTrigger={() => void ensureSavedToHistoryMcq()}
                          />
                        </div>
                      </div>
                      <AnkiOpenHint className="mt-3" />
                      {userReady && !user && (
                        <p className="mt-2 text-xs text-text-secondary">
                          🔒 登入後可以把這份卡組存入歷史紀錄。{' '}
                          <Link href="/login" className="font-semibold text-accent">
                            前往登入
                          </Link>
                        </p>
                      )}
                    </div>
                  )}

                  {mode === 'occlusion' && (
                    <div>
                      <div className="notice-box mb-3">
                        <div>
                          在下方的遮罩編輯器裡，直接在圖片上拖曳畫出要遮住的地方。<strong>每個遮罩（或合併在一起的一組遮罩）就是一張卡</strong>。
                          畫好之後按「下載 .apkg」，用 Anki（23.10 以上，或 AnkiMobile）打開檔案就能匯入，使用的是 Anki
                          內建的 Image Occlusion 筆記類型，不用再進 Anki 畫遮罩。
                        </div>
                      </div>

                      <div className="field-row">
                        <label>出題方式</label>
                        <div className="occ-mode-options">
                          <label className={`occ-mode-option ${occlusionMode === 'hide-all-guess-one' ? 'active' : ''}`}>
                            <input
                              type="radio"
                              name="occlusion-mode"
                              checked={occlusionMode === 'hide-all-guess-one'}
                              onChange={() => setOcclusionMode('hide-all-guess-one')}
                            />
                            <div>
                              <strong>全部遮、只考一個</strong>
                              <span>正面所有遮罩都蓋著，只問其中一個（Anki：Hide All, Guess One）</span>
                            </div>
                          </label>
                          <label className={`occ-mode-option ${occlusionMode === 'hide-one-guess-one' ? 'active' : ''}`}>
                            <input
                              type="radio"
                              name="occlusion-mode"
                              checked={occlusionMode === 'hide-one-guess-one'}
                              onChange={() => setOcclusionMode('hide-one-guess-one')}
                            />
                            <div>
                              <strong>只遮一個</strong>
                              <span>正面只蓋住要問的那一個，其他位置看得到（Anki：Hide One, Guess One）</span>
                            </div>
                          </label>
                        </div>
                        <p className="occ-mode-hint">
                          💡 如果標籤是一個系列、可以用刪去法猜出來（例如 HoxA–HoxD、Ⅰ–Ⅳ），建議用「全部遮、只考一個」比較安全：
                          其他遮罩在正面也蓋著，就不會從沒被遮到的兄弟標籤推出答案。
                        </p>
                        <label className="occ-toggle mt-2">
                          <input
                            type="checkbox"
                            checked={includeLabels}
                            onChange={(e) => setIncludeLabels(e.target.checked)}
                          />
                          在卡片背面（Back Extra）列出遮罩的答案文字（只會出現在背面，正面不會顯示）
                        </label>
                      </div>

                      {occlusionImage ? (
                        <div className="mb-4">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <span className="field-label mb-0">
                              ✏️ 編輯遮罩：{occlusionImage.filename}（第 {occlusionImageIndex + 1} / {includedImages.length} 張）
                            </span>
                            <div className="row-actions">
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                disabled={occlusionImageIndex <= 0}
                                onClick={() => setActiveId(includedImages[occlusionImageIndex - 1]?.localId ?? null)}
                              >
                                ◀ 上一張
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-xs"
                                disabled={occlusionImageIndex >= includedImages.length - 1}
                                onClick={() => setActiveId(includedImages[occlusionImageIndex + 1]?.localId ?? null)}
                              >
                                下一張 ▶
                              </button>
                            </div>
                          </div>
                          <OcclusionMaskEditor
                            key={occlusionImage.localId}
                            imageUrl={occlusionImage.url}
                            masks={occlusionImage.masks}
                            suggestions={occlusionImage.suggestions}
                            onMasksChange={(masks) => updateImage(occlusionImage.localId, { masks })}
                            onSuggestionsChange={(suggestions) =>
                              updateImage(occlusionImage.localId, { suggestions })
                            }
                          />
                        </div>
                      ) : (
                        <p className="instruction-text">先選取圖片並勾選納入匯出，這裡就會出現遮罩編輯器。</p>
                      )}

                      <div className="table-container">
                        <table className="editable-table">
                          <thead>
                            <tr>
                              <th style={{ width: '16%' }}>縮圖</th>
                              <th style={{ width: '24%' }}>檔名 (Image)</th>
                              <th style={{ width: '14%' }}>遮罩</th>
                              <th style={{ width: '32%' }}>備註 (Back Extra)</th>
                              <th style={{ width: '14%' }}>操作</th>
                            </tr>
                          </thead>
                          <tbody>
                            {includedImages.map((img) => (
                              <tr
                                key={img.localId}
                                className={img.localId === occlusionImage?.localId ? 'table-row-active' : ''}
                              >
                                <td>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img className="mcq-table-thumb" src={img.url} alt="" />
                                </td>
                                <td>{img.filename}</td>
                                <td>
                                  {img.masks.length === 0 ? (
                                    <span className="text-danger">尚未畫</span>
                                  ) : (
                                    <span>
                                      {img.masks.length} 個 / {countOcclusionCards(img.masks)} 張卡
                                    </span>
                                  )}
                                  {img.suggestions.length > 0 && (
                                    <div className="field-hint">{img.suggestions.length} 個建議待確認</div>
                                  )}
                                </td>
                                <td>
                                  <textarea
                                    className="cell-input"
                                    rows={2}
                                    value={img.notes}
                                    onChange={(e) => updateImage(img.localId, { notes: e.target.value })}
                                  />
                                </td>
                                <td>
                                  <button
                                    onClick={() => setActiveId(img.localId)}
                                    className="btn btn-secondary btn-xs"
                                  >
                                    編輯遮罩
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="mt-3">
                        <label className="field-label">🏷️ 這批卡片的用途標籤</label>
                        <input
                          placeholder="方便日後在歷史紀錄搜尋，也是匯出 .apkg / 存入 Anki 時的牌組名稱"
                          value={purpose}
                          onChange={(e) => setPurpose(e.target.value)}
                          className="field-input mb-1"
                        />
                        <p className="occ-mode-hint mb-3">
                          💡 同一批圖片如果兩種出題方式都要匯出，請用不同的牌組名稱（例如「…::Hide All」和「…::Hide One」）。
                          匯入同一個牌組的話，每個標籤都會出現兩次。
                        </p>
                      </div>

                      <div className="mb-3">
                        <label className="field-label" htmlFor="occlusion-export-tags">
                          🔖 Anki 標籤（Tags，選填）
                        </label>
                        <input
                          id="occlusion-export-tags"
                          placeholder="例如：Bio::Ch20 embryology（用空白或逗號分隔）"
                          value={tagsInput}
                          onChange={(e) => setTagsInput(e.target.value)}
                          className="field-input"
                        />
                        <p className="field-hint mt-1">
                          下載 .apkg、匯出 CSV、存入 Anki 都會把這些標籤加到每一則筆記上。Anki 的標籤不能有空白（空白就是分隔），
                          階層用 <code>::</code>，例如 <code>Bio::Ch20</code>。
                        </p>
                        <div className="occ-tags-preview" aria-live="polite">
                          {exportTags.length === 0 ? (
                            <span className="field-hint">目前沒有標籤</span>
                          ) : (
                            exportTags.map((tag) => (
                              <span key={tag} className="occ-tag-chip">
                                {tag}
                              </span>
                            ))
                          )}
                        </div>
                        {recentTags.some((t) => !exportTags.some((e) => e.toLowerCase() === t.toLowerCase())) && (
                          <div className="occ-tags-preview">
                            <span className="field-hint">最近用過：</span>
                            {recentTags
                              .filter((t) => !exportTags.some((e) => e.toLowerCase() === t.toLowerCase()))
                              .map((tag) => (
                                <button
                                  key={tag}
                                  type="button"
                                  className="occ-tag-chip occ-tag-chip-recent"
                                  title="加入這個標籤"
                                  onClick={() => setTagsInput(parseTags([...exportTags, tag]).join(' '))}
                                >
                                  + {tag}
                                </button>
                              ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between flex-wrap gap-3">
                        <span className="instruction-text">
                          {includedImages.length === 0
                            ? '先選取圖片並勾選納入匯出，這裡就會自動整理。'
                            : `共 ${totalMaskCount} 個遮罩、${totalOcclusionCards} 張卡片`}
                        </span>
                        <div className="row-actions">
                          <button
                            onClick={handleSaveOcclusion}
                            disabled={saving || (userReady && !user)}
                            title={userReady && !user ? '登入後才能存入歷史紀錄' : undefined}
                            className="btn btn-secondary"
                          >
                            {userReady && !user ? '🔒' : '🔖'} {saving ? '存入中...' : '存入紀錄'}
                          </button>
                          <button
                            onClick={() => void handleDownloadApkg()}
                            disabled={exportingApkg}
                            className="btn btn-success"
                          >
                            {exportingApkg ? '⏳ 匯出中...' : '📦 下載 .apkg（含圖片）'}
                          </button>
                          <button onClick={() => void handleDownloadOcclusionCsv()} className="btn btn-secondary">
                            📄 匯出 CSV
                          </button>
                          <SaveToAnkiButton
                            saveCards={async (deckName) => {
                              const cards = await getAnkiCardsForOcclusion()
                              const model = await ensureImageOcclusionModelAvailable()
                              await ensureDeckExists(deckName)
                              await addOcclusionCardsToAnki(deckName, cards, { tags: exportTags, model })
                              setRecentTags(rememberRecentTags(exportTags))
                            }}
                            defaultDeckName={purpose || 'AnkiGen Hub'}
                            size="md"
                            onTrigger={() => void ensureSavedToHistoryOcclusion()}
                          />
                        </div>
                      </div>
                      <AnkiOpenHint className="mt-3" />
                      {userReady && !user && (
                        <p className="mt-2 text-xs text-text-secondary">
                          🔒 登入後可以把這份卡組存入歷史紀錄。{' '}
                          <Link href="/login" className="font-semibold text-accent">
                            前往登入
                          </Link>
                        </p>
                      )}
                      <p className="mt-2 text-xs text-text-secondary">
                        「存入 Anki」與 CSV 也會帶上你畫好的遮罩；還沒畫遮罩的圖片會沿用舊做法（放一個預設遮罩／佔位文字），需要在
                        Anki 裡自己調整。
                      </p>
                    </div>
                  )}

                  {message && (
                    <p className={`mt-3 text-sm ${message.type === 'ok' ? 'text-success' : 'text-danger'}`}>
                      {message.text}
                    </p>
                  )}
                </div>
              </div>
            </section>

            <section className="panel-right">
              <SlidesSimulator
                key={`${focusImage?.localId ?? 'none'}-${mode}`}
                mode={mode}
                card={simulatorCard}
                masks={focusImage?.masks ?? []}
                occlusionMode={occlusionMode}
                backExtra={focusImage ? buildBackExtra(focusImage.notes, focusImage.masks, includeLabels) : ''}
              />

              {mode === 'occlusion' && (
                <div className="card-panel mt-4">
                  <div className="panel-header">
                    <h2>ℹ️ 匯入設定提醒</h2>
                  </div>
                  <div className="panel-body">
                    <p className="instruction-text">
                      Image Occlusion 模式用的是 Anki 內建的 Image Occlusion 筆記類型（Anki 23.10 以上、AnkiMobile
                      都支援），不需要自己建立模板。最簡單的方式是「下載 .apkg」：圖片和遮罩都打包在裡面，用 Anki
                      打開檔案就會匯入。
                    </p>
                    <p className="instruction-text">如果改用 CSV 匯入，請把「筆記類型」選成 Image Occlusion，欄位順序如下：</p>
                    <div className="fields-list">
                      <div className="field-item">
                        <code>1. Occlusion</code>
                        <span className="field-desc">
                          遮罩資料（{'{{c1::image-occlusion:rect:...}}'}）；沒畫遮罩的圖片是「No masks drawn yet: 檔名」佔位文字
                        </span>
                      </div>
                      <div className="field-item">
                        <code>2. Image</code>
                        <span className="field-desc">已自動帶入 &lt;img src=&quot;檔名&quot;&gt;（CSV 需要自己把圖片放進 Anki 媒體庫）</span>
                      </div>
                      <div className="field-item">
                        <code>3. Header</code>
                        <span className="field-desc">留空（會顯示在正面，所以不放任何答案）</span>
                      </div>
                      <div className="field-item">
                        <code>4. Back Extra</code>
                        <span className="field-desc">你填的備註；有勾選時再加上遮罩答案（只在背面，每張卡只顯示自己的答案）</span>
                      </div>
                      <div className="field-item">
                        <code>5. Comments</code>
                        <span className="field-desc">留空</span>
                      </div>
                      <div className="field-item">
                        <code>6. Tags</code>
                        <span className="field-desc">
                          上面填的 Anki 標籤（CSV 檔頭已寫好 #tags column:6，Anki 會自動當成標籤欄）
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </>
  )
}

function formattedDate() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`
}
