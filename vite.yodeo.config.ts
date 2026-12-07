import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Bản build riêng cho Cloudflare Workers Static Assets (dist-yodeo/):
// chỉ đóng gói YoDẻo + gọi API Worker/D1/R2, không kéo theo Supabase hay module Sổ Xanh/Hogi.
export default defineConfig({
  define: {
    'import.meta.env.VITE_YODEO_BACKEND': JSON.stringify('cloudflare'),
  },
  plugins: [react()],
  build: {
    outDir: 'dist-yodeo',
    emptyOutDir: true,
    rolldownOptions: {
      input: path.resolve('yodeo-edge.html'),
    },
  },
})
