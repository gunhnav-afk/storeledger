import '../styles/yodeo.css'
import { YODEO_LOGO } from '../lib/yodeoStorefront'

export function YodeoLoading() {
  return (
    <div className="yodeo yd-loading-screen" role="status">
      <div className="yd-loading-card">
        <img src={YODEO_LOGO} alt="YoDẻo" width={84} height={84} />
        <h2>Đang mở thực đơn YoDẻo…</h2>
        <p>Sữa chua dẻo nhà làm ủ tươi mỗi ngày</p>
      </div>
    </div>
  )
}
