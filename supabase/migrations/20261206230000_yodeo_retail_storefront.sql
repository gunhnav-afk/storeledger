-- =============================================================================
-- YoDẻo Retail Storefront — CSDL bán lẻ riêng biệt (tách hoàn toàn khỏi Hogi)
--   * Chỉ bán Sữa chua dẻo 4 vị: Truyền thống (13k), Matcha Đài Loan (15k),
--     Phô mai bột nhập khẩu (15k), Nếp cẩm (15k). KHÔNG có Hy Lạp, Ca cao, Flan.
--   * Hỗ trợ bán CẢ LẺ từng hũ lẫn SET 4 HŨ (bỏ Set 6 hũ).
--   * Tính phí giao hàng theo khoảng cách từ 2 điểm giao: 08 Hoàng Văn Thái (Q.7) & Tân Thới Nhất 01 (Q.12),
--     Freeship bán kính <= 3km.
-- =============================================================================

create table if not exists public.yodeo_settings (
  id                  text primary key default 'default' check (id = 'default'),
  name                text not null default 'YoDẻo',
  phone               text default '0984 932 183',
  instagram           text default 'yodeo.sg',
  threads             text default 'yodeo.sg',
  tagline             text default 'Sữa chua dẻo ủ tươi mỗi ngày — mua lẻ hoặc chọn set 4 hũ tự phối vị, giao nhanh tận nơi.',
  delivery_area       text default 'Freeship 3km quanh 08 Hoàng Văn Thái (Q.7) & Tân Thới Nhất 01 (Q.12)',
  delivery_note       text default 'Freeship trong bán kính 3km từ 08 Hoàng Văn Thái (Quận 7) và Tân Thới Nhất 01 (Quận 12). Ngoài 3km tính phí ship theo khoảng cách thực tế.',
  freeship_km         numeric(5,2) not null default 3 check (freeship_km >= 0),
  shipping_fee_per_km numeric(10,2) not null default 5000 check (shipping_fee_per_km >= 0),
  bank_code           text,
  bank_account        text,
  bank_holder         text,
  qr_payload          text,
  qr_label            text,
  is_open             boolean not null default true,
  disabled_categories text[] not null default '{}',
  updated_at          timestamptz not null default now()
);

alter table public.yodeo_settings add column if not exists threads text default 'yodeo.sg';
alter table public.yodeo_settings add column if not exists freeship_km numeric(5,2) not null default 3;
alter table public.yodeo_settings add column if not exists shipping_fee_per_km numeric(10,2) not null default 5000;

