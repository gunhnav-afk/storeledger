import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import './styles/yodeo.css'
import { ConfirmProvider } from './components/ConfirmProvider'
import { ToastProvider } from './components/ToastProvider'
import { YodeoEdgeApp } from './YodeoEdgeApp'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <ConfirmProvider>
        <BrowserRouter>
          <YodeoEdgeApp />
        </BrowserRouter>
      </ConfirmProvider>
    </ToastProvider>
  </StrictMode>,
)
