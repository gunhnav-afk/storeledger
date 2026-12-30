// Chạy bởi .github/workflows/sapo-sync.yml. Cách cài secrets: xem README.md cùng thư mục.
import { chromium } from 'playwright-core'
import { decodeJwtExp } from '../../supabase/functions/sapo-sync/lib.ts'
import { callEdge, captureToken, parseBundle, resolveChunks } from './lib.mjs'

function requireEnv(name) {
  const value = process.env[name]
  if (!value?.trim()) throw new Error(`Thiếu secret ${name} (GitHub → Settings → Secrets and variables → Actions)`)
  return value
}

const mask = (value) => process.env.GITHUB_ACTIONS && console.log(`::add-mask::${value}`)

async function main() {
  const username = requireEnv('SAPO_USERNAME').trim()
  const password = requireEnv('SAPO_PASSWORD')
  // LOGIN_ONLY: chỉ thử đăng nhập và lấy token, không ghi gì vào Sổ Xanh.
  const loginOnly = process.env.LOGIN_ONLY === 'true'
  const edge = loginOnly ? null : parseBundle(requireEnv('SOXANH_EXTENSION_BUNDLE'))
  if (edge) mask(edge.key)
  const chunks = resolveChunks(process.env.FROM_DATE, process.env.TO_DATE)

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

  if (!edge) {
    console.log('Thử đăng nhập THÀNH CÔNG. Chưa lưu token, chưa đồng bộ.')
    return
  }

  // Không gửi merchant/store ID: Edge Function dùng ID đã cấu hình trong Vault, tránh lấy nhầm chi nhánh khác.
  console.log('2/3 Lưu token vào Sổ Xanh…')
  await callEdge(edge, { action: 'save_token', token })

  console.log('3/3 Đồng bộ hoá đơn…')
  for (const { from, to } of chunks) {
    await callEdge(edge, { action: 'sync', from_date: from, to_date: to, trigger_source: 'extension' })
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
