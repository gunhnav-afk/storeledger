// Pure helpers mapping Sapo FnB orders.json -> Sổ Xanh revenue_invoices + date/JWT helpers.
// Shared between the Supabase Edge Function (Deno) and Vitest / frontend components.

export type SapoPayment = {
  receipt_number?: string | null
  payment_method_name?: string | null
  payment_status?: string | null
  client_time?: number | null
  money_to_pay?: number | null
}

export type SapoOrder = {
  server_id?: number | null
  name?: string | null
  status?: string | null
  financial_status?: string | null
  deleted?: boolean | null
  cancelled?: unknown
  voided?: unknown
  order_type?: string | null
  dine_type?: string | null
  order_time?: number | null
  client_time?: number | null
  created_on?: number | null
  total_item_price?: number | null
  total_discount?: number | null
  total_price?: number | null
  payments?: SapoPayment[] | null
  shipment?: {
    shipping_method_type?: string | null
    shipping_method_name?: string | null
  } | null
}

export type SapoInvoiceRow = {
  invoice_code: string
  status: 'Đã thanh toán' | 'Đã hủy'
  source: string | null
  payment_method: string | null
  channel: 'in_store' | 'shopeefood'
  revenue_date: string
  created_time: string | null
  paid_time: string | null
  goods_total: number
  discount: number
  total_paid: number
}

const VN_OFFSET_SECONDS = 7 * 3600

// Chuyển Unix timestamp (giây) sang chuỗi 'YYYY-MM-DD HH:mm:ss' theo giờ Việt Nam (UTC+7).
export function unixToVNLocal(sec: number | null | undefined): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return null
  const ms = Math.round(sec + VN_OFFSET_SECONDS) * 1000
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

// Ngày hôm qua theo giờ Việt Nam ('YYYY-MM-DD').
export function yesterdayVN(now = new Date()): string {
  const ms = now.getTime() + VN_OFFSET_SECONDS * 1000 - 86400 * 1000
  return new Date(ms).toISOString().slice(0, 10)
}

// Đổi ngày 'YYYY-MM-DD' (giờ VN) thành khoảng Unix timestamp [00:00:00, 23:59:59].
export function vnDayRangeUnix(dateStr: string): { from: number; to: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (!m) throw new Error(`Ngày không hợp lệ: ${dateStr}`)
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const utcMidnight = Date.UTC(y, mo - 1, d, 0, 0, 0)
  const check = new Date(utcMidnight)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) {
    throw new Error(`Ngày không hợp lệ: ${dateStr}`)
  }
  const from = Math.floor(utcMidnight / 1000) - VN_OFFSET_SECONDS
  return { from, to: from + 86399 }
}

// Chia khoảng ngày [fromDate, toDate] thành các đoạn nhỏ (mặc định 7 ngày) để tránh quá tải phân trang.
export function splitDateRange(fromDate: string, toDate: string, chunkDays = 7): { from: string; to: string }[] {
  const a = vnDayRangeUnix(fromDate)
  const b = vnDayRangeUnix(toDate)
  if (a.from > b.from) throw new Error('Từ ngày phải nhỏ hơn hoặc bằng đến ngày')
  const step = Math.max(1, Math.floor(chunkDays))
  const out: { from: string; to: string }[] = []
  let cur = Date.parse(`${fromDate}T00:00:00Z`)
  const end = Date.parse(`${toDate}T00:00:00Z`)
  while (cur <= end) {
    const chunkEnd = Math.min(end, cur + (step - 1) * 86400_000)
    out.push({
      from: new Date(cur).toISOString().slice(0, 10),
      to: new Date(chunkEnd).toISOString().slice(0, 10),
    })
    cur = chunkEnd + 86400_000
  }
  return out
}

// Đọc trường exp (Unix seconds) từ JWT x-fnb-token mà không cần verify chữ ký.
export function decodeJwtExp(token: string): number | null {
  const parts = token.trim().split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const json = atob(pad)
    const payload = JSON.parse(json) as { exp?: unknown }
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0 ? payload.exp : null
  } catch {
    return null
  }
}

const cleanNum = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

