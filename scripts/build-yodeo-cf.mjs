import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// Build frontend độc lập YoDẻo cho Cloudflare Workers Static Assets (dist-yodeo/index.html)
execFileSync('npx', ['vite', 'build', '--config', 'vite.yodeo.config.ts'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_YODEO_BACKEND: 'cloudflare' },
})

const outEdge = path.resolve('dist-yodeo/yodeo-edge.html')
const outIndex = path.resolve('dist-yodeo/index.html')
if (fs.existsSync(outEdge)) {
  fs.renameSync(outEdge, outIndex)
}

console.log('✓ Built Cloudflare Workers static assets in dist-yodeo/')
