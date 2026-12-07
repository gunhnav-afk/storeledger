import { describe, expect, it } from 'vitest'
import { handleYodeoWorkerRequest, type D1Database, type D1PreparedStatement, type Env, type R2Bucket } from './worker'

function createMockEnv(): Env {
  const settings = {
    id: 'default',
    name: 'YoDẻo',
    phone: '0984 932 183',
    instagram: 'yodeo.sg',
    threads: 'yodeo.sg',
    tagline: 'Sữa chua dẻo ủ tươi mỗi ngày',
    delivery_area: 'Freeship 3km quanh 08 Hoàng Văn Thái (Q.7) & Tân Thới Nhất 01 (Q.12)',
    delivery_note: 'Freeship 3km',
    freeship_km: 3,
    shipping_fee_per_km: 5000,
    bank_code: null,
    bank_account: null,
    bank_holder: null,
    qr_payload: null,
    qr_label: null,
    is_open: 1,
    disabled_categories: '[]',
    updated_at: '2026-12-07T00:00:00.000Z',
  }

  const products = [
    { id: 'yd-sc-truyenthong', slug: 'sua-chua-truyen-thong', name: 'Truyền thống', category: 'Sữa chua', description: 'Nguyên bản', price: 13000, sale_mode: 'both', image_url: null, image_x: 50, image_y: 68, image_zoom: 1, sort_order: 10, is_active: 1, is_sold_out: 0, created_at: '2026-12-07T00:00:00.000Z', updated_at: '2026-12-07T00:00:00.000Z' },
    { id: 'yd-sc-matcha', slug: 'sua-chua-matcha', name: 'Matcha', category: 'Sữa chua', description: 'Matcha Đài Loan', price: 15000, sale_mode: 'both', image_url: null, image_x: 50, image_y: 56, image_zoom: 1, sort_order: 20, is_active: 1, is_sold_out: 0, created_at: '2026-12-07T00:00:00.000Z', updated_at: '2026-12-07T00:00:00.000Z' },
  ]

  const setPrices = [
    { id: 'yd-set4-tt', set_size: 4, product_id: 'yd-sc-truyenthong', category: null, price: 50000 },
    { id: 'yd-set4-mix', set_size: 4, product_id: null, category: 'Sữa chua', price: 55000 },
  ]

  const orders: Array<Record<string, unknown>> = []
  const media = new Map<string, { body: ArrayBuffer; contentType: string }>()

  const db: D1Database = {
    prepare(query: string): D1PreparedStatement {
      let args: unknown[] = []
      const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
          args = values
          return stmt
        },
        async first<T>() {
          if (query.includes('FROM yodeo_settings')) return settings as unknown as T
          if (query.includes('SELECT COUNT(*) AS cnt FROM yodeo_orders')) {
            const cnt = orders.filter((o) => o.customer_phone === args[0]).length
            return { cnt } as unknown as T
          }
          if (query.includes('SELECT 1 FROM yodeo_orders WHERE code')) {
            return (orders.some((o) => o.code === args[0]) ? { 1: 1 } : null) as unknown as T
          }
          if (query.includes('SELECT * FROM yodeo_orders WHERE code = ? AND customer_phone = ?')) {
            return (orders.find((o) => o.code === args[0] && o.customer_phone === args[1]) ?? null) as unknown as T
          }
          return null
        },
        async all<T>() {
          if (query.includes('FROM yodeo_products')) return { results: products as unknown as T[] }
          if (query.includes('FROM yodeo_set_prices')) return { results: setPrices as unknown as T[] }
          if (query.includes('FROM yodeo_orders')) return { results: orders as unknown as T[] }
          return { results: [] }
        },
        async run() {
          if (query.startsWith('INSERT INTO yodeo_orders')) {
            orders.push({
              id: args[0],
              code: args[1],
              customer_name: args[2],
              customer_phone: args[3],
              delivery_address: args[4],
              note: args[5],
              payment: args[6],
              lines: args[7],
              subtotal: args[8],
              shipping_hub: args[9],
              shipping_distance_km: args[10],
              shipping_fee: args[11],
              total: args[12],
              status: 'new',
              created_at: args[13],
              updated_at: args[14],
            })
          } else if (query.startsWith('UPDATE yodeo_orders SET status')) {
            const target = orders.find((o) => o.id === args[2])
            if (target) target.status = args[0]
          } else if (query.startsWith('UPDATE yodeo_products SET is_sold_out')) {
            const target = products.find((p) => p.id === args[2])
            if (target) target.is_sold_out = Number(args[0])
          }
          return { success: true }
        },
      }
      return stmt
    },
  }

  const r2: R2Bucket = {
    async get(key) {
      const item = media.get(key)
      if (!item) return null
      return { body: item.body, httpMetadata: { contentType: item.contentType } }
    },
    async put(key, value, opts) {
      media.set(key, {
        body: value as ArrayBuffer,
        contentType: opts?.httpMetadata?.contentType ?? 'application/octet-stream',
      })
    },
  }

  return { DB: db, MEDIA: r2, YODEO_ADMIN_TOKEN: 'secret-token-123' }
}

