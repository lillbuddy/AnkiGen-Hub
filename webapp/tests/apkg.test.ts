import { beforeAll, describe, expect, it } from 'vitest'
import initSqlJs, { type SqlJsStatic } from 'sql.js'
import { strFromU8, unzipSync } from 'fflate'
import { buildImageOcclusionApkg, fieldChecksum, stripHtmlPreservingMediaFilenames } from '@/lib/image-occlusion/apkg'
import {
  IO_AFMT,
  IO_CSS,
  IO_FIELD_NAMES,
  IO_NOTETYPE_ID,
  IO_NOTETYPE_MOD,
  IO_QFMT,
  ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION,
} from '@/lib/image-occlusion/notetype'
import { buildBackExtra } from '@/lib/image-occlusion/occlusion-string'
import { BASE91_CHARS, imageContentIdentity, noteKeyIdentity, stableOcclusionGuid } from '@/lib/image-occlusion/guid'
import type { OcclusionMask } from '@/lib/image-occlusion/types'

// 1x1 透明 PNG
const PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
)
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])

let SQL: SqlJsStatic
beforeAll(async () => {
  SQL = await initSqlJs()
})

const masks: OcclusionMask[] = [
  { id: 'a', left: 0.1, top: 0.1, width: 0.2, height: 0.1, label: '左心室' },
  { id: 'b', left: 0.4, top: 0.4, width: 0.2, height: 0.1, label: '主動脈', groupId: 'g' },
  { id: 'c', left: 0.7, top: 0.7, width: 0.2, height: 0.1, label: '肺動脈', groupId: 'g' },
]

async function buildAndOpen(opts: Partial<Parameters<typeof buildImageOcclusionApkg>[1]> = {}) {
  const result = await buildImageOcclusionApkg(SQL, {
    deckName: '測試牌組::心臟',
    mode: 'hide-all-guess-one',
    images: [
      { filename: 'heart.png', data: PNG, masks, notes: '心臟構造' },
      { filename: 'no-mask.jpg', data: JPG, masks: [] },
      { filename: 'heart.png', data: JPG, masks: [masks[0]] },
    ],
    now: new Date('2026-12-08T00:00:00Z'),
    ...opts,
  })
  const files = unzipSync(result.data)
  const db = new SQL.Database(files['collection.anki21'])
  return { result, files, db }
}

function rows(db: InstanceType<SqlJsStatic['Database']>, sql: string) {
  const res = db.exec(sql)
  if (res.length === 0) return []
  return res[0].values.map((v) => Object.fromEntries(res[0].columns.map((c, i) => [c, v[i]])))
}

