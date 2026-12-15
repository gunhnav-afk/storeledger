-- =============================================================================
-- Set 2 hũ chuyển từ trang khách Hogi sang kênh Công ty của Sổ Xanh:
--   * Gỡ set 2 khỏi trang khách (đảo 20261215090000_hogi_set_2): xoá giá set 2,
--     storefront_set_prices.set_size và submit_preorder chỉ nhận lại 4 / 6.
--   * company_sets.set_size và create_company_distribution nhận cỡ 2, 4, 6
--     (bản sao 20261023140000, chỉ đổi kiểm tra cỡ set).
-- =============================================================================

delete from public.storefront_set_prices where set_size = 2;

alter table public.storefront_set_prices drop constraint if exists storefront_set_prices_set_size_check;
alter table public.storefront_set_prices
  add constraint storefront_set_prices_set_size_check check (set_size in (4, 6));

create or replace function public.submit_preorder(p_store_code text, p_order jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_store     record;
  v_today     date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_name      text := btrim(coalesce(p_order ->> 'name', ''));
  v_domain    text := lower(regexp_replace(btrim(coalesce(p_order ->> 'domain', '')), '@.*$', ''));
  v_floor     text := upper(btrim(regexp_replace(btrim(coalesce(p_order ->> 'floor', '')), '^(f|tầng|tang|lầu|lau)\s*', '', 'i')));
  v_payment   text := coalesce(p_order ->> 'payment', 'transfer');
  v_line      jsonb;
  v_out       jsonb := '[]'::jsonb;
  v_total     numeric := 0;
  v_qty       integer;
  v_size      integer;
  v_unit      numeric;
  v_pid       uuid;
  v_prod      record;
  v_entry     record;
  v_count     integer;
  v_jars      integer;
  v_category  text;
  v_line_size integer;
  v_sum       numeric;
  v_detail    text;
  v_code      text;
  v_alphabet  text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_try       integer := 0;
begin
  select s.id, s.code, s.public_floors, s.public_hidden_categories into v_store from public.stores s
  where s.code = lower(btrim(coalesce(p_store_code, ''))) and s.is_public;
  if not found then
    raise exception 'Không tìm thấy cửa hàng';
  end if;

  if char_length(v_name) not between 1 and 60 then raise exception 'Nhập tên của bạn'; end if;
  if v_domain !~ '^[a-z0-9._-]{2,40}$' then raise exception 'Domain chưa đúng (vd: huong.vu3)'; end if;
  if v_floor !~ '^[A-Z0-9]{1,4}$' or (v_store.public_floors is not null and not (v_floor = any (v_store.public_floors))) then
    raise exception 'Tầng chưa đúng, chỉ giao tầng %', array_to_string(coalesce(v_store.public_floors, '{}'), ', ');
  end if;
  if v_payment not in ('transfer', 'cash') then raise exception 'Hình thức thanh toán không hợp lệ'; end if;
  if jsonb_typeof(p_order -> 'lines') <> 'array' or jsonb_array_length(p_order -> 'lines') not between 1 and 30 then
    raise exception 'Đơn chưa có món nào';
  end if;

  select count(*) into v_count from public.preorders p
  where p.store_id = v_store.id and p.customer_domain = v_domain and p.created_at > now() - interval '10 minutes';
  if v_count >= 5 then raise exception 'Bạn vừa đặt nhiều đơn liên tiếp, thử lại sau ít phút nhé'; end if;

  for v_line in select e.value from jsonb_array_elements(p_order -> 'lines') as e(value) loop
    v_qty := (v_line ->> 'qty')::integer;
    if v_qty is null or v_qty not between 1 and 99 then raise exception 'Số lượng không hợp lệ'; end if;

    if v_line ->> 'kind' = 'single' then
      v_pid := (v_line ->> 'product_id')::uuid;
      select p.id, p.name, p.public_sold_out as sold_out, (select pp.sale_price from public.product_prices pp
                             where pp.product_id = p.id and pp.effective_from <= v_today and pp.sale_price is not null
                             order by pp.effective_from desc limit 1) as price
      into v_prod from public.products p
      where p.id = v_pid
        and p.store_id = v_store.id
        and (p.is_active or p.public_only)
        and p.public_sale_mode = 'single'
        and not (coalesce(p.category, '') = any (coalesce(v_store.public_hidden_categories, '{}')));
      if not found or v_prod.price is null then raise exception 'Món không còn bán lẻ'; end if;
      if v_prod.sold_out then raise exception '% vừa hết hàng, bạn bỏ món này khỏi đơn nhé', v_prod.name; end if;
      v_unit := v_prod.price;
      v_out := v_out || jsonb_build_object('kind', 'single', 'product_id', v_prod.id, 'title', v_prod.name, 'detail', 'Bán lẻ', 'qty', v_qty, 'unit_price', v_unit);

    elsif v_line ->> 'kind' = 'set' then
      v_size := (v_line ->> 'size')::integer;
      if v_size not in (4, 6) or jsonb_typeof(v_line -> 'mix') <> 'object' then raise exception 'Set không hợp lệ'; end if;
      v_jars := 0; v_sum := 0; v_count := 0; v_category := null; v_detail := '';
      for v_entry in
        select (e.key)::uuid as pid, (e.value)::integer as n, p.name, p.category, p.public_sold_out as sold_out,
               (select pp.sale_price from public.product_prices pp
                 where pp.product_id = p.id and pp.effective_from <= v_today and pp.sale_price is not null
                 order by pp.effective_from desc limit 1) as price
        from jsonb_each_text(v_line -> 'mix') as e
        left join public.products p
          on p.id = (e.key)::uuid
         and p.store_id = v_store.id
         and (p.is_active or p.public_only)
         and p.public_sale_mode = 'set'
         and not (coalesce(p.category, '') = any (coalesce(v_store.public_hidden_categories, '{}')))
        where (e.value)::integer > 0
        order by p.name
      loop
        if v_entry.name is null then raise exception 'Vị trong set không còn bán'; end if;
        if v_entry.sold_out then raise exception 'Vị % vừa hết hàng, bạn đổi vị khác trong set nhé', v_entry.name; end if;
        if v_category is not null and v_entry.category is distinct from v_category then raise exception 'Một set chỉ gồm các vị cùng loại'; end if;
        v_category := v_entry.category;
        v_jars := v_jars + v_entry.n;
        v_count := v_count + 1;
        v_pid := v_entry.pid;
        v_sum := case when v_sum is null or v_entry.price is null then null else v_sum + v_entry.n * v_entry.price end;
        v_detail := v_detail || case when v_detail = '' then '' else ' + ' end || v_entry.n || ' ' || v_entry.name;
      end loop;
      if v_jars <> v_size then raise exception 'Set % hũ phải chọn đủ % hũ', v_size, v_size; end if;

      v_unit := null;
      if v_count = 1 then
        select r.price into v_unit from public.storefront_set_prices r where r.store_id = v_store.id and r.set_size = v_size and r.product_id = v_pid;
      end if;
      if v_unit is null then
        select count(*) into v_line_size from public.products p
        where p.store_id = v_store.id
          and (p.is_active or p.public_only)
          and p.public_sale_mode = 'set'
          and p.category is not distinct from v_category
          and not (coalesce(p.category, '') = any (coalesce(v_store.public_hidden_categories, '{}')));
        if v_line_size >= 2 then
          select r.price into v_unit
          from public.storefront_set_prices r
          where r.store_id = v_store.id
            and r.set_size = v_size
            and r.product_id is null
            and (r.category = v_category or r.category is null)
          order by (r.category is null) asc
          limit 1;
        end if;
      end if;
      v_unit := coalesce(v_unit, v_sum);
      if v_unit is null then raise exception 'Set chưa có giá'; end if;
      v_out := v_out || jsonb_build_object('kind', 'set', 'size', v_size, 'mix', v_line -> 'mix', 'title', 'Set ' || v_size || ' hũ', 'detail', v_detail, 'qty', v_qty, 'unit_price', v_unit);
    else
      raise exception 'Loại món không hợp lệ';
    end if;
    v_total := v_total + v_unit * v_qty;
  end loop;

  if v_total >= 500000 and v_payment = 'cash' then
    raise exception 'Đơn từ 500.000đ bạn chuyển khoản trước giúp Hogi nhé';
  end if;

  loop
    v_try := v_try + 1;
    v_code := case when v_store.code = 'hogi' then 'HG' else upper(left(v_store.code, 2)) end
              || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'YY')
              || lpad(extract(doy from (now() at time zone 'Asia/Ho_Chi_Minh'))::text, 3, '0')
              || (select string_agg(substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from public.preorders p where p.store_id = v_store.id and p.code = v_code) or v_try >= 8;
  end loop;

  insert into public.preorders (store_id, code, customer_name, customer_domain, floor, payment, lines, total)
  values (v_store.id, v_code, v_name, v_domain, v_floor, v_payment, v_out, v_total);

  return jsonb_build_object('code', v_code, 'total', v_total, 'lines', v_out);
end;
$$;
revoke execute on function public.submit_preorder(text, jsonb) from public;
grant execute on function public.submit_preorder(text, jsonb) to anon, authenticated;

alter table public.company_sets drop constraint if exists company_sets_set_size_check;
alter table public.company_sets
  add constraint company_sets_set_size_check check (set_size in (2, 4, 6));

create or replace function public.create_company_distribution(
  p_store_id  uuid,
  p_date      date,
  p_note      text,
  p_groups    jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group    jsonb;
  v_size     integer;
  v_count    integer;
  v_mix      jsonb;
  v_key      text;
  v_qty      integer;
  v_sum      integer;
  v_product  record;
  v_totals   jsonb := '{}'::jsonb;
  v_note     text := nullif(btrim(coalesce(p_note, '')), '');
  v_home     integer;
  v_shop     integer;
begin
  if not (public.is_admin() or public.is_store_member(p_store_id)) then
    raise exception 'Bạn không có quyền thao tác với cửa hàng này' using errcode = '42501';
  end if;
  if p_groups is null or jsonb_typeof(p_groups) <> 'array' or jsonb_array_length(p_groups) = 0 then
    raise exception 'Chưa có set nào';
  end if;

  -- Kiểm tra từng nhóm set và cộng tổng hũ từng vị
  for v_group in select e.value from jsonb_array_elements(p_groups) as e(value) loop
    v_size  := (v_group ->> 'size')::integer;
    v_count := (v_group ->> 'count')::integer;
    v_mix   := v_group -> 'mix';
    if v_size is null or v_size not in (2, 4, 6) then
      raise exception 'Cỡ set chỉ nhận 2, 4 hoặc 6';
    end if;
    if v_count is null or v_count <= 0 or v_count > 10000 then
      raise exception 'Số set phải là số nguyên > 0';
    end if;
    if v_mix is null or jsonb_typeof(v_mix) <> 'object' then
      raise exception 'Set chưa có vị nào';
    end if;

    v_sum := 0;
    for v_key, v_qty in select k, (v)::text::integer from jsonb_each(v_mix) as m(k, v) loop
      if v_qty is null or v_qty < 0 then
        raise exception 'Số hũ mỗi vị phải là số nguyên';
      end if;
      continue when v_qty = 0;
      select p.name, p.tracks_stock, p.is_active into v_product
      from public.products p
      where p.id = v_key::uuid and p.store_id = p_store_id;
      if not found then
        raise exception 'Sản phẩm % không thuộc cửa hàng này', v_key;
      end if;
      v_sum := v_sum + v_qty;
      v_totals := jsonb_set(v_totals, array[v_key], to_jsonb(coalesce((v_totals ->> v_key)::integer, 0) + v_qty * v_count));
    end loop;
    if v_sum <> v_size then
      raise exception 'Mỗi set % hũ nhưng đang chọn % hũ', v_size, v_sum;
    end if;
  end loop;

  -- Phân phối từng vị (create_transfer kiểm tra quyền, tồn ở nhà, ngày, món đếm tồn / đang bán)
  -- Thiếu hàng ở nhà thì lấy phần thiếu từ quán (chuyển quán -> nhà rồi mới phân phối cho công ty, ghi đủ cả hai bước)
  for v_key, v_qty in select k, (v)::text::integer from jsonb_each(v_totals) as t(k, v) loop
    select coalesce(sum(b.qty_home) filter (where b.received_date <= coalesce(p_date, (now() at time zone 'Asia/Ho_Chi_Minh')::date)), 0),
           coalesce(sum(b.qty_shop), 0)
    into v_home, v_shop
    from public.stock_batches b
    where b.store_id = p_store_id and b.product_id = v_key::uuid;

    if v_qty > v_home then
      if v_qty - v_home > v_shop then
        select p.name into v_product from public.products p where p.id = v_key::uuid;
        raise exception 'Không đủ hàng cho "%": nhà % + quán %, cần %', v_product.name, v_home, v_shop, v_qty;
      end if;
      perform public.create_shop_return(p_store_id, v_key::uuid, v_qty - v_home, p_date, 'Lấy từ quán cho công ty');
    end if;
    perform public.create_transfer(p_store_id, v_key::uuid, v_qty, p_date, v_note, 'company');
  end loop;

  insert into public.company_sets (store_id, distribution_date, set_size, set_count, mix, note, created_by)
  select
    p_store_id,
    coalesce(p_date, (now() at time zone 'Asia/Ho_Chi_Minh')::date),
    (e.value ->> 'size')::integer,
    (e.value ->> 'count')::integer,
    (select coalesce(jsonb_object_agg(m.k, m.v), '{}'::jsonb)
       from jsonb_each(e.value -> 'mix') as m(k, v)
      where (m.v)::text::integer > 0),
    v_note,
    auth.uid()
  from jsonb_array_elements(p_groups) as e(value);
end;
$$;
