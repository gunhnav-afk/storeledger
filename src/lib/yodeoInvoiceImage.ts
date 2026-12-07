// Vẽ hoá đơn bán lẻ YoDẻo thành ảnh PNG (tông xanh nước + logo YoDẻo, kèm dòng tiền ship theo khoảng cách).
import { formatIssued, wrapText, type InvoiceLine } from './invoiceImage'
import { formatYodeoPhone, YODEO_LOGO } from './yodeoStorefront'

export type YodeoInvoiceData = {
  storeName: string
  storePhone: string | null
  storeInstagram: string | null
  code: string
  issuedAt: Date
  customer: {
    name: string
    phone: string
    address: string
    note?: string | null
  }
  lines: InvoiceLine[]
  subtotal: number
  shippingFee: number
  shippingLabel?: string | null
  total: number
  paymentText: string
  qr: { dataUrl: string; holder: string; label: string; account: string; memo: string } | null
}

const BLUE = '#204e8c'
const NAVY = '#132a4a'
const SKY = '#a9d6f5'
const SKY_BG = '#e8f3fc'
const MUTED = '#546b85'
const LINE = '#d4e4f2'
const FONT = '"Be Vietnam Pro", system-ui, sans-serif'
const WIDTH = 900
const PAD = 48

const vnd = (v: number) => `${new Intl.NumberFormat('vi-VN').format(v)}đ`

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image()
    if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })

