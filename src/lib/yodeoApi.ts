// Lớp gọi API thống nhất cho YoDẻo:
// - Khi chạy trên Cloudflare Workers (VITE_YODEO_BACKEND=cloudflare hoặc có VITE_YODEO_API_BASE): gọi Worker REST API + D1 + R2 (không cần Supabase).
// - Khi chạy trong Sổ Xanh: dùng dynamic import sang yodeoSupabase để bản build Cloudflare không kéo theo @supabase/supabase-js.
import type {
  YodeoOrderLookup,
  YodeoOrderRow,
  YodeoOrderStatus,
  YodeoPlacedOrder,
  YodeoProductRow,
  YodeoPublicMenu,
  YodeoSettingsRow,
} from '../types/yodeo'

const apiBase = ((import.meta.env.VITE_YODEO_API_BASE as string | undefined) ?? '').trim().replace(/\/$/, '')
export const isCloudflareYodeo =
  import.meta.env.VITE_YODEO_BACKEND === 'cloudflare' || apiBase.length > 0

export type ApiResult<T> = {
  data: T | null
  error: { code?: string; message: string; status?: number } | null
}

async function cfFetch<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const res = await fetch(`${apiBase}${path}`, init)
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) {
    return {
      data: null,
      error: {
        status: res.status,
        message: typeof payload?.error === 'string' ? payload.error : `Lỗi máy chủ (${res.status})`,
      },
    }
  }
  return { data: payload as T, error: null }
}

export async function fetchYodeoMenu(signal?: AbortSignal): Promise<ApiResult<YodeoPublicMenu>> {
  if (isCloudflareYodeo) {
    return cfFetch<YodeoPublicMenu>('/api/yodeo/menu', { signal })
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const query = yodeoSupabase.rpc('get_yodeo_menu')
  const { data, error } = signal ? await query.abortSignal(signal) : await query
  return {
    data: data ?? null,
    error: error ? { code: error.code, message: error.message } : null,
  }
}

export async function submitYodeoOrderApi(orderPayload: unknown): Promise<ApiResult<YodeoPlacedOrder>> {
  if (isCloudflareYodeo) {
    return cfFetch<YodeoPlacedOrder>('/api/yodeo/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(orderPayload),
    })
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const { data, error } = await yodeoSupabase.rpc('submit_yodeo_order', { p_order: orderPayload })
  return {
    data: data ?? null,
    error: error ? { code: error.code, message: error.message } : null,
  }
}

export async function lookupYodeoOrderApi(code: string, phone: string): Promise<ApiResult<YodeoOrderLookup>> {
  if (isCloudflareYodeo) {
    const q = new URLSearchParams({ code, phone })
    return cfFetch<YodeoOrderLookup>(`/api/yodeo/orders/lookup?${q}`)
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const { data, error } = await yodeoSupabase.rpc('lookup_yodeo_order', { p_code: code, p_phone: phone })
  return {
    data: data ?? null,
    error: error ? { code: error.code, message: error.message } : null,
  }
}

export type YodeoAdminOverview = {
  orders: YodeoOrderRow[]
  products: YodeoProductRow[]
  settings: YodeoSettingsRow | null
}

function adminHeaders(token?: string): Record<string, string> {
  return token ? { authorization: `Bearer ${token}`, 'content-type': 'application/json' } : { 'content-type': 'application/json' }
}

export async function fetchYodeoAdminOverview(adminToken?: string): Promise<ApiResult<YodeoAdminOverview>> {
  if (isCloudflareYodeo) {
    return cfFetch<YodeoAdminOverview>('/api/yodeo/admin/overview', {
      headers: adminHeaders(adminToken),
    })
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const [oRes, pRes, sRes] = await Promise.all([
    yodeoSupabase.from('yodeo_orders').select('*').order('created_at', { ascending: false }).limit(200),
    yodeoSupabase.from('yodeo_products').select('*').order('sort_order').order('name'),
    yodeoSupabase.from('yodeo_settings').select('*').eq('id', 'default').maybeSingle(),
  ])
  const err = oRes.error ?? pRes.error ?? sRes.error
  if (err) return { data: null, error: { code: err.code, message: err.message } }
  return {
    data: {
      orders: oRes.data ?? [],
      products: pRes.data ?? [],
      settings: sRes.data ?? null,
    },
    error: null,
  }
}

export async function updateYodeoOrderStatusApi(
  id: string,
  status: YodeoOrderStatus,
  adminToken?: string,
): Promise<ApiResult<{ ok: boolean }>> {
  if (isCloudflareYodeo) {
    return cfFetch<{ ok: boolean }>(`/api/yodeo/admin/orders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: adminHeaders(adminToken),
      body: JSON.stringify({ status }),
    })
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const { error } = await yodeoSupabase.from('yodeo_orders').update({ status }).eq('id', id)
  return error ? { data: null, error: { code: error.code, message: error.message } } : { data: { ok: true }, error: null }
}

export async function toggleYodeoProductSoldOutApi(
  id: string,
  isSoldOut: boolean,
  adminToken?: string,
): Promise<ApiResult<{ ok: boolean }>> {
  if (isCloudflareYodeo) {
    return cfFetch<{ ok: boolean }>(`/api/yodeo/admin/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: adminHeaders(adminToken),
      body: JSON.stringify({ is_sold_out: isSoldOut }),
    })
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const { error } = await yodeoSupabase.from('yodeo_products').update({ is_sold_out: isSoldOut }).eq('id', id)
  return error ? { data: null, error: { code: error.code, message: error.message } } : { data: { ok: true }, error: null }
}

export async function saveYodeoSettingsApi(
  patch: Partial<Omit<YodeoSettingsRow, 'id' | 'updated_at'>>,
  adminToken?: string,
): Promise<ApiResult<{ ok: boolean }>> {
  if (isCloudflareYodeo) {
    return cfFetch<{ ok: boolean }>('/api/yodeo/admin/settings', {
      method: 'PATCH',
      headers: adminHeaders(adminToken),
      body: JSON.stringify(patch),
    })
  }
  const { yodeoSupabase } = await import('./yodeoSupabase')
  const { error } = await yodeoSupabase.from('yodeo_settings').update(patch).eq('id', 'default')
  return error ? { data: null, error: { code: error.code, message: error.message } } : { data: { ok: true }, error: null }
}
