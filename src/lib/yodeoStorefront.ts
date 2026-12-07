// Logic kinh doanh & tính phí giao hàng theo khoảng cách cho trang bán lẻ YoDẻo (/yodeo, yodeo.*).
import {
  LARGE_ORDER_TRANSFER_THRESHOLD,
  requiresAdvanceTransfer,
  type CartLine,
} from './storefront'
import type { YodeoMenuItem, YodeoOrderStatus, YodeoPublicMenu } from '../types/yodeo'

export const YODEO_ORIGIN = 'https://yodeo.vercel.app'
export const YODEO_LOGO = '/shop/yodeo-logo.png'
export const YODEO_DEFAULT_PHONE = '0984 932 183'
export const YODEO_DEFAULT_IG = 'yodeo.sg'
export const YODEO_DEFAULT_THREADS = 'yodeo.sg'
export const YODEO_SET_SIZE = 4 as const
export const YODEO_DEFAULT_FREESHIP_KM = 3
export const YODEO_DEFAULT_FEE_PER_KM = 5000

export const isYodeoHost = (hostname: string) => /yodeo/i.test(hostname)

export const instagramUrl = (handle: string) => `https://instagram.com/${handle.trim().replace(/^@/, '')}`
export const threadsUrl = (handle: string) => `https://www.threads.net/@${handle.trim().replace(/^@/, '')}`

export type YodeoShippingHub = {
  id: 'q7' | 'q12'
  name: string
  shortName: string
  lat: number
  lng: number
}

// 2 điểm bắt đầu giao hàng của YoDẻo tại TP.HCM (Freeship bán kính <= 3km)
export const YODEO_SHIPPING_HUBS: readonly YodeoShippingHub[] = [
  {
    id: 'q7',
    name: '08 Hoàng Văn Thái, Quận 7',
    shortName: '08 Hoàng Văn Thái Q.7',
    lat: 10.7285,
    lng: 106.7195,
  },
  {
    id: 'q12',
    name: 'Tân Thới Nhất 01, Quận 12',
    shortName: 'Tân Thới Nhất 01 Q.12',
    lat: 10.8297,
    lng: 106.6194,
  },
] as const

export type YodeoShippingQuote = {
  hub: YodeoShippingHub
  distanceKm: number
  fee: number
  isFree: boolean
  source: 'gps' | 'address' | 'keyword'
}

export const YODEO_STATUS_LABEL: Record<YodeoOrderStatus, string> = {
  new: 'Mới đặt',
  confirmed: 'Đã xác nhận',
  paid: 'Đã thanh toán',
  shipping: 'Đang giao',
  delivered: 'Hoàn tất',
  cancelled: 'Đã huỷ',
}

export const YODEO_STATUS_STEPS: YodeoOrderStatus[] = ['new', 'confirmed', 'paid', 'shipping', 'delivered']

const TRANSFER_NEXT: Partial<Record<YodeoOrderStatus, YodeoOrderStatus>> = {
  new: 'confirmed',
  confirmed: 'paid',
  paid: 'shipping',
  shipping: 'delivered',
}
const CASH_NEXT: Partial<Record<YodeoOrderStatus, YodeoOrderStatus>> = {
  new: 'confirmed',
  confirmed: 'shipping',
  shipping: 'delivered',
  delivered: 'paid',
}

export const nextYodeoStatus = (status: YodeoOrderStatus, payment: 'transfer' | 'cash'): YodeoOrderStatus | undefined =>
  (payment === 'transfer' ? TRANSFER_NEXT : CASH_NEXT)[status]

export const isYodeoOrderClosed = (status: YodeoOrderStatus, payment: 'transfer' | 'cash') =>
  status === 'cancelled' || !nextYodeoStatus(status, payment)

export type YodeoCustomer = {
  name: string
  phone: string
  address: string
  note: string
  payment: 'transfer' | 'cash'
}

export const EMPTY_YODEO_CUSTOMER: YodeoCustomer = {
  name: '',
  phone: '',
  address: '',
  note: '',
  payment: 'transfer',
}

// Chuẩn hoá SĐT Việt Nam: giữ 9–12 chữ số bắt đầu bằng 0 (hỗ trợ cả 10 số lẫn 11 số cũ, +84 / 84)
export function normalizeYodeoPhone(raw: string): string {
  let cleaned = raw.trim().replace(/[^\d+]/g, '')
  if (cleaned.startsWith('+84')) cleaned = `0${cleaned.slice(3)}`
  else if (/^84\d{8,10}$/.test(cleaned)) cleaned = `0${cleaned.slice(2)}`
  return cleaned.replace(/[^\d]/g, '')
}

