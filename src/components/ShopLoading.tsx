export function ShopLoading() {
  return (
    <div className="shop shop-loading-screen" role="status">
      <div className="shop-loading-card">
        <img src="/shop/hogi-logo.png" alt="" width={80} height={80} />
        <h2>Đang tải thực đơn…</h2>
      </div>
    </div>
  )
}
