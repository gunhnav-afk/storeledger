// Bot lấy x-fnb-token bằng trình duyệt ẩn rồi gọi Edge Function sapo-sync. Không bao giờ in token / mật khẩu ra log.
import { decodeJwtExp, GITHUB_OIDC_AUDIENCE, splitDateRange, yesterdayVN } from '../../supabase/functions/sapo-sync/lib.ts'

export const ORDERS_URL = 'https://fnb.mysapo.vn/admin/orders'
export const LOOKBACK_DAYS = 8

// Chỉ gõ mật khẩu trên trang https của Sapo.
export function isSapoUrl(raw) {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' && /(^|\.)(mysapo|sapo)\.vn$/.test(u.hostname)
  } catch {
    return false
  }
}

// URL để ghi log: bỏ query/hash vì có thể chứa mã đăng nhập.
export function safeUrl(raw) {
  try {
    const u = new URL(raw)
    return u.origin + u.pathname
  } catch {
    return '(không rõ)'
  }
}

// Thẻ định danh do GitHub ký, sống vài phút; workflow cần quyền id-token: write.
export async function githubIdToken(env = process.env, fetchImpl = fetch) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (!url || !bearer) throw new Error('Không có thẻ định danh GitHub: bot chỉ chạy được trong GitHub Actions')
  const res = await fetchImpl(`${url}&audience=${GITHUB_OIDC_AUDIENCE}`, {
    headers: { authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(30_000),
  })
  const value = res.ok ? (await res.json()).value : null
  if (!value) throw new Error(`GitHub không cấp thẻ định danh (HTTP ${res.status})`)
  return value
}

// Mặc định: LOOKBACK_DAYS ngày gần nhất tính đến hôm qua, để tự bù những ngày bị lỡ.
export function resolveChunks(fromInput, toInput, now = new Date()) {
  const to = toInput?.trim() || yesterdayVN(now)
  const from =
    fromInput?.trim() ||
    new Date(Date.parse(`${to}T00:00:00Z`) - (LOOKBACK_DAYS - 1) * 86400_000).toISOString().slice(0, 10)
  return splitDateRange(from, to, 7)
}

export function isUsableToken(token, nowMs = Date.now()) {
  const exp = decodeJwtExp(token)
  return exp !== null && exp * 1000 > nowMs
}

// Mô tả form khi lỗi để chỉnh bot theo trang thật. Không đọc giá trị ô nhập vì log có thể công khai.
async function describePage(page) {
  const parts = []
  for (const frame of page.frames()) {
    const items = await frame
      .evaluate(() =>
        [...document.querySelectorAll('input, button, [role=button], a, iframe')].slice(0, 40).map((n) => {
          const shown = n.getClientRects().length > 0 ? '' : ' (ẩn)'
          const attrs = ['type', 'name', 'id', 'placeholder', 'autocomplete', 'role']
            .filter((a) => n.getAttribute(a))
            .map((a) => `${a}=${n.getAttribute(a)}`)
          const text = n.tagName === 'INPUT' ? '' : (n.textContent || '').trim().slice(0, 40)
          return `${n.tagName.toLowerCase()}[${attrs.join(' ')}]${text ? ` "${text}"` : ''}${shown}`
        }),
      )
      .catch(() => [])
    parts.push(`${safeUrl(frame.url())}: ${items.join(' | ') || '(trống)'}`)
  }
  return parts.join(' ## ')
}

