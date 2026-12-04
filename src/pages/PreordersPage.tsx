import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchAll } from '../lib/fetchAll'
import { useI18n } from '../lib/i18n'
import { useStore } from '../lib/store'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { errorMessage, formatDate, formatVND } from '../lib/format'
import {
  PREORDER_STATUSES,
  STATUS_LABEL,
  canSwitchToTransfer,
  isClosed,
  itemsToPrepare,
  nextStatus,
  storePaymentInfo,
  summarizePreorders,
  type StorePaymentInfo,
} from '../lib/preorders'
import { Icon } from '../components/Icon'
import { PreorderInvoiceModal } from '../components/PreorderInvoiceModal'
import type { Preorder, PreorderStatus, Store } from '../types/database'

const HISTORY_PAGE_SIZE = 50
// Khớp luồng nextStatus: đơn chuyển khoản chờ giao, đơn tiền mặt đã giao chờ thu tiền.
const OPEN_ORDERS = 'status.in.(new,confirmed),and(status.eq.paid,payment.eq.transfer),and(status.eq.delivered,payment.eq.cash)'
const HISTORY_STATUSES = ['paid', 'delivered', 'cancelled'] as const
type OrderFilter = PreorderStatus | 'open' | 'all'
type HistoryPage = { filter: OrderFilter; page: number; rows: Preorder[]; hasMore: boolean; error: string | null }

const time = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// Đơn đặt trước từ trang khách (chỉ admin). Bảng riêng, không cộng vào bán hàng / kho / báo cáo của app.
// Tự cập nhật khi có đơn mới hoặc đơn đổi trạng thái (Supabase Realtime).
export function PreordersPage() {
  const { current } = useStore()
  return current ? <Preorders key={current.id} store={current} /> : null
}

