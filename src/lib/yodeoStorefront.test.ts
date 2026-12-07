import { describe, expect, it } from 'vitest'
import {
  EMPTY_YODEO_CUSTOMER,
  YODEO_FALLBACK_MENU,
  YODEO_SHIPPING_HUBS,
  calculateShippingFee,
  formatYodeoPhone,
  instagramUrl,
  isExcludedFromYodeo,
  isYodeoHost,
  isYodeoOrderClosed,
  matchDirectHubKeyword,
  nextYodeoStatus,
  normalizeYodeoPhone,
  quoteShippingFromCoords,
  sanitizeYodeoMenu,
  threadsUrl,
  validYodeoPhone,
  yodeoCustomerIssues,
  yodeoOrderPayload,
  yodeoTransferNote,
} from './yodeoStorefront'

describe('yodeoStorefront', () => {
  it('recognizes YoDeo hosts only', () => {
    expect(isYodeoHost('yodeo.vercel.app')).toBe(true)
    expect(isYodeoHost('yodeo.sg')).toBe(true)
    expect(isYodeoHost('shop.yodeo.vn')).toBe(true)
    expect(isYodeoHost('hogifood.vercel.app')).toBe(false)
    expect(isYodeoHost('localhost')).toBe(false)
  })

  it('normalizes and validates Vietnam phone numbers', () => {
    expect(normalizeYodeoPhone('0984 932 183')).toBe('0984932183')
    expect(normalizeYodeoPhone('+84 984-932-183')).toBe('0984932183')
    expect(normalizeYodeoPhone('84984932183')).toBe('0984932183')
    expect(validYodeoPhone('0984 932 183')).toBe(true)
    expect(validYodeoPhone('01681234567')).toBe(true)
    expect(validYodeoPhone('12345')).toBe(false)
    expect(formatYodeoPhone('0984932183')).toBe('0984 932 183')
  })

  it('excludes Greek yogurt, whey, cacao, and flan items; keeps only 4 yogurt flavors and Set 4', () => {
    expect(isExcludedFromYodeo({ name: 'Ca cao', category: 'Sữa chua' })).toBe(true)
    expect(isExcludedFromYodeo({ name: 'Hũ làm quen 110gr', category: 'Sữa chua Hy Lạp' })).toBe(true)
    expect(isExcludedFromYodeo({ name: 'Flan truyền thống', category: 'Bánh flan' })).toBe(true)

    expect(isExcludedFromYodeo({ name: 'Truyền thống', category: 'Sữa chua' })).toBe(false)
    expect(isExcludedFromYodeo({ name: 'Matcha', category: 'Sữa chua' })).toBe(false)
    expect(isExcludedFromYodeo({ name: 'Phô mai', category: 'Sữa chua' })).toBe(false)
    expect(isExcludedFromYodeo({ name: 'Nếp cẩm', category: 'Sữa chua' })).toBe(false)

    const sanitized = sanitizeYodeoMenu({
      ...YODEO_FALLBACK_MENU,
      store: {
        ...YODEO_FALLBACK_MENU.store,
        set_prices: [
          ...YODEO_FALLBACK_MENU.store.set_prices,
          { size: 6, product_id: null, category: 'Sữa chua', price: 80000 },
        ],
      },
      items: [
        ...YODEO_FALLBACK_MENU.items,
        { id: 'bad-1', name: 'Ca cao', category: 'Sữa chua', price: 15000, mode: 'both' },
        { id: 'bad-2', name: 'Flan truyền thống', category: 'Bánh flan', price: 10000, mode: 'both' },
      ],
    })
    expect(sanitized.items).toHaveLength(4)
    expect(sanitized.items.find((i) => i.name === 'Truyền thống')?.price).toBe(13000)
    expect(sanitized.store.set_prices.every((r) => r.size === 4)).toBe(true)
  })

  it('calculates shipping fee from PHM Tower Q7 and Tan Thoi Nhat 01 Q12 with 3km freeship', () => {
    expect(calculateShippingFee(0.5, 3, 5000)).toBe(0)
    expect(calculateShippingFee(3.0, 3, 5000)).toBe(0)
    expect(calculateShippingFee(3.5, 3, 5000)).toBe(10000)
    expect(calculateShippingFee(6.0, 3, 5000)).toBe(15000)
    expect(calculateShippingFee(8.0, 3, 5000)).toBe(25000)

    // Near PHM Tower Q.7 -> freeship from q7 hub
    const nearQ7 = quoteShippingFromCoords(10.731, 106.721)
    expect(nearQ7.hub.id).toBe('q7')
    expect(nearQ7.isFree).toBe(true)
    expect(nearQ7.fee).toBe(0)

    // Near Tân Thới Nhất 01 Q.12 -> freeship from q12 hub
    const nearQ12 = quoteShippingFromCoords(10.831, 106.621)
    expect(nearQ12.hub.id).toBe('q12')
    expect(nearQ12.isFree).toBe(true)
    expect(nearQ12.fee).toBe(0)

    // District 1 Ben Thanh -> > 3km from Q7, charges distance fee
    const d1 = quoteShippingFromCoords(10.772, 106.698)
    expect(d1.hub.id).toBe('q7')
    expect(d1.isFree).toBe(false)
    expect(d1.fee).toBeGreaterThanOrEqual(10000)

    expect(matchDirectHubKeyword('08 Hoàng Văn Thái, Quận 7')?.id).toBe('q7')
    expect(matchDirectHubKeyword('120 Tân Thới Nhất 01, Q.12')?.id).toBe('q12')
    expect(YODEO_SHIPPING_HUBS).toHaveLength(2)
  })

  it('validates retail customer form fields and enforces advance transfer >= 500k', () => {
    const emptyIssues = yodeoCustomerIssues(EMPTY_YODEO_CUSTOMER, 55000)
    expect(emptyIssues.name).toBeTruthy()
    expect(emptyIssues.phone).toBeTruthy()
    expect(emptyIssues.address).toBeTruthy()

    const validCustomer = {
      name: 'Nguyễn Minh Anh',
      phone: '0984 932 183',
      address: '123 Nguyễn Thị Minh Khai, Q.1, TP.HCM',
      note: 'Gọi trước 10 phút',
      payment: 'cash' as const,
    }
    expect(yodeoCustomerIssues(validCustomer, 150000)).toEqual({})
    expect(yodeoCustomerIssues(validCustomer, 500000).payment).toBeTruthy()
    expect(yodeoCustomerIssues({ ...validCustomer, payment: 'transfer' }, 500000)).toEqual({})
  })

  it('builds transfer memo, IG/Threads links, and payload with shipping distance', () => {
    expect(yodeoTransferNote('yd26340a7k2', '0984 932 183')).toBe('YODEO YD26340A7K2 0984932183')
    expect(instagramUrl('@yodeo.sg')).toBe('https://instagram.com/yodeo.sg')
    expect(threadsUrl('@yodeo.sg')).toBe('https://www.threads.net/@yodeo.sg')

    const shipping = quoteShippingFromCoords(10.772, 106.698)
    const payload = yodeoOrderPayload(
      [
        { kind: 'set', key: '4|a:4', size: 4, mix: { a: 4 }, qty: 1, unitPrice: 50000 },
        { kind: 'single', key: 'p|b', productId: 'b', qty: 2, unitPrice: 15000 },
      ],
      {
        name: '  Trần Thu Hà  ',
        phone: '+84 984 932 183',
        address: '  45 Lê Lợi, Q.1  ',
        note: '',
        payment: 'transfer',
      },
      shipping,
    )
    expect(payload).toEqual({
      name: 'Trần Thu Hà',
      phone: '0984932183',
      address: '45 Lê Lợi, Q.1',
      note: null,
      payment: 'transfer',
      shipping_hub: shipping.hub.name,
      shipping_distance_km: shipping.distanceKm,
      lines: [
        { kind: 'set', size: 4, mix: { a: 4 }, qty: 1 },
        { kind: 'single', product_id: 'b', qty: 2 },
      ],
    })
  })

  it('tracks order status transitions for transfer and cash flows', () => {
    expect(nextYodeoStatus('new', 'transfer')).toBe('confirmed')
    expect(nextYodeoStatus('confirmed', 'transfer')).toBe('paid')
    expect(nextYodeoStatus('paid', 'transfer')).toBe('shipping')
    expect(nextYodeoStatus('shipping', 'transfer')).toBe('delivered')
    expect(isYodeoOrderClosed('delivered', 'transfer')).toBe(true)

    expect(nextYodeoStatus('confirmed', 'cash')).toBe('shipping')
    expect(nextYodeoStatus('shipping', 'cash')).toBe('delivered')
    expect(nextYodeoStatus('delivered', 'cash')).toBe('paid')
    expect(isYodeoOrderClosed('paid', 'cash')).toBe(true)
  })
})