// Chuyển một đơn hàng Sapo FnB sang dòng revenue_invoices (null nếu đơn chưa thanh toán / không hợp lệ).
export function mapSapoOrderToInvoice(order: SapoOrder): SapoInvoiceRow | null {
  const allPayments = Array.isArray(order.payments) ? order.payments : []
  const okPayments = allPayments.filter((p) => p.payment_status === 'success')
  const usedPayments = okPayments.length > 0 ? okPayments : allPayments

  // File Excel "Doanh thu theo danh sách hóa đơn" của Sapo FnB xuất cột Mã hóa đơn = payments[].receipt_number (vd: 100002900).
  // Dùng receipt_number trước để khớp tuyệt đối với dữ liệu đã nhập tay và tránh trùng order.name khác ngày;
  // nếu đơn huỷ chưa có receipt_number thì fallback sang server_id (duy nhất) rồi mới tới name.
  const receiptCode = usedPayments.map((p) => (p.receipt_number ?? '').trim()).find(Boolean) ?? ''
  const serverCode = typeof order.server_id === 'number' && Number.isFinite(order.server_id) ? String(order.server_id) : ''
  const code = (receiptCode || serverCode || (order.name ?? '').trim()).slice(0, 40)
  if (!code) return null

  const isCancelled =
    Boolean(order.deleted) ||
    order.cancelled != null ||
    order.voided != null ||
    order.status === 'cancelled' ||
    order.status === 'voided'
  const isPaid = !isCancelled && order.status === 'completed' && order.financial_status === 'paid'
  if (!isCancelled && !isPaid) return null

  const isShopeeFood = order.order_type === 'shopeefood' || order.shipment?.shipping_method_type === 'shopeefood'
  const channel: SapoInvoiceRow['channel'] = isShopeeFood ? 'shopeefood' : 'in_store'
  const source = isShopeeFood
    ? 'ShopeeFood'
    : order.order_type === 'qr_order'
      ? 'QR Order'
      : order.dine_type === 'take_away'
        ? 'Mang về'
        : 'Tại nhà hàng'

  const methods = [...new Set(usedPayments.map((p) => (p.payment_method_name ?? '').trim()).filter(Boolean))]
  const paymentMethod = methods.length > 0 ? methods.join(', ') : null

  const createdTime = unixToVNLocal(order.order_time ?? order.created_on)
  const paidTime = unixToVNLocal(usedPayments[0]?.client_time ?? order.client_time ?? order.created_on)
  const revenueDate = (paidTime ?? createdTime)?.slice(0, 10)
  if (!revenueDate) return null

  return {
    invoice_code: code,
    status: isCancelled ? 'Đã hủy' : 'Đã thanh toán',
    source,
    payment_method: paymentMethod,
    channel,
    revenue_date: revenueDate,
    created_time: createdTime,
    paid_time: isCancelled ? null : paidTime,
    goods_total: cleanNum(order.total_item_price),
    discount: cleanNum(order.total_discount),
    total_paid: cleanNum(order.total_price),
  }
}

export function mapSapoOrdersToInvoices(orders: SapoOrder[]): { invoices: SapoInvoiceRow[]; skipped: number } {
  const byCode = new Map<string, SapoInvoiceRow>()
  let skipped = 0
  for (const o of orders) {
    const row = mapSapoOrderToInvoice(o)
    if (!row) {
      skipped++
      continue
    }
    byCode.set(row.invoice_code, row)
  }
  return { invoices: [...byCode.values()], skipped }
}

export type DailyCheckRow = {
  date: string
  sapoPaidCount: number
  sapoCancelledCount: number
  sapoTotal: number
  soxanhPaidCount: number
  soxanhCancelledCount: number
  soxanhTotal: number
  missingCodes: string[]
  changedCodes: string[]
}

const sameNum = (a: number, b: number) => Math.abs(a - b) < 0.01

// Đối chiếu danh sách hoá đơn từ Sapo với hoá đơn đã lưu trong Sổ Xanh theo từng ngày.
export function compareInvoicesByDate(
  sapoInvoices: SapoInvoiceRow[],
  existingRows: SapoInvoiceRow[],
  fromDate: string,
  toDate: string,
): DailyCheckRow[] {
  const existingMap = new Map(existingRows.map((r) => [r.invoice_code, r]))
  const dates = new Map<string, DailyCheckRow>()

  let cur = Date.parse(`${fromDate}T00:00:00Z`)
  const end = Date.parse(`${toDate}T00:00:00Z`)
  while (cur <= end) {
    const d = new Date(cur).toISOString().slice(0, 10)
    dates.set(d, {
      date: d,
      sapoPaidCount: 0,
      sapoCancelledCount: 0,
      sapoTotal: 0,
      soxanhPaidCount: 0,
      soxanhCancelledCount: 0,
      soxanhTotal: 0,
      missingCodes: [],
      changedCodes: [],
    })
    cur += 86400_000
  }

  for (const r of existingRows) {
    const entry = dates.get(r.revenue_date)
    if (!entry) continue
    if (r.status === 'Đã thanh toán') {
      entry.soxanhPaidCount++
      entry.soxanhTotal += r.total_paid
    } else {
      entry.soxanhCancelledCount++
    }
  }

  for (const s of sapoInvoices) {
    const entry = dates.get(s.revenue_date)
    if (!entry) continue
    if (s.status === 'Đã thanh toán') {
      entry.sapoPaidCount++
      entry.sapoTotal += s.total_paid
    } else {
      entry.sapoCancelledCount++
    }
    const old = existingMap.get(s.invoice_code)
    if (!old) {
      entry.missingCodes.push(s.invoice_code)
    } else if (
      old.status !== s.status ||
      old.channel !== s.channel ||
      old.revenue_date !== s.revenue_date ||
      !sameNum(Number(old.total_paid), s.total_paid)
    ) {
      entry.changedCodes.push(s.invoice_code)
    }
  }

  return [...dates.values()]
}

// --- Thẻ định danh GitHub Actions (OIDC): chỉ nhận đúng repo + workflow + nhánh của bot lấy token ---
export const GITHUB_OIDC_AUDIENCE = 'sapo-sync'
const GITHUB_REPOSITORY_ID = '1458548401' // gunhnav-afk/storeledger; dùng ID để không bị giả bằng repo trùng tên
const GITHUB_WORKFLOW = 'gunhnav-afk/storeledger/.github/workflows/sapo-sync.yml'
const GITHUB_REFS = ['refs/heads/master', 'refs/heads/storeledger']
const GITHUB_EVENTS = ['schedule', 'workflow_dispatch', 'push']

export function isAllowedGithubRun(claims: Record<string, unknown>): boolean {
  const ref = String(claims.ref ?? '')
  return (
    claims.repository_id === GITHUB_REPOSITORY_ID &&
    GITHUB_REFS.includes(ref) &&
    claims.workflow_ref === `${GITHUB_WORKFLOW}@${ref}` &&
    GITHUB_EVENTS.includes(String(claims.event_name ?? ''))
  )
}
