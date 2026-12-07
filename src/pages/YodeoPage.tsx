import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { fetchYodeoMenu } from '../lib/yodeoApi'
import { useToast } from '../lib/toast'
import { YodeoLoading } from '../components/YodeoLoading'
import { YodeoCartModal } from '../components/YodeoCartModal'
import { YodeoOrderLookupModal } from '../components/YodeoOrderLookupModal'
import { PopNumber, ShopMotion } from '../components/ShopMotion'
import { SOFT_SPRING, SPRING } from '../lib/shopMotion'
import { frameStyle } from '../lib/productImage'
import {
  addSet,
  cartCount,
  cartSummary,
  cartTotal,
  changeMix,
  flavorNote,
  flavorTitle,
  isSoldOut,
  lineTitle,
  menuImage,
  mixCount,
  mixLabel,
  refreshCart,
  selectable,
  setLineQty,
  setPrice,
  setPriceHints,
  setSingleQty,
  singleQty,
  soldOutLast,
  telLink,
  unitOf,
  zaloLink,
  type CartLine,
  type MenuItem,
  type Mix,
} from '../lib/storefront'
import {
  YODEO_DEFAULT_IG,
  YODEO_DEFAULT_PHONE,
  YODEO_DEFAULT_THREADS,
  YODEO_FALLBACK_MENU,
  YODEO_LOGO,
  YODEO_SET_SIZE,
  getCachedYodeoMenu,
  instagramUrl,
  sanitizeYodeoMenu,
  setCachedYodeoMenu,
  threadsUrl,
  yodeoFlavorTint,
} from '../lib/yodeoStorefront'
import type { YodeoPlacedOrder, YodeoPublicMenu } from '../types/yodeo'
import '../styles/yodeo.css'

const vnd = (v: number) => `${new Intl.NumberFormat('vi-VN').format(v)}đ`
const REFRESH_MS = 60_000

const HERO_SLIDES = [
  { src: '/shop/truyenthong.jpg', title: 'Sữa chua Truyền thống', sub: 'Vị sữa tươi nguyên bản, dẻo mịn béo dịu', pos: '50% 66%' },
  { src: '/shop/matcha.jpg', title: 'Sữa chua Matcha', sub: 'Vị Matcha Đài Loan thơm dịu, đậm vị trà xanh', pos: '50% 58%' },
  { src: '/shop/phomai.jpg', title: 'Sữa chua Phô mai', sub: 'Béo thơm mịn mượt từ bột phô mai nhập khẩu', pos: '50% 35%' },
  { src: '/shop/nepcam.jpg', title: 'Sữa chua Nếp cẩm', sub: 'Nếp cẩm dẻo thơm quyện sữa chua dẻo mịn', pos: '20% 48%' },
]

function isMissingRpcError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  return err.code === '42883' || err.code === 'PGRST202' || /get_yodeo_menu/i.test(err.message ?? '')
}

