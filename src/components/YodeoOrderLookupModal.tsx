import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { lookupYodeoOrderApi } from '../lib/yodeoApi'
import { SOFT_SPRING } from '../lib/shopMotion'
import {
  YODEO_STATUS_LABEL,
  YODEO_STATUS_STEPS,
  formatYodeoPhone,
  normalizeYodeoPhone,
  validYodeoPhone,
} from '../lib/yodeoStorefront'
import type { YodeoOrderLookup } from '../types/yodeo'

const vnd = (v: number) => `${new Intl.NumberFormat('vi-VN').format(v)}đ`

const formatDateTime = (iso: string) => {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

interface YodeoOrderLookupModalProps {
  open: boolean
  onClose: () => void
  initialCode?: string
  initialPhone?: string
}

export function YodeoOrderLookupModal({ open, onClose, initialCode = '', initialPhone = '' }: YodeoOrderLookupModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const [code, setCode] = useState(initialCode)
  const [phone, setPhone] = useState(initialPhone)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<YodeoOrderLookup | null>(null)
  const [searched, setSearched] = useState(false)

  useEffect(() => {
    if (!open) return
    dialogRef.current?.focus()
  }, [open])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setResult(null)
    setSearched(false)

    const cleanCode = code.trim().toUpperCase()
    if (!cleanCode) return setError('Vui lòng nhập mã đơn hàng (vd: YD26340XXXX)')
    if (!validYodeoPhone(phone)) return setError('Vui lòng nhập đúng số điện thoại đã đặt hàng')

    setLoading(true)
    const { data, error: rpcError } = await lookupYodeoOrderApi(cleanCode, normalizeYodeoPhone(phone))
    setLoading(false)
    if (rpcError) {
      return setError('Chưa kết nối được hệ thống tra cứu. Vui lòng gọi hotline YoDẻo để được hỗ trợ ngay.')
    }
    setSearched(true)
    setResult(data ?? null)
  }

  const currentIdx = result ? YODEO_STATUS_STEPS.indexOf(result.status) : -1

  return (
    <AnimatePresence>
      {open && (
        <m.div
          key="yd-lookup-modal"
          className="yd-modal-backdrop"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <m.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Tra cứu đơn hàng YoDẻo"
            className="yd-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
            }}
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={SOFT_SPRING}
          >
            <div className="yd-modal-head">
              <h3>Tra cứu đơn hàng</h3>
              <button type="button" className="yd-modal-close" aria-label="Đóng" onClick={onClose}>
                ×
              </button>
            </div>

            <p className="yd-section-sub">Nhập mã đơn hàng và số điện thoại đã đặt để kiểm tra tiến độ giao hàng.</p>

            <form onSubmit={onSubmit} className="yd-modal-actions">
              <div className="yd-field-grid">
                <label className="yd-field">
                  Mã đơn hàng
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="vd: YD26340A7K2"
                    autoCapitalize="characters"
                    spellCheck={false}
                  />
                </label>
                <label className="yd-field">
                  Số điện thoại đặt hàng
                  <input
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="vd: 0984 932 183"
                  />
                </label>
              </div>
              {error && <small className="yd-field-err">{error}</small>}
              <button type="submit" className="yd-btn-primary yd-full-btn" disabled={loading}>
                {loading ? 'Đang kiểm tra…' : 'Kiểm tra trạng thái đơn'}
              </button>
            </form>

            {searched && !result && (
              <div className="yd-notice is-warn" role="status">
                Không tìm thấy đơn hàng khớp với mã và số điện thoại này. Bạn kiểm tra lại hoặc gọi hotline YoDẻo nhé.
              </div>
            )}

            {result && (
              <>
                {result.status === 'cancelled' ? (
                  <div className="yd-status-cancelled" role="status">
                    Đơn {result.code} đã bị huỷ
                  </div>
                ) : (
                  <div className="yd-status-steps" role="status" aria-label={`Trạng thái: ${YODEO_STATUS_LABEL[result.status]}`}>
                    {YODEO_STATUS_STEPS.map((step, idx) => (
                      <div
                        key={step}
                        className={`yd-status-step${idx === currentIdx ? ' is-current' : idx < currentIdx ? ' is-done' : ''}`}
                      >
                        {YODEO_STATUS_LABEL[step]}
                      </div>
                    ))}
                  </div>
                )}

                <dl className="yd-meta-box">
                  <dt>Mã đơn</dt>
                  <dd>{result.code}</dd>
                  <dt>Thời gian đặt</dt>
                  <dd>{formatDateTime(result.created_at)}</dd>
                  <dt>Người nhận</dt>
                  <dd>{result.customer_name}</dd>
                  <dt>Số điện thoại</dt>
                  <dd>{formatYodeoPhone(result.customer_phone)}</dd>
                  <dt>Địa chỉ giao</dt>
                  <dd>{result.delivery_address}</dd>
                  {result.shipping_hub && (
                    <>
                      <dt>Điểm xuất đơn</dt>
                      <dd>
                        {result.shipping_hub}
                        {result.shipping_distance_km !== null ? ` (${result.shipping_distance_km} km)` : ''}
                      </dd>
                    </>
                  )}
                  {result.note && (
                    <>
                      <dt>Ghi chú</dt>
                      <dd>{result.note}</dd>
                    </>
                  )}
                  <dt>Thanh toán</dt>
                  <dd>{result.payment === 'transfer' ? 'Chuyển khoản QR' : 'Thanh toán khi nhận (COD)'}</dd>
                </dl>

                <ul className="yd-cart-list">
                  {result.lines.map((l, i) => (
                    <li key={i} className="yd-cart-item">
                      <div className="yd-cart-item-info">
                        <strong>
                          {l.qty} × {l.title}
                        </strong>
                        <small>{l.detail}</small>
                      </div>
                      <strong>{vnd(Number(l.unit_price) * l.qty)}</strong>
                    </li>
                  ))}
                </ul>

                <div className="yd-summary-box">
                  <div className="yd-summary-line">
                    <span>Tạm tính tiền hàng</span>
                    <strong>{vnd(Number(result.subtotal))}</strong>
                  </div>
                  <div className="yd-summary-line">
                    <span>
                      Phí giao hàng
                      {result.shipping_distance_km !== null ? ` (${result.shipping_distance_km} km)` : ''}
                    </span>
                    <strong className={Number(result.shipping_fee) === 0 ? 'yd-free-tag' : undefined}>
                      {Number(result.shipping_fee) === 0 ? 'Miễn phí' : vnd(Number(result.shipping_fee))}
                    </strong>
                  </div>
                  <div className="yd-cart-total-row">
                    <span>Tổng thanh toán</span>
                    <strong>{vnd(Number(result.total))}</strong>
                  </div>
                </div>
              </>
            )}
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  )
}
