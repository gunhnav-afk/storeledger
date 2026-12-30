import { describe, expect, it, vi } from 'vitest'
import { callEdge, isSapoUrl, isUsableToken, parseBundle, resolveChunks, safeUrl } from './lib.mjs'

const jwt = (exp) => `e30.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.sig`
const edge = { url: 'https://abc.supabase.co/functions/v1/sapo-sync', key: 'k' }
const res = (status, body) => new Response(JSON.stringify(body), { status })

describe('sapo-token-bot', () => {
  it('chỉ tin trang https thuộc Sapo', () => {
    expect(isSapoUrl('https://fnb.mysapo.vn/admin/orders')).toBe(true)
    expect(isSapoUrl('https://accounts.sapo.vn/login')).toBe(true)
    expect(isSapoUrl('http://fnb.mysapo.vn/login')).toBe(false)
    expect(isSapoUrl('https://evilsapo.vn/login')).toBe(false)
    expect(isSapoUrl('https://sapo.vn.evil.com/login')).toBe(false)
  })

  it('bỏ query khỏi URL ghi log', () => {
    expect(safeUrl('https://accounts.sapo.vn/login?code=secret#x')).toBe('https://accounts.sapo.vn/login')
  })

  it('mặc định lấy 8 ngày tính đến hôm qua theo giờ VN', () => {
    // 19:15 UTC ngày 30/12 = 02:15 ngày 31/12 giờ VN
    expect(resolveChunks('', '', new Date('2026-12-30T19:15:00Z'))).toEqual([
      { from: '2026-12-23', to: '2026-12-29' },
      { from: '2026-12-30', to: '2026-12-30' },
    ])
  })

  it('nhận khoảng ngày tự chọn và báo lỗi khi sai', () => {
    expect(resolveChunks('2026-12-01', '2026-12-02')).toEqual([{ from: '2026-12-01', to: '2026-12-02' }])
    expect(() => resolveChunks('2026-12-05', '2026-12-02')).toThrow()
    expect(() => resolveChunks('2026-02-31', '2026-03-02')).toThrow()
  })

  it('đọc mã kết nối và từ chối mã sai', () => {
    expect(parseBundle(JSON.stringify(edge))).toEqual(edge)
    expect(() => parseBundle('abc')).toThrow('không phải JSON')
    expect(() => parseBundle('{"url":"https://evil.com/","key":"k"}')).toThrow()
  })

  it('loại token hết hạn hoặc không phải JWT', () => {
    expect(isUsableToken(jwt(2000), 1_000_000)).toBe(true)
    expect(isUsableToken(jwt(500), 1_000_000)).toBe(false)
    expect(isUsableToken('abc')).toBe(false)
  })

  it('thử lại khi lỗi 5xx, dừng ngay khi 401', async () => {
    const flaky = vi.fn().mockResolvedValueOnce(res(502, { error: 'x' })).mockResolvedValueOnce(res(200, { ok: true }))
    await expect(callEdge(edge, { action: 'sync' }, { fetchImpl: flaky, waitMs: 0 })).resolves.toEqual({ ok: true })
    expect(flaky).toHaveBeenCalledTimes(2)

    const denied = vi.fn().mockResolvedValue(res(401, { error: 'Sai mã' }))
    await expect(callEdge(edge, { action: 'sync' }, { fetchImpl: denied, waitMs: 0 })).rejects.toThrow('Sai mã')
    expect(denied).toHaveBeenCalledTimes(1)
  })
})