export function YodeoPage() {
  const cached = useMemo(() => getCachedYodeoMenu(), [])
  const [menu, setMenu] = useState<YodeoPublicMenu | null | undefined>(cached ?? undefined)
  const [loading, setLoading] = useState(() => !cached)
  const [error, setError] = useState(false)
  const [isPreviewMode, setIsPreviewMode] = useState(false)
  const [slideIndex, setSlideIndex] = useState(0)

  // Chế độ đặt hàng: 'set' (Set 4 hũ tự chọn vị) hoặc 'single' (Mua lẻ từng hũ)
  const [orderMode, setOrderMode] = useState<'set' | 'single'>('set')
  const [cart, setCart] = useState<CartLine[]>([])
  const [mix, setMix] = useState<Mix>({})
  const [copies, setCopies] = useState(1)
  const [cartOpen, setCartOpen] = useState(false)
  const [lookupOpen, setLookupOpen] = useState(false)
  const [lastPlaced, setLastPlaced] = useState<{ code: string; phone: string } | null>(null)

  const requestRef = useRef<AbortController | null>(null)
  const cartRef = useRef<CartLine[]>([])
  const toast = useToast()

  useEffect(() => {
    cartRef.current = cart
  }, [cart])

  const load = useCallback(async () => {
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    try {
      const { data, error: rpcError } = await fetchYodeoMenu(request.signal)
      if (request.signal.aborted) return

      if (rpcError) {
        if (isMissingRpcError(rpcError)) {
          setError(false)
          setIsPreviewMode(true)
          setMenu(YODEO_FALLBACK_MENU)
          return
        }
        setError(true)
        return
      }

      setError(false)
      setIsPreviewMode(false)
      const next = data ? sanitizeYodeoMenu(data) : null
      setMenu(next)
      if (next) {
        setCachedYodeoMenu(next)
        const baseItems = next.items as unknown as MenuItem[]
        const before = cartRef.current
        if (refreshCart(before, baseItems, next.store).length < before.length) {
          toast.error('Có món vừa hết hàng nên đã được cập nhật lại trong giỏ hàng của bạn')
        }
        setCart((current) => refreshCart(current, baseItems, next.store))
        setMix((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => {
              const found = next.items.find((i) => i.id === id)
              return Boolean(found && !isSoldOut(found))
            }),
          ),
        )
      }
    } catch {
      if (!request.signal.aborted) setError(true)
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, REFRESH_MS)
    return () => {
      window.clearInterval(timer)
      requestRef.current?.abort()
    }
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) setSlideIndex((i) => (i + 1) % HERO_SLIDES.length)
    }, 3600)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const storeName = menu?.store.name ?? 'YoDẻo'
    document.title = `${storeName} – Sữa chua dẻo nhà làm giao tận nơi`
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (icon) {
      icon.type = 'image/png'
      icon.href = YODEO_LOGO
    }
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (themeMeta) themeMeta.content = '#204e8c'
  }, [menu])

  const items = useMemo(() => soldOutLast(menu?.items ?? []), [menu])
  const baseItems = useMemo(() => items as unknown as MenuItem[], [items])
  const store = menu?.store

  const picked = mixCount(mix)
  const unitPrice = useMemo(
    () => (picked === YODEO_SET_SIZE && store ? setPrice(YODEO_SET_SIZE, mix, baseItems, store) : null),
    [picked, store, mix, baseItems],
  )

  const set4Hints = useMemo(
    () => (store ? setPriceHints(YODEO_SET_SIZE, baseItems, store) : []),
    [baseItems, store],
  )

  const traySlots = useMemo(() => {
    const names: string[] = []
    for (const item of items) {
      const n = mix[item.id] ?? 0
      for (let i = 0; i < n; i += 1) {
        names.push(flavorTitle(item.name))
      }
    }
    return Array.from({ length: YODEO_SET_SIZE }, (_, idx) => names[idx] ?? null)
  }, [items, mix])

  const availableSetFlavors = useMemo(
    () => items.filter((i) => !isSoldOut(i) && store && selectable(i as unknown as MenuItem, YODEO_SET_SIZE, store)),
    [items, store],
  )

  const total = useMemo(() => cartTotal(cart), [cart])
  const count = useMemo(() => cartCount(cart), [cart])
  const summary = useMemo(() => cartSummary(cart), [cart])

  if (loading && !menu) return <YodeoLoading />

  if (error && !menu) {
    return (
      <div className="yodeo yd-loading-screen" role="alert">
        <div className="yd-loading-card">
          <img src={YODEO_LOGO} alt="YoDẻo" width={76} height={76} />
          <h2>Chưa tải được thực đơn YoDẻo</h2>
          <p>Kết nối mạng đang gián đoạn, bạn bấm thử lại nhé.</p>
          <button
            type="button"
            className="yd-btn-primary"
            onClick={() => {
              setError(false)
              setLoading(true)
              void load()
            }}
          >
            Tải lại thực đơn
          </button>
        </div>
      </div>
    )
  }

  if (!menu || !store) {
    return <YodeoLoading />
  }

  const phone = store.phone || YODEO_DEFAULT_PHONE
  const ig = store.instagram || YODEO_DEFAULT_IG
  const threads = store.threads || YODEO_DEFAULT_THREADS
  const currentSlide = HERO_SLIDES[slideIndex]

  const updateMix = (id: string, delta: number) => {
    setMix((current) => changeMix(current, id, delta, YODEO_SET_SIZE))
  }

  const quickFillMix = () => {
    if (availableSetFlavors.length === 0) return
    const nextMix: Mix = {}
    for (let i = 0; i < YODEO_SET_SIZE; i += 1) {
      const target = availableSetFlavors[i % availableSetFlavors.length]
      nextMix[target.id] = (nextMix[target.id] ?? 0) + 1
    }
    setMix(nextMix)
  }

  const addSetToCart = () => {
    if (unitPrice === null) return
    setCart((current) => addSet(current, YODEO_SET_SIZE, mix, copies, baseItems, store))
    setMix({})
    setCopies(1)
    toast.success(`Đã thêm ${copies} Set 4 hũ vào giỏ hàng`)
  }

  const handleOrderPlaced = (order: YodeoPlacedOrder, customerPhone: string) => {
    setCart([])
    setLastPlaced({ code: order.code, phone: customerPhone })
  }

  return (
    <ShopMotion>
      <div className={`yodeo${count > 0 && !cartOpen ? ' has-floating-cart' : ''}`} id="top">
        {/* Thanh tiện ích xanh nước biển */}
        <div className="yd-topbar">
          <div className="yd-topbar-in">
            <div className="yd-topbar-group yd-topbar-meta">
              <span className="yd-topbar-item">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
                {store.delivery_area || 'Freeship 3km quanh 08 Hoàng Văn Thái (Q.7) & Tân Thới Nhất 01 (Q.12)'}
              </span>
            </div>
            <div className="yd-topbar-group">
              <a className="yd-topbar-item" href={telLink(phone)}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.9.34 1.78.65 2.62a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.46-1.22a2 2 0 0 1 2.11-.45c.84.31 1.72.53 2.62.65A2 2 0 0 1 22 16.92Z" />
                </svg>
                {phone}
              </a>
              <a className="yd-topbar-item" href={instagramUrl(ig)} target="_blank" rel="noopener noreferrer">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="5" />
                  <circle cx="12" cy="12" r="4" />
                  <circle cx="17.5" cy="6.5" r="0.8" fill="currentColor" />
                </svg>
                IG @{ig.replace(/^@/, '')}
              </a>
              <a className="yd-topbar-item" href={threadsUrl(threads)} target="_blank" rel="noopener noreferrer">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M15.5 11.5a3.5 3.5 0 1 0-1.2 2.7c.9-.8 1.4-2 1.4-3.4 0-2.5-1.6-4.3-4-4.3-2.2 0-3.7 1.3-3.9 3.2" />
                </svg>
                Threads @{threads.replace(/^@/, '')}
              </a>
            </div>
          </div>
        </div>

        {/* Thanh điều hướng chính */}
        <header className="yd-header">
          <div className="yd-header-in">
            <a className="yd-brand" href="#top">
              <img className="yd-brand-logo" src={YODEO_LOGO} alt={store.name} width={44} height={44} />
              <span className="yd-brand-text">
                <span className="yd-brand-name">{store.name}</span>
                <span className="yd-brand-sub">Sữa chua dẻo nhà làm</span>
              </span>
            </a>

            <nav className="yd-nav" aria-label="Điều hướng chính">
              <a href="#thuc-don">Thực đơn</a>
              <a href="#giao-hang">Giao hàng</a>
              <a href="#lien-he">Liên hệ</a>
            </nav>

            <div className="yd-header-actions">
              <button type="button" className="yd-track-btn" onClick={() => setLookupOpen(true)}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <span>Tra cứu đơn</span>
              </button>
              <button
                type="button"
                className="yd-cart-btn"
                aria-label={`Giỏ hàng, ${count} sản phẩm`}
                onClick={() => setCartOpen(true)}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="9" cy="20" r="1.4" />
                  <circle cx="18" cy="20" r="1.4" />
                  <path d="M2 3h3l2.6 12.2a1 1 0 0 0 1 .8h8.8a1 1 0 0 0 1-.8L20 8H6" />
                </svg>
                <span className="yd-cart-label">{count > 0 ? vnd(total) : 'Giỏ hàng'}</span>
                {count > 0 && (
                  <m.span key={count} className="yd-cart-badge" initial={{ scale: 0.5 }} animate={{ scale: 1 }} transition={SPRING}>
                    {count}
                  </m.span>
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Hero bán lẻ khách ngoài */}
        <section className="yd-hero">
          <div className="yd-hero-in">
            <div className="yd-hero-copy">
              <h1>Sữa chua dẻo nhà làm, ủ tươi mỗi ngày</h1>
              <p className="yd-hero-desc">
                {store.tagline || 'Sữa chua dẻo ủ tươi mỗi ngày — mua lẻ hoặc chọn set 4 hũ tự phối vị, giao nhanh tận nơi.'}
              </p>
              <div className="yd-hero-cta">
                <a className="yd-btn-primary" href="#thuc-don">
                  Chọn vị đặt ngay
                </a>
                <a className="yd-btn-secondary" href="#giao-hang">
                  Chính sách giao hàng
                </a>
              </div>
              <div className="yd-hero-points">
                <div className="yd-hero-point">
                  <span className="yd-hero-point-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 3h15v13H1zM16 8h4l3 3v5h-7V8z" />
                      <circle cx="5.5" cy="18.5" r="2.5" />
                      <circle cx="18.5" cy="18.5" r="2.5" />
                    </svg>
                  </span>
                  <strong>Freeship bán kính 3km</strong>
                  <span>08 Hoàng Văn Thái Q.7 &amp; Tân Thới Nhất 01 Q.12</span>
                </div>
                <div className="yd-hero-point">
                  <span className="yd-hero-point-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="16" rx="3" />
                      <path d="M3 10h18M9 10v10" />
                    </svg>
                  </span>
                  <strong>Mua lẻ hoặc Set 4 hũ</strong>
                  <span>Truyền thống 13k · Set 4 từ 50k</span>
                </div>
                <div className="yd-hero-point">
                  <span className="yd-hero-point-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 7 9 18l-5-5" />
                    </svg>
                  </span>
                  <strong>Đặt nhanh trực tiếp</strong>
                  <span>Chuyển khoản QR hoặc COD</span>
                </div>
              </div>
            </div>

            <div className="yd-showcase" aria-label="Hình ảnh sản phẩm YoDẻo">
              <div className="yd-showcase-frame">
                {HERO_SLIDES.map((slide, idx) => (
                  <img
                    key={slide.src}
                    src={slide.src}
                    alt={idx === slideIndex ? slide.title : ''}
                    className={`yd-showcase-img${idx === slideIndex ? ' is-active' : ' is-hidden'}`}
                    style={{ objectPosition: slide.pos }}
                    width={680}
                    height={510}
                    fetchPriority={idx === 0 ? 'high' : 'low'}
                    aria-hidden={idx !== slideIndex}
                  />
                ))}
                <div className="yd-showcase-bar">
                  <div className="yd-showcase-brand">
                    <img src={YODEO_LOGO} alt="" width={36} height={36} />
                    <div>
                      <strong>{currentSlide.title}</strong>
                      <span>{currentSlide.sub}</span>
                    </div>
                  </div>
                  <div className="yd-showcase-pills" role="tablist" aria-label="Chọn ảnh món">
                    {HERO_SLIDES.map((s, idx) => (
                      <button
                        key={s.src}
                        type="button"
                        role="tab"
                        aria-selected={idx === slideIndex}
                        aria-label={s.title}
                        className={idx === slideIndex ? 'is-active' : undefined}
                        onClick={() => setSlideIndex(idx)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {!store.is_open && (
          <div className="yd-banner">
            <div className="yd-banner-in" role="status">
              <div>
                <strong>YoDẻo tạm ngưng nhận đơn trực tuyến</strong>
                <p>Bạn vẫn có thể xem trước thực đơn và liên hệ hotline {phone} khi cần đặt sớm nhé.</p>
              </div>
            </div>
          </div>
        )}

        {/* Khu vực chọn thực đơn: hỗ trợ cả Mua theo Set 4 hũ & Mua lẻ từng hũ */}
        <main id="thuc-don" className="yd-main">
          <div className="yd-section-head">
            <h2>Thực đơn YoDẻo</h2>
          </div>

          <div className="yd-workbench">
            <div>
              <div className="yd-toolbar">
                <div className="yd-tabs" role="tablist" aria-label="Hình thức mua hàng">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={orderMode === 'set'}
                    className={`yd-tab${orderMode === 'set' ? ' is-active' : ''}`}
                    onClick={() => setOrderMode('set')}
                  >
                    <span>Mua theo Set 4 hũ</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={orderMode === 'single'}
                    className={`yd-tab${orderMode === 'single' ? ' is-active' : ''}`}
                    onClick={() => setOrderMode('single')}
                  >
                    <span>Mua lẻ từng hũ</span>
                  </button>
                </div>

                {orderMode === 'set' && availableSetFlavors.length >= 2 && (
                  <button type="button" className="yd-quick-btn" onClick={quickFillMix}>
                    Mix nhanh đủ 4 hũ
                  </button>
                )}
              </div>

              {orderMode === 'set' && set4Hints.length > 0 && (
                <div className="yd-set-strip">
                  <strong>Set 4 hũ</strong>
                  <div className="yd-set-strip-prices">
                    {set4Hints.map((h) => (
                      <span key={h.label ?? 'all'}>
                        {h.label ? `${h.label}: ` : ''}
                        <b>{vnd(h.price)}</b>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="yd-grid">
                {items.map((item) => {
                  const baseItem = item as unknown as MenuItem
                  const image = menuImage(item)
                  const desc = item.description || flavorNote(item.name)
                  const soldOut = isSoldOut(item)
                  const isSingleMode = orderMode === 'single'
                  const n = soldOut ? 0 : isSingleMode ? singleQty(cart, item.id) : (mix[item.id] ?? 0)
                  const ok =
                    !soldOut &&
                    store.is_open &&
                    (isSingleMode ? item.price !== null : selectable(baseItem, YODEO_SET_SIZE, store))
                  const tint = yodeoFlavorTint(item.name)

                  return (
                    <article
                      key={item.id}
                      className={`yd-card${n > 0 ? ' is-picked' : ''}${soldOut ? ' is-soldout' : ''}`}
                    >
                      <div className="yd-card-media" style={{ backgroundColor: tint.bg }}>
                        {image && (
                          <img
                            src={image.src}
                            alt={item.name}
                            loading="lazy"
                            width={480}
                            height={360}
                            style={frameStyle(image.frame)}
                          />
                        )}
                        {soldOut && <span className="yd-card-soldout">Tạm hết</span>}
                        <AnimatePresence>
                          {n > 0 && (
                            <m.span
                              key="picked"
                              className="yd-card-badge"
                              initial={{ scale: 0 }}
                              animate={{ scale: 1 }}
                              exit={{ scale: 0 }}
                              transition={SPRING}
                            >
                              {n}
                            </m.span>
                          )}
                        </AnimatePresence>
                      </div>

                      <div className="yd-card-body">
                        <div className="yd-card-title">
                          <h3>{flavorTitle(item.name)}</h3>
                          {item.price !== null && (
                            <span className="yd-card-unit">
                              {vnd(item.price)}/{unitOf(item.name)}
                            </span>
                          )}
                        </div>
                        {desc && <p className="yd-card-desc">{desc}</p>}

                        <div className="yd-card-foot">
                          {ok && isSingleMode ? (
                            <div className="yd-qty" role="group" aria-label={`Số lượng lẻ ${item.name}`}>
                              <button
                                type="button"
                                aria-label={`Bớt ${item.name}`}
                                disabled={n === 0}
                                onClick={() => setCart((c) => setSingleQty(c, baseItem, n - 1))}
                              >
                                −
                              </button>
                              <PopNumber value={n} />
                              <button
                                type="button"
                                aria-label={`Thêm ${item.name}`}
                                onClick={() => setCart((c) => setSingleQty(c, baseItem, n + 1))}
                              >
                                +
                              </button>
                            </div>
                          ) : ok ? (
                            <div className="yd-qty" role="group" aria-label={`Số hũ ${item.name} trong set`}>
                              <button
                                type="button"
                                aria-label={`Bớt ${item.name}`}
                                disabled={n === 0}
                                onClick={() => updateMix(item.id, -1)}
                              >
                                −
                              </button>
                              <PopNumber value={n} />
                              <button
                                type="button"
                                aria-label={`Thêm ${item.name}`}
                                disabled={picked >= YODEO_SET_SIZE}
                                onClick={() => updateMix(item.id, 1)}
                              >
                                +
                              </button>
                            </div>
                          ) : (
                            <span className="yd-card-desc">{soldOut ? 'Tạm hết hôm nay' : 'Tạm ngưng'}</span>
                          )}
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            </div>

            {/* Cột phải: Khay Set 4 hũ + Giỏ hàng trực tiếp */}
            <aside className="yd-sidebar" aria-label="Khay chọn vị và giỏ hàng">
              {orderMode === 'set' && (
                <section className="yd-panel" aria-live="polite">
                  <div className="yd-panel-head">
                    <h3>Khay Set 4 hũ ({picked}/4 hũ)</h3>
                    {picked > 0 && (
                      <button
                        type="button"
                        className="yd-clear-link"
                        onClick={() => {
                          setMix({})
                          setCopies(1)
                        }}
                      >
                        Chọn lại
                      </button>
                    )}
                  </div>

                  <div className="yd-tray-slots">
                    {traySlots.map((slotName, idx) => (
                      <div key={idx} className={`yd-slot${slotName ? ' is-filled' : ''}`}>
                        {slotName ?? `Hũ ${idx + 1}`}
                      </div>
                    ))}
                  </div>

                  <p className="yd-tray-summary">
                    {picked > 0 ? mixLabel(mix, baseItems) : 'Bấm dấu + ở các vị bên cạnh để xếp đủ 4 hũ.'}
                  </p>

                  <div className="yd-tray-controls">
                    <div className="yd-qty" role="group" aria-label="Số lượng set">
                      <button
                        type="button"
                        aria-label="Giảm số set"
                        disabled={copies <= 1}
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                      >
                        −
                      </button>
                      <PopNumber value={copies} />
                      <button
                        type="button"
                        aria-label="Tăng số set"
                        onClick={() => setCopies((c) => Math.min(99, c + 1))}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="yd-btn-primary"
                      disabled={unitPrice === null || !store.is_open}
                      onClick={addSetToCart}
                    >
                      {unitPrice === null ? `Chọn thêm ${YODEO_SET_SIZE - picked} hũ` : `Thêm vào giỏ (${vnd(unitPrice * copies)})`}
                    </button>
                  </div>
                </section>
              )}

              <section className="yd-panel">
                <div className="yd-panel-head">
                  <h3>Giỏ hàng của bạn</h3>
                  {cart.length > 0 && (
                    <button type="button" className="yd-clear-link" onClick={() => setCart([])}>
                      Xoá hết
                    </button>
                  )}
                </div>

                {cart.length === 0 ? (
                  <p className="yd-cart-empty">
                    {orderMode === 'single'
                      ? 'Chưa có sản phẩm nào. Bấm dấu + ở từng vị để thêm trực tiếp vào giỏ nhé.'
                      : 'Chưa có sản phẩm nào. Hãy chọn đủ 4 vị trong khay hoặc chuyển sang Mua lẻ từng hũ nhé.'}
                  </p>
                ) : (
                  <>
                    <ul className="yd-cart-list">
                      {cart.map((l) => {
                        const info = lineTitle(l, baseItems)
                        return (
                          <li key={l.key} className="yd-cart-item">
                            <div className="yd-cart-item-info">
                              <strong>
                                {l.qty} × {info.title}
                              </strong>
                              <small>{info.detail}</small>
                            </div>
                            <div className="yd-qty">
                              <button
                                type="button"
                                aria-label="Giảm"
                                onClick={() => setCart((c) => setLineQty(c, l.key, l.qty - 1))}
                              >
                                −
                              </button>
                              <span>{l.qty}</span>
                              <button
                                type="button"
                                aria-label="Tăng"
                                onClick={() => setCart((c) => setLineQty(c, l.key, l.qty + 1))}
                              >
                                +
                              </button>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                    <div className="yd-summary-box">
                      <div className="yd-summary-line">
                        <span>Tạm tính</span>
                        <strong>{vnd(total)}</strong>
                      </div>
                      <div className="yd-summary-line">
                        <span>Phí giao hàng</span>
                        <span className="yd-muted-note">Tính theo khoảng cách ở bước đặt hàng</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="yd-btn-primary yd-full-btn"
                      onClick={() => setCartOpen(true)}
                    >
                      Tiến hành đặt hàng
                    </button>
                  </>
                )}
              </section>
            </aside>
          </div>
        </main>

        {/* Chính sách giao hàng & bảo quản (đã bỏ bảng giá) */}
        <section id="giao-hang" className="yd-info-band">
          <div className="yd-policy-wrap">
            <div className="yd-section-head">
              <div>
                <h2>Giao hàng &amp; bảo quản</h2>
                <p className="yd-section-sub">
                  Freeship bán kính 3km quanh 08 Hoàng Văn Thái (Quận 7) và Tân Thới Nhất 01 (Quận 12).
                </p>
              </div>
            </div>
            <ul className="yd-policy-grid">
              <li>
                <span className="yd-policy-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M1 3h15v13H1zM16 8h4l3 3v5h-7V8z" />
                    <circle cx="5.5" cy="18.5" r="2.5" />
                    <circle cx="18.5" cy="18.5" r="2.5" />
                  </svg>
                </span>
                <div>
                  <strong>Freeship 3km tại 2 khu vực</strong>
                  <p>
                    {store.delivery_note ||
                      'Freeship trong bán kính 3km từ 08 Hoàng Văn Thái (Quận 7) và Tân Thới Nhất 01 (Quận 12). Ngoài 3km tính phí ship theo khoảng cách thực tế.'}
                  </p>
                </div>
              </li>
              <li>
                <span className="yd-policy-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2" y="5" width="20" height="14" rx="3" />
                    <path d="M2 10h20" />
                  </svg>
                </span>
                <div>
                  <strong>Thanh toán linh hoạt</strong>
                  <p>Hỗ trợ quét mã QR chuyển khoản tự động hoặc thanh toán khi nhận hàng (COD). Đơn từ 500.000đ chuyển khoản trước.</p>
                </div>
              </li>
              <li>
                <span className="yd-policy-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 22c4-3 7-7 7-12a7 7 0 1 0-14 0c0 5 3 9 7 12Z" />
                    <path d="M9.5 10.5 11 12l3.5-3.5" />
                  </svg>
                </span>
                <div>
                  <strong>Bảo quản ngon nhất</strong>
                  <p>Giữ lạnh ngăn mát 2–6°C và dùng ngon nhất trong 3–5 ngày kể từ khi nhận hàng.</p>
                </div>
              </li>
            </ul>
          </div>
        </section>

        {/* Chân trang YoDẻo */}
        <footer id="lien-he" className="yd-footer">
          <div className="yd-footer-in">
            <div className="yd-footer-brand">
              <img src={YODEO_LOGO} alt={store.name} width={54} height={54} />
              <div>
                <strong>{store.name}</strong>
                <p>Sữa chua dẻo nhà làm tại Sài Gòn. Freeship 3km quanh 08 Hoàng Văn Thái (Q.7) &amp; Tân Thới Nhất 01 (Q.12).</p>
              </div>
            </div>

            <div className="yd-footer-actions">
              <a className="yd-footer-btn" href={telLink(phone)}>
                Gọi {phone}
              </a>
              <a className="yd-footer-btn" href={zaloLink(phone)} target="_blank" rel="noopener noreferrer">
                Nhắn Zalo
              </a>
              <a className="yd-footer-btn" href={instagramUrl(ig)} target="_blank" rel="noopener noreferrer">
                Instagram @{ig.replace(/^@/, '')}
              </a>
              <a className="yd-footer-btn" href={threadsUrl(threads)} target="_blank" rel="noopener noreferrer">
                Threads @{threads.replace(/^@/, '')}
              </a>
            </div>
          </div>
        </footer>

        {/* Thanh giỏ hàng nổi cho màn hình điện thoại */}
        <AnimatePresence>
          {count > 0 && !cartOpen && (
            <m.button
              key="yd-floating-cart"
              type="button"
              className="yd-floating-cart"
              initial={{ y: 90, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 90, opacity: 0 }}
              whileTap={{ scale: 0.98 }}
              transition={SOFT_SPRING}
              onClick={() => setCartOpen(true)}
            >
              <span>Giỏ hàng ({summary})</span>
              <strong>{vnd(total)}</strong>
            </m.button>
          )}
        </AnimatePresence>

        <YodeoCartModal
          open={cartOpen}
          onClose={() => setCartOpen(false)}
          cart={cart}
          items={items}
          store={store}
          isPreviewMode={isPreviewMode}
          onSetLineQty={(key, qty) => setCart((c) => setLineQty(c, key, qty))}
          onPlaced={handleOrderPlaced}
        />

        <YodeoOrderLookupModal
          key={`${lastPlaced?.code ?? ''}-${lookupOpen ? 'open' : 'closed'}`}
          open={lookupOpen}
          onClose={() => setLookupOpen(false)}
          initialCode={lastPlaced?.code ?? ''}
          initialPhone={lastPlaced?.phone ?? ''}
        />
      </div>
    </ShopMotion>
  )
}
