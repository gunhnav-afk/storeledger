-- Đổi danh mục sản phẩm và cấu hình trang khách trong cùng một giao dịch.
create or replace function public.rename_storefront_category(
  p_store_id uuid,
  p_old_category text,
  p_new_category text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_new_category text := btrim(coalesce(p_new_category, ''));
begin
  if not public.is_admin() then
    raise exception 'Chỉ quản trị viên mới được đổi danh mục' using errcode = '42501';
  end if;

  if coalesce(p_old_category, '') = '' or v_new_category = '' then
    raise exception 'Tên danh mục không hợp lệ' using errcode = '22023';
  end if;
  if p_old_category = v_new_category then
    return;
  end if;

  perform 1 from public.stores where id = p_store_id for update;
  if not found then
    raise exception 'Không tìm thấy cửa hàng';
  end if;

  update public.products
  set category = v_new_category
  where store_id = p_store_id and category = p_old_category;
  if not found then
    raise exception 'Không tìm thấy danh mục cần đổi tên';
  end if;

  update public.stores
  set public_hidden_categories = array(
    select distinct category
    from unnest(array_replace(public_hidden_categories, p_old_category, v_new_category)) as names(category)
    order by category
  )
  where id = p_store_id and p_old_category = any (public_hidden_categories);

  -- Nếu danh mục đích có giá cho cùng cỡ set, ràng buộc unique hủy toàn bộ thao tác.
  update public.storefront_set_prices
  set category = v_new_category
  where store_id = p_store_id and product_id is null and category = p_old_category;
end;
$$;

revoke execute on function public.rename_storefront_category(uuid, text, text) from public, anon;
grant execute on function public.rename_storefront_category(uuid, text, text) to authenticated;
