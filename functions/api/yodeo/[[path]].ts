import { handleYodeoWorkerRequest, type Env } from '../../../cloudflare/worker'

// Cloudflare Pages Functions adapter cho mọi tuyến /api/yodeo/*
// Tự động chạy khi deploy lên https://yodeosg.pages.dev (không cần server riêng, dùng D1 binding tên "DB").
export const onRequest = (context: { request: Request; env: Env }): Promise<Response> =>
  handleYodeoWorkerRequest(context.request, context.env)
