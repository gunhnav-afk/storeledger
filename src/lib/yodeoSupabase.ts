import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { YodeoDatabase } from '../types/yodeo'

// Nếu cấu hình biến môi trường riêng cho YoDẻo thì kết nối sang project Supabase độc lập;
// nếu không thì dùng bảng riêng (yodeo_*) trên Supabase hiện tại.
const yodeoUrl = (import.meta.env.VITE_YODEO_SUPABASE_URL as string | undefined)?.trim()
const yodeoAnonKey = (import.meta.env.VITE_YODEO_SUPABASE_ANON_KEY as string | undefined)?.trim()

export const hasDedicatedYodeoDb = Boolean(yodeoUrl && yodeoAnonKey)

export const yodeoSupabase: SupabaseClient<YodeoDatabase> =
  yodeoUrl && yodeoAnonKey
    ? createClient<YodeoDatabase>(yodeoUrl, yodeoAnonKey)
    : (supabase as unknown as SupabaseClient<YodeoDatabase>)