describe('Image Occlusion .apkg 建置', () => {
  it('zip 內容：collection.anki21 / collection.anki2 / media / 媒體檔', async () => {
    const { files, result } = await buildAndOpen()
    expect(Object.keys(files).sort()).toEqual(['0', '1', 'collection.anki2', 'collection.anki21', 'media'])
    expect(files['collection.anki2']).toEqual(files['collection.anki21'])
    const media = JSON.parse(strFromU8(files['media']))
    // 沒有遮罩的圖片不打包；重複檔名自動改名
    expect(media).toEqual({ '0': 'heart.png', '1': 'heart_2.png' })
    expect(files['0']).toEqual(PNG)
    expect(files['1']).toEqual(JPG)
    expect(result.skippedImages).toEqual(['no-mask.jpg'])
    expect(result.noteCount).toBe(2)
    expect(result.cardCount).toBe(3)
  })

  it('notetype 與 Anki 官方 stock Image Occlusion 一致', async () => {
    const { db } = await buildAndOpen()
    const [col] = rows(db, 'SELECT ver, models FROM col')
    expect(col.ver).toBe(11)
    const models = JSON.parse(col.models as string)
    const nt = models[String(IO_NOTETYPE_ID)]
    expect(nt.name).toBe('Image Occlusion')
    expect(nt.type).toBe(1) // cloze
    expect(nt.originalStockKind).toBe(ORIGINAL_STOCK_KIND_IMAGE_OCCLUSION)
    expect(nt.originalStockKind).toBe(6)
    expect(nt.sortf).toBe(0)
    expect(nt.css).toBe(IO_CSS)
    expect(nt.css).toContain('--inactive-shape-color: #ffeba2;')
    expect(nt.flds.map((f: { name: string }) => f.name)).toEqual([
      'Occlusion',
      'Image',
      'Header',
      'Back Extra',
      'Comments',
    ])
    expect(nt.flds.map((f: { name: string }) => f.name)).toEqual([...IO_FIELD_NAMES])
    expect(nt.flds.map((f: { tag: number }) => f.tag)).toEqual([0, 1, 2, 3, 4])
    expect(nt.flds.map((f: { preventDeletion: boolean }) => f.preventDeletion)).toEqual([true, true, true, true, false])
    expect(nt.flds.map((f: { ord: number }) => f.ord)).toEqual([0, 1, 2, 3, 4])
    expect(nt.tmpls).toHaveLength(1)
    expect(nt.tmpls[0].name).toBe('Image Occlusion')
    expect(nt.tmpls[0].qfmt).toBe(IO_QFMT)
    expect(nt.tmpls[0].afmt).toBe(IO_AFMT)
    expect(nt.tmpls[0].qfmt).toContain('{{cloze:Occlusion}}')
    expect(nt.tmpls[0].qfmt).toContain('anki.imageOcclusion.setup();')
    expect(nt.tmpls[0].qfmt.startsWith('{{#Header}}<div>{{Header}}</div>{{/Header}}\n')).toBe(true)
    expect(nt.tmpls[0].afmt.startsWith(IO_QFMT + '\n<div><button id="toggle">Toggle Masks</button></div>\n')).toBe(true)
    expect(nt.tmpls[0].afmt).toContain('{{#Back Extra}}<div>{{Back Extra}}</div>{{/Back Extra}}')
    // 正面模板不含 Back Extra / Comments
    expect(nt.tmpls[0].qfmt).not.toContain('Back Extra')
    expect(nt.tmpls[0].qfmt).not.toContain('Comments')
  })

  it('筆記欄位：Occlusion、Image、Header、Back Extra、Comments', async () => {
    const { db } = await buildAndOpen({ includeLabelsInBackExtra: true, tags: ['AnkiGen Hub'] })
    const notes = rows(db, 'SELECT id, mid, flds, sfld, csum, tags, typeof(id) AS idtype FROM notes ORDER BY id')
    expect(notes).toHaveLength(2)
    expect(notes[0].mid).toBe(IO_NOTETYPE_ID)
    expect(notes[0].idtype).toBe('integer')
    expect(notes[0].tags).toBe(' AnkiGen_Hub ')
    const fields = (notes[0].flds as string).split('\x1f')
    expect(fields).toHaveLength(5)
    expect(fields[0]).toBe(
      '{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1:oi=1}}<br>' +
        '{{c2::image-occlusion:rect:left=.4:top=.4:width=.2:height=.1:oi=1}}<br>' +
        '{{c2::image-occlusion:rect:left=.7:top=.7:width=.2:height=.1:oi=1}}<br>'
    )
    expect(fields[1]).toBe('<img src="heart.png">')
    expect(fields[2]).toBe('')
    expect(fields[3]).toBe(buildBackExtra('心臟構造', masks, true))
    expect(fields[3].startsWith('心臟構造<br><br><div class="ankigen-answers"><style>')).toBe(true)
    expect(fields[3]).toContain('<div class="ankigen-ans ankigen-ans-1"><span class="ankigen-ans-num">1. </span>左心室</div>')
    expect(fields[3]).toContain('<div class="ankigen-ans ankigen-ans-2"><span class="ankigen-ans-num">2. </span>主動脈, 肺動脈</div>')
    expect(fields[3]).toContain('.card2 .ankigen-ans:not(.ankigen-ans-2)')
    expect(fields[4]).toBe('')
    // 答案文字只在 Back Extra，不在正面會用到的欄位
    for (const label of ['左心室', '主動脈', '肺動脈']) {
      expect(fields[0]).not.toContain(label)
      expect(fields[1]).not.toContain(label)
      expect(fields[2]).not.toContain(label)
    }
    expect(notes[0].sfld).toBe(stripHtmlPreservingMediaFilenames(fields[0]))
    expect(notes[0].csum).toBe(await fieldChecksum(fields[0]))
    const second = (notes[1].flds as string).split('\x1f')
    expect(second[1]).toBe('<img src="heart_2.png">')
  })

  it('notes.tags：用共用的 parseTags 清理（去重、保留 ::、空白換成 _）', async () => {
    const { db } = await buildAndOpen({ tags: ['Bio::Ch20', 'bio::ch20', 'embryo logy', '  ', '::Week3::'] })
    const notes = rows(db, 'SELECT tags FROM notes ORDER BY id')
    expect(notes.map((n) => n.tags)).toEqual([' Bio::Ch20 embryo_logy Week3 ', ' Bio::Ch20 embryo_logy Week3 '])
  })

  it('沒有 tags 時 notes.tags 是空字串', async () => {
    const { db } = await buildAndOpen()
    expect(rows(db, 'SELECT tags FROM notes').every((n) => n.tags === '')).toBe(true)
  })

  it('同名標籤自動合成同一張卡（卡片數與 ord）', async () => {
    const { db, result } = await buildAndOpen({
      images: [
        {
          filename: 'embryo.png',
          data: PNG,
          masks: [
            { id: 'a', left: 0.1, top: 0.1, width: 0.2, height: 0.1, label: 'Blastocyst' },
            { id: 'b', left: 0.4, top: 0.4, width: 0.2, height: 0.1, label: 'Morula' },
            { id: 'c', left: 0.7, top: 0.7, width: 0.2, height: 0.1, label: 'blastocyst ' },
          ],
        },
      ],
    })
    expect(result.cardCount).toBe(2)
    expect(rows(db, 'SELECT ord FROM cards ORDER BY id').map((c) => c.ord)).toEqual([0, 1])
  })

  it('沒勾選時 Back Extra 不含答案', async () => {
    const { db } = await buildAndOpen()
    const notes = rows(db, 'SELECT flds FROM notes ORDER BY id')
    const fields = (notes[0].flds as string).split('\x1f')
    expect(fields[3]).toBe('心臟構造')
    expect(notes.map((n) => n.flds as string).join('')).not.toMatch(/左心室|主動脈|肺動脈/)
  })

  it('卡片：每個 cloze 編號一張，ord = 編號 - 1，放在指定牌組', async () => {
    const { db } = await buildAndOpen()
    const cards = rows(db, 'SELECT nid, did, ord, type, queue, due FROM cards ORDER BY id')
    expect(cards.map((c) => c.ord)).toEqual([0, 1, 0])
    expect(cards.every((c) => c.type === 0 && c.queue === 0)).toBe(true)
    expect(cards.map((c) => c.due)).toEqual([1, 1, 2])
    const [col] = rows(db, 'SELECT decks FROM col')
    const decks = JSON.parse(col.decks as string)
    const deck = decks[String(cards[0].did)]
    expect(deck.name).toBe('測試牌組::心臟')
    expect(deck.dyn).toBe(0)
  })

  it('只遮一個模式不帶 oi', async () => {
    const { db } = await buildAndOpen({ mode: 'hide-one-guess-one' })
    const notes = rows(db, 'SELECT flds FROM notes ORDER BY id')
    const occlusion = (notes[0].flds as string).split('\x1f')[0]
    expect(occlusion).not.toContain('oi=')
    expect(occlusion).toContain('{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1}}<br>')
  })

  it('全部圖片都沒有遮罩時丟出錯誤', async () => {
    await expect(
      buildImageOcclusionApkg(SQL, {
        deckName: 'x',
        mode: 'hide-all-guess-one',
        images: [{ filename: 'a.png', data: PNG, masks: [] }],
      })
    ).rejects.toThrow(/沒有任何圖片畫了遮罩/)
  })

  describe('穩定 guid 與固定的 notetype mod（重複匯入不重複、不蓋掉使用者的 CSS）', () => {
    const guidsOf = (db: InstanceType<SqlJsStatic['Database']>) =>
      rows(db, 'SELECT guid FROM notes ORDER BY id').map((n) => n.guid as string)

    it('重複匯出：遮罩、label、tags、牌組名稱、備註、匯出時間不同，guid 仍相同', async () => {
      const a = await buildAndOpen()
      const b = await buildAndOpen({
        deckName: '別的牌組',
        tags: ['x', 'y'],
        includeLabelsInBackExtra: true,
        now: new Date('2027-01-01T00:00:00Z'),
        images: [
          {
            filename: 'renamed.png',
            data: PNG,
            masks: [{ ...masks[0], left: 0.5, label: '改過的答案' }, masks[1]],
            notes: '改過的備註',
          },
          { filename: 'no-mask.jpg', data: JPG, masks: [] },
          { filename: 'heart.png', data: JPG, masks: [masks[2]] },
        ],
      })
      expect(guidsOf(a.db)).toHaveLength(2)
      expect(guidsOf(b.db)).toEqual(guidsOf(a.db))
    })

    it('guid = 圖片 sha256 + mode（+ 出現序號），字元都在 base91 字母表內', async () => {
      const { db } = await buildAndOpen()
      const guids = guidsOf(db)
      expect(guids[0]).toBe(
        await stableOcclusionGuid({ identity: await imageContentIdentity(PNG), mode: 'hide-all-guess-one' })
      )
      // 預設的第 3 張圖跟被跳過的 no-mask.jpg 位元組相同（都是 JPG），所以是出現序號 1
      expect(guids[1]).toBe(
        await stableOcclusionGuid({ identity: await imageContentIdentity(JPG), mode: 'hide-all-guess-one', occurrence: 1 })
      )
      for (const g of guids) {
        expect(g.length).toBeGreaterThanOrEqual(1)
        expect(g.length).toBeLessThanOrEqual(10)
        expect([...g].every((c) => BASE91_CHARS.includes(c))).toBe(true)
      }
    })

    it('不同圖片 → 不同 guid；不同 mode → 不同 guid', async () => {
      const allMode = guidsOf((await buildAndOpen()).db)
      const oneMode = guidsOf((await buildAndOpen({ mode: 'hide-one-guess-one' })).db)
      expect(new Set(allMode).size).toBe(2)
      expect(oneMode.filter((g) => allMode.includes(g))).toEqual([])
    })

    it('同一次匯出內位元組相同的圖片 → 不同 guid（出現序號）', async () => {
      const { db } = await buildAndOpen({
        images: [
          { filename: 'p1.png', data: PNG, masks },
          { filename: 'p1-copy.png', data: PNG, masks },
          { filename: 'p1-again.png', data: PNG.slice(), masks },
        ],
      })
      const guids = guidsOf(db)
      expect(new Set(guids).size).toBe(3)
      const identity = await imageContentIdentity(PNG)
      expect(guids[1]).toBe(await stableOcclusionGuid({ identity, mode: 'hide-all-guess-one', occurrence: 1 }))
      expect(guids[2]).toBe(await stableOcclusionGuid({ identity, mode: 'hide-all-guess-one', occurrence: 2 }))
    })

    it('出現序號算進被跳過（沒遮罩）的圖片，其他張的 guid 不會位移', async () => {
      const both = guidsOf(
        (
          await buildAndOpen({
            images: [
              { filename: 'a.png', data: PNG, masks },
              { filename: 'b.png', data: PNG, masks },
            ],
          })
        ).db
      )
      const firstSkipped = guidsOf(
        (
          await buildAndOpen({
            images: [
              { filename: 'a.png', data: PNG, masks: [] },
              { filename: 'b.png', data: PNG, masks },
            ],
          })
        ).db
      )
      expect(firstSkipped).toEqual([both[1]])
    })

    it('noteKey 有給就取代圖片雜湊', async () => {
      const { db } = await buildAndOpen({
        images: [
          { filename: 'a.png', data: PNG, masks, noteKey: 'record-1:0' },
          { filename: 'b.png', data: JPG, masks, noteKey: 'record-1:0' },
          { filename: 'c.png', data: PNG, masks, noteKey: '' },
        ],
      })
      const guids = guidsOf(db)
      expect(guids[0]).toBe(
        await stableOcclusionGuid({ identity: noteKeyIdentity('record-1:0'), mode: 'hide-all-guess-one' })
      )
      // 相同 noteKey 也會用出現序號區分
      expect(guids[1]).toBe(
        await stableOcclusionGuid({ identity: noteKeyIdentity('record-1:0'), mode: 'hide-all-guess-one', occurrence: 1 })
      )
      // 空字串視為沒給，退回圖片雜湊
      expect(guids[2]).toBe(
        await stableOcclusionGuid({ identity: await imageContentIdentity(PNG), mode: 'hide-all-guess-one' })
      )
    })

    it('notetype mod 是固定常數，不隨 now 改變；note / card mod 仍是匯出當下', async () => {
      expect(IO_NOTETYPE_MOD).toBe(1_700_000_000)
      for (const iso of ['2026-12-08T00:00:00Z', '2030-05-05T12:34:56Z']) {
        const now = new Date(iso)
        const nowSecs = Math.floor(now.getTime() / 1000)
        const { db } = await buildAndOpen({ now })
        const [col] = rows(db, 'SELECT mod, models FROM col')
        const nt = JSON.parse(col.models as string)[String(IO_NOTETYPE_ID)]
        expect(nt.mod).toBe(IO_NOTETYPE_MOD)
        // col.mod 照舊用匯出時間（毫秒），不必動
        expect(col.mod).toBe(now.getTime())
        expect(rows(db, 'SELECT mod FROM notes').every((n) => n.mod === nowSecs)).toBe(true)
        expect(rows(db, 'SELECT mod FROM cards').every((c) => c.mod === nowSecs)).toBe(true)
      }
    })
  })
})
