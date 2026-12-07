import type { MenuItem, PublicBank, PublicPay, SetPriceRule } from '../lib/storefront'

export type YodeoOrderStatus = 'new' | 'confirmed' | 'paid' | 'shipping' | 'delivered' | 'cancelled'

export type YodeoOrderLine = {
  kind: 'set' | 'single'
  title: string
  detail: string
  qty: number
  unit_price: number
  size?: 4
  mix?: Record<string, number>
  product_id?: string
}

export type YodeoSettingsRow = {
  id: string
  name: string
  phone: string | null
  instagram: string | null
  threads: string | null
  tagline: string | null
  delivery_area: string | null
  delivery_note: string | null
  freeship_km: number
  shipping_fee_per_km: number
  bank_code: string | null
  bank_account: string | null
  bank_holder: string | null
  qr_payload: string | null
  qr_label: string | null
  is_open: boolean
  disabled_categories: string[]
  updated_at: string
}

export type YodeoProductRow = {
  id: string
  slug: string
  name: string
  category: string
  description: string | null
  price: number
  sale_mode: 'both' | 'set' | 'single'
  image_url: string | null
  image_x: number | null
  image_y: number | null
  image_zoom: number | null
  sort_order: number
  is_active: boolean
  is_sold_out: boolean
  created_at: string
  updated_at: string
}

export type YodeoSetPriceRow = {
  id: string
  set_size: 4
  product_id: string | null
  category: string | null
  price: number
  created_at: string
}

export type YodeoOrderRow = {
  id: string
  code: string
  customer_name: string
  customer_phone: string
  delivery_address: string
  note: string | null
  payment: 'transfer' | 'cash'
  lines: YodeoOrderLine[]
  subtotal: number
  shipping_hub: string | null
  shipping_distance_km: number | null
  shipping_fee: number
  total: number
  status: YodeoOrderStatus
  created_at: string
  updated_at: string
}

export type YodeoMenuItem = Omit<MenuItem, 'mode'> & {
  mode?: 'both' | 'set' | 'single'
  slug?: string
  description?: string | null
  sort_order?: number
}

export type YodeoPublicStore = {
  name: string
  phone: string | null
  instagram: string | null
  threads: string | null
  tagline: string | null
  delivery_area: string | null
  delivery_note: string | null
  freeship_km: number
  shipping_fee_per_km: number
  is_open: boolean
  bank: PublicBank | null
  pay: PublicPay | null
  set_prices: SetPriceRule[]
  disabled_categories: string[]
}

export type YodeoPublicMenu = {
  store: YodeoPublicStore
  items: YodeoMenuItem[]
}

export type YodeoPlacedOrder = {
  code: string
  subtotal: number
  shipping_hub: string | null
  shipping_distance_km: number | null
  shipping_fee: number
  total: number
  lines: YodeoOrderLine[]
  created_at: string
}

export type YodeoOrderLookup = YodeoPlacedOrder & {
  status: YodeoOrderStatus
  payment: 'transfer' | 'cash'
  customer_name: string
  customer_phone: string
  delivery_address: string
  note: string | null
  updated_at: string
}

export type YodeoDatabase = {
  public: {
    Tables: {
      yodeo_settings: {
        Row: YodeoSettingsRow
        Insert: Partial<YodeoSettingsRow>
        Update: Partial<Omit<YodeoSettingsRow, 'id' | 'updated_at'>>
        Relationships: []
      }
      yodeo_products: {
        Row: YodeoProductRow
        Insert: Omit<YodeoProductRow, 'id' | 'created_at' | 'updated_at'>
        Update: Partial<Omit<YodeoProductRow, 'id' | 'created_at' | 'updated_at'>>
        Relationships: []
      }
      yodeo_set_prices: {
        Row: YodeoSetPriceRow
        Insert: Omit<YodeoSetPriceRow, 'id' | 'created_at'>
        Update: Partial<Omit<YodeoSetPriceRow, 'id' | 'created_at'>>
        Relationships: []
      }
      yodeo_orders: {
        Row: YodeoOrderRow
        Insert: never
        Update: { status?: YodeoOrderStatus; payment?: 'transfer' | 'cash' }
        Relationships: []
      }
    }
    Views: Record<never, never>
    Functions: {
      get_yodeo_menu: { Args: Record<never, never>; Returns: YodeoPublicMenu | null }
      submit_yodeo_order: { Args: { p_order: unknown }; Returns: YodeoPlacedOrder }
      lookup_yodeo_order: { Args: { p_code: string; p_phone: string }; Returns: YodeoOrderLookup | null }
      save_yodeo_set_prices: { Args: { p_rules: unknown }; Returns: number }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
