-- =============================================================================
-- Ngừng bán hẳn Sữa chua Hy Lạp (hũ làm quen, hũ tri kỷ, nước whey) và Bánh flan của Hogi:
--   * is_active = false, public_sold_out = true; giữ dữ liệu bán / nhập lịch sử cho báo cáo lãi lỗ.
--   * Xoá giá set gắn với các món này hoặc với danh mục của chúng.
--   * get_company_sets (20261207180000) đã tự bỏ set chứa món ngừng bán.
-- =============================================================================

do $$
declare
  v_store_id uuid;
  v_patterns text[] := array['%flan%', '%hy lạp%', '%hi lạp%', '%làm quen%', '%tri kỷ%', '%whey%'];
begin
  select s.id into v_store_id
  from public.stores s
  where s.code = 'hogi';

  if v_store_id is null then
    return;
  end if;

  delete from public.storefront_set_prices r
  where r.store_id = v_store_id
    and (
      r.product_id in (
        select p.id
        from public.products p
        where p.store_id = v_store_id
          and lower(coalesce(p.category, '') || ' ' || p.name) like any (v_patterns)
      )
      or (r.product_id is null and lower(coalesce(r.category, '')) like any (v_patterns))
    );

  update public.products
  set is_active = false,
      public_sold_out = true
  where store_id = v_store_id
    and lower(coalesce(category, '') || ' ' || name) like any (v_patterns);
end $$;