export const validYodeoPhone = (raw: string) => /^0\d{8,11}$/.test(normalizeYodeoPhone(raw))

export function formatYodeoPhone(raw: string): string {
  const digits = normalizeYodeoPhone(raw)
  if (digits.length === 10 || digits.length === 11) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`
  }
  return raw.trim()
}

export type YodeoCustomerField = 'name' | 'phone' | 'address' | 'note' | 'payment'

export function yodeoCustomerIssues(c: YodeoCustomer, total = 0): Partial<Record<YodeoCustomerField, string>> {
  const out: Partial<Record<YodeoCustomerField, string>> = {}
  const name = c.name.trim()
  const address = c.address.trim()
  const note = c.note.trim()

  if (!name) out.name = 'Nhập họ và tên người nhận'
  else if (name.length < 2) out.name = 'Tên người nhận tối thiểu 2 ký tự'
  else if (name.length > 80) out.name = 'Tên người nhận tối đa 80 ký tự'

  if (!c.phone.trim()) out.phone = 'Nhập số điện thoại liên hệ'
  else if (!validYodeoPhone(c.phone)) out.phone = 'Số điện thoại chưa đúng (vd: 0984 932 183)'

  if (!address) out.address = 'Nhập địa chỉ giao hàng'
  else if (address.length < 5) out.address = 'Nhập rõ số nhà, tên đường và phường/quận'
  else if (address.length > 240) out.address = 'Địa chỉ tối đa 240 ký tự'

  if (note.length > 300) out.note = 'Ghi chú tối đa 300 ký tự'

  if (c.payment === 'cash' && requiresAdvanceTransfer(total)) {
    out.payment = `Đơn từ ${new Intl.NumberFormat('vi-VN').format(LARGE_ORDER_TRANSFER_THRESHOLD)}đ bạn chuyển khoản trước giúp YoDẻo nhé`
  }
  return out
}

export function yodeoTransferNote(code: string, phone: string): string {
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const cleanPhone = normalizeYodeoPhone(phone)
  return ['YODEO', cleanCode, cleanPhone].filter(Boolean).join(' ')
}

export function yodeoOrderPayload(lines: CartLine[], c: YodeoCustomer, shipping: YodeoShippingQuote | null = null) {
  return {
    name: c.name.trim(),
    phone: normalizeYodeoPhone(c.phone),
    address: c.address.trim(),
    note: c.note.trim() || null,
    payment: c.payment,
    shipping_hub: shipping?.hub.name ?? null,
    shipping_distance_km: shipping ? shipping.distanceKm : null,
    lines: lines.map((l) =>
      l.kind === 'set'
        ? { kind: 'set', size: l.size, mix: l.mix, qty: l.qty }
        : { kind: 'single', product_id: l.productId, qty: l.qty },
    ),
  }
}

const stripAccents = (v: string) =>
  v.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd')

// Tính khoảng cách đường chim bay (km) bằng công thức Haversine
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 6371 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

// Hệ số đường thực tế nội thành TP.HCM (~1.25x đường chim bay), làm tròn 0.1 km
export function estimateRoadKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return Math.round(haversineKm(lat1, lng1, lat2, lng2) * 1.25 * 10) / 10
}

export function calculateShippingFee(
  distanceKm: number,
  freeshipKm = YODEO_DEFAULT_FREESHIP_KM,
  feePerKm = YODEO_DEFAULT_FEE_PER_KM,
): number {
  if (distanceKm <= freeshipKm) return 0
  const raw = (distanceKm - freeshipKm) * feePerKm
  return Math.max(10000, Math.round(raw / 1000) * 1000)
}

export function quoteShippingFromCoords(
  lat: number,
  lng: number,
  freeshipKm = YODEO_DEFAULT_FREESHIP_KM,
  feePerKm = YODEO_DEFAULT_FEE_PER_KM,
  source: 'gps' | 'address' = 'address',
): YodeoShippingQuote {
  let bestHub = YODEO_SHIPPING_HUBS[0]
  let bestDist = estimateRoadKm(lat, lng, bestHub.lat, bestHub.lng)
  for (const hub of YODEO_SHIPPING_HUBS.slice(1)) {
    const dist = estimateRoadKm(lat, lng, hub.lat, hub.lng)
    if (dist < bestDist) {
      bestHub = hub
      bestDist = dist
    }
  }
  const fee = calculateShippingFee(bestDist, freeshipKm, feePerKm)
  return { hub: bestHub, distanceKm: bestDist, fee, isFree: fee === 0, source }
}

// Nhận diện nhanh khi khách ở ngay 2 điểm giao YoDẻo (không cần gọi geocode)
export function matchDirectHubKeyword(address: string): YodeoShippingHub | null {
  const n = stripAccents(address)
  if (
    n.includes('08 hoang van thai') ||
    n.includes('8 hoang van thai') ||
    n.includes('hoang van thai') ||
    n.includes('phm tower') ||
    n.includes('pmh tower') ||
    n.includes('phu my hung tower')
  ) {
    return YODEO_SHIPPING_HUBS[0]
  }
  if (
    n.includes('tan thoi nhat 01') ||
    n.includes('tan thoi nhat 1') ||
    n.includes('ttn 01') ||
    n.includes('ttn01') ||
    n.includes('ttn 1')
  ) {
    return YODEO_SHIPPING_HUBS[1]
  }
  return null
}

// Chuyển toạ độ GPS thành địa chỉ dễ đọc để tự điền vào ô Địa chỉ nhận hàng
export async function reverseGeocodeYodeoCoords(lat: number, lng: number): Promise<string | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&accept-language=vi&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as {
      display_name?: string
      address?: Record<string, string | undefined>
    }
    const a = data.address
    if (a) {
      const road = [a.house_number, a.road].filter(Boolean).join(' ')
      const area = a.suburb || a.quarter || a.neighbourhood || a.village
      const district = a.city_district || a.county || a.district
      const city = a.city || a.state
      const short = [road, area, district, city].filter(Boolean).join(', ')
      if (short.length >= 5) return short
    }
    return data.display_name?.trim() || null
  } catch {
    return null
  }
}

// Định vị địa chỉ giao hàng tại TP.HCM qua OpenStreetMap Nominatim để tính khoảng cách & phí ship
export async function quoteShippingForAddress(
  address: string,
  freeshipKm = YODEO_DEFAULT_FREESHIP_KM,
  feePerKm = YODEO_DEFAULT_FEE_PER_KM,
  signal?: AbortSignal,
): Promise<YodeoShippingQuote | null> {
  const trimmed = address.trim()
  if (trimmed.length < 5) return null

  const directHub = matchDirectHubKeyword(trimmed)
  if (directHub) {
    return { hub: directHub, distanceKm: 0.5, fee: 0, isFree: true, source: 'keyword' }
  }

  const normalized = stripAccents(trimmed)
  const query =
    normalized.includes('ho chi minh') || normalized.includes('hcm') || normalized.includes('sai gon')
      ? trimmed
      : `${trimmed}, Hồ Chí Minh, Việt Nam`

  const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=vn&limit=1&q=${encodeURIComponent(query)}`
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) return null
  const rows = (await res.json()) as { lat?: string; lon?: string }[]
  const first = rows[0]
  if (!first?.lat || !first?.lon) return null
  const lat = Number(first.lat)
  const lng = Number(first.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null

  return quoteShippingFromCoords(lat, lng, freeshipKm, feePerKm, 'address')
}

