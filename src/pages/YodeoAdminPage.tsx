import { useEffect, useState, type FormEvent } from 'react'
import {
  fetchYodeoAdminOverview,
  isCloudflareYodeo,
  saveYodeoSettingsApi,
  toggleYodeoProductSoldOutApi,
  updateYodeoOrderStatusApi,
} from '../lib/yodeoApi'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { formatDate, formatVND } from '../lib/format'
import { BANKS } from '../lib/banks'
import { payloadError } from '../lib/emvQr'
import {
  YODEO_LOGO,
  YODEO_STATUS_LABEL,
  clearCachedYodeoMenu,
  formatYodeoPhone,
  isYodeoOrderClosed,
  nextYodeoStatus,
} from '../lib/yodeoStorefront'
import type { YodeoOrderRow, YodeoOrderStatus, YodeoProductRow, YodeoSettingsRow } from '../types/yodeo'

const ORDER_FILTERS: (YodeoOrderStatus | 'open' | 'all')[] = [
  'open',
  'new',
  'confirmed',
  'paid',
  'shipping',
  'delivered',
  'cancelled',
  'all',
]
const TOKEN_KEY = 'yodeo_cf_admin_token'

const timeOf = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function YodeoAdminPage() {
  const toast = useToast()
  const confirm = useConfirm()
  const [adminToken, setAdminToken] = useState(() =>
    typeof window !== 'undefined' ? window.sessionStorage.getItem(TOKEN_KEY) ?? '' : '',
  )
  const [tokenInput, setTokenInput] = useState('')
  const [tab, setTab] = useState<'orders' | 'products' | 'settings'>('orders')
  const [orders, setOrders] = useState<YodeoOrderRow[] | null>(null)
  const [products, setProducts] = useState<YodeoProductRow[] | null>(null)
  const [settings, setSettings] = useState<YodeoSettingsRow | null>(null)
  const [filter, setFilter] = useState<YodeoOrderStatus | 'open' | 'all'>('open')
  const [version, setVersion] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [authRequired, setAuthRequired] = useState(() => isCloudflareYodeo && !adminToken)

  useEffect(() => {
    if (isCloudflareYodeo && !adminToken) return
    let cancelled = false
    fetchYodeoAdminOverview(adminToken || undefined).then(({ data, error }) => {
      if (cancelled) return
      if (error) {
        if (error.status === 401) {
          window.sessionStorage.removeItem(TOKEN_KEY)
          setAdminToken('')
          setAuthRequired(true)
          toast.error(error.message)
          return
        }
        setLoadError(error.message)
        return
      }
      setAuthRequired(false)
      setLoadError(null)
      setOrders(data?.orders ?? [])
      setProducts(data?.products ?? [])
      setSettings(data?.settings ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [version, adminToken, toast])

  // Tự động làm mới đơn mới (Realtime trên Supabase hoặc polling 15s trên Cloudflare D1)
  useEffect(() => {
    if (isCloudflareYodeo) {
      if (!adminToken) return
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') setVersion((v) => v + 1)
      }, 15_000)
      return () => window.clearInterval(timer)
    }

    let cleanup: (() => void) | undefined
    import('../lib/yodeoSupabase')
      .then(({ yodeoSupabase }) => {
        const channel = yodeoSupabase
          .channel('yodeo-orders-admin')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'yodeo_orders' }, () =>
            setVersion((v) => v + 1),
          )
          .subscribe()
        cleanup = () => {
          void yodeoSupabase.removeChannel(channel)
        }
      })
      .catch(() => undefined)
    return () => cleanup?.()
  }, [adminToken])

  const submitToken = (e: FormEvent) => {
    e.preventDefault()
    const clean = tokenInput.trim()
    if (!clean) return
    window.sessionStorage.setItem(TOKEN_KEY, clean)
    setAdminToken(clean)
    setAuthRequired(false)
    setVersion((v) => v + 1)
  }

  const updateOrderStatus = async (order: YodeoOrderRow, status: YodeoOrderStatus) => {
    setBusyId(order.id)
    const { error } = await updateYodeoOrderStatusApi(order.id, status, adminToken || undefined)
    setBusyId(null)
    if (error) return toast.error(error.message)
    toast.success(`Đơn ${order.code}: ${YODEO_STATUS_LABEL[status]}`)
    setVersion((v) => v + 1)
  }

  const cancelOrder = async (order: YodeoOrderRow) => {
    const ok = await confirm({
      title: `Huỷ đơn ${order.code}?`,
      message: `Xác nhận huỷ đơn của khách ${order.customer_name} (${formatYodeoPhone(order.customer_phone)})?`,
      confirmText: 'Huỷ đơn',
      cancelText: 'Đóng',
      danger: true,
    })
    if (ok) void updateOrderStatus(order, 'cancelled')
  }

  const toggleSoldOut = async (prod: YodeoProductRow) => {
    setBusyId(prod.id)
    const next = !prod.is_sold_out
    const { error } = await toggleYodeoProductSoldOutApi(prod.id, next, adminToken || undefined)
    setBusyId(null)
    if (error) return toast.error(error.message)
    clearCachedYodeoMenu()
    toast.success(next ? `${prod.name}: đã báo tạm hết` : `${prod.name}: đã mở bán lại`)
    setVersion((v) => v + 1)
  }

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault()
    if (!settings) return
    const qrPayload = settings.qr_payload?.replace(/\s/g, '') || null
    if (qrPayload) {
      const qrErr = payloadError(qrPayload)
      if (qrErr) return toast.error(qrErr)
    }
    setSaving(true)
    const { error } = await saveYodeoSettingsApi(
      {
        name: settings.name.trim() || 'YoDẻo',
        phone: settings.phone?.trim() || null,
        instagram: settings.instagram?.trim() || null,
        threads: settings.threads?.trim() || null,
        tagline: settings.tagline?.trim() || null,
        delivery_area: settings.delivery_area?.trim() || null,
        delivery_note: settings.delivery_note?.trim() || null,
        freeship_km: Math.max(0, Number(settings.freeship_km) || 0),
        shipping_fee_per_km: Math.max(0, Number(settings.shipping_fee_per_km) || 0),
        bank_code: settings.bank_code?.trim() || null,
        bank_account: settings.bank_account?.replace(/\s/g, '') || null,
        bank_holder: settings.bank_holder?.trim().toUpperCase() || null,
        qr_payload: qrPayload,
        qr_label: settings.qr_label?.trim() || null,
        is_open: settings.is_open,
      },
      adminToken || undefined,
    )
    setSaving(false)
    if (error) return toast.error(error.message)
    clearCachedYodeoMenu()
    toast.success('Đã lưu cài đặt trang bán hàng YoDẻo')
    setVersion((v) => v + 1)
  }

  if (isCloudflareYodeo && authRequired) {
    return (
      <main className="content" style={{ maxWidth: 460, margin: '48px auto' }}>
        <form className="card form" onSubmit={submitToken}>
          <div className="row" style={{ alignItems: 'center', gap: 12 }}>
            <img src={YODEO_LOGO} alt="YoDẻo" width={42} height={42} style={{ borderRadius: '50%' }} />
            <div>
              <h2 style={{ margin: 0 }}>Quản trị YoDẻo (Cloudflare D1)</h2>
              <p className="muted" style={{ margin: 0 }}>Nhập mã quản trị YODEO_ADMIN_TOKEN để mở đơn hàng.</p>
            </div>
          </div>
          <label>
            Mã quản trị
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Nhập YODEO_ADMIN_TOKEN"
              autoFocus
            />
          </label>
          <div className="row">
            <button type="submit" className="primary">Đăng nhập quản trị</button>
            <a className="button" href="/">Về trang khách</a>
          </div>
        </form>
      </main>
    )
  }

  if (loadError) {
    return (
      <section className="report-stack" style={isCloudflareYodeo ? { maxWidth: 960, margin: '24px auto', padding: '0 16px' } : undefined}>
        <h2>Quản lý YoDẻo ({isCloudflareYodeo ? 'Cloudflare D1' : 'CSDL bán lẻ riêng'})</h2>
        <div className="card">
          <p className="error">Chưa kết nối được dữ liệu YoDẻo: {loadError}</p>
          <p className="muted">
            {isCloudflareYodeo
              ? 'Hãy chạy lệnh tạo bảng D1 (yarn cf:d1:remote) và đặt secret YODEO_ADMIN_TOKEN trên Cloudflare Worker.'
              : 'Hãy chạy file migration supabase/migrations/20261206230000_yodeo_retail_storefront.sql rồi bấm Tải lại.'}
          </p>
          <div className="row">
            <button type="button" className="primary" onClick={() => setVersion((v) => v + 1)}>
              Tải lại
            </button>
            <a className="button" href={isCloudflareYodeo ? '/' : '/yodeo'} target="_blank" rel="noopener noreferrer">
              Mở trang khách YoDẻo
            </a>
          </div>
        </div>
      </section>
    )
  }

  const visibleOrders = (orders ?? []).filter((o) => {
    if (filter === 'all') return true
    if (filter === 'open') return !isYodeoOrderClosed(o.status, o.payment)
    return o.status === filter
  })

  const openCount = (orders ?? []).filter((o) => !isYodeoOrderClosed(o.status, o.payment)).length
  const openTotal = (orders ?? [])
    .filter((o) => !isYodeoOrderClosed(o.status, o.payment))
    .reduce((sum, o) => sum + Number(o.total), 0)

  return (
    <section
      className="report-stack"
      style={isCloudflareYodeo ? { maxWidth: 980, margin: '24px auto', padding: '0 16px 40px' } : undefined}
    >
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="row" style={{ alignItems: 'center', gap: 12 }}>
          <img src={YODEO_LOGO} alt="YoDẻo" width={40} height={40} style={{ borderRadius: '50%' }} />
          <div>
            <h2 style={{ margin: 0 }}>Quản lý bán lẻ YoDẻo</h2>
            <p className="muted" style={{ margin: 0 }}>
              {isCloudflareYodeo
                ? 'Chạy trực tiếp trên Cloudflare Workers + D1 + R2 (CSDL tách riêng).'
                : 'CSDL tách riêng hoàn toàn khỏi Hogi (bảng yodeo_orders, yodeo_products, yodeo_settings).'}
            </p>
          </div>
        </div>
        <div className="row">
          <a className="button" href={isCloudflareYodeo ? '/' : '/yodeo'} target="_blank" rel="noopener noreferrer">
            Mở trang khách YoDẻo
          </a>
          {isCloudflareYodeo && (
            <button
              type="button"
              onClick={() => {
                window.sessionStorage.removeItem(TOKEN_KEY)
                setAdminToken('')
                setAuthRequired(true)
              }}
            >
              Đăng xuất
            </button>
          )}
        </div>
      </div>

      <div className="preset-chips" role="tablist">
        <button type="button" className={tab === 'orders' ? 'active' : undefined} onClick={() => setTab('orders')}>
          Đơn hàng ({openCount} đang mở)
        </button>
        <button type="button" className={tab === 'products' ? 'active' : undefined} onClick={() => setTab('products')}>
          Thực đơn &amp; Hết hàng ({products?.length ?? 0})
        </button>
        <button type="button" className={tab === 'settings' ? 'active' : undefined} onClick={() => setTab('settings')}>
          Cài đặt, Ship &amp; QR
        </button>
      </div>

      {tab === 'orders' && (
        <>
          <div className="stats">
            <div className="stat">
              <div className="stat-label">Đơn đang mở</div>
              <div className="stat-value">{openCount}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Tổng tiền đơn mở</div>
              <div className="stat-value">{formatVND(openTotal)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Tổng đơn đã lưu</div>
              <div className="stat-value">{orders?.length ?? 0}</div>
            </div>
          </div>

          <div className="preset-chips" role="group" aria-label="Lọc trạng thái đơn YoDẻo">
            {ORDER_FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                className={filter === f ? 'active' : undefined}
                onClick={() => setFilter(f)}
              >
                {f === 'open' ? 'Đang mở' : f === 'all' ? 'Tất cả' : YODEO_STATUS_LABEL[f]}
              </button>
            ))}
          </div>

          {!orders ? (
            <p className="muted">Đang tải đơn hàng…</p>
          ) : visibleOrders.length === 0 ? (
            <p className="muted">Chưa có đơn hàng nào trong mục này.</p>
          ) : (
            <div className="preorder-list">
              {visibleOrders.map((o) => {
                const next = nextYodeoStatus(o.status, o.payment)
                return (
                  <article key={o.id} className={`card preorder preorder-${o.status}`}>
                    <div className="preorder-head">
                      <div>
                        <strong>{o.code}</strong>{' '}
                        <span className={`badge preorder-badge-${o.status}`}>{YODEO_STATUS_LABEL[o.status]}</span>
                        <div className="muted">
                          {formatDate(o.created_at.slice(0, 10))} {timeOf(o.created_at)} — {o.customer_name} (
                          {formatYodeoPhone(o.customer_phone)})
                        </div>
                        <div className="muted">
                          Giao: {o.delivery_address}
                          {o.shipping_hub ? ` | Xuất từ: ${o.shipping_hub}` : ''}
                          {o.shipping_distance_km !== null ? ` (${o.shipping_distance_km} km)` : ''}
                          {o.note ? ` | Ghi chú: ${o.note}` : ''}
                        </div>
                      </div>
                      <strong className="preorder-total">{formatVND(Number(o.total))}</strong>
                    </div>

                    <ul className="preorder-lines">
                      {o.lines.map((l, idx) => (
                        <li key={idx}>
                          {l.qty} × {l.title}
                          {l.kind === 'set' && <span className="muted"> ({l.detail})</span>}
                        </li>
                      ))}
                      <li className="muted">
                        Tiền hàng: {formatVND(Number(o.subtotal))} | Phí ship:{' '}
                        {Number(o.shipping_fee) === 0 ? 'Miễn phí' : formatVND(Number(o.shipping_fee))}
                      </li>
                    </ul>

                    <div className="preorder-actions">
                      <span className="muted">
                        {o.payment === 'transfer' ? 'Chuyển khoản QR' : 'Thanh toán khi nhận (COD)'}
                      </span>
                      {next && (
                        <button
                          type="button"
                          className="primary"
                          disabled={busyId === o.id}
                          onClick={() => updateOrderStatus(o, next)}
                        >
                          Chuyển sang: {YODEO_STATUS_LABEL[next]}
                        </button>
                      )}
                      {!isYodeoOrderClosed(o.status, o.payment) && (
                        <button
                          type="button"
                          className="preorder-cancel"
                          disabled={busyId === o.id}
                          onClick={() => cancelOrder(o)}
                        >
                          Huỷ đơn
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </>
      )}

      {tab === 'products' && (
        <div className="card">
          <h3 className="card-title">Thực đơn YoDẻo (bật/tắt tạm hết hàng)</h3>
          {!products ? (
            <p className="muted">Đang tải thực đơn…</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Tên món</th>
                    <th>Mô tả</th>
                    <th>Giá lẻ</th>
                    <th>Trạng thái</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{p.description}</td>
                      <td>{formatVND(Number(p.price))}</td>
                      <td>
                        <span className={`badge ${p.is_sold_out ? 'badge-out' : 'badge-ok'}`}>
                          {p.is_sold_out ? 'Tạm hết' : 'Đang bán'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" disabled={busyId === p.id} onClick={() => toggleSoldOut(p)}>
                          {p.is_sold_out ? 'Mở bán lại' : 'Báo hết hàng'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'settings' && settings && (
        <form className="card form" onSubmit={saveSettings}>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.is_open}
              onChange={(e) => setSettings({ ...settings, is_open: e.target.checked })}
            />
            Đang mở nhận đơn trực tuyến YoDẻo
          </label>
          <div className="row">
            <label style={{ flex: 1 }}>
              Tên thương hiệu
              <input
                type="text"
                value={settings.name}
                onChange={(e) => setSettings({ ...settings, name: e.target.value })}
              />
            </label>
            <label style={{ flex: 1 }}>
              Hotline / Zalo
              <input
                type="tel"
                value={settings.phone ?? ''}
                onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
              />
            </label>
            <label style={{ flex: 1 }}>
              Instagram
              <input
                type="text"
                value={settings.instagram ?? ''}
                onChange={(e) => setSettings({ ...settings, instagram: e.target.value })}
              />
            </label>
            <label style={{ flex: 1 }}>
              Threads
              <input
                type="text"
                value={settings.threads ?? ''}
                onChange={(e) => setSettings({ ...settings, threads: e.target.value })}
              />
            </label>
          </div>
          <label>
            Câu giới thiệu
            <input
              type="text"
              value={settings.tagline ?? ''}
              onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
            />
          </label>

          <h3 className="card-title">Chính sách giao hàng &amp; tính phí ship</h3>
          <div className="row">
            <label style={{ flex: 1 }}>
              Bán kính Freeship (km)
              <input
                type="number"
                step="0.5"
                min={0}
                value={settings.freeship_km}
                onChange={(e) => setSettings({ ...settings, freeship_km: Number(e.target.value) })}
              />
            </label>
            <label style={{ flex: 1 }}>
              Phí ship mỗi km vượt mức (đ/km)
              <input
                type="number"
                step="1000"
                min={0}
                value={settings.shipping_fee_per_km}
                onChange={(e) => setSettings({ ...settings, shipping_fee_per_km: Number(e.target.value) })}
              />
            </label>
          </div>
          <label>
            Khu vực Freeship hiển thị
            <input
              type="text"
              value={settings.delivery_area ?? ''}
              onChange={(e) => setSettings({ ...settings, delivery_area: e.target.value })}
            />
          </label>
          <label>
            Ghi chú giao hàng
            <input
              type="text"
              value={settings.delivery_note ?? ''}
              onChange={(e) => setSettings({ ...settings, delivery_note: e.target.value })}
            />
          </label>

          <h3 className="card-title">Tài khoản ngân hàng / Mã QR thanh toán YoDẻo</h3>
          <div className="row">
            <label style={{ flex: 1 }}>
              Ngân hàng (VietQR)
              <select
                value={settings.bank_code ?? ''}
                onChange={(e) => setSettings({ ...settings, bank_code: e.target.value })}
              >
                <option value="">Chọn ngân hàng</option>
                {BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ flex: 1 }}>
              Số tài khoản
              <input
                type="text"
                value={settings.bank_account ?? ''}
                onChange={(e) => setSettings({ ...settings, bank_account: e.target.value })}
              />
            </label>
            <label style={{ flex: 1 }}>
              Tên chủ tài khoản
              <input
                type="text"
                value={settings.bank_holder ?? ''}
                onChange={(e) => setSettings({ ...settings, bank_holder: e.target.value })}
              />
            </label>
          </div>
          <label>
            Chuỗi QR động EMVCo (tuỳ chọn, ưu tiên hơn VietQR nếu có)
            <textarea
              rows={2}
              value={settings.qr_payload ?? ''}
              onChange={(e) => setSettings({ ...settings, qr_payload: e.target.value })}
              placeholder="000201010211..."
            />
          </label>
          <label>
            Nhãn ví / ngân hàng trên QR động
            <input
              type="text"
              value={settings.qr_label ?? ''}
              onChange={(e) => setSettings({ ...settings, qr_label: e.target.value })}
              placeholder="vd: MoMo hoặc Vietcombank"
            />
          </label>

          <div className="row">
            <button type="submit" className="primary" disabled={saving}>
              {saving ? 'Đang lưu…' : 'Lưu cài đặt YoDẻo'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
