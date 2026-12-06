import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

// 給 Vercel Cron 用的輕量保活端點：對 history_records 做一次 limit 1 的讀取，
// 避免 Supabase 免費方案因超過 7 天沒流量而自動暫停。
// 不回傳資料列；RLS 會讓未登入查詢得到空結果，但請求仍會打到資料庫。
export const dynamic = 'force-dynamic'

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !key) {
    return NextResponse.json(
      { ok: false, error: 'missing supabase env' },
      { status: 500 },
    )
  }

  const supabase = createClient(url, key)
  const { error } = await supabase.from('history_records').select('id').limit(1)

  if (error) {
    console.error('[keepalive] Supabase 查詢失敗', error)
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, ts: new Date().toISOString() })
}