// Chặn tuyệt đối Sữa chua Hy Lạp, Ca cao và Bánh flan trên thực đơn YoDẻo
export function isExcludedFromYodeo(item: Pick<YodeoMenuItem, 'name' | 'category'>): boolean {
  const combined = stripAccents(`${item.category ?? ''} ${item.name}`)
  return (
    combined.includes('hy lap') ||
    combined.includes('hi lap') ||
    combined.includes('whey') ||
    combined.includes('lam quen') ||
    combined.includes('tri ky') ||
    combined.includes('ca cao') ||
    combined.includes('cacao') ||
    combined.includes('socola') ||
    combined.includes('flan')
  )
}

export function sanitizeYodeoMenu(menu: YodeoPublicMenu): YodeoPublicMenu {
  const items = menu.items.filter((item) => !isExcludedFromYodeo(item))
  const validIds = new Set(items.map((item) => item.id))
  const setPrices = menu.store.set_prices.filter(
    (r) => r.size === YODEO_SET_SIZE && (!r.product_id || validIds.has(r.product_id)),
  )
  return {
    store: {
      ...menu.store,
      freeship_km: Number(menu.store.freeship_km ?? YODEO_DEFAULT_FREESHIP_KM),
      shipping_fee_per_km: Number(menu.store.shipping_fee_per_km ?? YODEO_DEFAULT_FEE_PER_KM),
      set_prices: setPrices,
    },
    items,
  }
}

export function yodeoFlavorTint(name: string): { bg: string; dot: string } {
  const n = stripAccents(name)
  if (n.includes('matcha')) return { bg: '#e8f4e8', dot: '#4f8a5b' }
  if (n.includes('nep cam')) return { bg: '#f2ebf6', dot: '#7c5389' }
  if (n.includes('pho mai')) return { bg: '#fdf5dc', dot: '#d49a2a' }
  return { bg: '#eaf4fc', dot: '#204e8c' }
}