// Đăng nhập ở tab "Nhân viên" (form riêng trên fnb.mysapo.vn, không qua SSO). Chỉ gửi mật khẩu đúng một lần để không bị khoá tài khoản.
async function loginAsStaff(page, { ownerPhone, username, password, isTrusted }) {
  await page.getByText('Nhân viên', { exact: true }).first().click({ timeout: 20_000 })
  if (!isTrusted(page.url())) throw new Error(`Trang đăng nhập không thuộc Sapo, dừng để không lộ mật khẩu: ${safeUrl(page.url())}`)
  await page.getByPlaceholder('Số điện thoại chủ cửa hàng').fill(ownerPhone, { timeout: 10_000 })
  await page.getByPlaceholder('Tên đăng nhập').fill(username, { timeout: 5000 })
  await page.getByPlaceholder('Mật khẩu').fill(password, { timeout: 5000 })
  const button = page.getByRole('button', { name: 'Đăng nhập', exact: true })
  await button.click({ trial: true, timeout: 10_000 }).catch(() => {
    throw new Error('Đã điền form nhưng nút đăng nhập vẫn khoá, CHƯA gửi được mật khẩu')
  })
  await button.click({ timeout: 5000 })
}

export async function captureToken(browser, opts) {
  const { ordersUrl = ORDERS_URL, isTrusted = isSapoUrl, timeoutMs = 60_000 } = opts
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', serviceWorkers: 'block' })
  try {
    const apiOrigin = new URL(ordersUrl).origin
    let token = ''
    context.on('request', (req) => {
      const value = req.headers()['x-fnb-token']?.trim()
      if (value && new URL(req.url()).origin === apiOrigin && isUsableToken(value)) token = value
    })

    const page = await context.newPage()
    const open = () => page.goto(ordersUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await open().catch(open)
    try {
      await loginAsStaff(page, { ...opts, isTrusted })
    } catch (e) {
      console.log(`    Cấu trúc trang: ${(await describePage(page)).replace(/\s+/g, ' ')}`)
      throw e
    }

    const onLogin = async () =>
      /\/login/.test(new URL(page.url()).pathname) || (await page.getByPlaceholder('Mật khẩu').isVisible().catch(() => false))
    const start = Date.now()
    let reopened = false
    while (!token && Date.now() - start < timeoutMs) {
      if (!reopened && Date.now() - start > 10_000 && !(await onLogin())) {
        // Đã vào nhưng Sapo đưa về trang khác, chưa gọi API: mở lại trang đơn hàng.
        reopened = true
        await open().catch(() => {})
      }
      await page.waitForTimeout(500)
    }
    if (token) return token

    if (await onLogin()) {
      const notice = await page.locator('[role=alert], [class*=error i], [class*=toast i]').allInnerTexts().catch(() => [])
      console.log(`    Thông báo trên trang: ${notice.join(' | ').replace(/\s+/g, ' ').slice(0, 300) || '(không có)'}`)
      console.log(`    Cấu trúc trang: ${(await describePage(page)).replace(/\s+/g, ' ')}`)
      throw new Error('Đã bấm Đăng nhập nhưng Sapo không cho vào: sai số điện thoại chủ quán / tên đăng nhập / mật khẩu, hoặc bị đòi xác minh')
    }
    throw new Error(`Đã đăng nhập nhưng không thấy x-fnb-token (tài khoản có quyền xem Đơn hàng chưa?). Trang: ${safeUrl(page.url())}`)
  } finally {
    await context.close()
  }
}

// Lưu token và đồng bộ đều ghi đè theo dữ liệu Sapo nên gọi lại an toàn khi lỗi mạng / 5xx.
export async function callEdge({ url, getIdToken }, body, { fetchImpl = fetch, retries = 2, waitMs = 5000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let error
    let retryable = true
    try {
      const idToken = await getIdToken()
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-github-oidc': idToken },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(150_000),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.ok) return data
      retryable = res.status >= 500
      error = new Error(`sapo-sync (${body.action}) HTTP ${res.status}: ${data?.error ?? 'phản hồi không hợp lệ'}`)
    } catch (e) {
      error = new Error(`sapo-sync (${body.action}) lỗi mạng: ${e instanceof Error ? e.message : e}`)
    }
    if (!retryable || attempt >= retries) throw error
    await new Promise((r) => setTimeout(r, waitMs))
  }
}
