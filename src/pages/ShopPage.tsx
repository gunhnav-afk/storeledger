import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AnimatePresence, m } from 'motion/react'
import { supabase } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Icon } from '../components/Icon'
import { ShopHeroGallery } from '../components/ShopHeroGallery'
import { ShopLoading } from '../components/ShopLoading'
import { ShopCartModal } from '../components/ShopCartModal'
import { PopNumber, ShopMotion } from '../components/ShopMotion'
import { SOFT_SPRING, SPRING } from '../lib/shopMotion'
import { frameStyle } from '../lib/productImage'
import {
  SET_SIZES,
  addSet,
  cartCount,
  cartSummary,
  cartTotal,
  changeMix,
  flavorColors,
  flavorEmoji,
  menuImage,
  flavorTitle,
  getCachedMenu,
  setCachedMenu,
  isSingle,
  isLineDisabled,
  isSoldOut,
  soldOutLast,
  flavorNote,
  lineOf,
  menuLines,
  mixCount,
  mixLabel,
  refreshCart,
  selectable,
  setLineQty,
  setPrice,
  setPriceHints,
  setSingleQty,
  singleQty,
  unitOf,
  GOOGLE_CHAT_URL,
  hangoutEmail,
  telLink,
  type Mix,
  type PublicMenu,
  type CartLine,
  type SetSize,
} from '../lib/storefront'

const vnd = (v: number) => `${new Intl.NumberFormat('vi-VN').format(v)}đ`
const REFRESH_MS = 60_000

// Trang đặt trước của một quán (/hogi, /shop/<mã quán>): khách không cần đăng nhập.
// Bán theo SET 2, 4 hoặc 6 hũ, khách tự chọn vị cho từng set (giống kênh Công ty). Không lấy tồn kho: ai đặt gì nhận đó.
// Tiếng Việt cố định vì dành cho khách của quán (không đi qua bộ dịch của app).
export function ShopPage({ code: fixedCode }: { code?: string }) {
  const params = useParams()
  const code = (fixedCode ?? params.code ?? '').toLowerCase()
  return <ShopMenu key={code} code={code} />
}

