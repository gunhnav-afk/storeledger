import { Suspense, useEffect, useRef } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useI18n } from '../lib/i18n'
import { Icon, type IconName } from './Icon'

// adminOnly: tab chỉ quản trị thấy (nhân viên không thấy trong hàng tab)
export type Tab = { to: string; label: string; icon: IconName; adminOnly?: boolean }

// Trang nhóm: tiêu đề + hàng tab, nội dung tab hiện qua <Outlet />
export function TabsLayout({ title, tabs }: { title: string; tabs: Tab[] }) {
  const { t } = useI18n()
  const { isAdmin } = useAuth()
  const navRef = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => {
    const nav = navRef.current
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !active) return
    const revealActive = () => {
      const bounds = nav.getBoundingClientRect()
      const item = active.getBoundingClientRect()
      if (item.left < bounds.left) nav.scrollLeft += item.left - bounds.left - 4
      else if (item.right > bounds.right) nav.scrollLeft += item.right - bounds.right + 4
    }
    const observer = new ResizeObserver(revealActive)
    observer.observe(nav)
    observer.observe(active)
    revealActive()
    return () => observer.disconnect()
  }, [pathname, tabs, isAdmin])
  const visible = tabs.filter((tab) => !tab.adminOnly || isAdmin)
  return (
    <div className="tabs-page">
      <div className="tabs-head">
        <h1>{t(title)}</h1>
        <nav ref={navRef} className="tabs" aria-label={t(title)}>
          {visible.map((tab) => (
            <NavLink key={tab.to} to={tab.to} className="tab">
              <Icon name={tab.icon} size={17} />
              <span>{t(tab.label)}</span>
            </NavLink>
          ))}
        </nav>
      </div>
      {/* Trang con tải riêng (lazy): giữ tiêu đề + hàng tab, chỉ vùng nội dung hiện "Đang tải…" */}
      <div className="workspace-body">
        <Suspense fallback={<p className="muted">{t('Đang tải…')}</p>}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  )
}
