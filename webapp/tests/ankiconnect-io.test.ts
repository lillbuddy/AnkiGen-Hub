import { describe, expect, it } from 'vitest'
import {
  buildOcclusionNotePayload,
  isImageOcclusionModel,
  mapIoFieldNames,
  pickImageOcclusionModel,
  type IoModelCandidate,
} from '@/lib/image-occlusion/ankiconnect-io'
import { IO_QFMT } from '@/lib/image-occlusion/notetype'
import { buildBackExtra } from '@/lib/image-occlusion/occlusion-string'

const EN_FIELDS = ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'].map((name) => ({ name }))
const ZH_FIELDS = ['遮擋', '影像', '頁首', '背面額外內容', '註解'].map((name) => ({ name }))
// 中文介面的 stock IO：模板裡的欄位名稱是翻譯後的，但 image-occlusion-container 與
// anki.imageOcclusion.setup() 不會被翻譯
const ZH_QFMT = IO_QFMT.replaceAll('Occlusion}}', '遮擋}}').replaceAll('{{Image}}', '{{影像}}')

const basic: IoModelCandidate = {
  id: 1,
  name: 'Basic',
  fields: [{ name: 'Front' }, { name: 'Back' }],
  questionTemplates: ['{{Front}}'],
}
const cloze: IoModelCandidate = {
  id: 2,
  name: 'Cloze',
  fields: [{ name: 'Text' }, { name: 'Back Extra' }, { name: 'a' }, { name: 'b' }, { name: 'c' }],
  questionTemplates: ['{{cloze:Text}}'],
}

describe('pickImageOcclusionModel', () => {
  it('英文 Anki：找到 Image Occlusion', () => {
    const io: IoModelCandidate = { id: 3, name: 'Image Occlusion', fields: EN_FIELDS, questionTemplates: [IO_QFMT] }
    expect(pickImageOcclusionModel([basic, cloze, io])).toEqual({
      name: 'Image Occlusion',
      fieldNames: ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'],
    })
  })

  it('中文介面的 Anki（影像遮擋）也找得到，欄位名稱照順序對應', () => {
    const io: IoModelCandidate = { id: 3, name: '影像遮擋', fields: ZH_FIELDS, questionTemplates: [ZH_QFMT] }
    expect(pickImageOcclusionModel([basic, cloze, io])).toEqual({
      name: '影像遮擋',
      fieldNames: ['遮擋', '影像', '頁首', '背面額外內容', '註解'],
    })
  })

  it('優先選名稱就是 Image Occlusion 的，其次 stock kind、不是 "+" 結尾的', () => {
    const plus: IoModelCandidate = {
      id: 1733616000001,
      name: 'Image Occlusion+',
      fields: EN_FIELDS,
      questionTemplates: [IO_QFMT],
      originalStockKind: 6,
    }
    const zh: IoModelCandidate = { id: 50, name: '影像遮擋', fields: ZH_FIELDS, questionTemplates: [ZH_QFMT], originalStockKind: 6 }
    const exact: IoModelCandidate = { id: 99, name: 'Image Occlusion', fields: EN_FIELDS, questionTemplates: [IO_QFMT] }
    expect(pickImageOcclusionModel([plus, zh, exact])?.name).toBe('Image Occlusion')
    // 沒有 'Image Occlusion' 時：都是 stock kind 6 → 不是 "+" 結尾的優先
    expect(pickImageOcclusionModel([plus, zh])?.name).toBe('影像遮擋')
    // 沒有 stock kind 資訊（舊版 AnkiConnect）時一樣不選 "+"
    const strip = (m: IoModelCandidate) => ({ ...m, originalStockKind: undefined })
    expect(pickImageOcclusionModel([strip(plus), strip(zh)])?.name).toBe('影像遮擋')
  })

  it('條件都一樣時選 id 較小（較早建立）的', () => {
    const a: IoModelCandidate = { id: 20, name: 'IO copy', fields: EN_FIELDS, questionTemplates: [IO_QFMT] }
    const b: IoModelCandidate = { id: 10, name: 'IO other', fields: EN_FIELDS, questionTemplates: [IO_QFMT] }
    expect(pickImageOcclusionModel([a, b])?.name).toBe('IO other')
  })

  it('找不到就回傳 null（模板沒有 IO 標記、或欄位太少）', () => {
    expect(pickImageOcclusionModel([basic, cloze])).toBeNull()
    expect(pickImageOcclusionModel([])).toBeNull()
    expect(
      isImageOcclusionModel({ id: 5, name: 'x', fields: EN_FIELDS.slice(0, 3), questionTemplates: [IO_QFMT] })
    ).toBe(false)
    // 只有其中一個標記也算
    expect(
      isImageOcclusionModel({
        id: 5,
        name: 'x',
        fields: EN_FIELDS,
        questionTemplates: ['<script>anki.imageOcclusion.setup();</script>'],
      })
    ).toBe(true)
  })

  it('欄位有 tag（findModelsById）時用 tag 對應，就算使用者調整過順序', () => {
    const fields = [
      { name: 'Header', tag: 2 },
      { name: 'Occlusion', tag: 0 },
      { name: 'Image', tag: 1 },
      { name: 'Back Extra', tag: 3 },
      { name: 'My extra', tag: null },
    ]
    expect(mapIoFieldNames(fields)).toEqual(['Occlusion', 'Image', 'Header', 'Back Extra', undefined])
  })
})