function ShopMenu({ code }: { code: string }) {
  const cached = useMemo(() => (code ? getCachedMenu(code) : null), [code])
  const [menu, setMenu] = useState<PublicMenu | null | undefined>(cached ?? undefined)
  const [loading, setLoading] = useState(() => !cached)
  const [error, setError] = useState(false)
  const [cart, setCart] = useState<CartLine[]>([])
  // Set đang soạn: cỡ, số hũ từng vị, và số set giống hệt muốn đặt
  const [line, setLine] = useState('')
  const [size, setSize] = useState<SetSize>(4)
  const [draft, setDraft] = useState<{ line: string; mix: Mix } | null>(null)
  const [copies, setCopies] = useState(1)
  const [open, setOpen] = useState(false)
  const requestRef = useRef<AbortController | null>(null)
  // Thông báo nổi dạng chồng (Lucian #070), dùng chung với Sổ Xanh
  const toast = useToast()
  // Giỏ hiện tại cho load(): so trước/sau khi làm mới thực đơn để báo khách món vừa hết hàng
  const cartRef = useRef<CartLine[]>([])
  useEffect(() => {
    cartRef.current = cart
  }, [cart])

  const load = useCallback(async () => {
    requestRef.current?.abort()
    const request = new AbortController()
    requestRef.current = request
    try {
      const { data, error: e } = await supabase.rpc('get_public_menu', { p_store_code: code }).abortSignal(request.signal)
      if (request.signal.aborted) return
      if (e) {
        setError(true)
        return
      }
      setError(false)
      const next: PublicMenu | null = data ?? null
      setMenu(next)
      // Cập nhật giá mới, bỏ vị đã gỡ khỏi thực đơn hoặc quán vừa bấm hết hàng
      if (next) {
        setCachedMenu(code, next)
        const before = cartRef.current
        if (refreshCart(before, next.items, next.store).length < before.length) {
          toast.error('Có món vừa hết hàng hoặc tạm ngưng nhận đơn nên đã được bỏ khỏi đơn của bạn')
        }
        setCart((c) => refreshCart(c, next.items, next.store))
        setDraft((current) => current && {
          ...current,
          mix: Object.fromEntries(Object.entries(current.mix).filter(([id]) => {
            const found = next.items.find((i) => i.id === id)
            return Boolean(found && lineOf(found) === current.line && !isLineDisabled(current.line, next.store) && !isSoldOut(found))
          })),
        })
      }
    } catch {
      if (!request.signal.aborted) setError(true)
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [code, toast])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        load()
      }
    }, REFRESH_MS)
    return () => {
      clearInterval(timer)
      requestRef.current?.abort()
    }
  }, [load])

  useEffect(() => {
    document.title = `${menu?.store.name ?? 'Hogi Food'} – Sữa chua dẻo & bánh flan`
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (icon) {
      icon.type = 'image/png'
      icon.href = '/shop/hogi-logo.png'
    }
  }, [menu])

  const items = useMemo(() => menu?.items ?? [], [menu])
  const store = menu?.store

  const lines = useMemo(() => menuLines(items), [items])
  const defaultLine = useMemo(() => lines.find((l) => !isLineDisabled(l, store)) ?? lines[0] ?? '', [lines, store])
  const activeLine = lines.includes(line) ? line : defaultLine
  const lineItems = useMemo(() => (activeLine ? soldOutLast(items.filter((i) => lineOf(i) === activeLine)) : []), [items, activeLine])
  const isLineGom = useMemo(() => Boolean(store && isLineDisabled(activeLine, store)), [activeLine, store])
  // Cả dòng món đang tạm hết
  const lineSoldOut = lineItems.length > 0 && lineItems.every(isSoldOut)

  // Dòng chỉ có một món bán theo set được điền theo cỡ đang chọn.
  const onlyItem = !isLineGom && lineItems.length === 1 ? lineItems[0] : null
  const automaticMix: Mix = onlyItem && !isSingle(onlyItem) && !isSoldOut(onlyItem) ? { [onlyItem.id]: size } : {}
  const mix = draft?.line === activeLine ? draft.mix : automaticMix
  const picked = mixCount(mix)
  const unitPrice = useMemo(() => (picked === size && store ? setPrice(size, mix, items, store) : null), [picked, size, store, mix, items])

  // Giá tính sẵn cho các cỡ set: tránh gọi hàm lặp lại nhiều lần trong JSX
  const sizeHints = useMemo(() => {
    if (!store) return {} as Record<SetSize, { label: string | null; price: number }[]>
    const map = {} as Record<SetSize, { label: string | null; price: number }[]>
    for (const s of SET_SIZES) {
      map[s] = setPriceHints(s, lineItems, store)
    }
    return map
  }, [lineItems, store])

  const currentHints = sizeHints[size] ?? []
  const perJar = currentHints.length === 1 && currentHints[0].label === null

  const total = useMemo(() => cartTotal(cart), [cart])
  const count = useMemo(() => cartCount(cart), [cart])
  const summary = useMemo(() => cartSummary(cart), [cart])
  // Dòng món bán lẻ: không chọn set, mỗi món thêm thẳng vào đơn
  const singleLine = lineItems.length > 0 && lineItems.every(isSingle)

  if (loading && !menu) return <ShopLoading />
  if (error && !menu) {
    return (
      <div className="shop shop-loading-screen" role="alert">
        <div className="shop-loading-card">
          <span className="shop-loading-err-icon" aria-hidden="true"><Icon name="store" size={28} /></span>
          <h2>Chưa tải được thực đơn</h2>
          <p>Kết nối mạng hơi chậm hoặc gián đoạn, bạn bấm thử lại nhé.</p>
          <button
            type="button"
            className="shop-cta"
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
    if (loading) return <ShopLoading />
    return (
      <div className="shop shop-loading-screen">
        <div className="shop-loading-card">
          <span className="shop-loading-err-icon" aria-hidden="true"><Icon name="eye" size={28} /></span>
          <h2>Không tìm thấy cửa hàng</h2>
          <p>Đường dẫn có thể chưa đúng hoặc cửa hàng tạm ngưng.</p>
        </div>
      </div>
    )
  }

  const onContactHangout = async () => {
    if (!store.domain) return
    const address = hangoutEmail(store.domain)
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(address)
      toast.success(`Đã chép ${address}, dán vào Google Chat để nhắn Hogi`)
    } catch {
      toast.error(`Bạn có thể sao chép địa chỉ ${address} trong mục Liên hệ.`)
    }
  }

  const chooseSize = (s: SetSize) => {
    setLine(activeLine)
    setSize(s)
    setDraft(null)
    setCopies(1)
  }
  const chooseLine = (l: string) => {
    setLine(l)
    setDraft(null)
    setCopies(1)
  }
  const addToCart = () => {
    setCart((c) => addSet(c, size, mix, copies, items, store))
    setDraft(null)
    setCopies(1)
  }

  const updateMix = (id: string, delta: number) => {
    setLine(activeLine)
    setDraft((current) => ({
      line: activeLine,
      mix: changeMix(current?.line === activeLine ? current.mix : automaticMix, id, delta, size),
    }))
  }

  const cartIcon = (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="20" r="1.4" />
      <circle cx="18" cy="20" r="1.4" />
      <path d="M2 3h3l2.6 12.2a1 1 0 0 0 1 .8h8.8a1 1 0 0 0 1-.8L20 8H6" />
    </svg>
  )

  return (
    <ShopMotion>
    <div className={`shop${count > 0 && !open ? ' has-cart' : ''}`} id="top">
      <header className="shop-header">
        <div className="shop-header-in">
          <a className="shop-brand" href="#top">
            <img className="shop-logo" src="/shop/hogi-logo.png" alt={store.name} width={40} height={40} />
            <strong>{store.name}</strong>
          </a>
          <nav className="shop-nav" aria-label="Điều hướng">
            <a href="#chon-set">Chọn set</a>
            <a href="#cach-dat">Cách đặt hàng</a>
            <a href="#lien-he">Liên hệ</a>
          </nav>
          <div className="shop-header-actions">
            {store.domain && (
              <a
                className="shop-contact"
                href={store.chat_url || GOOGLE_CHAT_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onContactHangout}
                title={hangoutEmail(store.domain)}
              >
                Nhắn Hangout
              </a>
            )}
            <button type="button" className="shop-cart-btn" aria-label={`Đơn hàng, ${count} món`} onClick={() => setOpen(true)}>
              {cartIcon}
              {count > 0 && (
                <m.span key={count} className="shop-cart-count" initial={{ scale: 0.5 }} animate={{ scale: 1 }} transition={SPRING}>
                  {count}
                </m.span>
              )}
            </button>
          </div>
        </div>
      </header>

      <section className="shop-hero">
        <div className="shop-hero-in">
          <div className="shop-hero-copy">
            <h1>
              Sữa chua dẻo{' '}
              <span>và bánh flan</span>
            </h1>
            <p>{store.tagline || 'Chọn set 2, 4 hoặc 6 hũ rồi phối các vị bạn thích.'}</p>
            <div className="shop-hero-cta">
              <a className="shop-cta" href="#chon-set">
                Chọn set ngay
              </a>
              <a className="shop-cta shop-cta-ghost" href="#cach-dat">
                Cách đặt hàng
              </a>
            </div>
            <dl className="shop-hero-facts">
              <div>
                <dt>Đóng gói</dt>
                <dd>Set 2, 4 hoặc 6 hũ</dd>
              </div>
              <div>
                <dt>Thực đơn</dt>
                <dd>Tự phối vị & món lẻ</dd>
              </div>
              <div>
                <dt>Nhận đơn</dt>
                <dd>Giao tận tầng, mã QR sẵn</dd>
              </div>
            </dl>
          </div>
          <ShopHeroGallery />
        </div>
      </section>

      <main id="chon-set" className="shop-menu">
        <div className="shop-menu-head">
          <div>
            <h2>Thực đơn</h2>
            <p className="shop-sub">Chọn cỡ set, rồi chọn số hũ cho từng vị đến khi đủ.</p>
          </div>
          {items.length > 0 && lines.length > 1 && (
            <div className="shop-tabs" role="tablist" aria-label="Loại món">
              {lines.map((l) => {
                const disabled = isLineDisabled(l, store)
                const out = items.every((i) => lineOf(i) !== l || isSoldOut(i))
                const selected = activeLine === l
                return (
                  <m.button
                    key={l}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`${selected ? 'active' : ''}${disabled ? ' is-disabled' : ''}`.trim() || undefined}
                    whileTap={{ scale: 0.96 }}
                    transition={SPRING}
                    onClick={() => chooseLine(l)}
                  >
                    <span>{l}</span>
                    {disabled ? <span className="shop-tab-tag">Chờ mở gom</span> : out && <span className="shop-tab-tag is-soldout">Hết hàng</span>}
                  </m.button>
                )
              })}
            </div>
          )}
        </div>

        {items.length === 0 ? (
          <p className="shop-state">Thực đơn đang được cập nhật.</p>
        ) : (
          <>

            {isLineGom && (
              <div className="shop-disabled-banner" role="status">
                <span className="shop-disabled-icon" aria-hidden="true"><Icon name="store" size={24} /></span>
                <div>
                  <strong>Danh mục đang chờ mở gom</strong>
                  <p>Quán tạm thời chưa nhận đặt trước cho danh mục này. Bạn có thể xem thực đơn và theo dõi đợt mở gom tiếp theo nhé!</p>
                </div>
              </div>
            )}

            {!isLineGom && lineSoldOut && (
              <p className="shop-soldout-banner" role="status">
                {activeLine} hôm nay đã hết hàng. Bạn chọn món khác hoặc quay lại sau nhé.
              </p>
            )}

            {singleLine && !isLineGom && !lineSoldOut && <p className="shop-sub">Bán lẻ theo từng phần, không cần chọn set. Bấm + để thêm vào đơn.</p>}

            {!singleLine && !isLineGom && !lineSoldOut && (
            <div className="shop-sizes" role="radiogroup" aria-label="Cỡ set">
              {SET_SIZES.map((s) => {
                const h = sizeHints[s] ?? []
                return (
                  <m.button key={s} type="button" role="radio" aria-checked={size === s} className={`shop-size${size === s ? ' active' : ''}`} whileTap={{ scale: 0.97 }} transition={SPRING} onClick={() => chooseSize(s)}>
                    <strong>Set {s} hũ</strong>
                    {h.length === 0 ? (
                      <span>Giá cộng theo từng hũ</span>
                    ) : (
                      h.map((hint) => (
                        <span key={hint.label ?? 'all'}>
                          {hint.label ? `${hint.label}: ` : ''}
                          <b>{vnd(hint.price)}</b>
                        </span>
                      ))
                    )}
                  </m.button>
                )
              })}
            </div>
            )}

            <div className="shop-menu-items">
              <div className={`shop-grid${lineItems.length <= 2 ? ' is-compact' : ''}`}>
                {lineItems.map((item) => {
                  const [c1, c2] = flavorColors(item.name)
                  const image = menuImage(item)
                  const note = flavorNote(item.name)
                  const single = isSingle(item)
                  const soldOut = isSoldOut(item)
                  const n = soldOut ? 0 : single ? singleQty(cart, item.id) : (mix[item.id] ?? 0)
                  const ok = !soldOut && (single ? item.price !== null : selectable(item, size, store))
                  return (
                    <div key={item.id} className="shop-card-wrap">
                    <article className={`shop-card${n > 0 ? ' is-picked' : ''}${soldOut ? ' is-soldout' : ok && !isLineGom ? '' : ' is-out'}`}>
                      <div className="shop-art" style={{ background: `linear-gradient(135deg, ${c1}, ${c2})` }} aria-hidden="true">
                        {isLineGom && <span className="shop-badge-gom">Chờ mở gom</span>}
                        {image ? <img src={image.src} alt="" loading="lazy" width={520} height={430} style={frameStyle(image.frame)} /> : <span>{flavorEmoji(item.name)}</span>}
                        {soldOut && !isLineGom && <span className="shop-soldout-tag">Hết hàng</span>}
                        <AnimatePresence>
                          {n > 0 && !isLineGom && (
                            <m.span key="picked" className="shop-picked" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING}>
                              {n}
                            </m.span>
                          )}
                        </AnimatePresence>
                      </div>
                      <div className="shop-body">
                        <div className="shop-title">
                          <h3>{flavorTitle(item.name)}</h3>
                          {note && <p className="shop-note">{note}</p>}
                        </div>
                        {(single || perJar) && item.price !== null && (
                          <p className="shop-price">
                            {vnd(item.price)}
                            <small> / {unitOf(item.name)}</small>
                          </p>
                        )}
                        {isLineGom ? (
                          <div className="shop-btn-disabled">
                            <span className="shop-dot-amber" aria-hidden="true" />
                            Chờ mở gom
                          </div>
                        ) : ok && single ? (
                          <div className="shop-qty" role="group" aria-label={`Số lượng ${item.name}`}>
                            <m.button type="button" aria-label={`Bớt ${item.name}`} disabled={n === 0} whileTap={{ scale: 0.85 }} transition={SPRING} onClick={() => setCart((c) => setSingleQty(c, item, n - 1))}>
                              −
                            </m.button>
                            <PopNumber value={n} />
                            <m.button type="button" aria-label={`Thêm ${item.name}`} whileTap={{ scale: 0.85 }} transition={SPRING} onClick={() => setCart((c) => setSingleQty(c, item, n + 1))}>
                              +
                            </m.button>
                          </div>
                        ) : ok ? (
                          <div className="shop-qty" role="group" aria-label={`Số hũ ${item.name}`}>
                            <m.button type="button" aria-label={`Bớt ${item.name}`} disabled={n === 0} whileTap={{ scale: 0.85 }} transition={SPRING} onClick={() => updateMix(item.id, -1)}>
                              −
                            </m.button>
                            <PopNumber value={n} />
                            <m.button type="button" aria-label={`Thêm ${item.name}`} disabled={picked >= size} whileTap={{ scale: 0.85 }} transition={SPRING} onClick={() => updateMix(item.id, 1)}>
                              +
                            </m.button>
                          </div>
                        ) : soldOut ? (
                          <p className="shop-soldout-note">Tạm hết hôm nay</p>
                        ) : (
                          <p className="shop-note">Chưa có giá</p>
                        )}
                      </div>
                    </article>
                    </div>
                  )
                })}
              </div>

              {!singleLine && !isLineGom && !lineSoldOut && (
              <div className={`shop-builder${count > 0 ? ' has-cartbar' : ''}`} aria-live="polite">
                <div className="shop-builder-info">
                  <div className={`shop-dots shop-dots-${size}`} aria-hidden="true">
                    {Array.from({ length: size }, (_, i) => (
                      <m.span key={i} className={i < picked ? 'on' : undefined} animate={{ scale: i < picked ? 1 : 0.85 }} transition={SPRING} />
                    ))}
                  </div>
                  <div>
                    <strong>
                      Set {size} hũ: đã chọn {picked}/{size}
                    </strong>
                    <p>{picked > 0 ? mixLabel(mix, items) : 'Bấm + ở các vị bên trên để chọn.'}</p>
                  </div>
                </div>
                <div className="shop-builder-actions">
                  <div className="shop-qty" role="group" aria-label="Số set giống nhau">
                    <m.button type="button" aria-label="Giảm số set" disabled={copies <= 1} whileTap={{ scale: 0.85 }} transition={SPRING} onClick={() => setCopies((c) => Math.max(1, c - 1))}>
                      −
                    </m.button>
                    <PopNumber value={copies} />
                    <m.button type="button" aria-label="Tăng số set" whileTap={{ scale: 0.85 }} transition={SPRING} onClick={() => setCopies((c) => Math.min(99, c + 1))}>
                      +
                    </m.button>
                  </div>
                  <m.button type="button" className="shop-add" disabled={unitPrice === null} whileTap={unitPrice === null ? undefined : { scale: 0.97 }} transition={SPRING} onClick={addToCart}>
                    {unitPrice === null ? `Chọn đủ ${size} hũ` : `Thêm ${copies} set · ${vnd(unitPrice * copies)}`}
                  </m.button>
                </div>
              </div>
              )}
            </div>
          </>
        )}
      </main>

      <section id="cach-dat" className="shop-steps">
        <div className="shop-steps-in">
          <h2>Cách đặt hàng</h2>
          <ol>
            <li>
              <span className="shop-step-no">1</span>
              <strong>Chọn cỡ set</strong>
              <p>Set 2, 4 hoặc 6 hũ, tuỳ nhu cầu của bạn.</p>
            </li>
            <li>
              <span className="shop-step-no">2</span>
              <strong>Chọn vị cho set</strong>
              <p>Bấm + ở từng vị đến khi đủ số hũ rồi "Thêm set". Muốn set khác thì soạn tiếp.</p>
            </li>
            <li>
              <span className="shop-step-no">3</span>
              <strong>Đặt hàng & Nhận hàng</strong>
              <p>Điền domain và tầng nhận hàng. Hogi sẽ tự động nhận trạng thái của đơn khi bạn đặt hàng và chuyển khoản. Nếu cần tư vấn gì thêm, bạn có thể bấm "Nhắn Hangout".</p>
            </li>
          </ol>
        </div>
      </section>

      <footer id="lien-he" className="shop-footer">
        <div className="shop-footer-in">
          <div className="shop-footer-brand">
            <img className="shop-logo" src="/shop/hogi-logo.png" alt="" width={44} height={44} />
            <div>
              <strong>{store.name}</strong>
              <p>Cảm ơn bạn đã ủng hộ Hogi.</p>
            </div>
          </div>
          {(store.phone || store.domain) && (
            <div className="shop-footer-links">
              {store.phone && (
                <a className="shop-footer-btn" href={telLink(store.phone)}>
                  Gọi {store.phone}
                </a>
              )}
              {store.domain && (
                <a
                  className="shop-footer-btn"
                  href={store.chat_url || GOOGLE_CHAT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onContactHangout}
                >
                  {`Nhắn Hangout ${hangoutEmail(store.domain)}`}
                </a>
              )}
            </div>
          )}
        </div>
      </footer>

      <AnimatePresence>
        {count > 0 && !open && (
          <m.button
            key="cartbar"
            type="button"
            className="shop-cartbar"
            initial={{ y: 90, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 90, opacity: 0 }}
            whileTap={{ scale: 0.98 }}
            transition={SOFT_SPRING}
            onClick={() => setOpen(true)}
          >
            <span>
              Đơn đặt trước · {summary}
            </span>
            <strong>{vnd(total)} · Xem đơn</strong>
          </m.button>
        )}
      </AnimatePresence>

      <ShopCartModal
        open={open}
        onClose={() => setOpen(false)}
        cart={cart}
        items={items}
        store={store}
        onSetLineQty={(k, q) => setCart((c) => setLineQty(c, k, q))}
        storeCode={code}
        onPlaced={() => setCart([])}
      />
    </div>
    </ShopMotion>
  )
}
