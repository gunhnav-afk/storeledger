const AUTH_KEY = 'sapo_captured_auth'
const CFG_KEY = 'soxanh_config'

const $ = (id) => document.getElementById(id)

function yesterdayVN() {
  const ms = Date.now() + 7 * 3600_000 - 86400_000
  return new Date(ms).toISOString().slice(0, 10)
}

function decodeJwtExp(token) {
  const parts = String(token || '').trim().split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const payload = JSON.parse(atob(pad))
    return typeof payload.exp === 'number' ? payload.exp : null
  } catch {
    return null
  }
}

function formatVNTime(sec) {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(sec * 1000))
}

function splitRange(fromDate, toDate, stepDays = 7) {
  const out = []
  let cur = Date.parse(`${fromDate}T00:00:00Z`)
  const end = Date.parse(`${toDate}T00:00:00Z`)
  if (!Number.isFinite(cur) || !Number.isFinite(end) || cur > end) {
    throw new Error('Khoảng ngày không hợp lệ')
  }
  while (cur <= end) {
    const chunkEnd = Math.min(end, cur + (stepDays - 1) * 86400_000)
    out.push({
      from: new Date(cur).toISOString().slice(0, 10),
      to: new Date(chunkEnd).toISOString().slice(0, 10),
    })
    cur = chunkEnd + 86400_000
  }
  return out
}

function showMsg(text, isError = false) {
  const el = $('msg')
  el.className = isError ? 'err' : 'ok'
  el.textContent = text
}

async function inspectActiveSapoTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id || !tab.url?.startsWith('https://fnb.mysapo.vn/')) return null
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const stores = [window.localStorage, window.sessionStorage]
        for (const st of stores) {
          for (let i = 0; i < st.length; i++) {
            const k = st.key(i)
            const v = (st.getItem(k) || '').trim()
            if (v.startsWith('eyJ') && v.split('.').length === 3) {
              return { token: v, merchantId: '', sapoStoreId: '' }
            }
          }
        }
        return null
      },
    })
    return result || null
  } catch {
    return null
  }
}

async function getCapturedAuth() {
  const stored = await chrome.storage.local.get(AUTH_KEY)
  const current = stored[AUTH_KEY]
  if (current?.token) return current
  const fromTab = await inspectActiveSapoTab()
  if (fromTab?.token) {
    const next = { ...fromTab, capturedAt: Date.now() }
    await chrome.storage.local.set({ [AUTH_KEY]: next })
    return next
  }
  return null
}

async function getConfig() {
  const stored = await chrome.storage.local.get(CFG_KEY)
  return stored[CFG_KEY] || { url: '', key: '' }
}

async function callEdge(cfg, body) {
  if (!cfg.url || !cfg.key) throw new Error('Chưa nhập cấu hình kết nối Sổ Xanh ở mục Cài đặt bên dưới.')
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-extension-key': cfg.key,
    },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error) {
    throw new Error(data.error || `Lỗi HTTP ${res.status}`)
  }
  return data
}

function setBusy(busy) {
  for (const id of ['btnPushToken', 'btnReloadSapo', 'btnSyncYesterday', 'btnSyncRange', 'btnSaveCfg']) {
    $(id).disabled = busy
  }
}