function Preorders({ store }: { store: Store }) {
  const storeId = store.id
  const { t } = useI18n()
  const toast = useToast()
  const confirm = useConfirm()
  const [openRows, setOpenRows] = useState<Preorder[] | null>(null)
  const [historyCounts, setHistoryCounts] = useState<number[] | null>(null)
  const [history, setHistory] = useState<HistoryPage | null>(null)
  const [page, setPage] = useState(0)
  const [payInfo, setPayInfo] = useState<StorePaymentInfo>(() => storePaymentInfo(store))
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<OrderFilter>('open')
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [invoiceOrder, setInvoiceOrder] = useState<Preorder | null>(null)
  const [permission, setPermission] = useState(() => ('Notification' in window ? Notification.permission : 'denied'))

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchAll((a, b) => supabase.from('preorders').select('*').eq('store_id', storeId).or(OPEN_ORDERS)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(a, b)),
      supabase
        .from('stores')
        .select('name, public_phone, public_contact_domain, public_bank_code, public_bank_account, public_bank_holder, public_qr_payload, public_qr_label')
        .eq('id', storeId)
        .single(),
    ]).then(([orders, storeRes]) => {
      if (cancelled) return
      setError(null)
      setOpenRows(orders)
      if (!storeRes.error && storeRes.data) setPayInfo(storePaymentInfo(storeRes.data as Store))
    }).catch((e) => {
      if (!cancelled) setError(errorMessage(e))
    })
    return () => {
      cancelled = true
    }
  }, [storeId, version])

  useEffect(() => {
    let cancelled = false
    Promise.all(HISTORY_STATUSES.map((status) =>
      supabase.from('preorders').select('id', { count: 'exact', head: true }).eq('store_id', storeId).eq('status', status),
    )).then((results) => {
      if (!cancelled) setHistoryCounts(results.some((r) => r.error) ? null : results.map((r) => r.count ?? 0))
    })
    return () => {
      cancelled = true
    }
  }, [storeId, version])

  useEffect(() => {
    if (filter === 'open') return
    let cancelled = false
    const start = page * HISTORY_PAGE_SIZE
    const query = supabase.from('preorders').select('*').eq('store_id', storeId)
    if (filter !== 'all') query.eq('status', filter)
    query.order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(start, start + HISTORY_PAGE_SIZE).then(({ data, error: e }) => {
        if (cancelled) return
        setHistory({
          filter, page,
          rows: data?.slice(0, HISTORY_PAGE_SIZE) ?? [],
          hasMore: (data?.length ?? 0) > HISTORY_PAGE_SIZE,
          error: e ? errorMessage(e) : null,
        })
      })
    return () => {
      cancelled = true
    }
  }, [storeId, version, filter, page])

  // Tải lại khi có đơn mới / đổi trạng thái
  useEffect(() => {
    const channel = supabase
      .channel(`preorders-page-${storeId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'preorders', filter: `store_id=eq.${storeId}` }, () => setVersion((v) => v + 1))
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [storeId])

  const setStatus = async (order: Preorder, status: PreorderStatus) => {
    setBusy(order.id)
    const { error: e } = await supabase.from('preorders').update({ status }).eq('id', order.id)
    setBusy(null)
    if (e) return toast.error(errorMessage(e))
    toast.success(t('Đơn {code}: {status}', { code: order.code, status: t(STATUS_LABEL[status]) }))
    setVersion((v) => v + 1)
  }

  const switchToTransfer = async (order: Preorder, openInvoice = false) => {
    setBusy(order.id)
    const { error: e } = await supabase.from('preorders').update({ payment: 'transfer' }).eq('id', order.id)
    setBusy(null)
    if (e) return toast.error(errorMessage(e))
    const updated = { ...order, payment: 'transfer' as const }
    setOpenRows((prev) => prev?.map((r) => r.id === order.id ? updated : r) ?? prev)
    setHistory((prev) => prev && { ...prev, rows: prev.rows.map((r) => r.id === order.id ? updated : r) })
    toast.success(t('Đã đổi đơn {code} sang chuyển khoản', { code: order.code }))
    setInvoiceOrder((prev) => openInvoice || prev?.id === order.id ? updated : prev)
    setVersion((v) => v + 1)
  }

  const cancelOrder = async (order: Preorder) => {
    const ok = await confirm({
      title: t('Huỷ đơn {code}?', { code: order.code }),
      message: t('Bạn có chắc muốn huỷ đơn {code}? Khách và quán sẽ thấy trạng thái đơn đã huỷ.', { code: order.code }),
      confirmText: t('Huỷ đơn'),
      cancelText: t('Đóng'),
      danger: true,
    })
    if (ok) setStatus(order, 'cancelled')
  }

  const askPermission = async () => {
    if (!('Notification' in window)) return
    setPermission(await Notification.requestPermission())
  }

  const reload = () => setVersion((v) => v + 1)
  if (error) return <p className="error">{t(error)} <button type="button" onClick={reload}>{t('Tải lại')}</button></p>
  if (!openRows) return <p className="muted">{t('Đang tải…')}</p>

  const { counts, openTotal } = summarizePreorders(openRows)
  const historyPage = history?.filter === filter && history.page === page ? history : null
  const shown = filter === 'open' ? openRows : historyPage?.rows
  const prepare = itemsToPrepare(openRows)
  const filterCount = (status: PreorderStatus) => {
    const index = HISTORY_STATUSES.findIndex((value) => value === status)
    return index < 0 ? counts[status] : historyCounts?.[index]
  }

  return (
    <section className="report-stack">
      <h2>{t('Đơn đặt trước')}</h2>
      <p className="muted">{t('Đơn khách đặt trên trang khách. Lưu riêng, không tính vào bán hàng, tồn kho hay báo cáo. Đơn mới tự hiện và có thông báo.')}</p>
      {permission === 'default' && (
        <div className="row">
          <button type="button" onClick={askPermission}>
            {t('Bật thông báo trên trình duyệt')}
          </button>
        </div>
      )}

      <div className="stats">
        <div className="stat">
          <div className="stat-label">{t('Đơn mới')}</div>
          <div className="stat-value">{counts.new}</div>
        </div>
        <div className="stat">
          <div className="stat-label">{t('Chờ thanh toán / giao')}</div>
          <div className="stat-value">{counts.confirmed + counts.paid + counts.delivered}</div>
        </div>
        <div className="stat">
          <div className="stat-label">{t('Tiền các đơn đang mở')}</div>
          <div className="stat-value">{formatVND(openTotal)}</div>
        </div>
      </div>

      {prepare.length > 0 && (
        <section className="report-block">
          <h3>{t('Cần chuẩn bị (đơn chưa giao)')}</h3>
          <ul className="prepare-list">
            {prepare.map((p) => (
              <li key={p.title}>
                <strong>{p.qty}</strong> × {p.title}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="preset-chips" role="group" aria-label={t('Lọc đơn')}>
        {(['open', ...PREORDER_STATUSES, 'all'] as const).map((f) => {
          const count = f === 'open' || f === 'all' ? undefined : filterCount(f)
          const label = f === 'open' ? t('Đang mở') : f === 'all' ? t('Tất cả') : t(STATUS_LABEL[f])
          return (
            <button key={f} type="button" className={filter === f ? 'active' : undefined}
              onClick={() => { setFilter(f); setPage(0) }}>
              {count === undefined ? label : `${label} (${count})`}
            </button>
          )
        })}
      </div>

      {historyPage?.error ? (
        <p className="error">{t(historyPage.error)} <button type="button" onClick={reload}>{t('Tải lại')}</button></p>
      ) : !shown ? (
        <p className="muted">{t('Đang tải…')}</p>
      ) : shown.length === 0 ? (
        <p className="muted">{t('Chưa có đơn nào.')}</p>
      ) : (
        <div className="preorder-list">
          {shown.map((o) => {
            const next = nextStatus(o)
            const canSwitch = canSwitchToTransfer(o)
            return (
              <article key={o.id} className={`card preorder preorder-${o.status}`}>
                <div className="preorder-head">
                  <div>
                    <strong>{o.code}</strong> <span className={`badge preorder-badge-${o.status}`}>{t(STATUS_LABEL[o.status])}</span>
                    <div className="muted">
                      {formatDate(o.created_at.slice(0, 10))} {time(o.created_at)} · {o.customer_domain} · {t('Tầng {floor}', { floor: o.floor })}
                    </div>
                  </div>
                  <strong className="preorder-total">{formatVND(Number(o.total))}</strong>
                </div>
                <ul className="preorder-lines">
                  {o.lines.map((l, i) => (
                    <li key={i}>
                      {l.qty} × {l.title}
                      {l.kind === 'set' && <span className="muted"> ({l.detail})</span>}
                      {o.lines.length > 1 && ` · ${formatVND(Number(l.unit_price) * l.qty)}`}
                    </li>
                  ))}
                </ul>
                <div className="preorder-actions">
                  <div className="preorder-pay-row">
                    <span className="muted">{o.payment === 'transfer' ? t('Chuyển khoản') : t('Tiền mặt khi nhận')}</span>
                    {o.status !== 'cancelled' && (
                      <div className="preorder-tools">
                        {canSwitch && (
                          <button
                            type="button"
                            className="preorder-tool-btn"
                            disabled={busy === o.id}
                            onClick={() => switchToTransfer(o, true)}
                          >
                            {t('Đổi sang chuyển khoản')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="preorder-tool-btn"
                          onClick={() => setInvoiceOrder(o)}
                        >
                          <Icon name="qr" size={16} />
                          <span>{t('Hoá đơn & QR')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                  {next && (
                    <button type="button" className={`primary preorder-next preorder-next-${next}`} disabled={busy === o.id} onClick={() => setStatus(o, next)}>
                      {o.status === 'new' ? t('Nhận đơn') : t('Chuyển sang: {status}', { status: t(STATUS_LABEL[next]) })}
                    </button>
                  )}
                  {!isClosed(o) && (
                    <button type="button" className="preorder-cancel" disabled={busy === o.id} onClick={() => cancelOrder(o)}>
                      {t('Huỷ đơn')}
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {filter !== 'open' && (page > 0 || historyPage?.hasMore) && (
        <div className="row">
          <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t('Trang trước')}</button>
          <button type="button" disabled={!historyPage?.hasMore} onClick={() => setPage((p) => p + 1)}>{t('Trang sau')}</button>
        </div>
      )}

      {invoiceOrder && (
        <PreorderInvoiceModal
          key={invoiceOrder.id}
          order={invoiceOrder}
          store={payInfo}
          switching={busy === invoiceOrder.id}
          onSwitchToTransfer={(o) => switchToTransfer(o, false)}
          onClose={() => setInvoiceOrder(null)}
        />
      )}
    </section>
  )
}
