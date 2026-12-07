-- =============================================================================
-- Ngừng bán hẳn sản phẩm Ca cao của Hogi (Sổ Xanh + trang khách Hogi):
--   * Đặt is_active = false, public_sold_out = true (giữ nguyên dữ liệu bán hàng /
--     nhập hàng lịch sử để báo cáo doanh thu & lãi lỗ không bị sai lệch).
--   * Xoá dòng giá set riêng (nếu có) gắn trực tiếp với sản phẩm Ca cao.
--   * Cập nhật get_company_sets: bỏ các set còn tồn chứa vị đã ngừng bán để màn
--     Bán hàng → Công ty không hiện set lỗi.
-- =============================================================================

do $$
declare
  v_store_id uuid;
begin
  select s.id into v_store_id
  from public.stores s
  where s.code = 'hogi';

  if v_store_id is null then
    return;
  end if;

  delete from public.storefront_set_prices r
  using public.products p
  where r.product_id = p.id
    and p.store_id = v_store_id
    and (
      lower(p.name) like '%ca cao%'
      or lower(p.name) like '%cacao%'
    );

  update public.products
  set is_active = false,
      public_sold_out = true
  where store_id = v_store_id
    and (
      lower(name) like '%ca cao%'
      or lower(name) like '%cacao%'
    );
end $$;

create or replace function public.get_company_sets(p_store_id uuid, p_days integer default 90)
returns table (
  id                 uuid,
  distribution_date  date,
  set_size           integer,
  set_count          integer,
  mix                jsonb,
  note               text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (public.is_admin() or public.is_store_member(p_store_id)) then
    raise exception 'Bạn không có quyền xem cửa hàng này' using errcode = '42501';
  end if;

  return query
  select cs.id, cs.distribution_date, cs.set_size, cs.set_count - cs.sold_count, cs.mix, cs.note
  from public.company_sets cs
  where cs.store_id = p_store_id
    and cs.set_count > cs.sold_count
    and cs.distribution_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - greatest(coalesce(p_days, 90), 1)
    and not exists (
      select 1
      from jsonb_each_text(cs.mix) e
      join public.products p on p.id = (e.key)::uuid
      where (e.value)::integer > 0
        and not p.is_active
    )
  order by cs.distribution_date desc, cs.created_at desc;
end;
$$;

revoke execute on function public.get_company_sets(uuid, integer) from public, anon;
grant execute on function public.get_company_sets(uuid, integer) to authenticated;
