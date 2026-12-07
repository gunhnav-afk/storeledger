import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { submitYodeoOrderApi } from '../lib/yodeoApi'
import { useToast } from '../lib/toast'
import { PopNumber } from './ShopMotion'
import { SOFT_SPRING, SPRING } from '../lib/shopMotion'
import { bankName } from '../lib/banks'
import { buildPaymentQr, describePayload } from '../lib/emvQr'
import { downloadYodeoInvoice } from '../lib/yodeoInvoiceImage'
import {
  cartTotal,
  lineTitle,
  requiresAdvanceTransfer,
  vietQrUrl,
  zaloLink,
  type CartLine,
  type MenuItem,
} from '../lib/storefront'
import {
  EMPTY_YODEO_CUSTOMER,
  YODEO_DEFAULT_FEE_PER_KM,
  YODEO_DEFAULT_FREESHIP_KM,
  formatYodeoPhone,
  instagramUrl,
  quoteShippingForAddress,
  quoteShippingFromCoords,
  reverseGeocodeYodeoCoords,
  threadsUrl,
  yodeoCustomerIssues,
  yodeoOrderPayload,
  yodeoTransferNote,
  type YodeoCustomer,
  type YodeoCustomerField,
  type YodeoShippingQuote,
} from '../lib/yodeoStorefront'
import type { YodeoMenuItem, YodeoPlacedOrder, YodeoPublicStore } from '../types/yodeo'

const vnd = (v: number) => `${new Intl.NumberFormat('vi-VN').format(v)}đ`

interface YodeoCartModalProps {
  open: boolean
  onClose: () => void
  cart: CartLine[]
  items: YodeoMenuItem[]
  store: YodeoPublicStore
  isPreviewMode: boolean
  onSetLineQty: (key: string, qty: number) => void
  onPlaced: (order: YodeoPlacedOrder, phone: string) => void
}

