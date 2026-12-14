// Tự động bắt header x-fnb-token, x-merchant-id, x-store-id mỗi khi trình duyệt gọi API trên fnb.mysapo.vn/admin/*
const STORAGE_KEY = 'sapo_captured_auth'

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!details.requestHeaders) return
    let token = ''
    let merchantId = ''
    let sapoStoreId = ''
    for (const h of details.requestHeaders) {
      const name = (h.name || '').toLowerCase()
      if (name === 'x-fnb-token' && h.value) token = h.value.trim()
      else if (name === 'x-merchant-id' && h.value) merchantId = h.value.trim()
      else if (name === 'x-store-id' && h.value) sapoStoreId = h.value.trim()
    }
    if (!token) return
    chrome.storage.local.set({
      [STORAGE_KEY]: {
        token,
        merchantId,
        sapoStoreId,
        capturedAt: Date.now(),
      },
    })
  },
  { urls: ['https://fnb.mysapo.vn/admin/*'] },
  ['requestHeaders'],
)