// Thực đơn mặc định YoDẻo: chỉ 4 vị Sữa chua dẻo, hỗ trợ cả mua lẻ và Set 4 hũ
export const YODEO_FALLBACK_MENU: YodeoPublicMenu = {
  store: {
    name: 'YoDẻo',
    phone: YODEO_DEFAULT_PHONE,
    instagram: YODEO_DEFAULT_IG,
    threads: YODEO_DEFAULT_THREADS,
    tagline: 'Sữa chua dẻo ủ tươi mỗi ngày — mua lẻ hoặc chọn set 4 hũ tự phối vị, giao nhanh tận nơi.',
    delivery_area: 'Freeship 3km quanh 08 Hoàng Văn Thái (Q.7) & Tân Thới Nhất 01 (Q.12)',
    delivery_note: 'Freeship trong bán kính 3km từ 08 Hoàng Văn Thái (Quận 7) và Tân Thới Nhất 01 (Quận 12). Ngoài 3km tính phí ship theo khoảng cách thực tế.',
    freeship_km: YODEO_DEFAULT_FREESHIP_KM,
    shipping_fee_per_km: YODEO_DEFAULT_FEE_PER_KM,
    is_open: true,
    bank: null,
    pay: null,
    set_prices: [
      { size: 4, product_id: 'yd-sc-truyenthong', category: null, price: 50000 },
      { size: 4, product_id: null, category: 'Sữa chua', price: 55000 },
    ],
    disabled_categories: [],
  },
  items: [
    {
      id: 'yd-sc-truyenthong',
      slug: 'sua-chua-truyen-thong',
      name: 'Truyền thống',
      category: 'Sữa chua',
      description: 'Vị sữa tươi nguyên bản, dẻo mịn, chua thanh béo dịu',
      price: 13000,
      mode: 'both',
      image_x: 50,
      image_y: 68,
      image_zoom: 1,
      sold_out: false,
      sort_order: 10,
    },
    {
      id: 'yd-sc-matcha',
      slug: 'sua-chua-matcha',
      name: 'Matcha',
      category: 'Sữa chua',
      description: 'Vị Matcha Đài Loan thơm dịu, đậm vị trà xanh',
      price: 15000,
      mode: 'both',
      image_x: 50,
      image_y: 56,
      image_zoom: 1,
      sold_out: false,
      sort_order: 20,
    },
    {
      id: 'yd-sc-phomai',
      slug: 'sua-chua-pho-mai',
      name: 'Phô mai',
      category: 'Sữa chua',
      description: 'Béo thơm mịn mượt làm từ bột phô mai nhập khẩu',
      price: 15000,
      mode: 'both',
      image_x: 50,
      image_y: 30,
      image_zoom: 1,
      sold_out: false,
      sort_order: 30,
    },
    {
      id: 'yd-sc-nepcam',
      slug: 'sua-chua-nep-cam',
      name: 'Nếp cẩm',
      category: 'Sữa chua',
      description: 'Nếp cẩm dẻo thơm nấu mềm quyện sữa chua dẻo mịn',
      price: 15000,
      mode: 'both',
      image_x: 0,
      image_y: 45,
      image_zoom: 1,
      sold_out: false,
      sort_order: 40,
    },
  ],
}

const YODEO_CACHE_KEY = 'yodeo_public_menu_v2'

export function getCachedYodeoMenu(storage?: { getItem: (k: string) => string | null }): YodeoPublicMenu | null {
  const s = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null)
  if (!s) return null
  try {
    const raw = s.getItem(YODEO_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { ts: number; data: YodeoPublicMenu }
    if (parsed?.data?.store && Array.isArray(parsed?.data?.items) && parsed.data.items.length > 0) {
      return sanitizeYodeoMenu(parsed.data)
    }
    return null
  } catch {
    return null
  }
}

export function setCachedYodeoMenu(menu: YodeoPublicMenu, storage?: { setItem: (k: string, v: string) => void }): void {
  const s = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null)
  if (!s) return
  try {
    s.setItem(YODEO_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: menu }))
  } catch {
    // Bỏ qua khi bộ nhớ đầy hoặc chế độ ẩn danh
  }
}

export function clearCachedYodeoMenu(storage?: { removeItem: (k: string) => void }): void {
  const s = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : null)
  if (!s) return
  try {
    s.removeItem(YODEO_CACHE_KEY)
  } catch {
    // Bỏ qua
  }
}
