// Cloudflare Worker cho trang bán lẻ YoDẻo: Workers Static Assets + D1 (SQLite Edge) + R2 (Media)
// Mọi tính toán giá sản phẩm, giá Set 4 hũ và phí giao hàng theo khoảng cách được xác thực lại phía server.

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
}

export interface R2ObjectBody {
  body: ReadableStream | ArrayBuffer | string
  httpMetadata?: { contentType?: string }
  writeHttpMetadata?: (headers: Headers) => void
  httpEtag?: string
}

export interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>
}

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>
}

export interface Env {
  DB: D1Database
  MEDIA?: R2Bucket
  ASSETS?: AssetsFetcher
  YODEO_ADMIN_TOKEN?: string
}

type SettingsDbRow = {
  id: string
  name: string
  phone: string | null
  instagram: string | null
  threads: string | null
  tagline: string | null
  delivery_area: string | null
  delivery_note: string | null
  freeship_km: number
  shipping_fee_per_km: number
  bank_code: string | null
  bank_account: string | null
  bank_holder: string | null
  qr_payload: string | null
  qr_label: string | null
  is_open: number
  disabled_categories: string
  updated_at: string
}

type ProductDbRow = {
  id: string
  slug: string
  name: string
  category: string
  description: string | null
  price: number
  sale_mode: 'both' | 'set' | 'single'
  image_url: string | null
  image_x: number | null
  image_y: number | null
  image_zoom: number | null
  sort_order: number
  is_active: number
  is_sold_out: number
  created_at: string
  updated_at: string
}

type SetPriceDbRow = {
  id: string
  set_size: number
  product_id: string | null
  category: string | null
  price: number
}

type OrderDbRow = {
  id: string
  code: string
  customer_name: string
  customer_phone: string
  delivery_address: string
  note: string | null
  payment: 'transfer' | 'cash'
  lines: string
  subtotal: number
  shipping_hub: string | null
  shipping_distance_km: number | null
  shipping_fee: number
  total: number
  status: 'new' | 'confirmed' | 'paid' | 'shipping' | 'delivered' | 'cancelled'
  created_at: string
  updated_at: string
}

const VALID_STATUSES = new Set(['new', 'confirmed', 'paid', 'shipping', 'delivered', 'cancelled'])
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const LARGE_ORDER_THRESHOLD = 500000

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  })
}

function err(message: string, status = 400): Response {
  return json({ error: message }, status)
}

function normalizePhone(raw: unknown): string {
  let cleaned = String(raw ?? '').trim().replace(/[^\d+]/g, '')
  if (cleaned.startsWith('+84')) cleaned = `0${cleaned.slice(3)}`
  else if (/^84\d{8,10}$/.test(cleaned)) cleaned = `0${cleaned.slice(2)}`
  return cleaned.replace(/[^\d]/g, '')
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function generateOrderCode(): string {
  // Dùng giờ Việt Nam (UTC+7)
  const vn = new Date(Date.now() + 7 * 60 * 60 * 1000)
  const yy = String(vn.getUTCFullYear()).slice(-2)
  const startOfYear = Date.UTC(vn.getUTCFullYear(), 0, 1)
  const doy = String(Math.floor((vn.getTime() - startOfYear) / 86_400_000) + 1).padStart(3, '0')
  const bytes = new Uint8Array(4)
  crypto.getRandomValues(bytes)
  let suffix = ''
  for (const b of bytes) suffix += CODE_ALPHABET[b % CODE_ALPHABET.length]
  return `YD${yy}${doy}${suffix}`
}

function requireAdmin(request: Request, env: Env): Response | null {
  const secret = env.YODEO_ADMIN_TOKEN?.trim()
  if (!secret) {
    return err('Chưa cấu hình YODEO_ADMIN_TOKEN trên Cloudflare Worker (chạy: npx wrangler secret put YODEO_ADMIN_TOKEN)', 503)
  }
  const auth = request.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token || token !== secret) {
    return err('Mã quản trị không đúng hoặc chưa đăng nhập', 401)
  }
  return null
}

function formatOrderRow(row: OrderDbRow) {
  return {
    ...row,
    lines: parseJsonArray(row.lines),
    subtotal: Number(row.subtotal),
    shipping_distance_km: row.shipping_distance_km !== null ? Number(row.shipping_distance_km) : null,
    shipping_fee: Number(row.shipping_fee),
    total: Number(row.total),
  }
}

