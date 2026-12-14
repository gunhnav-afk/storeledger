import { useEffect, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { DatePicker } from './DatePicker'
import { supabase } from '../lib/supabase'
import { useI18n } from '../lib/i18n'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { errorMessage, formatDate, formatVND, todayVN } from '../lib/format'
import { splitDateRange, yesterdayVN, type DailyCheckRow } from '../../supabase/functions/sapo-sync/lib'
import type { SapoSyncLog, SapoSyncStatus } from '../types/database'

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ''
const DEFAULT_FUNCTION_URL = SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/sapo-sync` : ''

type SapoFunctionResponse = {
  ok?: boolean
  error?: string
  dry_run?: boolean
  fetched?: number
  valid?: number
  skipped?: number
  inserted?: number
  updated?: number
  days?: DailyCheckRow[] | number
  message?: string
}

async function callSapoSync(body: Record<string, unknown>): Promise<SapoFunctionResponse> {
  const { data, error } = await supabase.functions.invoke<SapoFunctionResponse>('sapo-sync', { body })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null)
      if (payload?.error) throw new Error(payload.error)
    }
    throw error
  }
  if (data?.error) throw new Error(data.error)
  return data ?? {}
}

function formatUnixDateTime(sec: number | null): string {
  if (!sec) return '—'
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(sec * 1000))
}

// Khối đồng bộ tự động hoá đơn từ Sapo FnB (chỉ hiển thị cho admin tại cửa hàng Bún đậu).
export function SapoSyncPanel({ storeId, onDone }: { storeId: string; onDone: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const confirm = useConfirm()

  const [status, setStatus] = useState<SapoSyncStatus | null>(null)
  const [logs, setLogs] = useState<SapoSyncLog[]>([])
  const [version, setVersion] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [fromDate, setFromDate] = useState(() => yesterdayVN())
  const [toDate, setToDate] = useState(() => yesterdayVN())
  const [checkRows, setCheckRows] = useState<DailyCheckRow[] | null>(null)

  const [showMore, setShowMore] = useState(false)
  const [showConfig, setShowConfig] = useState(false)
  const [showLogs, setShowLogs] = useState(false)
  const [merchantId, setMerchantId] = useState('')
  const [sapoStoreId, setSapoStoreId] = useState('')
  const [manualToken, setManualToken] = useState('')
  const [extBundle, setExtBundle] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.rpc('admin_get_sapo_sync_status'),
      supabase
        .from('sapo_sync_logs')
        .select('*')
        .eq('store_id', storeId)
        .order('created_at', { ascending: false })
        .limit(8),
    ]).then(([stRes, logRes]) => {
      if (cancelled) return
      setNowMs(Date.now())
      if (stRes.error) {
        setError(errorMessage(stRes.error))
        return
      }
      const st = stRes.data
      setStatus(st)
      setMerchantId((prev) => prev || st.merchant_id || '102988')
      setSapoStoreId((prev) => prev || st.sapo_store_id || '109245')
      if (!logRes.error) setLogs(logRes.data ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [storeId, version])

  const loading = status === null && error === null
  const tokenExpired = status?.token_exp ? status.token_exp * 1000 <= nowMs : false
  const lastLog = logs[0] ?? null
  const reload = () => setVersion((v) => v + 1)

  const saveConfig = async () => {
    setError(null)
    setBusy(true)
    try {
      if (manualToken.trim()) {
        await callSapoSync({
          action: 'save_token',
          token: manualToken.trim(),
          merchant_id: merchantId.trim(),
          sapo_store_id: sapoStoreId.trim(),
        })
      }
      const { error: cfgErr } = await supabase.rpc('admin_save_sapo_config', {
        p_function_url: DEFAULT_FUNCTION_URL,
        p_merchant_id: merchantId.trim(),
        p_sapo_store_id: sapoStoreId.trim(),
        p_token: manualToken.trim() || null,
      })
      if (cfgErr) throw cfgErr
      setManualToken('')
      toast.success(t('Đã lưu cấu hình đồng bộ Sapo FnB'))
      reload()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const revealExtensionBundle = async (rotate: boolean) => {
    if (rotate) {
      const ok = await confirm({
        title: t('Đổi mã kết nối Extension'),
        message: t('Mã cũ trên các máy khác sẽ ngừng hoạt động ngay. Tiếp tục?'),
        confirmText: t('Đổi mã'),
        cancelText: t('Đóng'),
        danger: true,
      })
      if (!ok) return
    }
    setError(null)
    setBusy(true)
    try {
      await supabase.rpc('admin_save_sapo_config', {
        p_function_url: DEFAULT_FUNCTION_URL,
        p_merchant_id: merchantId.trim() || '102988',
        p_sapo_store_id: sapoStoreId.trim() || '109245',
        p_token: null,
      })
      const { data, error: e } = await supabase.rpc('admin_get_or_rotate_sapo_extension_key', { p_rotate: rotate })
      if (e) throw e
      const bundle = JSON.stringify({ url: data.function_url || DEFAULT_FUNCTION_URL, key: data.extension_key })
      setExtBundle(bundle)
      reload()
      toast.success(rotate ? t('Đã tạo mã Extension mới') : t('Đã lấy mã kết nối Extension'))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const copyBundle = async () => {
    if (!extBundle) return
    await navigator.clipboard.writeText(extBundle)
    toast.success(t('Đã sao chép mã kết nối Extension'))
  }

  const runRange = async (start: string, end: string, dryRun: boolean) => {
    setError(null)
    let chunks: { from: string; to: string }[]
    try {
      chunks = splitDateRange(start, end, 7)
    } catch (e) {
      setError(errorMessage(e))
      return
    }

    if (!dryRun) {
      const ok = await confirm({
        title: t('Đồng bộ hoá đơn từ Sapo FnB'),
        message: t('Đồng bộ hoá đơn bán từ {from} đến {to} đúng theo Sapo (không đụng chi phí và khoản thu khác)?', {
          from: formatDate(start),
          to: formatDate(end),
        }),
        confirmText: t('Đồng bộ ngay'),
        cancelText: t('Đóng'),
      })
      if (!ok) return
    }

    setBusy(true)
    setCheckRows(null)
    try {
      const mergedCheck: DailyCheckRow[] = []
      let totalInserted = 0
      let totalUpdated = 0
      let totalFetched = 0

      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i]
        setProgress(
          t('Đang xử lý đoạn {step}/{total}: {from} – {to}', {
            step: i + 1,
            total: chunks.length,
            from: formatDate(ch.from),
            to: formatDate(ch.to),
          }),
        )
        const res = await callSapoSync({
          action: 'sync',
          from_date: ch.from,
          to_date: ch.to,
          dry_run: dryRun,
          trigger_source: 'manual',
        })
        totalFetched += res.fetched ?? 0
        if (dryRun && Array.isArray(res.days)) {
          mergedCheck.push(...res.days)
        } else {
          totalInserted += res.inserted ?? 0
          totalUpdated += res.updated ?? 0
        }
      }

      if (dryRun) {
        setCheckRows(mergedCheck)
        const missingCount = mergedCheck.reduce((s, r) => s + r.missingCodes.length, 0)
        const changedCount = mergedCheck.reduce((s, r) => s + r.changedCodes.length, 0)
        toast.success(
          t('Đã kiểm tra {fetched} hoá đơn: {missing} thiếu, {changed} khác số liệu', {
            fetched: totalFetched,
            missing: missingCount,
            changed: changedCount,
          }),
        )
      } else {
        toast.success(
          t('Đã đồng bộ {fetched} hoá đơn: {added} mới, {updated} cập nhật', {
            fetched: totalFetched,
            added: totalInserted,
            updated: totalUpdated,
          }),
        )
        onDone()
        reload()
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setProgress(null)
      setBusy(false)
    }
  }

  return (
    <div className="card form import-box">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <strong>{t('Đồng bộ tự động Sapo FnB (03:00 sáng)')}</strong>
          <div className="muted" style={{ fontSize: '0.85em', marginTop: 2 }}>
            {loading
              ? t('Đang kiểm tra trạng thái…')
              : !status?.has_token
                ? t('Chưa có token Sapo FnB — hãy mở Cấu hình hoặc dùng Extension 1 chạm')
                : tokenExpired
                  ? t('Token Sapo FnB đã hết hạn — hãy mở Sapo và bấm Extension để cập nhật')
                  : t('Token còn hạn đến {time} · Lịch 03:00: {cron}', {
                      time: formatUnixDateTime(status.token_exp),
                      cron: status.cron_active ? t('Đang bật') : t('Chưa bật'),
                    })}
          </div>
        </div>
        <div className="row">
          <button type="button" className="primary" disabled={busy || !status?.has_token || tokenExpired} onClick={() => runRange(yesterdayVN(), yesterdayVN(), false)}>
            {t('Đồng bộ hôm qua ngay')}
          </button>
          <button type="button" disabled={busy} onClick={() => setShowMore((v) => !v)}>
            {showMore ? t('Thu gọn') : t('Tuỳ chọn khác')}
          </button>
        </div>
      </div>

      {lastLog && lastLog.status !== 'success' && (
        <p className="error" style={{ marginTop: 6 }}>
          {lastLog.message ?? t('Lần đồng bộ gần nhất bị lỗi')}
        </p>
      )}
      {progress && <p className="muted">{progress}</p>}
      {error && <p className="error">{t(error)}</p>}

      {showMore && (
        <>
          <div className="row" style={{ marginTop: 10, alignItems: 'flex-end' }}>
            <div className="field">
              {t('Từ ngày')}
              <DatePicker value={fromDate} onChange={setFromDate} max={todayVN()} label={t('Từ ngày')} />
            </div>
            <div className="field">
              {t('Đến ngày')}
              <DatePicker value={toDate} onChange={setToDate} max={todayVN()} label={t('Đến ngày')} />
            </div>
            <button type="button" disabled={busy || !status?.has_token || tokenExpired} onClick={() => runRange(fromDate, toDate, true)}>
              {t('Kiểm tra thiếu (chưa ghi)')}
            </button>
            <button type="button" className="primary" disabled={busy || !status?.has_token || tokenExpired} onClick={() => runRange(fromDate, toDate, false)}>
              {t('Đồng bộ theo Sapo')}
            </button>
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" disabled={busy} onClick={() => setShowConfig((v) => !v)}>
              {showConfig ? t('Ẩn cấu hình') : t('Cấu hình & Extension')}
            </button>
            {logs.length > 0 && (
              <button type="button" disabled={busy} onClick={() => setShowLogs((v) => !v)}>
                {showLogs ? t('Ẩn lịch sử') : t('Lịch sử ({count})', { count: logs.length })}
              </button>
            )}
          </div>

          {showConfig && (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border, #e5e7eb)' }}>
              <div className="row">
                <label>
                  {t('Merchant ID (x-merchant-id)')}
                  <input value={merchantId} onChange={(e) => setMerchantId(e.target.value)} disabled={busy} placeholder="102988" />
                </label>
                <label>
                  {t('Store ID Sapo (x-store-id)')}
                  <input value={sapoStoreId} onChange={(e) => setSapoStoreId(e.target.value)} disabled={busy} placeholder="109245" />
                </label>
                <label style={{ flex: 2 }}>
                  {t('Token Sapo mới (tuỳ chọn, nếu dán tay)')}
                  <input
                    type="password"
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    disabled={busy}
                    placeholder={status?.token_tail ? `...${status.token_tail}` : 'eyJ...'}
                  />
                </label>
                <button type="button" disabled={busy} onClick={saveConfig}>
                  {t('Lưu cấu hình')}
                </button>
              </div>

              <div className="row" style={{ marginTop: 8, alignItems: 'center' }}>
                <button type="button" disabled={busy} onClick={() => revealExtensionBundle(false)}>
                  {t('Lấy mã kết nối Extension (dùng cho máy khác)')}
                </button>
                <button type="button" disabled={busy} onClick={() => revealExtensionBundle(true)}>
                  {t('Đổi mã Extension mới')}
                </button>
                {extBundle && (
                  <button type="button" className="primary" onClick={copyBundle}>
                    {t('Sao chép mã Extension')}
                  </button>
                )}
              </div>
              {extBundle && (
                <p className="muted" style={{ wordBreak: 'break-all', fontSize: '0.82em', marginTop: 6 }}>
                  <code>{extBundle}</code>
                </p>
              )}
            </div>
          )}

          {checkRows && (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>{t('Ngày')}</th>
                    <th className="num">{t('Sapo (đơn / tiền)')}</th>
                    <th className="num">{t('Sổ Xanh (đơn / tiền)')}</th>
                    <th className="num">{t('Thiếu / Khác')}</th>
                  </tr>
                </thead>
                <tbody>
                  {checkRows.map((r) => (
                    <tr key={r.date}>
                      <td>{formatDate(r.date)}</td>
                      <td className="num">
                        {r.sapoPaidCount} · {formatVND(r.sapoTotal)}
                      </td>
                      <td className="num">
                        {r.soxanhPaidCount} · {formatVND(r.soxanhTotal)}
                      </td>
                      <td className="num">
                        {r.missingCodes.length === 0 && r.changedCodes.length === 0
                          ? t('Đủ')
                          : `${r.missingCodes.length} ${t('thiếu')} / ${r.changedCodes.length} ${t('khác')}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {showLogs && logs.length > 0 && (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>{t('Thời gian chạy')}</th>
                    <th>{t('Khoảng ngày')}</th>
                    <th>{t('Nguồn')}</th>
                    <th>{t('Trạng thái')}</th>
                    <th>{t('Chi tiết')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td>{new Date(l.created_at).toLocaleString('vi-VN')}</td>
                      <td>{l.from_date === l.to_date ? formatDate(l.from_date) : `${formatDate(l.from_date)} – ${formatDate(l.to_date)}`}</td>
                      <td>{l.trigger_source}</td>
                      <td>{l.status === 'success' ? t('Thành công') : l.status === 'token_expired' ? t('Hết hạn token') : t('Lỗi')}</td>
                      <td>{l.message ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