export function YodeoCartModal({
  open,
  onClose,
  cart,
  items,
  store,
  isPreviewMode,
  onSetLineQty,
  onPlaced,
}: YodeoCartModalProps) {
  const toast = useToast()
  const dialogRef = useRef<HTMLDivElement>(null)
  const addressInputRef = useRef<HTMLInputElement>(null)
  const geocodeAbortRef = useRef<AbortController | null>(null)
  const [customer, setCustomer] = useState<YodeoCustomer>(EMPTY_YODEO_CUSTOMER)
  const [tried, setTried] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [placed, setPlaced] = useState<YodeoPlacedOrder | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [qrImage, setQrImage] = useState<{ text: string; url: string } | null>(null)

  // Trạng thái tính khoảng cách & phí ship từ PHM Tower (Q.7) / Tân Thới Nhất 01 (Q.12)
  const [shippingQuote, setShippingQuote] = useState<YodeoShippingQuote | null>(null)
  const [shippingLoading, setShippingLoading] = useState(false)
  const [shippingHint, setShippingHint] = useState<string | null>(null)

  const close = () => {
    if (placed) setPlaced(null)
    onClose()
  }

  useEffect(() => {
    if (!open) return
    dialogRef.current?.focus()
    return () => {
      geocodeAbortRef.current?.abort()
    }
  }, [open, placed])

  const freeshipKm = store.freeship_km ?? YODEO_DEFAULT_FREESHIP_KM
  const feePerKm = store.shipping_fee_per_km ?? YODEO_DEFAULT_FEE_PER_KM

  const subtotal = useMemo(() => cartTotal(cart), [cart])
  const shippingFee = shippingQuote?.fee ?? 0
  const grandTotal = subtotal + shippingFee

  const { bank, pay } = store
  const canTransfer = Boolean(pay || bank)
  const requiresTransfer = requiresAdvanceTransfer(grandTotal)
  const paymentMethod: 'transfer' | 'cash' = requiresTransfer ? 'transfer' : customer.payment
  const effectiveCustomer = useMemo(
    () => ({ ...customer, payment: paymentMethod }),
    [customer, paymentMethod],
  )
  const payByTransfer = paymentMethod === 'transfer'

  const issues = useMemo(
    () => yodeoCustomerIssues(effectiveCustomer, grandTotal),
    [effectiveCustomer, grandTotal],
  )
  const ready = cart.length > 0 && Object.keys(issues).length === 0

  const memo = useMemo(
    () => (placed ? yodeoTransferNote(placed.code, customer.phone) : ''),
    [placed, customer.phone],
  )

  const qrText = useMemo(() => {
    if (!placed || !pay || !payByTransfer) return null
    try {
      return buildPaymentQr(pay.payload, placed.total, memo, placed.code)
    } catch {
      return null
    }
  }, [placed, pay, payByTransfer, memo])

  useEffect(() => {
    if (!qrText) return
    let cancelled = false
    import('qrcode')
      .then((QR) => QR.toDataURL(qrText, { errorCorrectionLevel: 'M', margin: 1, width: 520 }))
      .then((url) => {
        if (!cancelled) setQrImage({ text: qrText, url })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [qrText])

  const qrUrl = qrText && qrImage?.text === qrText ? qrImage.url : null
  const payAccount = useMemo(() => {
    if (!pay) return null
    try {
      return describePayload(pay.payload).account
    } catch {
      return null
    }
  }, [pay])

  const setField = (patch: Partial<YodeoCustomer>) => {
    setCustomer((prev) => ({ ...prev, ...patch }))
    if (patch.address !== undefined) {
      setShippingQuote(null)
      setShippingHint(null)
    }
  }

  // Tự động tính phí ship sau khi khách ngừng gõ địa chỉ (debounce 700ms)
  useEffect(() => {
    if (!open || placed) return
    const trimmed = customer.address.trim()
    if (trimmed.length < 6 || shippingQuote) return
    const timer = window.setTimeout(() => {
      void calcShippingByAddress(trimmed, true)
    }, 700)
    return () => window.clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer.address, open, placed])

  const calcShippingByAddress = async (addrOverride?: string, silent = false) => {
    const target = (addrOverride ?? customer.address).trim()
    if (target.length < 5) {
      if (!silent) {
        setShippingHint('Nhập rõ số nhà, tên đường và quận (vd: 08 Hoàng Văn Thái, Quận 7) để tính phí ship.')
        addressInputRef.current?.focus()
      }
      return
    }
    geocodeAbortRef.current?.abort()
    const controller = new AbortController()
    geocodeAbortRef.current = controller
    setShippingLoading(true)
    setShippingHint(null)
    try {
      const quote = await quoteShippingForAddress(target, freeshipKm, feePerKm, controller.signal)
      if (controller.signal.aborted) return
      if (!quote) {
        setShippingQuote(null)
        if (!silent) {
          setShippingHint('Chưa định vị được địa chỉ này. Bạn thêm tên đường + quận hoặc bấm "Lấy vị trí GPS" nhé.')
        }
        return
      }
      setShippingQuote(quote)
    } catch {
      if (!controller.signal.aborted && !silent) {
        setShippingHint('Không kết nối được bản đồ lúc này. Bạn bấm "Lấy vị trí GPS" hoặc gửi đơn để YoDẻo báo phí ship.')
      }
    } finally {
      if (!controller.signal.aborted) setShippingLoading(false)
    }
  }

  const calcShippingByGps = () => {
    if (!('geolocation' in navigator)) {
      setShippingHint('Trình duyệt không hỗ trợ định vị GPS.')
      return
    }
    setShippingLoading(true)
    setShippingHint(null)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const quote = quoteShippingFromCoords(
          pos.coords.latitude,
          pos.coords.longitude,
          freeshipKm,
          feePerKm,
          'gps',
        )
        setShippingQuote(quote)
        if (!customer.address.trim()) {
          const resolved = await reverseGeocodeYodeoCoords(pos.coords.latitude, pos.coords.longitude)
          if (resolved) setCustomer((prev) => (prev.address.trim() ? prev : { ...prev, address: resolved }))
        }
        setShippingLoading(false)
      },
      () => {
        setShippingLoading(false)
        setShippingHint('Không lấy được vị trí GPS. Bạn kiểm tra quyền vị trí hoặc nhập địa chỉ để tính phí ship.')
      },
      { enableHighAccuracy: true, timeout: 8000 },
    )
  }

  const placeOrder = async () => {
    if (!ready) return setTried(true)
    if (isPreviewMode) {
      const msg = 'CSDL riêng YoDẻo chưa được khởi tạo trên Supabase. Hãy chạy file SQL migration YoDẻo rồi thử lại.'
      setSubmitError(msg)
      toast.error(msg)
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    const { data, error } = await submitYodeoOrderApi(yodeoOrderPayload(cart, effectiveCustomer, shippingQuote))
    setSubmitting(false)
    if (error || !data) {
      const message = error?.message || 'Chưa gửi được đơn hàng, bạn thử lại giúp YoDẻo nhé.'
      toast.error(message)
      return setSubmitError(message)
    }
    const confirmed: YodeoPlacedOrder = {
      code: data.code,
      subtotal: Number(data.subtotal),
      shipping_hub: data.shipping_hub ?? null,
      shipping_distance_km: data.shipping_distance_km !== null ? Number(data.shipping_distance_km) : null,
      shipping_fee: Number(data.shipping_fee ?? 0),
      total: Number(data.total),
      lines: data.lines.map((l) => ({ ...l, unit_price: Number(l.unit_price) })),
      created_at: data.created_at,
    }
    toast.success(`YoDẻo đã nhận đơn ${confirmed.code}`)
    setPlaced(confirmed)
    onPlaced(confirmed, customer.phone)
  }

  const copyText = async (value: string, successLabel: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(successLabel)
    } catch {
      toast.error('Không sao chép được, bạn vui lòng chép thủ công nhé.')
    }
  }

  const saveQr = (url: string) => {
    if (!placed) return
    const a = document.createElement('a')
    a.href = url
    a.download = `QR-YoDeo-${placed.code}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const saveInvoice = async () => {
    if (!placed) return
    setDownloading(true)
    setFileError(null)
    const shippingLabel = placed.shipping_hub
      ? `${placed.shipping_distance_km ?? 0} km từ ${placed.shipping_hub}`
      : null
    try {
      await downloadYodeoInvoice({
        storeName: store.name,
        storePhone: store.phone,
        storeInstagram: store.instagram,
        code: placed.code,
        issuedAt: new Date(placed.created_at),
        customer: {
          name: effectiveCustomer.name,
          phone: effectiveCustomer.phone,
          address: effectiveCustomer.address,
          note: effectiveCustomer.note || null,
        },
        lines: placed.lines.map((l) => ({
          title: l.title,
          detail: l.detail,
          qty: l.qty,
          unitPrice: l.unit_price,
        })),
        subtotal: placed.subtotal,
        shippingFee: placed.shipping_fee,
        shippingLabel,
        total: placed.total,
        paymentText: payByTransfer ? 'Chuyển khoản QR' : 'Thanh toán khi nhận hàng (COD)',
        qr:
          payByTransfer && pay && qrUrl
            ? { dataUrl: qrUrl, holder: pay.holder, label: pay.label ?? 'MoMo', account: payAccount ?? '', memo }
            : payByTransfer && bank
              ? {
                  dataUrl: vietQrUrl(bank, placed.total, memo),
                  holder: bank.holder,
                  label: bankName(bank.code),
                  account: bank.account,
                  memo,
                }
              : null,
      })
    } catch {
      setFileError('Không tạo được ảnh hoá đơn, bạn thử lại nhé.')
    } finally {
      setDownloading(false)
    }
  }

  const err = (field: YodeoCustomerField) =>
    tried && issues[field] ? <small className="yd-field-err">{issues[field]}</small> : null

  const menuItemsAsBase = items as unknown as MenuItem[]

  return (
    <AnimatePresence>
      {open && (
        <m.div
          key="yd-cart-modal"
          className="yd-modal-backdrop"
          onClick={close}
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
            aria-label={placed ? 'Đặt hàng thành công' : 'Giỏ hàng và thông tin giao hàng YoDẻo'}
            className="yd-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close()
            }}
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={SOFT_SPRING}
          >
            <div className="yd-modal-head">
              <h3>{placed ? 'Đặt hàng thành công' : 'Thanh toán đơn hàng'}</h3>
              <button type="button" className="yd-modal-close" aria-label="Đóng" onClick={close}>
                ×
              </button>
            </div>

            {placed ? (
              <>
                <div className="yd-success-box" role="status">
                  <strong>{store.name} đã tiếp nhận đơn hàng của bạn</strong>
                  <p>
                    {payByTransfer && canTransfer
                      ? 'Bạn quét mã QR bên dưới để thanh toán nhanh, YoDẻo sẽ chuẩn bị đơn ngay khi nhận được chuyển khoản.'
                      : 'YoDẻo sẽ liên hệ qua số điện thoại của bạn để xác nhận đơn và giao hàng ngay.'}
                  </p>
                  <div className="yd-code-bar">
                    <code>{placed.code}</code>
                    <button
                      type="button"
                      className="yd-quick-btn"
                      onClick={() => copyText(placed.code, `Đã sao chép mã đơn ${placed.code}`)}
                    >
                      Sao chép mã đơn
                    </button>
                  </div>
                </div>

                <dl className="yd-meta-box">
                  <dt>Người nhận</dt>
                  <dd>{effectiveCustomer.name.trim()}</dd>
                  <dt>Số điện thoại</dt>
                  <dd>{formatYodeoPhone(effectiveCustomer.phone)}</dd>
                  <dt>Địa chỉ giao</dt>
                  <dd>{effectiveCustomer.address.trim()}</dd>
                  {placed.shipping_hub && (
                    <>
                      <dt>Điểm xuất đơn</dt>
                      <dd>
                        {placed.shipping_hub}
                        {placed.shipping_distance_km !== null ? ` (${placed.shipping_distance_km} km)` : ''}
                      </dd>
                    </>
                  )}
                  {effectiveCustomer.note.trim() && (
                    <>
                      <dt>Ghi chú</dt>
                      <dd>{effectiveCustomer.note.trim()}</dd>
                    </>
                  )}
                </dl>

                <ul className="yd-cart-list">
                  {placed.lines.map((l, idx) => (
                    <li key={idx} className="yd-cart-item">
                      <div className="yd-cart-item-info">
                        <strong>
                          {l.qty} × {l.title}
                        </strong>
                        <small>{l.detail}</small>
                      </div>
                      <strong>{vnd(l.unit_price * l.qty)}</strong>
                    </li>
                  ))}
                </ul>

                <div className="yd-summary-box">
                  <div className="yd-summary-line">
                    <span>Tạm tính tiền hàng</span>
                    <strong>{vnd(placed.subtotal)}</strong>
                  </div>
                  <div className="yd-summary-line">
                    <span>
                      Phí giao hàng
                      {placed.shipping_distance_km !== null ? ` (${placed.shipping_distance_km} km)` : ''}
                    </span>
                    <strong className={placed.shipping_fee === 0 ? 'yd-free-tag' : undefined}>
                      {placed.shipping_fee === 0 ? 'Miễn phí' : vnd(placed.shipping_fee)}
                    </strong>
                  </div>
                  <div className="yd-cart-total-row">
                    <span>Tổng thanh toán</span>
                    <strong>{vnd(placed.total)}</strong>
                  </div>
                </div>

                {payByTransfer && pay && (
                  <div className="yd-qr-box">
                    <h4>Quét mã QR để thanh toán</h4>
                    {qrUrl ? (
                      <img src={qrUrl} alt={`Mã QR thanh toán ${vnd(placed.total)}`} width={220} height={220} />
                    ) : (
                      <p className="yd-hint">Đang tạo mã QR…</p>
                    )}
                    <dl>
                      <dt>Người nhận</dt>
                      <dd>{pay.holder}</dd>
                      {pay.label && (
                        <>
                          <dt>Ví / ngân hàng</dt>
                          <dd>{pay.label}</dd>
                        </>
                      )}
                      {payAccount && (
                        <>
                          <dt>Tài khoản</dt>
                          <dd>{payAccount}</dd>
                        </>
                      )}
                      <dt>Số tiền</dt>
                      <dd>{vnd(placed.total)}</dd>
                      <dt>Nội dung CK</dt>
                      <dd>{memo}</dd>
                    </dl>
                    <div className="yd-modal-actions is-two yd-full-btn">
                      <button
                        type="button"
                        className="yd-btn-secondary"
                        onClick={() => copyText(memo, 'Đã sao chép nội dung chuyển khoản')}
                      >
                        Chép nội dung CK
                      </button>
                      {qrUrl && (
                        <button type="button" className="yd-btn-secondary" onClick={() => saveQr(qrUrl)}>
                          Tải mã QR
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {payByTransfer && !pay && bank && (
                  <div className="yd-qr-box">
                    <h4>Chuyển khoản ngân hàng</h4>
                    <img
                      src={vietQrUrl(bank, placed.total, memo)}
                      alt={`Mã QR chuyển khoản ${vnd(placed.total)}`}
                      width={220}
                      height={220}
                    />
                    <dl>
                      <dt>Ngân hàng</dt>
                      <dd>{bankName(bank.code)}</dd>
                      <dt>Số tài khoản</dt>
                      <dd>{bank.account}</dd>
                      <dt>Chủ tài khoản</dt>
                      <dd>{bank.holder}</dd>
                      <dt>Số tiền</dt>
                      <dd>{vnd(placed.total)}</dd>
                      <dt>Nội dung CK</dt>
                      <dd>{memo}</dd>
                    </dl>
                    <button
                      type="button"
                      className="yd-btn-secondary yd-full-btn"
                      onClick={() => copyText(memo, 'Đã sao chép nội dung chuyển khoản')}
                    >
                      Chép nội dung chuyển khoản
                    </button>
                  </div>
                )}

                {payByTransfer && !canTransfer && (
                  <div className="yd-notice">
                    YoDẻo sẽ gửi thông tin chuyển khoản khi gọi xác nhận đơn hàng qua số{' '}
                    <strong>{formatYodeoPhone(effectiveCustomer.phone)}</strong>.
                  </div>
                )}

                <div className="yd-modal-actions is-two">
                  <button
                    type="button"
                    className="yd-btn-secondary"
                    onClick={saveInvoice}
                    disabled={downloading}
                  >
                    {downloading ? 'Đang tạo hoá đơn…' : 'Tải ảnh hoá đơn'}
                  </button>
                  {store.phone ? (
                    <a
                      className="yd-btn-secondary"
                      href={zaloLink(store.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Nhắn Zalo YoDẻo
                    </a>
                  ) : store.instagram ? (
                    <a
                      className="yd-btn-secondary"
                      href={instagramUrl(store.instagram)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Nhắn Instagram
                    </a>
                  ) : null}
                </div>
                {store.threads && (
                  <a
                    className="yd-btn-secondary yd-full-btn"
                    href={threadsUrl(store.threads)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Threads @{store.threads.replace(/^@/, '')}
                  </a>
                )}
                {fileError && <small className="yd-field-err">{fileError}</small>}
                <button type="button" className="yd-btn-primary yd-full-btn" onClick={close}>
                  Hoàn tất, tiếp tục xem thực đơn
                </button>
              </>
            ) : cart.length === 0 ? (
              <p className="yd-cart-empty">Giỏ hàng đang trống. Bạn hãy chọn sữa chua lẻ hoặc Set 4 hũ rồi quay lại nhé.</p>
            ) : (
              <>
                <ul className="yd-cart-list">
                  {cart.map((l) => {
                    const info = lineTitle(l, menuItemsAsBase)
                    return (
                      <li key={l.key} className="yd-cart-item">
                        <div className="yd-cart-item-info">
                          <strong>{info.title}</strong>
                          <small>{info.detail}</small>
                          <small>
                            {vnd(l.unitPrice)} / {info.unit}
                          </small>
                        </div>
                        <div className="yd-qty" role="group" aria-label={`Số lượng ${info.title}`}>
                          <m.button
                            type="button"
                            aria-label={l.qty <= 1 ? 'Xoá dòng' : 'Giảm số lượng'}
                            whileTap={{ scale: 0.88 }}
                            transition={SPRING}
                            onClick={() => onSetLineQty(l.key, l.qty - 1)}
                          >
                            {l.qty <= 1 ? (
                              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5" />
                              </svg>
                            ) : (
                              '−'
                            )}
                          </m.button>
                          <PopNumber value={l.qty} />
                          <m.button
                            type="button"
                            aria-label="Tăng số lượng"
                            whileTap={{ scale: 0.88 }}
                            transition={SPRING}
                            onClick={() => onSetLineQty(l.key, l.qty + 1)}
                          >
                            +
                          </m.button>
                        </div>
                      </li>
                    )
                  })}
                </ul>

                <h4 className="yd-form-title">Thông tin giao hàng</h4>
                <div className="yd-field-grid">
                  <label className="yd-field">
                    Họ và tên
                    <input
                      required
                      type="text"
                      value={customer.name}
                      onChange={(e) => setField({ name: e.target.value })}
                      placeholder="vd: Nguyễn Minh Anh"
                      autoComplete="name"
                    />
                    {err('name')}
                  </label>
                  <label className="yd-field">
                    Số điện thoại
                    <input
                      required
                      type="tel"
                      inputMode="tel"
                      value={customer.phone}
                      onChange={(e) => setField({ phone: e.target.value })}
                      placeholder="vd: 0984 932 183"
                      autoComplete="tel"
                    />
                    {err('phone')}
                  </label>
                </div>

                <label className="yd-field">
                  Địa chỉ nhận hàng
                  <input
                    ref={addressInputRef}
                    required
                    type="text"
                    value={customer.address}
                    onChange={(e) => setField({ address: e.target.value })}
                    onBlur={() => {
                      if (customer.address.trim().length >= 5 && !shippingQuote) {
                        void calcShippingByAddress(customer.address, true)
                      }
                    }}
                    placeholder="Số nhà, tên đường, phường, quận (vd: 08 Hoàng Văn Thái, Quận 7)"
                    autoComplete="street-address"
                  />
                  {err('address')}
                </label>

                <div className="yd-ship-tools">
                  <button
                    type="button"
                    className="yd-quick-btn"
                    disabled={shippingLoading}
                    onClick={() => void calcShippingByAddress()}
                  >
                    {shippingLoading ? 'Đang tính phí ship…' : 'Tính phí ship'}
                  </button>
                  <button
                    type="button"
                    className="yd-quick-btn"
                    disabled={shippingLoading}
                    onClick={calcShippingByGps}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" />
                      <circle cx="12" cy="10" r="2.5" />
                    </svg>
                    Lấy vị trí hiện tại (GPS)
                  </button>
                </div>

                {shippingQuote && (
                  <div className={`yd-ship-quote${shippingQuote.isFree ? ' is-free' : ''}`} role="status">
                    <strong>
                      {shippingQuote.isFree
                        ? `Miễn phí giao hàng (Freeship trong ${freeshipKm} km)`
                        : `Phí giao hàng dự kiến: ${vnd(shippingQuote.fee)}`}
                    </strong>
                    <span>
                      Khoảng cách khoảng {shippingQuote.distanceKm} km từ điểm giao {shippingQuote.hub.name}
                    </span>
                  </div>
                )}

                {shippingHint && <small className="yd-field-err">{shippingHint}</small>}

                <label className="yd-field">
                  Ghi chú cho YoDẻo (tuỳ chọn)
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={customer.note}
                    onChange={(e) => setField({ note: e.target.value })}
                    placeholder="vd: Gọi trước khi giao 10 phút, giao ở sảnh lễ tân..."
                  />
                  {err('note')}
                </label>

                <h4 className="yd-form-title">Hình thức thanh toán</h4>
                <div className="yd-pay-grid" role="radiogroup" aria-label="Hình thức thanh toán">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paymentMethod === 'transfer'}
                    className={`yd-pay-opt${paymentMethod === 'transfer' ? ' is-active' : ''}`}
                    onClick={() => setField({ payment: 'transfer' })}
                  >
                    Chuyển khoản QR
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paymentMethod === 'cash'}
                    disabled={requiresTransfer}
                    className={`yd-pay-opt${paymentMethod === 'cash' ? ' is-active' : ''}`}
                    onClick={() => {
                      if (!requiresTransfer) setField({ payment: 'cash' })
                    }}
                  >
                    Thanh toán khi nhận (COD)
                  </button>
                </div>
                {err('payment')}

                {requiresTransfer && (
                  <p className="yd-notice is-warn">
                    Đơn từ <strong>500.000đ</strong> vui lòng chuyển khoản trước để YoDẻo chuẩn bị đơn tươi ngay cho bạn.
                  </p>
                )}

                <div className="yd-summary-box">
                  <div className="yd-summary-line">
                    <span>Tạm tính tiền hàng</span>
                    <strong>{vnd(subtotal)}</strong>
                  </div>
                  <div className="yd-summary-line">
                    <span>
                      Phí giao hàng
                      {shippingQuote ? ` (${shippingQuote.distanceKm} km từ ${shippingQuote.hub.shortName})` : ''}
                    </span>
                    <strong className={shippingQuote?.isFree ? 'yd-free-tag' : undefined}>
                      {shippingQuote
                        ? shippingQuote.isFree
                          ? 'Miễn phí'
                          : vnd(shippingQuote.fee)
                        : 'Chưa tính (Freeship ≤ 3km)'}
                    </strong>
                  </div>
                  <div className="yd-cart-total-row">
                    <span>Tổng thanh toán</span>
                    <strong>{vnd(grandTotal)}</strong>
                  </div>
                </div>

                {tried && !ready && (
                  <small className="yd-field-err">
                    Bạn vui lòng kiểm tra lại Họ tên, Số điện thoại và Địa chỉ nhận hàng nhé.
                  </small>
                )}
                {submitError && <small className="yd-field-err">{submitError}</small>}

                <button
                  type="button"
                  className="yd-btn-primary yd-full-btn"
                  onClick={placeOrder}
                  disabled={submitting}
                >
                  {submitting ? 'Đang gửi đơn hàng…' : `Xác nhận đặt hàng (${vnd(grandTotal)})`}
                </button>
                <p className="yd-hint">
                  Freeship bán kính {freeshipKm}km quanh 08 Hoàng Văn Thái (Q.7) &amp; Tân Thới Nhất 01 (Q.12). Ngoài {freeshipKm}km tính {vnd(feePerKm)}/km.
                </p>
              </>
            )}
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  )
}