export async function renderYodeoInvoice(data: YodeoInvoiceData): Promise<HTMLCanvasElement> {
  await document.fonts?.load(`600 16px ${FONT}`).catch(() => undefined)
  const [logo, qr] = await Promise.all([
    loadImage(YODEO_LOGO),
    data.qr ? loadImage(data.qr.dataUrl) : Promise.resolve(null),
  ])

  const canvas = document.createElement('canvas')
  const probe = canvas.getContext('2d')!
  const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT}`
  const measure = (size: number, weight: number) => (t: string) => {
    probe.font = font(size, weight)
    return probe.measureText(t).width
  }

  const colQty = WIDTH - PAD - 330
  const colPrice = WIDTH - PAD - 170
  const colTotal = WIDTH - PAD
  const titleWidth = colQty - PAD - 40

  const info: [string, string][] = [
    ['Mã đơn hàng', data.code],
    ['Thời gian đặt', formatIssued(data.issuedAt)],
    ['Khách hàng', data.customer.name.trim()],
    ['Số điện thoại', formatYodeoPhone(data.customer.phone)],
    ['Địa chỉ giao', data.customer.address.trim()],
  ]
  if (data.customer.note?.trim()) info.push(['Ghi chú', data.customer.note.trim()])

  const infoRows = info.map(([k, v]) => ({
    k,
    lines: wrapText(measure(17, 600), v, WIDTH - PAD * 2 - 190),
  }))
  const lineRows = data.lines.map((l) => ({
    l,
    title: wrapText(measure(18, 700), l.title, titleWidth),
    detail: wrapText(measure(15, 400), l.detail, titleWidth),
  }))

  let y = 152
  const infoHeight = infoRows.reduce((s, r) => s + r.lines.length * 26 + 8, 0)
  const tableHeight = 44 + lineRows.reduce((s, r) => s + (r.title.length * 24 + r.detail.length * 20 + 22), 0)
  const qrBlock = qr && data.qr ? 360 : 0
  const height = y + infoHeight + 24 + tableHeight + 145 + 70 + qrBlock + 110

  canvas.width = WIDTH
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.textBaseline = 'alphabetic'

  const text = (t: string, x: number, yy: number, size: number, weight: number, color: string, align: CanvasTextAlign = 'left') => {
    ctx.font = font(size, weight)
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(t, x, yy)
  }

  ctx.fillStyle = '#f8fbff'
  ctx.fillRect(0, 0, WIDTH, height)

  ctx.fillStyle = BLUE
  ctx.fillRect(0, 0, WIDTH, 114)
  if (logo) ctx.drawImage(logo, PAD, 21, 72, 72)
  text(data.storeName, PAD + 90, 58, 30, 800, '#ffffff')
  text('ĐƠN ĐẶT HÀNG · SỮA CHUA DẺO NHÀ LÀM', PAD + 90, 88, 14, 600, SKY)
  if (data.storePhone) text(data.storePhone, WIDTH - PAD, 56, 18, 700, '#ffffff', 'right')
  if (data.storeInstagram) text(`IG / Threads: @${data.storeInstagram.replace(/^@/, '')}`, WIDTH - PAD, 86, 15, 600, SKY, 'right')

  for (const r of infoRows) {
    text(r.k, PAD, y, 15, 500, MUTED)
    r.lines.forEach((ln, i) => text(ln, PAD + 190, y + i * 26, 17, 600, NAVY))
    y += r.lines.length * 26 + 8
  }
  y += 24

  ctx.fillStyle = SKY_BG
  ctx.fillRect(PAD - 12, y - 24, WIDTH - PAD * 2 + 24, 38)
  text('Sản phẩm', PAD, y, 15, 700, BLUE)
  text('SL', colQty, y, 15, 700, BLUE, 'right')
  text('Đơn giá', colPrice, y, 15, 700, BLUE, 'right')
  text('Thành tiền', colTotal, y, 15, 700, BLUE, 'right')
  y += 38

  for (const r of lineRows) {
    const top = y
    r.title.forEach((ln, i) => text(ln, PAD, y + i * 24, 18, 700, NAVY))
    y += r.title.length * 24
    r.detail.forEach((ln, i) => text(ln, PAD, y + i * 20, 15, 400, MUTED))
    y += r.detail.length * 20
    text(String(r.l.qty), colQty, top, 18, 600, NAVY, 'right')
    text(vnd(r.l.unitPrice), colPrice, top, 17, 400, NAVY, 'right')
    text(vnd(r.l.unitPrice * r.l.qty), colTotal, top, 18, 700, NAVY, 'right')
    y += 10
    ctx.fillStyle = LINE
    ctx.fillRect(PAD, y, WIDTH - PAD * 2, 1)
    y += 22
  }

  // Tạm tính + Phí giao hàng
  text('Tạm tính tiền hàng', PAD, y + 6, 16, 500, MUTED)
  text(vnd(data.subtotal), colTotal, y + 6, 17, 600, NAVY, 'right')
  y += 30
  const shipTitle = data.shippingLabel ? `Phí giao hàng (${data.shippingLabel})` : 'Phí giao hàng'
  text(shipTitle, PAD, y + 4, 16, 500, MUTED)
  text(data.shippingFee === 0 ? 'Miễn phí' : vnd(data.shippingFee), colTotal, y + 4, 17, 700, data.shippingFee === 0 ? '#1b6b49' : NAVY, 'right')
  y += 26

  // Tổng cộng
  ctx.fillStyle = SKY_BG
  ctx.beginPath()
  ctx.roundRect(PAD - 12, y, WIDTH - PAD * 2 + 24, 64, 16)
  ctx.fill()
  text('TỔNG THANH TOÁN', PAD + 6, y + 40, 18, 700, NAVY)
  text(vnd(data.total), WIDTH - PAD - 6, y + 42, 28, 800, BLUE, 'right')
  y += 64 + 34
  text(`Hình thức thanh toán: ${data.paymentText}`, PAD, y, 17, 600, NAVY)
  y += 30

  if (qr && data.qr) {
    const size = 260
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = '#a9d6f5'
    ctx.setLineDash([6, 5])
    ctx.beginPath()
    ctx.roundRect(PAD - 12, y, WIDTH - PAD * 2 + 24, 330, 20)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
    ctx.drawImage(qr, PAD + 14, y + 35, size, size)
    const x = PAD + size + 60
    text('Quét mã để thanh toán', x, y + 56, 20, 700, NAVY)
    const rows: [string, string][] = [
      ['Người nhận', data.qr.holder],
      ['Ví / ngân hàng', data.qr.label],
      ['Tài khoản', data.qr.account],
      ['Số tiền', vnd(data.total)],
      ['Nội dung CK', data.qr.memo],
    ]
    rows.forEach(([k, v], i) => {
      text(k, x, y + 96 + i * 48, 15, 400, MUTED)
      text(v, x, y + 120 + i * 48, 18, 700, k === 'Số tiền' ? BLUE : NAVY)
    })
    y += 360
  }

  text('Cảm ơn bạn đã ủng hộ YoDẻo — Chúc bạn ngon miệng!', WIDTH / 2, y + 28, 17, 600, MUTED, 'center')
  return canvas
}

export async function downloadYodeoInvoice(data: YodeoInvoiceData): Promise<void> {
  const canvas = await renderYodeoInvoice(data)
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Không tạo được ảnh hoá đơn')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `YoDeo-${data.code}.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