async function refreshUI() {
  const auth = await getCapturedAuth()
  const cfg = await getConfig()
  $('cfgUrl').value = cfg.url || ''
  $('cfgKey').value = cfg.key || ''
  if (!cfg.url || !cfg.key) $('cfgDetails').open = true

  if (!auth?.token) {
    $('tokenStatus').textContent = 'Chưa bắt được x-fnb-token'
    $('tokenMeta').textContent = 'Hãy mở tab fnb.mysapo.vn/admin/orders và bấm "Tải lại tab Sapo để bắt token".'
    $('btnPushToken').disabled = true
    return
  }

  const exp = decodeJwtExp(auth.token)
  const expired = exp ? exp * 1000 <= Date.now() : false
  $('tokenStatus').textContent = expired ? 'Token Sapo vừa bắt đã hết hạn' : 'Đã sẵn sàng x-fnb-token'
  $('tokenMeta').textContent = [
    exp ? `Hết hạn: ${formatVNTime(exp)}` : null,
    auth.merchantId ? `Merchant: ${auth.merchantId}` : null,
    auth.sapoStoreId ? `Store: ${auth.sapoStoreId}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  $('btnPushToken').disabled = expired
}

$('bundleInput').addEventListener('input', () => {
  const raw = $('bundleInput').value.trim()
  if (!raw.startsWith('{')) return
  try {
    const parsed = JSON.parse(raw)
    if (parsed.url) $('cfgUrl').value = String(parsed.url).trim()
    if (parsed.key) $('cfgKey').value = String(parsed.key).trim()
  } catch {
    // ignore partial paste
  }
})

$('btnSaveCfg').addEventListener('click', async () => {
  const url = $('cfgUrl').value.trim()
  const key = $('cfgKey').value.trim()
  if (!url || !key) return showMsg('Nhập đủ URL Edge Function và Mã Extension', true)
  await chrome.storage.local.set({ [CFG_KEY]: { url, key } })
  $('bundleInput').value = ''
  $('cfgDetails').open = false
  showMsg('Đã lưu cài đặt trên máy này.')
})

$('btnReloadSapo').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id && tab.url?.startsWith('https://fnb.mysapo.vn/')) {
    await chrome.tabs.reload(tab.id)
    showMsg('Đang tải lại trang Sapo… mở lại Extension sau 2 giây.')
  } else {
    await chrome.tabs.create({ url: 'https://fnb.mysapo.vn/admin/orders' })
    showMsg('Đã mở tab Sapo FnB, hãy đăng nhập rồi mở lại Extension.')
  }
})

$('btnPushToken').addEventListener('click', async () => {
  setBusy(true)
  showMsg('Đang kiểm tra và gửi token lên Sổ Xanh…')
  try {
    const [auth, cfg] = await Promise.all([getCapturedAuth(), getConfig()])
    if (!auth?.token) throw new Error('Chưa có token Sapo')
    const res = await callEdge(cfg, {
      action: 'save_token',
      token: auth.token,
      merchant_id: auth.merchantId || undefined,
      sapo_store_id: auth.sapoStoreId || undefined,
    })
    showMsg(`Đã cập nhật token! Còn hạn đến ${formatVNTime(res.exp)}`)
  } catch (e) {
    showMsg(e.message || String(e), true)
  } finally {
    setBusy(false)
  }
})

async function runSync(fromDate, toDate) {
  setBusy(true)
  try {
    const cfg = await getConfig()
    const chunks = splitRange(fromDate, toDate, 7)
    let totalInserted = 0
    let totalUpdated = 0
    let totalFetched = 0
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i]
      showMsg(`Đang đồng bộ ${i + 1}/${chunks.length}: ${ch.from} → ${ch.to}…`)
      const res = await callEdge(cfg, {
        action: 'sync',
        from_date: ch.from,
        to_date: ch.to,
        trigger_source: 'extension',
      })
      totalFetched += res.fetched || 0
      totalInserted += res.inserted || 0
      totalUpdated += res.updated || 0
    }
    showMsg(`Xong! Đã xử lý ${totalFetched} đơn (${totalInserted} mới, ${totalUpdated} cập nhật).`)
  } catch (e) {
    showMsg(e.message || String(e), true)
  } finally {
    setBusy(false)
  }
}

$('btnSyncYesterday').addEventListener('click', () => {
  const y = yesterdayVN()
  void runSync(y, y)
})

$('btnSyncRange').addEventListener('click', () => {
  const from = $('fromDate').value
  const to = $('toDate').value
  if (!from || !to) return showMsg('Chọn đủ Từ ngày và Đến ngày', true)
  void runSync(from, to)
})

const y = yesterdayVN()
$('fromDate').value = y
$('toDate').value = y
void refreshUI()
