// Chạy bởi .github/workflows/sapo-sync.yml. Cách cài secrets: xem README.md cùng thư mục.
import { chromium } from 'playwright-core'
import { decodeJwtExp } from '../../supabase/functions/sapo-sync/lib.ts'
import { callEdge, captureToken, githubIdToken, probeStaffForm, resolveChunks } from './lib.mjs'

const EDGE_URL = 'https://azzhgwqtiiutuctqdtxv.supabase.co/functions/v1/sapo-sync'

function mask(value) {
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`)
}

async function main() {
  if (process.env.PROBE_STAFF === 'true') {
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      console.log(`Form nhân viên: ${(await probeStaffForm(browser)).replace(/\s+/g, ' ')}`)
    } finally {
      await browser.close()
    }
    return
  }

  const chunks = resolveChunks(process.env.FROM_DATE, process.env.TO_DATE)
  const edge = { url: EDGE_URL, getIdToken: githubIdToken }

  const { username, password } = await callEdge(edge, { action: 'get_login' })
  mask(password)
  mask(username)

  console.log('1/3 Đăng nhập Sapo và lấy token…')
  const browser = await chromium.launch({ channel: 'chrome' })
  let token
  try {
    token = await captureToken(browser, { username, password })
  } finally {
    await browser.close()
  }
  mask(token)
  const daysLeft = (decodeJwtExp(token) - Date.now() / 1000) / 86400
  console.log(`    Token còn hạn ${daysLeft.toFixed(1)} ngày`)

  // Không gửi merchant/store ID: Edge Function dùng ID đã cấu hình trong Vault, tránh lấy nhầm chi nhánh khác.
  console.log('2/3 Lưu token vào Sổ Xanh…')
  await callEdge(edge, { action: 'save_token', token })

  console.log('3/3 Đồng bộ hoá đơn…')
  for (const { from, to } of chunks) {
    await callEdge(edge, { action: 'sync', from_date: from, to_date: to })
    // Không in số đơn: log Actions công khai nếu repo công khai. Xem số liệu ở lịch sử đồng bộ trên Sổ Xanh.
    console.log(`    ${from} → ${to}: OK`)
  }
  console.log('Xong.')
}

main().catch((e) => {
  const message = e instanceof Error ? e.message : String(e)
  console.error(process.env.GITHUB_ACTIONS ? `::error::${message.replace(/\r?\n/g, ' ')}` : message)
  process.exitCode = 1
})
