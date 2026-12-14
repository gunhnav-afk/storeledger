import { describe, expect, it } from 'vitest'
import {
  compareInvoicesByDate,
  decodeJwtExp,
  mapSapoOrderToInvoice,
  mapSapoOrdersToInvoices,
  splitDateRange,
  unixToVNLocal,
  vnDayRangeUnix,
  yesterdayVN,
  type SapoOrder,
} from '../../supabase/functions/sapo-sync/lib'

describe('sapo-sync date & JWT helpers', () => {
  it('converts Unix seconds to Asia/Ho_Chi_Minh local datetime', () => {
    // 2026-12-14 00:00:00 +07:00 == 2026-12-13 17:00:00Z == 1797181200
    expect(unixToVNLocal(1797181200)).toBe('2026-12-14 00:00:00')
    expect(unixToVNLocal(null)).toBeNull()
    expect(unixToVNLocal(0)).toBeNull()
  })

  it('computes yesterday in VN timezone at 03:00 AM VN (20:00 UTC)', () => {
    const cronAt3amVN = new Date('2026-12-14T20:00:00Z') // 2026-12-15 03:00 +07:00
    expect(yesterdayVN(cronAt3amVN)).toBe('2026-12-14')
  })

  it('computes exact VN day Unix bounds [00:00:00, 23:59:59]', () => {
    const r = vnDayRangeUnix('2026-12-14')
    expect(unixToVNLocal(r.from)).toBe('2026-12-14 00:00:00')
    expect(unixToVNLocal(r.to)).toBe('2026-12-14 23:59:59')
    expect(r.to - r.from).toBe(86399)
    expect(() => vnDayRangeUnix('2026-02-30')).toThrow('Ngày không hợp lệ')
  })

  it('splits multi-month range into 7-day chunks', () => {
    const chunks = splitDateRange('2026-11-01', '2026-12-14', 7)
    expect(chunks[0]).toEqual({ from: '2026-11-01', to: '2026-11-07' })
    expect(chunks[chunks.length - 1]).toEqual({ from: '2026-12-13', to: '2026-12-14' })
    expect(chunks).toHaveLength(7)
  })

  it('decodes JWT exp safely', () => {
    const payload = btoa(JSON.stringify({ sub: '102988', exp: 1797824186 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(decodeJwtExp(`hdr.${payload}.sig`)).toBe(1797824186)
    expect(decodeJwtExp('not-a-jwt')).toBeNull()
  })
})

describe('mapSapoOrderToInvoice', () => {
  const baseOrder = (over: Partial<SapoOrder> = {}): SapoOrder => ({
    server_id: 326872173,
    name: 'T41373',
    status: 'completed',
    financial_status: 'paid',
    deleted: false,
    cancelled: null,
    voided: null,
    order_type: 'at_store',
    dine_type: 'take_away',
    order_time: 1797241378,
    client_time: 1797241843,
    created_on: 1797241844,
    total_item_price: 85000,
    total_discount: 0,
    total_price: 85000,
    payments: [{ receipt_number: '100002900', payment_method_name: 'Tiền mặt', payment_status: 'success', client_time: 1797241843 }],
    shipment: null,
    ...over,
  })

  it('maps take_away at_store cash order to in_store using receipt_number as invoice_code', () => {
    const row = mapSapoOrderToInvoice(baseOrder())
    expect(row).toEqual({
      invoice_code: '100002900',
      status: 'Đã thanh toán',
      source: 'Mang về',
      payment_method: 'Tiền mặt',
      channel: 'in_store',
      revenue_date: '2026-12-14',
      created_time: '2026-12-14 16:42:58',
      paid_time: '2026-12-14 16:50:43',
      goods_total: 85000,
      discount: 0,
      total_paid: 85000,
    })
  })

  it('maps ShopeeFood order to shopeefood channel', () => {
    const row = mapSapoOrderToInvoice(
      baseOrder({
        name: 'P75829',
        dine_type: 'channel',
        order_type: 'shopeefood',
        total_item_price: 75000,
        total_price: 75000,
        payments: [{ receipt_number: '600002889', payment_method_name: 'ShopeeFood', payment_status: 'success', client_time: 1797178281 }],
        shipment: { shipping_method_type: 'shopeefood', shipping_method_name: 'ShopeeFood' },
      }),
    )
    expect(row?.invoice_code).toBe('600002889')
    expect(row?.channel).toBe('shopeefood')
    expect(row?.source).toBe('ShopeeFood')
    expect(row?.payment_method).toBe('ShopeeFood')
  })

  it('maps qr_order dine_in order to in_store with QR Order source', () => {
    const row = mapSapoOrderToInvoice(
      baseOrder({
        name: 'E76736',
        dine_type: 'dine_in',
        order_type: 'qr_order',
        payments: [
          { receipt_number: '600002894', payment_method_name: 'Tiền mặt', payment_status: 'success', client_time: 1797181171 },
          { receipt_number: '600002894', payment_method_name: 'Chuyển khoản', payment_status: 'success', client_time: 1797181171 },
        ],
      }),
    )
    expect(row?.invoice_code).toBe('600002894')
    expect(row?.channel).toBe('in_store')
    expect(row?.source).toBe('QR Order')
    expect(row?.payment_method).toBe('Tiền mặt, Chuyển khoản')
  })

  it('maps cancelled/deleted orders to Đã hủy (falling back to server_id if no receipt_number) and skips unpaid open orders', () => {
    const cancelled = mapSapoOrderToInvoice(baseOrder({ server_id: 999111, name: 'E999', status: 'cancelled', payments: [] }))
    expect(cancelled?.invoice_code).toBe('999111')
    expect(cancelled?.status).toBe('Đã hủy')
    expect(cancelled?.paid_time).toBeNull()

    const { invoices, skipped } = mapSapoOrdersToInvoices([
      baseOrder({ name: 'OPEN1', status: 'open', financial_status: 'unpaid' }),
      baseOrder({ payments: [{ receipt_number: '100002900', payment_method_name: 'Tiền mặt', payment_status: 'success', client_time: 1797241843 }] }),
      baseOrder({ payments: [{ receipt_number: '100002900', payment_method_name: 'Tiền mặt', payment_status: 'success', client_time: 1797241843 }], total_price: 90000 }),
    ])
    expect(skipped).toBe(1)
    expect(invoices).toHaveLength(1)
    expect(invoices[0].total_paid).toBe(90000)
  })
})

describe('compareInvoicesByDate', () => {
  it('identifies missing and changed invoices per day', () => {
    const sapo = [
      {
        invoice_code: 'A1',
        status: 'Đã thanh toán' as const,
        source: 'Tại nhà hàng',
        payment_method: 'Tiền mặt',
        channel: 'in_store' as const,
        revenue_date: '2026-12-01',
        created_time: '2026-12-01 11:00:00',
        paid_time: '2026-12-01 11:05:00',
        goods_total: 100000,
        discount: 0,
        total_paid: 100000,
      },
      {
        invoice_code: 'A2',
        status: 'Đã hủy' as const,
        source: 'Tại nhà hàng',
        payment_method: 'Tiền mặt',
        channel: 'in_store' as const,
        revenue_date: '2026-12-02',
        created_time: '2026-12-02 12:00:00',
        paid_time: null,
        goods_total: 50000,
        discount: 0,
        total_paid: 50000,
      },
    ]
    const existing = [
      { ...sapo[1], status: 'Đã thanh toán' as const }, // changed from paid -> cancelled on Sapo
    ]
    const report = compareInvoicesByDate(sapo, existing, '2026-12-01', '2026-12-02')
    expect(report[0]).toMatchObject({ date: '2026-12-01', sapoPaidCount: 1, soxanhPaidCount: 0, missingCodes: ['A1'], changedCodes: [] })
    expect(report[1]).toMatchObject({ date: '2026-12-02', sapoCancelledCount: 1, soxanhPaidCount: 1, missingCodes: [], changedCodes: ['A2'] })
  })
})