describe('buildOcclusionNotePayload（AnkiConnect addNote）', () => {
  const masks = [
    { id: 'a', left: 0.1, top: 0.1, width: 0.2, height: 0.1, label: 'Blastocyst' },
    { id: 'b', left: 0.4, top: 0.4, width: 0.2, height: 0.1, label: 'blastocyst' },
  ]
  const model = { name: '影像遮擋', fieldNames: ['遮擋', '影像', '頁首', '背面額外內容', '註解'] }
  const image = { filename: 'embryo.png', base64: 'AAAA' }

  it('有遮罩：欄位、tags、picture、modelName', () => {
    const payload = buildOcclusionNotePayload(
      { filename: 'embryo.png', notes: 'n', image, masks, occlusionMode: 'hide-all-guess-one', includeLabels: true },
      'Bio',
      model,
      ['Bio::Ch20', 'bio::ch20', 'week 3']
    )
    expect(payload.modelName).toBe('影像遮擋')
    expect(payload.deckName).toBe('Bio')
    expect(payload.tags).toEqual(['Bio::Ch20', 'week_3'])
    expect(payload.fields['遮擋']).toBe(
      '{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1:oi=1}}<br>' +
        '{{c1::image-occlusion:rect:left=.4:top=.4:width=.2:height=.1:oi=1}}<br>'
    )
    expect(payload.fields['影像']).toBe('')
    expect(payload.fields['頁首']).toBe('')
    expect(payload.fields['背面額外內容']).toBe(buildBackExtra('n', masks, true))
    expect(payload.fields['註解']).toBe('')
    expect(payload.picture).toEqual([{ filename: 'embryo.png', data: 'AAAA', fields: ['影像'] }])
    expect(payload.options).toEqual({ allowDuplicate: true })
  })

  it('沒有 tags 時是空陣列', () => {
    const payload = buildOcclusionNotePayload({ filename: 'x.png', notes: '', image, masks }, 'D', model)
    expect(payload.tags).toEqual([])
  })

  it('沒有遮罩：預設遮罩＋英文提示（不寫中文固定字串進卡片）', () => {
    const payload = buildOcclusionNotePayload({ filename: 'x.png', notes: '備註', image }, 'D', model)
    expect(payload.fields['遮擋']).toContain('{{c1::image-occlusion:rect:')
    expect(payload.fields['頁首']).toBe(
      'No masks drawn yet for "x.png". Adjust the position and size of this placeholder mask in Anki.'
    )
    // 使用者自己的備註照舊（可以是中文）
    expect(payload.fields['背面額外內容']).toBe('備註')
  })

  it('Comments 欄位被刪掉的筆記類型不會多出不存在的欄位', () => {
    const payload = buildOcclusionNotePayload(
      { filename: 'x.png', notes: '', image, masks },
      'D',
      { name: 'Image Occlusion', fieldNames: ['Occlusion', 'Image', 'Header', 'Back Extra', undefined] }
    )
    expect(Object.keys(payload.fields)).toEqual(['Occlusion', 'Image', 'Header', 'Back Extra'])
  })
})
