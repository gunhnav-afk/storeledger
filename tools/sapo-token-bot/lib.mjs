// Bot lấy x-fnb-token bằng trình duyệt ẩn rồi gọi Edge Function sapo-sync. Không bao giờ in token / mật khẩu ra log.
import { decodeJwtExp, GITHUB_OIDC_AUDIENCE, splitDateRange, yesterdayVN } from '../../supabase/functions/sapo-sync/lib.ts'

export const ORDERS_URL = 'https://fnb.mysapo.vn/admin/orders'
export const LOOKBACK_DAYS = 8

const USERNAME_HINT = /user|email|phone|login|account|tài khoản|điện thoại|đăng nhập/i
// Khớp cả dòng để không bấm nhầm "Đăng nhập bằng Google".
const SUBMIT_TEXT = /^\s*(đăng nhập|log ?in|sign ?in|tiếp tục|tiếp theo|continue|next)\s*$/i
// Trang chờ của Sapo FnB chỉ có nút này, bấm vào mới tới form tài khoản.
const SSO_TEXT = /sapo sso/i
const LOGIN_PATH = /login|signin|sign-in|dang-nhap|auth/i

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

async function visibleInputs(page) {
  const out = []
  for (const el of await page.locator('input').all()) {
    const type = ((await el.getAttribute('type', { timeout: 2000 })) || 'text').toLowerCase()
    if (!['text', 'email', 'tel', 'password'].includes(type) || !(await el.isVisible())) continue
    const hint = await el.evaluate((n) => [n.name, n.id, n.placeholder, n.autocomplete].join(' '), null, { timeout: 2000 })
    out.push({ el, type, hint })
  }
  return out
}

// Mô tả form khi lỗi để chỉnh bot theo trang thật. Không đọc giá trị ô nhập vì log có thể công khai.
export async function describePage(page) {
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

// Ưu tiên bấm nút: form không có nút submit chuẩn thì phím Enter không có tác dụng.
async function submit(page, input) {
  const button = page.getByRole('button', { name: SUBMIT_TEXT }).first()
  if (await button.isVisible()) {
    const ready = await button.click({ trial: true, timeout: 10_000 }).then(() => true, () => false)
    if (!ready) throw new LoginFormError('Đã điền form nhưng nút đăng nhập vẫn khoá, CHƯA gửi được mật khẩu')
    await button.click({ timeout: 5000 })
  } else await input.press('Enter', { timeout: 5000 })
}

// Chỉ xem form ở tab Nhân viên của trang đăng nhập, không điền gì.
export async function probeStaffForm(browser) {
  const page = await browser.newPage({ locale: 'vi-VN' })
  await page.goto(ORDERS_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  await page.getByText('Nhân viên', { exact: true }).first().click({ timeout: 20_000 })
  await page.waitForTimeout(6000)
  const scripts = await page.evaluate(() => [...document.scripts].map((n) => n.src).filter((u) => /captcha|turnstile|challenges/i.test(u)).map((u) => u.split('?')[0]))
  return `${await describePage(page)} ## script chống bot: ${scripts.join(', ') || 'không thấy'}`
}

export async function captureToken(browser, opts) {
  const { username, password, ordersUrl = ORDERS_URL, isTrusted = isSapoUrl, timeoutMs = 90_000 } = opts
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

    const deadline = Date.now() + timeoutMs
    let userSent = false
    let passSent = false
    let reopened = false
    let ssoClicks = 0
    let passSentAt = 0
    // Quá nửa thời gian mà chưa gửi được mật khẩu thì dừng sớm.
    while (!token && Date.now() < (passSent ? deadline : deadline - timeoutMs / 2)) {
      try {
        const inputs = await visibleInputs(page)
        const pass = inputs.find((i) => i.type === 'password')
        const texts = inputs.filter((i) => i.type !== 'password')
        const user = texts.find((i) => USERNAME_HINT.test(i.hint)) ?? (texts.length === 1 ? texts[0] : undefined)
        const onLogin = Boolean(pass) || LOGIN_PATH.test(new URL(page.url()).pathname)
        if (onLogin && !isTrusted(page.url())) throw new UntrustedPageError(page.url())

        if (pass && !passSent) {
          if (user) await user.el.fill(username, { timeout: 5000 })
          else if (!userSent) throw new LoginFormError('Không nhận ra ô tài khoản trên trang đăng nhập Sapo')
          await pass.el.fill(password, { timeout: 5000 })
          // Đánh dấu trước khi gửi: chỉ thử mật khẩu một lần, tránh bị Sapo khoá tài khoản.
          passSent = true
          passSentAt = Date.now()
          await submit(page, pass.el)
        } else if (!pass && user && onLogin && !userSent) {
          await user.el.fill(username, { timeout: 5000 })
          userSent = true
          await submit(page, user.el)
        } else if (!inputs.length && onLogin && ssoClicks < 2 && (await page.getByRole('button', { name: SSO_TEXT }).first().isVisible())) {
          ssoClicks++
          await page.getByRole('button', { name: SSO_TEXT }).first().click({ timeout: 5000 })
          await page.waitForTimeout(2000)
        } else if (passSent && !onLogin && !reopened && Date.now() - passSentAt > 10_000) {
          // Đăng nhập xong nhưng Sapo đưa về trang khác, chưa gọi API: mở lại trang đơn hàng.
          reopened = true
          await open()
        }
      } catch (e) {
        if (e instanceof UntrustedPageError || e instanceof LoginFormError) throw e
        // Trang đang chuyển hướng giữa chừng: thử lại ở vòng sau.
      }
      if (!token) await page.waitForTimeout(500)
    }
    if (token) return token

    const stillLogin = await page.locator('input[type=password]:visible').count().catch(() => 0)
    const notice = await page.locator('[role=alert], [class*=error i], [class*=toast i]').allInnerTexts().catch(() => [])
    console.log(`    Thông báo trên trang: ${notice.join(' | ').replace(/\s+/g, ' ').slice(0, 300) || '(không có)'}`)
    console.log(`    Cấu trúc trang: ${(await describePage(page)).replace(/\s+/g, ' ')}`)
    throw new Error(
      stillLogin && passSent
        ? `Đã gửi mật khẩu nhưng Sapo không cho vào (sai tài khoản/mật khẩu, hoặc đòi captcha/OTP). Trang: ${safeUrl(page.url())}`
        : `Hết thời gian chờ mà không thấy x-fnb-token (đã gửi mật khẩu: ${passSent ? 'có' : 'chưa'}). Trang: ${safeUrl(page.url())}`,
    )
  } finally {
    await context.close()
  }
}

class LoginFormError extends Error {}
class UntrustedPageError extends Error {
  constructor(url) {
    super(`Trang đăng nhập không thuộc Sapo, dừng để không lộ mật khẩu: ${safeUrl(url)}`)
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
