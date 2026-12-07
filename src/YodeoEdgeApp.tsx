import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { YodeoLoading } from './components/YodeoLoading'

const YodeoPage = lazy(() => import('./pages/YodeoPage').then((m) => ({ default: m.YodeoPage })))
const YodeoAdminPage = lazy(() => import('./pages/YodeoAdminPage').then((m) => ({ default: m.YodeoAdminPage })))

export function YodeoEdgeApp() {
  return (
    <Routes>
      <Route path="/" element={<Suspense fallback={<YodeoLoading />}><YodeoPage /></Suspense>} />
      <Route path="/yodeo" element={<Suspense fallback={<YodeoLoading />}><YodeoPage /></Suspense>} />
      <Route path="/admin" element={<Suspense fallback={<YodeoLoading />}><YodeoAdminPage /></Suspense>} />
      <Route path="/yodeo-admin" element={<Suspense fallback={<YodeoLoading />}><YodeoAdminPage /></Suspense>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