create table if not exists public.yodeo_products (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  category    text not null check (char_length(btrim(category)) between 1 and 60),
  description text,
  price       numeric(12,2) not null check (price > 0),
  sale_mode   text not null default 'both' check (sale_mode in ('both', 'set', 'single')),
  image_url   text,
  image_x     numeric(5,2),
  image_y     numeric(5,2),
  image_zoom  numeric(4,2),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  is_sold_out boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists yodeo_products_active_sort_idx
  on public.yodeo_products (is_active, sort_order, name);
create index if not exists yodeo_products_category_idx
  on public.yodeo_products (category);

create table if not exists public.yodeo_set_prices (
  id         uuid primary key default gen_random_uuid(),
  set_size   integer not null check (set_size = 4),
  product_id uuid references public.yodeo_products (id) on delete cascade,
  category   text,
  price      numeric(12,2) not null check (price > 0),
  created_at timestamptz not null default now()
);

create unique index if not exists yodeo_set_prices_unique_idx
  on public.yodeo_set_prices (
    set_size,
    coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(category, '')
  );

create table if not exists public.yodeo_orders (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null unique,
  customer_name        text not null check (char_length(btrim(customer_name)) between 2 and 80),
  customer_phone       text not null check (customer_phone ~ '^0[0-9]{8,11}$'),
  delivery_address     text not null check (char_length(btrim(delivery_address)) between 5 and 240),
  note                 text check (note is null or char_length(note) <= 300),
  payment              text not null check (payment in ('transfer', 'cash')),
  lines                jsonb not null check (jsonb_typeof(lines) = 'array'),
  subtotal             numeric(12,2) not null check (subtotal > 0),
  shipping_hub         text,
  shipping_distance_km numeric(6,2) check (shipping_distance_km is null or shipping_distance_km >= 0),
  shipping_fee         numeric(12,2) not null default 0 check (shipping_fee >= 0),
  total                numeric(12,2) not null check (total > 0),
  status               text not null default 'new' check (status in ('new', 'confirmed', 'paid', 'shipping', 'delivered', 'cancelled')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

alter table public.yodeo_orders add column if not exists shipping_hub text;
alter table public.yodeo_orders add column if not exists shipping_distance_km numeric(6,2);

create index if not exists yodeo_orders_created_idx
  on public.yodeo_orders (created_at desc);
create index if not exists yodeo_orders_phone_created_idx
  on public.yodeo_orders (customer_phone, created_at desc);
create index if not exists yodeo_orders_status_created_idx
  on public.yodeo_orders (status, created_at desc);
create index if not exists yodeo_orders_code_phone_idx
  on public.yodeo_orders (code, customer_phone);

create or replace function public.yodeo_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists yodeo_settings_touch on public.yodeo_settings;
create trigger yodeo_settings_touch
  before update on public.yodeo_settings
  for each row execute function public.yodeo_touch();

drop trigger if exists yodeo_products_touch on public.yodeo_products;
create trigger yodeo_products_touch
  before update on public.yodeo_products
  for each row execute function public.yodeo_touch();

drop trigger if exists yodeo_orders_touch on public.yodeo_orders;
create trigger yodeo_orders_touch
  before update on public.yodeo_orders
  for each row execute function public.yodeo_touch();

alter table public.yodeo_settings enable row level security;
alter table public.yodeo_products enable row level security;
alter table public.yodeo_set_prices enable row level security;
alter table public.yodeo_orders enable row level security;

revoke all on table public.yodeo_settings from public, anon;
revoke all on table public.yodeo_products from public, anon;
revoke all on table public.yodeo_set_prices from public, anon;
revoke all on table public.yodeo_orders from public, anon;

grant select, insert, update on public.yodeo_settings to authenticated;
grant select, insert, update, delete on public.yodeo_products to authenticated;
grant select, insert, update, delete on public.yodeo_set_prices to authenticated;
grant select, update, delete on public.yodeo_orders to authenticated;

drop policy if exists yodeo_settings_admin_all on public.yodeo_settings;
create policy yodeo_settings_admin_all on public.yodeo_settings
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists yodeo_products_admin_all on public.yodeo_products;
create policy yodeo_products_admin_all on public.yodeo_products
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists yodeo_set_prices_admin_all on public.yodeo_set_prices;
create policy yodeo_set_prices_admin_all on public.yodeo_set_prices
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists yodeo_orders_admin_all on public.yodeo_orders;
create policy yodeo_orders_admin_all on public.yodeo_orders
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'yodeo_orders'
     ) then
    alter publication supabase_realtime add table public.yodeo_orders;
  end if;
end $$;

-- =============================================================================
-- Dữ liệu khởi tạo YoDẻo (chỉ 4 vị Sữa chua dẻo, hỗ trợ mua lẻ & Set 4 hũ)
-- =============================================================================

insert into public.yodeo_settings (id, name, phone, instagram, threads)
values ('default', 'YoDẻo', '0984 932 183', 'yodeo.sg', 'yodeo.sg')
on conflict (id) do nothing;

insert into public.yodeo_products (slug, name, category, description, price, sale_mode, image_x, image_y, image_zoom, sort_order)
values
  ('sua-chua-truyen-thong', 'Truyền thống', 'Sữa chua', 'Vị sữa tươi nguyên bản, dẻo mịn, chua thanh béo dịu', 13000, 'both', 50, 68, 1, 10),
  ('sua-chua-matcha',       'Matcha',       'Sữa chua', 'Vị Matcha Đài Loan thơm dịu, đậm vị trà xanh',         15000, 'both', 50, 56, 1, 20),
  ('sua-chua-pho-mai',      'Phô mai',      'Sữa chua', 'Béo thơm mịn mượt làm từ bột phô mai nhập khẩu',       15000, 'both', 50, 30, 1, 30),
  ('sua-chua-nep-cam',      'Nếp cẩm',      'Sữa chua', 'Nếp cẩm dẻo thơm nấu mềm quyện sữa chua dẻo mịn',      15000, 'both', 0,  45, 1, 40)
on conflict (slug) do update set
  description = excluded.description,
  price = excluded.price,
  sale_mode = excluded.sale_mode;

-- Bảng giá Set 4 hũ YoDẻo
do $$
declare
  v_sc_tt uuid;
begin
  select id into v_sc_tt from public.yodeo_products where slug = 'sua-chua-truyen-thong';

  if v_sc_tt is not null then
    insert into public.yodeo_set_prices (set_size, product_id, category, price)
    values (4, v_sc_tt, null, 50000)
    on conflict do nothing;
  end if;

  insert into public.yodeo_set_prices (set_size, product_id, category, price)
  values (4, null, 'Sữa chua', 55000)
  on conflict do nothing;
end $$;

-- =============================================================================
-- RPC: get_yodeo_menu()
-- =============================================================================
create or replace function public.get_yodeo_menu()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_store  record;
  v_items  jsonb;
  v_prices jsonb;
  v_bank   jsonb := null;
  v_pay    jsonb := null;
begin
  select * into v_store from public.yodeo_settings where id = 'default';
  if not found then
    return null;
  end if;

  if v_store.bank_code is not null and v_store.bank_account is not null and v_store.bank_holder is not null then
    v_bank := jsonb_build_object('code', v_store.bank_code, 'account', v_store.bank_account, 'holder', v_store.bank_holder);
  end if;
  if v_store.qr_payload is not null and v_store.bank_holder is not null then
    v_pay := jsonb_build_object('payload', v_store.qr_payload, 'label', v_store.qr_label, 'holder', v_store.bank_holder);
  end if;

  select coalesce(jsonb_agg(i order by i.sort_order, i.name), '[]'::jsonb) into v_items
  from (
    select
      p.id,
      p.slug,
      p.name,
      p.category,
      p.description,
      p.price,
      p.sale_mode as mode,
      p.is_sold_out as sold_out,
      p.image_url,
      p.image_x,
      p.image_y,
      p.image_zoom,
      p.sort_order
    from public.yodeo_products p
    where p.is_active
  ) i;

  select coalesce(
    jsonb_agg(
      jsonb_build_object('size', r.set_size, 'product_id', r.product_id, 'category', r.category, 'price', r.price)
      order by r.set_size, r.product_id nulls last, r.category nulls last
    ),
    '[]'::jsonb
  )
  into v_prices
  from public.yodeo_set_prices r
  where r.set_size = 4;

  return jsonb_build_object(
    'store', jsonb_build_object(
      'name', v_store.name,
      'phone', v_store.phone,
      'instagram', v_store.instagram,
      'threads', v_store.threads,
      'tagline', v_store.tagline,
      'delivery_area', v_store.delivery_area,
      'delivery_note', v_store.delivery_note,
      'freeship_km', v_store.freeship_km,
      'shipping_fee_per_km', v_store.shipping_fee_per_km,
      'is_open', v_store.is_open,
      'bank', v_bank,
      'pay', v_pay,
      'set_prices', v_prices,
      'disabled_categories', coalesce(to_jsonb(v_store.disabled_categories), '[]'::jsonb)
    ),
    'items', v_items
  );
end;
$$;
revoke execute on function public.get_yodeo_menu() from public;
grant execute on function public.get_yodeo_menu() to anon, authenticated;

-- =============================================================================
-- RPC: submit_yodeo_order(p_order jsonb)
-- Hỗ trợ cả mua lẻ (single) và Set 4 hũ (set), tự tính tiền hàng & tiền ship phía server
-- =============================================================================
create or replace function public.submit_yodeo_order(p_order jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_store     record;
  v_name      text := btrim(coalesce(p_order ->> 'name', ''));
  v_phone_raw text := regexp_replace(btrim(coalesce(p_order ->> 'phone', '')), '[^0-9+]', '', 'g');
  v_phone     text;
  v_address   text := btrim(coalesce(p_order ->> 'address', ''));
  v_note      text := nullif(btrim(coalesce(p_order ->> 'note', '')), '');
  v_payment   text := coalesce(p_order ->> 'payment', 'transfer');
  v_hub       text := nullif(btrim(coalesce(p_order ->> 'shipping_hub', '')), '');
  v_dist_km   numeric := nullif(btrim(coalesce(p_order ->> 'shipping_distance_km', '')), '')::numeric;
  v_line      jsonb;
  v_out       jsonb := '[]'::jsonb;
  v_subtotal  numeric := 0;
  v_shipping  numeric := 0;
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
  v_created   timestamptz;
begin
  select * into v_store from public.yodeo_settings where id = 'default';
  if not found or not v_store.is_open then
    raise exception 'YoDẻo hiện tạm ngưng nhận đơn trực tuyến, bạn vui lòng quay lại sau nhé';
  end if;

  v_phone := regexp_replace(v_phone_raw, '^\+84', '0');
  if v_phone ~ '^84[0-9]{8,10}$' then
    v_phone := '0' || substr(v_phone, 3);
  end if;
  v_phone := regexp_replace(v_phone, '[^0-9]', '', 'g');

  if char_length(v_name) not between 2 and 80 then
    raise exception 'Vui lòng nhập họ và tên của bạn';
  end if;
  if v_phone !~ '^0[0-9]{8,11}$' then
    raise exception 'Số điện thoại chưa hợp lệ (vd: 0984 932 183)';
  end if;
  if char_length(v_address) not between 5 and 240 then
    raise exception 'Vui lòng nhập địa chỉ giao hàng cụ thể';
  end if;
  if v_note is not null and char_length(v_note) > 300 then
    raise exception 'Ghi chú tối đa 300 ký tự';
  end if;
  if v_payment not in ('transfer', 'cash') then
    raise exception 'Hình thức thanh toán không hợp lệ';
  end if;
  if v_dist_km is not null and (v_dist_km < 0 or v_dist_km > 100) then
    raise exception 'Khoảng cách giao hàng không hợp lệ';
  end if;
  if jsonb_typeof(p_order -> 'lines') <> 'array' or jsonb_array_length(p_order -> 'lines') not between 1 and 30 then
    raise exception 'Đơn hàng chưa có sản phẩm nào';
  end if;

  select count(*) into v_count
  from public.yodeo_orders o
  where o.customer_phone = v_phone
    and o.created_at > now() - interval '10 minutes';
  if v_count >= 5 then
    raise exception 'Bạn vừa đặt nhiều đơn liên tiếp, vui lòng thử lại sau ít phút nhé';
  end if;

  for v_line in select e.value from jsonb_array_elements(p_order -> 'lines') as e(value) loop
    v_qty := (v_line ->> 'qty')::integer;
    if v_qty is null or v_qty not between 1 and 99 then
      raise exception 'Số lượng không hợp lệ';
    end if;

    if v_line ->> 'kind' = 'single' then
      v_pid := (v_line ->> 'product_id')::uuid;
      select p.id, p.name, p.price, p.is_sold_out as sold_out
      into v_prod
      from public.yodeo_products p
      where p.id = v_pid
        and p.is_active
        and p.sale_mode in ('both', 'single')
        and not (p.category = any (coalesce(v_store.disabled_categories, '{}')));
      if not found or v_prod.price is null then
        raise exception 'Món không còn mở bán lẻ';
      end if;
      if v_prod.sold_out then
        raise exception '% vừa hết hàng, bạn bỏ món này khỏi đơn nhé', v_prod.name;
      end if;
      v_unit := v_prod.price;
      v_out := v_out || jsonb_build_object(
        'kind', 'single',
        'product_id', v_prod.id,
        'title', v_prod.name,
        'detail', 'Mua lẻ',
        'qty', v_qty,
        'unit_price', v_unit
      );

    elsif v_line ->> 'kind' = 'set' then
      v_size := (v_line ->> 'size')::integer;
      if v_size <> 4 or jsonb_typeof(v_line -> 'mix') <> 'object' then
        raise exception 'Chỉ hỗ trợ Set 4 hũ';
      end if;
      v_jars := 0; v_sum := 0; v_count := 0; v_category := null; v_detail := '';
      for v_entry in
        select (e.key)::uuid as pid, (e.value)::integer as n, p.name, p.category, p.price, p.is_sold_out as sold_out
        from jsonb_each_text(v_line -> 'mix') as e
        left join public.yodeo_products p
          on p.id = (e.key)::uuid
         and p.is_active
         and p.sale_mode in ('both', 'set')
         and not (p.category = any (coalesce(v_store.disabled_categories, '{}')))
        where (e.value)::integer > 0
        order by p.sort_order, p.name
      loop
        if v_entry.name is null then
          raise exception 'Vị trong set không còn mở bán';
        end if;
        if v_entry.sold_out then
          raise exception 'Vị % vừa hết hàng, bạn đổi vị khác trong set nhé', v_entry.name;
        end if;
        if v_category is not null and v_entry.category is distinct from v_category then
          raise exception 'Một set chỉ gồm các vị cùng dòng sản phẩm';
        end if;
        v_category := v_entry.category;
        v_jars := v_jars + v_entry.n;
        v_count := v_count + 1;
        v_pid := v_entry.pid;
        v_sum := v_sum + v_entry.n * v_entry.price;
        v_detail := v_detail || case when v_detail = '' then '' else ' + ' end || v_entry.n || ' ' || v_entry.name;
      end loop;
      if v_jars <> v_size then
        raise exception 'Set 4 hũ phải chọn đủ 4 hũ';
      end if;

      v_unit := null;
      if v_count = 1 then
        select r.price into v_unit
        from public.yodeo_set_prices r
        where r.set_size = v_size and r.product_id = v_pid;
      end if;
      if v_unit is null then
        select count(*) into v_line_size
        from public.yodeo_products p
        where p.is_active
          and p.sale_mode in ('both', 'set')
          and p.category is not distinct from v_category
          and not (p.category = any (coalesce(v_store.disabled_categories, '{}')));
        if v_line_size >= 2 then
          select r.price into v_unit
          from public.yodeo_set_prices r
          where r.set_size = v_size
            and r.product_id is null
            and (r.category = v_category or r.category is null)
          order by (r.category is null) asc
          limit 1;
        end if;
      end if;
      v_unit := coalesce(v_unit, v_sum);
      if v_unit is null then
        raise exception 'Set chưa có giá';
      end if;
      v_out := v_out || jsonb_build_object(
        'kind', 'set',
        'size', v_size,
        'mix', v_line -> 'mix',
        'title', 'Set 4 hũ ' || v_category,
        'detail', v_detail,
        'qty', v_qty,
        'unit_price', v_unit
      );
    else
      raise exception 'Loại sản phẩm không hợp lệ';
    end if;

    v_subtotal := v_subtotal + v_unit * v_qty;
  end loop;

  -- Tính phí ship theo khoảng cách từ điểm giao gần nhất (Freeship <= freeship_km, vượt tính shipping_fee_per_km/km tối thiểu 10.000đ)
  if v_dist_km is not null and v_dist_km > v_store.freeship_km then
    v_shipping := greatest(10000, round(((v_dist_km - v_store.freeship_km) * v_store.shipping_fee_per_km) / 1000.0) * 1000);
  else
    v_shipping := 0;
  end if;

  v_total := v_subtotal + v_shipping;

  if v_total >= 500000 and v_payment = 'cash' then
    raise exception 'Đơn từ 500.000đ bạn vui lòng chuyển khoản trước giúp YoDẻo nhé';
  end if;

  loop
    v_try := v_try + 1;
    v_code := 'YD'
              || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'YY')
              || lpad(extract(doy from (now() at time zone 'Asia/Ho_Chi_Minh'))::text, 3, '0')
              || (select string_agg(substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from public.yodeo_orders o where o.code = v_code) or v_try >= 8;
  end loop;

  insert into public.yodeo_orders (
    code, customer_name, customer_phone, delivery_address, note,
    payment, lines, subtotal, shipping_hub, shipping_distance_km, shipping_fee, total
  )
  values (
    v_code, v_name, v_phone, v_address, v_note,
    v_payment, v_out, v_subtotal, v_hub, v_dist_km, v_shipping, v_total
  )
  returning created_at into v_created;

  return jsonb_build_object(
    'code', v_code,
    'subtotal', v_subtotal,
    'shipping_hub', v_hub,
    'shipping_distance_km', v_dist_km,
    'shipping_fee', v_shipping,
    'total', v_total,
    'lines', v_out,
    'created_at', v_created
  );
end;
$$;
revoke execute on function public.submit_yodeo_order(jsonb) from public;
grant execute on function public.submit_yodeo_order(jsonb) to anon, authenticated;

-- =============================================================================
-- RPC: lookup_yodeo_order(p_code, p_phone)
-- =============================================================================
create or replace function public.lookup_yodeo_order(p_code text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code      text := upper(btrim(coalesce(p_code, '')));
  v_phone_raw text := regexp_replace(btrim(coalesce(p_phone, '')), '[^0-9+]', '', 'g');
  v_phone     text;
  v_order     record;
begin
  v_phone := regexp_replace(v_phone_raw, '^\+84', '0');
  if v_phone ~ '^84[0-9]{8,10}$' then
    v_phone := '0' || substr(v_phone, 3);
  end if;
  v_phone := regexp_replace(v_phone, '[^0-9]', '', 'g');

  if v_code = '' or v_phone !~ '^0[0-9]{8,11}$' then
    return null;
  end if;

  select * into v_order
  from public.yodeo_orders o
  where o.code = v_code
    and o.customer_phone = v_phone;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'code', v_order.code,
    'status', v_order.status,
    'payment', v_order.payment,
    'customer_name', v_order.customer_name,
    'customer_phone', v_order.customer_phone,
    'delivery_address', v_order.delivery_address,
    'note', v_order.note,
    'lines', v_order.lines,
    'subtotal', v_order.subtotal,
    'shipping_hub', v_order.shipping_hub,
    'shipping_distance_km', v_order.shipping_distance_km,
    'shipping_fee', v_order.shipping_fee,
    'total', v_order.total,
    'created_at', v_order.created_at,
    'updated_at', v_order.updated_at
  );
end;
$$;
revoke execute on function public.lookup_yodeo_order(text, text) from public;
grant execute on function public.lookup_yodeo_order(text, text) to anon, authenticated;

-- =============================================================================
-- RPC: save_yodeo_set_prices(p_rules jsonb)
-- =============================================================================
create or replace function public.save_yodeo_set_prices(p_rules jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  if not (select public.is_admin()) then
    raise exception 'Chỉ quản trị mới được sửa bảng giá YoDẻo';
  end if;
  if jsonb_typeof(p_rules) <> 'array' then
    raise exception 'Dữ liệu bảng giá không hợp lệ';
  end if;

  delete from public.yodeo_set_prices;

  insert into public.yodeo_set_prices (set_size, product_id, category, price)
  select
    (r ->> 'size')::integer,
    nullif(r ->> 'product_id', '')::uuid,
    nullif(btrim(r ->> 'category'), ''),
    (r ->> 'price')::numeric
  from jsonb_array_elements(p_rules) as r;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.save_yodeo_set_prices(jsonb) from public;
grant execute on function public.save_yodeo_set_prices(jsonb) to authenticated;