describe('Cloudflare Worker (D1 + R2) for YoDeo', () => {
  it('returns menu from D1 with 13k Truyen thong and Set 4 prices', async () => {
    const env = createMockEnv()
    const res = await handleYodeoWorkerRequest(new Request('https://yodeo.workers.dev/api/yodeo/menu'), env)
    expect(res.status).toBe(200)
    const data = (await res.json()) as { store: { name: string; freeship_km: number }; items: { name: string; price: number }[] }
    expect(data.store.name).toBe('YoDẻo')
    expect(data.store.freeship_km).toBe(3)
    expect(data.items[0].price).toBe(13000)
  })

  it('creates order with mixed Set 4 + single item, computes shipping fee server-side, and supports lookup', async () => {
    const env = createMockEnv()
    const createRes = await handleYodeoWorkerRequest(
      new Request('https://yodeo.workers.dev/api/yodeo/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Nguyễn Minh Anh',
          phone: '0984 932 183',
          address: '123 Nguyễn Thị Minh Khai, Q.1',
          payment: 'transfer',
          shipping_hub: '08 Hoàng Văn Thái, Quận 7',
          shipping_distance_km: 6.0,
          lines: [
            { kind: 'set', size: 4, mix: { 'yd-sc-truyenthong': 2, 'yd-sc-matcha': 2 }, qty: 1 },
            { kind: 'single', product_id: 'yd-sc-truyenthong', qty: 2 },
          ],
        }),
      }),
      env,
    )
    expect(createRes.status).toBe(201)
    const created = (await createRes.json()) as { code: string; subtotal: number; shipping_fee: number; total: number }
    expect(created.code).toMatch(/^YD\d{5}[A-Z0-9]{4}$/)
    // 55000 (Set 4 mix) + 2*13000 (single) = 81000; 6km - 3km = 3km * 5000 = 15000 ship
    expect(created.subtotal).toBe(81000)
    expect(created.shipping_fee).toBe(15000)
    expect(created.total).toBe(96000)

    const lookupRes = await handleYodeoWorkerRequest(
      new Request(`https://yodeo.workers.dev/api/yodeo/orders/lookup?code=${created.code}&phone=0984932183`),
      env,
    )
    const looked = (await lookupRes.json()) as { code: string; total: number; status: string }
    expect(looked.code).toBe(created.code)
    expect(looked.total).toBe(96000)
    expect(looked.status).toBe('new')
  })

  it('protects admin routes with Bearer token and serves R2 media', async () => {
    const env = createMockEnv()
    const unauth = await handleYodeoWorkerRequest(new Request('https://yodeo.workers.dev/api/yodeo/admin/overview'), env)
    expect(unauth.status).toBe(401)

    const auth = await handleYodeoWorkerRequest(
      new Request('https://yodeo.workers.dev/api/yodeo/admin/overview', {
        headers: { authorization: 'Bearer secret-token-123' },
      }),
      env,
    )
    expect(auth.status).toBe(200)

    const putRes = await handleYodeoWorkerRequest(
      new Request('https://yodeo.workers.dev/api/yodeo/admin/media/banner.png', {
        method: 'PUT',
        headers: { authorization: 'Bearer secret-token-123', 'content-type': 'image/png' },
        body: new Uint8Array([137, 80, 78, 71]),
      }),
      env,
    )
    expect(putRes.status).toBe(201)

    const getRes = await handleYodeoWorkerRequest(new Request('https://yodeo.workers.dev/api/yodeo/media/banner.png'), env)
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get('content-type')).toBe('image/png')
  })
})
