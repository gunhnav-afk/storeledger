import { useEffect, useState } from 'react'

const photos = [
  { src: 'truyenthong.jpg', name: 'Sữa chua truyền thống', pos: '50% 68%' },
  { src: 'nepcam.jpg', name: 'Sữa chua nếp cẩm', pos: '50% 50%' },
  { src: 'matcha.jpg', name: 'Sữa chua matcha', pos: '50% 62%' },
  { src: 'phomai.jpg', name: 'Sữa chua phô mai', pos: '50% 35%' },
]

export function ShopHeroGallery() {
  const [{ active, prev }, setSlide] = useState({ active: 0, prev: -1 })

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setSlide((s) => ({ active: (s.active + 1) % photos.length, prev: s.active }))
      }
    }, 3000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <section className="shop-gallery" aria-label="Ảnh món Hogi">
      <div className="shop-gallery-stage">
        {photos.map((photo, index) => {
          const isActive = active === index
          const isPrev = prev === index
          const isInitial = isActive && prev === -1
          const cls = `shop-gallery-slide${isActive ? ' is-active' : isPrev ? ' is-prev' : ''}${isInitial ? ' is-initial' : ''}`
          return (
            <img
              key={photo.src}
              className={cls}
              src={`/shop/${photo.src}`}
              alt={isActive ? photo.name : ''}
              width={600}
              height={800}
              style={{ objectPosition: photo.pos }}
              decoding="async"
              fetchPriority={index === 0 ? 'high' : 'low'}
              aria-hidden={!isActive}
            />
          )
        })}
      </div>
    </section>
  )
}