async function handleGetMenu(env: Env): Promise<Response> {
  const settings = await env.DB.prepare('SELECT * FROM yodeo_settings WHERE id = ?').bind('default').first<SettingsDbRow>()
  if (!settings) return json(null)

  const [prodsRes, pricesRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM yodeo_products WHERE is_active = 1 ORDER BY sort_order ASC, name ASC').all<ProductDbRow>(),
    env.DB.prepare('SELECT * FROM yodeo_set_prices WHERE set_size = 4 ORDER BY set_size, product_id IS NULL, category IS NULL').all<SetPriceDbRow>(),
  ])

  const bank =
    settings.bank_code && settings.bank_account && settings.bank_holder
      ? { code: settings.bank_code, account: settings.bank_account, holder: settings.bank_holder }
      : null
  const pay =
    settings.qr_payload && settings.bank_holder
      ? { payload: settings.qr_payload, label: settings.qr_label, holder: settings.bank_holder }
      : null

  return json({
    store: {
      name: settings.name,
      phone: settings.phone,
      instagram: settings.instagram,
      threads: settings.threads,
      tagline: settings.tagline,
      delivery_area: settings.delivery_area,
      delivery_note: settings.delivery_note,
      freeship_km: Number(settings.freeship_km ?? 3),
      shipping_fee_per_km: Number(settings.shipping_fee_per_km ?? 5000),
      is_open: Boolean(settings.is_open),
      bank,
      pay,
      set_prices: pricesRes.results.map((r) => ({
        size: Number(r.set_size),
        product_id: r.product_id,
        category: r.category,
        price: Number(r.price),
      })),
      disabled_categories: parseJsonArray<string>(settings.disabled_categories),
    },
    items: prodsRes.results.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      category: p.category,
      description: p.description,
      price: Number(p.price),
      mode: p.sale_mode,
      sold_out: Boolean(p.is_sold_out),
      image_url: p.image_url,
      image_x: p.image_x !== null ? Number(p.image_x) : null,
      image_y: p.image_y !== null ? Number(p.image_y) : null,
      image_zoom: p.image_zoom !== null ? Number(p.image_zoom) : null,
      sort_order: Number(p.sort_order),
    })),
  })
}

async function handleSubmitOrder(request: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return err('Dữ liệu đơn hàng không hợp lệ')
  }

  const settings = await env.DB.prepare('SELECT * FROM yodeo_settings WHERE id = ?').bind('default').first<SettingsDbRow>()
  if (!settings || !settings.is_open) {
    return err('YoDẻo hiện tạm ngưng nhận đơn trực tuyến, bạn vui lòng quay lại sau nhé', 403)
  }

  const name = String(body.name ?? '').trim()
  const phone = normalizePhone(body.phone)
  const address = String(body.address ?? '').trim()
  const noteRaw = String(body.note ?? '').trim()
  const note = noteRaw ? noteRaw : null
  const payment = String(body.payment ?? 'transfer')
  const hub = String(body.shipping_hub ?? '').trim() || null
  const distKm =
    body.shipping_distance_km === null || body.shipping_distance_km === undefined || body.shipping_distance_km === ''
      ? null
      : Number(body.shipping_distance_km)

  if (name.length < 2 || name.length > 80) return err('Vui lòng nhập họ và tên của bạn')
  if (!/^0\d{8,11}$/.test(phone)) return err('Số điện thoại chưa hợp lệ (vd: 0984 932 183)')
  if (address.length < 5 || address.length > 240) return err('Vui lòng nhập địa chỉ giao hàng cụ thể')
  if (note && note.length > 300) return err('Ghi chú tối đa 300 ký tự')
  if (payment !== 'transfer' && payment !== 'cash') return err('Hình thức thanh toán không hợp lệ')
  if (distKm !== null && (!Number.isFinite(distKm) || distKm < 0 || distKm > 100)) {
    return err('Khoảng cách giao hàng không hợp lệ')
  }

  const rawLines = body.lines
  if (!Array.isArray(rawLines) || rawLines.length < 1 || rawLines.length > 30) {
    return err('Đơn hàng chưa có sản phẩm nào')
  }

  // Chống spam: tối đa 5 đơn / SĐT / 10 phút
  const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM yodeo_orders WHERE customer_phone = ? AND created_at > ?',
  )
    .bind(phone, tenMinsAgo)
    .first<{ cnt: number }>()
  if (Number(recent?.cnt ?? 0) >= 5) {
    return err('Bạn vừa đặt nhiều đơn liên tiếp, vui lòng thử lại sau ít phút nhé', 429)
  }

  const [prodsRes, pricesRes] = await Promise.all([
    env.DB.prepare('SELECT * FROM yodeo_products WHERE is_active = 1 ORDER BY sort_order ASC, name ASC').all<ProductDbRow>(),
    env.DB.prepare('SELECT * FROM yodeo_set_prices WHERE set_size = 4').all<SetPriceDbRow>(),
  ])

  const disabledCats = new Set(parseJsonArray<string>(settings.disabled_categories))
  const products = prodsRes.results.filter((p) => !disabledCats.has(p.category))
  const byId = new Map(products.map((p) => [p.id, p]))
  const setRules = pricesRes.results

  const outLines: Array<Record<string, unknown>> = []
  let subtotal = 0

  for (const rawLine of rawLines) {
    const line = rawLine as Record<string, unknown>
    const qty = Number(line.qty)
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return err('Số lượng không hợp lệ')

    if (line.kind === 'single') {
      const pid = String(line.product_id ?? '')
      const prod = byId.get(pid)
      if (!prod || (prod.sale_mode !== 'both' && prod.sale_mode !== 'single')) {
        return err('Món không còn mở bán lẻ')
      }
      if (prod.is_sold_out) return err(`${prod.name} vừa hết hàng, bạn bỏ món này khỏi đơn nhé`)
      const unit = Number(prod.price)
      outLines.push({
        kind: 'single',
        product_id: prod.id,
        title: prod.name,
        detail: 'Mua lẻ',
        qty,
        unit_price: unit,
      })
      subtotal += unit * qty
    } else if (line.kind === 'set') {
      const size = Number(line.size)
      if (size !== 4 || !line.mix || typeof line.mix !== 'object' || Array.isArray(line.mix)) {
        return err('Chỉ hỗ trợ Set 4 hũ')
      }
      const mixObj = line.mix as Record<string, unknown>
      const entries: { prod: ProductDbRow; n: number }[] = []
      let jars = 0
      let sum = 0
      let category: string | null = null

      for (const prod of products) {
        const n = Number(mixObj[prod.id] ?? 0)
        if (!n) continue
        if (!Number.isInteger(n) || n < 0) return err('Số lượng hũ trong set không hợp lệ')
        if (prod.sale_mode !== 'both' && prod.sale_mode !== 'set') return err('Vị trong set không còn mở bán')
        if (prod.is_sold_out) return err(`Vị ${prod.name} vừa hết hàng, bạn đổi vị khác trong set nhé`)
        if (category !== null && prod.category !== category) return err('Một set chỉ gồm các vị cùng dòng sản phẩm')
        category = prod.category
        jars += n
        sum += n * Number(prod.price)
        entries.push({ prod, n })
      }
      // Kiểm tra phòng trường hợp khách gửi ID sản phẩm không tồn tại
      const validIdsCount = Object.entries(mixObj).filter(([, v]) => Number(v) > 0).length
      if (validIdsCount !== entries.length) return err('Vị trong set không còn mở bán')
      if (jars !== 4) return err('Set 4 hũ phải chọn đủ 4 hũ')

      let unit: number | null = null
      if (entries.length === 1) {
        const own = setRules.find((r) => r.set_size === 4 && r.product_id === entries[0].prod.id)
        if (own) unit = Number(own.price)
      }
      if (unit === null) {
        const catCount = products.filter((p) => p.category === category && (p.sale_mode === 'both' || p.sale_mode === 'set')).length
        if (catCount >= 2) {
          const catMix = setRules.find((r) => r.set_size === 4 && r.product_id === null && r.category === category)
          const anyMix = setRules.find((r) => r.set_size === 4 && r.product_id === null && !r.category)
          const rule = catMix ?? anyMix
          if (rule) unit = Number(rule.price)
        }
      }
      const finalUnit = unit ?? sum
      const detail = entries.map((e) => `${e.n} ${e.prod.name}`).join(' + ')
      outLines.push({
        kind: 'set',
        size: 4,
        mix: mixObj,
        title: `Set 4 hũ ${category ?? 'Sữa chua'}`,
        detail,
        qty,
        unit_price: finalUnit,
      })
      subtotal += finalUnit * qty
    } else {
      return err('Loại sản phẩm không hợp lệ')
    }
  }

  const freeshipKm = Number(settings.freeship_km ?? 3)
  const feePerKm = Number(settings.shipping_fee_per_km ?? 5000)
  const shippingFee =
    distKm !== null && distKm > freeshipKm
      ? Math.max(10000, Math.round(((distKm - freeshipKm) * feePerKm) / 1000) * 1000)
      : 0

  const total = subtotal + shippingFee
  if (total >= LARGE_ORDER_THRESHOLD && payment === 'cash') {
    return err('Đơn từ 500.000đ bạn vui lòng chuyển khoản trước giúp YoDẻo nhé')
  }

  let code = ''
  for (let i = 0; i < 8; i += 1) {
    const candidate = generateOrderCode()
    const exists = await env.DB.prepare('SELECT 1 FROM yodeo_orders WHERE code = ?').bind(candidate).first()
    if (!exists) {
      code = candidate
      break
    }
  }
  if (!code) return err('Không tạo được mã đơn, bạn thử lại nhé', 500)

  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()

  await env.DB.prepare(
    `INSERT INTO yodeo_orders (
      id, code, customer_name, customer_phone, delivery_address, note,
      payment, lines, subtotal, shipping_hub, shipping_distance_km, shipping_fee, total, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
  )
    .bind(
      id,
      code,
      name,
      phone,
      address,
      note,
      payment,
      JSON.stringify(outLines),
      subtotal,
      hub,
      distKm,
      shippingFee,
      total,
      nowIso,
      nowIso,
    )
    .run()

  return json(
    {
      code,
      subtotal,
      shipping_hub: hub,
      shipping_distance_km: distKm,
      shipping_fee: shippingFee,
      total,
      lines: outLines,
      created_at: nowIso,
    },
    201,
  )
}

async function handleLookupOrder(url: URL, env: Env): Promise<Response> {
  const code = (url.searchParams.get('code') ?? '').trim().toUpperCase()
  const phone = normalizePhone(url.searchParams.get('phone'))
  if (!code || !/^0\d{8,11}$/.test(phone)) return json(null)

  const row = await env.DB.prepare('SELECT * FROM yodeo_orders WHERE code = ? AND customer_phone = ?')
    .bind(code, phone)
    .first<OrderDbRow>()
  if (!row) return json(null)

  return json(formatOrderRow(row))
}

async function handleAdminOverview(env: Env): Promise<Response> {
  const [ordersRes, prodsRes, settings] = await Promise.all([
    env.DB.prepare('SELECT * FROM yodeo_orders ORDER BY created_at DESC LIMIT 200').all<OrderDbRow>(),
    env.DB.prepare('SELECT * FROM yodeo_products ORDER BY sort_order ASC, name ASC').all<ProductDbRow>(),
    env.DB.prepare('SELECT * FROM yodeo_settings WHERE id = ?').bind('default').first<SettingsDbRow>(),
  ])

  return json({
    orders: ordersRes.results.map(formatOrderRow),
    products: prodsRes.results.map((p) => ({
      ...p,
      price: Number(p.price),
      is_active: Boolean(p.is_active),
      is_sold_out: Boolean(p.is_sold_out),
    })),
    settings: settings
      ? {
          ...settings,
          freeship_km: Number(settings.freeship_km),
          shipping_fee_per_km: Number(settings.shipping_fee_per_km),
          is_open: Boolean(settings.is_open),
          disabled_categories: parseJsonArray<string>(settings.disabled_categories),
        }
      : null,
  })
}

async function handleAdminUpdateOrder(id: string, request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const status = typeof body.status === 'string' ? body.status : undefined
  if (!status || !VALID_STATUSES.has(status)) return err('Trạng thái không hợp lệ')
  const nowIso = new Date().toISOString()
  await env.DB.prepare('UPDATE yodeo_orders SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, nowIso, id)
    .run()
  return json({ ok: true })
}

async function handleAdminUpdateProduct(id: string, request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const nowIso = new Date().toISOString()
  if (typeof body.is_sold_out === 'boolean') {
    await env.DB.prepare('UPDATE yodeo_products SET is_sold_out = ?, updated_at = ? WHERE id = ?')
      .bind(body.is_sold_out ? 1 : 0, nowIso, id)
      .run()
  }
  if (typeof body.price === 'number' && body.price > 0) {
    await env.DB.prepare('UPDATE yodeo_products SET price = ?, updated_at = ? WHERE id = ?')
      .bind(body.price, nowIso, id)
      .run()
  }
  return json({ ok: true })
}

async function handleAdminUpdateSettings(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const nowIso = new Date().toISOString()
  await env.DB.prepare(
    `UPDATE yodeo_settings SET
      name = ?, phone = ?, instagram = ?, threads = ?, tagline = ?,
      delivery_area = ?, delivery_note = ?, freeship_km = ?, shipping_fee_per_km = ?,
      bank_code = ?, bank_account = ?, bank_holder = ?, qr_payload = ?, qr_label = ?,
      is_open = ?, updated_at = ?
     WHERE id = 'default'`,
  )
    .bind(
      String(body.name ?? 'YoDẻo').trim() || 'YoDẻo',
      body.phone ? String(body.phone).trim() : null,
      body.instagram ? String(body.instagram).trim() : null,
      body.threads ? String(body.threads).trim() : null,
      body.tagline ? String(body.tagline).trim() : null,
      body.delivery_area ? String(body.delivery_area).trim() : null,
      body.delivery_note ? String(body.delivery_note).trim() : null,
      Math.max(0, Number(body.freeship_km ?? 3)),
      Math.max(0, Number(body.shipping_fee_per_km ?? 5000)),
      body.bank_code ? String(body.bank_code).trim() : null,
      body.bank_account ? String(body.bank_account).replace(/\s/g, '') : null,
      body.bank_holder ? String(body.bank_holder).trim().toUpperCase() : null,
      body.qr_payload ? String(body.qr_payload).replace(/\s/g, '') : null,
      body.qr_label ? String(body.qr_label).trim() : null,
      body.is_open ? 1 : 0,
      nowIso,
    )
    .run()
  return json({ ok: true })
}

async function handleMediaGet(key: string, env: Env): Promise<Response> {
  if (!env.MEDIA) return err('R2 Media chưa được gắn', 404)
  const obj = await env.MEDIA.get(key)
  if (!obj) return err('Không tìm thấy tệp ảnh', 404)
  const headers = new Headers()
  obj.writeHttpMetadata?.(headers)
  if (!headers.has('content-type') && obj.httpMetadata?.contentType) {
    headers.set('content-type', obj.httpMetadata.contentType)
  }
  headers.set('cache-control', 'public, max-age=31536000, immutable')
  if (obj.httpEtag) headers.set('etag', obj.httpEtag)
  return new Response(obj.body, { headers })
}

async function handleMediaPut(key: string, request: Request, env: Env): Promise<Response> {
  if (!env.MEDIA) return err('R2 Media chưa được gắn trên Worker', 503)
  if (!/^[a-z0-9._/-]{1,120}$/i.test(key)) return err('Tên tệp không hợp lệ')
  const contentType = request.headers.get('content-type') || 'application/octet-stream'
  if (!/^image\/(jpeg|png|webp|avif)$/i.test(contentType)) return err('Chỉ hỗ trợ ảnh JPEG, PNG, WebP hoặc AVIF')
  const data = await request.arrayBuffer()
  if (data.byteLength === 0 || data.byteLength > 5 * 1024 * 1024) return err('Ảnh tối đa 5MB')
  await env.MEDIA.put(key, data, { httpMetadata: { contentType } })
  return json({ ok: true, url: `/api/yodeo/media/${key}` }, 201)
}

export async function handleYodeoWorkerRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method.toUpperCase()

  if (path === '/api/yodeo/health' && method === 'GET') {
    return json({ ok: true, runtime: 'cloudflare-workers-d1-r2' })
  }
  if (path === '/api/yodeo/menu' && method === 'GET') {
    return handleGetMenu(env)
  }
  if (path === '/api/yodeo/orders' && method === 'POST') {
    return handleSubmitOrder(request, env)
  }
  if (path === '/api/yodeo/orders/lookup' && method === 'GET') {
    return handleLookupOrder(url, env)
  }
  if (path.startsWith('/api/yodeo/media/') && method === 'GET') {
    return handleMediaGet(path.slice('/api/yodeo/media/'.length), env)
  }

  // Tuyến quản trị bảo vệ bằng Bearer YODEO_ADMIN_TOKEN
  if (path.startsWith('/api/yodeo/admin/')) {
    const denied = requireAdmin(request, env)
    if (denied) return denied

    if (path === '/api/yodeo/admin/overview' && method === 'GET') {
      return handleAdminOverview(env)
    }
    if (path.startsWith('/api/yodeo/admin/orders/') && method === 'PATCH') {
      return handleAdminUpdateOrder(path.slice('/api/yodeo/admin/orders/'.length), request, env)
    }
    if (path.startsWith('/api/yodeo/admin/products/') && method === 'PATCH') {
      return handleAdminUpdateProduct(path.slice('/api/yodeo/admin/products/'.length), request, env)
    }
    if (path === '/api/yodeo/admin/settings' && method === 'PATCH') {
      return handleAdminUpdateSettings(request, env)
    }
    if (path.startsWith('/api/yodeo/admin/media/') && method === 'PUT') {
      return handleMediaPut(path.slice('/api/yodeo/admin/media/'.length), request, env)
    }
    return err('Endpoint quản trị không tồn tại', 404)
  }

  if (env.ASSETS) {
    return env.ASSETS.fetch(request)
  }
  return err('Not Found', 404)
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleYodeoWorkerRequest(request, env)
  },
}
