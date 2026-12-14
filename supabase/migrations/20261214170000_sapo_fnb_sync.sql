-- =============================================================================
-- Đồng bộ hoá đơn Sapo FnB -> Sổ Xanh (quán Bún đậu / bundau)
--   * sapo_sync_logs: lịch sử các lần chạy tự động 03:00 sáng / thủ công / Extension.
--   * sync_sapo_invoices: chỉ service_role gọi được; cập nhật revenue_invoices đúng theo Sapo
--     và tính lại daily_revenue cho các (ngày, kênh) bị ảnh hưởng (không đụng chi phí / khoản thu khác).
--   * Lưu bí mật (x-fnb-token, x-merchant-id, x-store-id, cron secret, extension key) trong Supabase Vault.
--   * pg_cron chạy lúc 20:00 UTC mỗi ngày (= 03:00 sáng giờ Việt Nam UTC+7).
-- =============================================================================

create extension if not exists pg_net with schema extensions;

create table if not exists public.sapo_sync_logs (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null references public.stores (id) on delete cascade,
  from_date       date not null,
  to_date         date not null,
  trigger_source  text not null check (trigger_source in ('cron', 'manual', 'extension')),
  status          text not null check (status in ('success', 'token_expired', 'error')),
  fetched_count   integer not null default 0,
  inserted_count  integer not null default 0,
  updated_count   integer not null default 0,
  skipped_count   integer not null default 0,
  days_affected   integer not null default 0,
  message         text,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);

create index if not exists sapo_sync_logs_store_created_idx on public.sapo_sync_logs (store_id, created_at desc);
create index if not exists sapo_sync_logs_created_by_idx on public.sapo_sync_logs (created_by);

alter table public.sapo_sync_logs enable row level security;
revoke all on table public.sapo_sync_logs from public, anon;
grant select on table public.sapo_sync_logs to authenticated;

drop policy if exists sapo_sync_logs_select_admin on public.sapo_sync_logs;
create policy sapo_sync_logs_select_admin on public.sapo_sync_logs
  for select to authenticated using ((select public.is_admin()));

-- Helper nội bộ lưu/cập nhật Vault secret (không lộ ra API)
create or replace function public._upsert_vault_secret(p_name text, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  select id into v_secret_id from vault.secrets where name = p_name limit 1;
  if v_secret_id is not null then
    perform vault.update_secret(v_secret_id, p_secret);
  else
    perform vault.create_secret(p_secret, p_name);
  end if;
end;
$$;
revoke all on function public._upsert_vault_secret(text, text) from public, anon, authenticated;

-- RPC đồng bộ hoá đơn dành riêng cho Edge Function (service_role).
-- Cập nhật đúng theo Sapo (upsert theo store_id + invoice_code) và tính lại daily_revenue cho các (ngày, kênh) bị ảnh hưởng.
create or replace function public.sync_sapo_invoices(p_store_code text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store_id  uuid;
  v_row       jsonb;
  v_inserted  integer := 0;
  v_updated   integer := 0;
  v_days      integer := 0;
  v_old       record;
  v_key       record;
  v_total     numeric;
  v_count     integer;
begin
  select s.id into v_store_id from public.stores s where s.code = p_store_code limit 1;
  if v_store_id is null then
    raise exception 'Không tìm thấy cửa hàng %', p_store_code;
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Dữ liệu hoá đơn không hợp lệ';
  end if;
  if jsonb_array_length(p_rows) = 0 then
    return jsonb_build_object('store_id', v_store_id, 'inserted', 0, 'updated', 0, 'days', 0);
  end if;

  create temporary table if not exists pg_temp.sapo_sync_keys (
    revenue_date date,
    channel text,
    unique (revenue_date, channel)
  ) on commit drop;
  truncate table pg_temp.sapo_sync_keys;

  for v_row in select e.value from jsonb_array_elements(p_rows) as e(value) loop
    select i.revenue_date, i.channel into v_old
    from public.revenue_invoices i
    where i.store_id = v_store_id and i.invoice_code = v_row ->> 'invoice_code';

    if found then
      insert into pg_temp.sapo_sync_keys values (v_old.revenue_date, v_old.channel) on conflict do nothing;
      v_updated := v_updated + 1;
    else
      v_inserted := v_inserted + 1;
    end if;

    insert into public.revenue_invoices (
      store_id, invoice_code, status, source, payment_method, channel,
      revenue_date, created_time, paid_time, goods_total, discount, total_paid
    )
    values (
      v_store_id,
      v_row ->> 'invoice_code',
      v_row ->> 'status',
      nullif(v_row ->> 'source', ''),
      nullif(v_row ->> 'payment_method', ''),
      coalesce(v_row ->> 'channel', 'in_store'),
      (v_row ->> 'revenue_date')::date,
      nullif(v_row ->> 'created_time', '')::timestamp,
      nullif(v_row ->> 'paid_time', '')::timestamp,
      coalesce((v_row ->> 'goods_total')::numeric, 0),
      coalesce((v_row ->> 'discount')::numeric, 0),
      (v_row ->> 'total_paid')::numeric
    )
    on conflict (store_id, invoice_code) do update set
      status = excluded.status,
      source = excluded.source,
      payment_method = excluded.payment_method,
      channel = excluded.channel,
      revenue_date = excluded.revenue_date,
      created_time = excluded.created_time,
      paid_time = excluded.paid_time,
      goods_total = excluded.goods_total,
      discount = excluded.discount,
      total_paid = excluded.total_paid;

    insert into pg_temp.sapo_sync_keys values (
      (v_row ->> 'revenue_date')::date,
      coalesce(v_row ->> 'channel', 'in_store')
    ) on conflict do nothing;
  end loop;

  for v_key in select k.revenue_date, k.channel from pg_temp.sapo_sync_keys k loop
    select coalesce(sum(i.total_paid), 0), count(*) into v_total, v_count
    from public.revenue_invoices i
    where i.store_id = v_store_id
      and i.revenue_date = v_key.revenue_date
      and i.channel = v_key.channel
      and i.status = 'Đã thanh toán';

    if v_count > 0 then
      insert into public.daily_revenue (store_id, revenue_date, channel, amount, note)
      values (v_store_id, v_key.revenue_date, v_key.channel, v_total, format('Từ hóa đơn POS (%s đơn)', v_count))
      on conflict (store_id, revenue_date, channel) do update
        set amount = excluded.amount, note = excluded.note;
    else
      delete from public.daily_revenue d
      where d.store_id = v_store_id
        and d.revenue_date = v_key.revenue_date
        and d.channel = v_key.channel
        and d.note like '%hóa đơn POS%';
    end if;
    v_days := v_days + 1;
  end loop;

  return jsonb_build_object('store_id', v_store_id, 'inserted', v_inserted, 'updated', v_updated, 'days', v_days);
end;
$$;
revoke all on function public.sync_sapo_invoices(text, jsonb) from public, anon, authenticated;
grant execute on function public.sync_sapo_invoices(text, jsonb) to service_role;

-- Admin xem trạng thái cấu hình Sapo Sync (không bao giờ trả về raw token/secret)
create or replace function public.admin_get_sapo_sync_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token       text;
  v_merchant    text;
  v_store_id    text;
  v_func_url    text;
  v_ext_key     text;
  v_cron_secret text;
  v_cron_active boolean := false;
  v_jwt_part    text;
  v_token_exp   bigint := null;
begin
  if not public.is_admin() then
    raise exception 'Chỉ quản trị viên mới có quyền xem cấu hình đồng bộ Sapo' using errcode = '42501';
  end if;

  select ds.decrypted_secret into v_token from vault.decrypted_secrets ds where ds.name = 'sapo_fnb_token' limit 1;
  select ds.decrypted_secret into v_merchant from vault.decrypted_secrets ds where ds.name = 'sapo_fnb_merchant_id' limit 1;
  select ds.decrypted_secret into v_store_id from vault.decrypted_secrets ds where ds.name = 'sapo_fnb_store_id' limit 1;
  select ds.decrypted_secret into v_func_url from vault.decrypted_secrets ds where ds.name = 'sapo_sync_function_url' limit 1;
  select ds.decrypted_secret into v_ext_key from vault.decrypted_secrets ds where ds.name = 'sapo_extension_key' limit 1;
  select ds.decrypted_secret into v_cron_secret from vault.decrypted_secrets ds where ds.name = 'sapo_sync_cron_secret' limit 1;

  begin
    select exists (select 1 from cron.job where jobname = 'sapo-fnb-daily-sync' and active) into v_cron_active;
  exception when others then
    v_cron_active := false;
  end;

  begin
    if v_token is not null and btrim(v_token) <> '' then
      v_jwt_part := split_part(btrim(v_token), '.', 2);
      if v_jwt_part <> '' then
        v_jwt_part := replace(replace(v_jwt_part, '-', '+'), '_', '/');
        v_jwt_part := v_jwt_part || repeat('=', (4 - (length(v_jwt_part) % 4)) % 4);
        v_token_exp := nullif(convert_from(decode(v_jwt_part, 'base64'), 'UTF8')::jsonb ->> 'exp', '')::bigint;
      end if;
    end if;
  exception when others then
    v_token_exp := null;
  end;

  return jsonb_build_object(
    'has_token', v_token is not null and btrim(v_token) <> '',
    'token_tail', case when v_token is not null and length(v_token) >= 6 then right(v_token, 6) else null end,
    'token_exp', v_token_exp,
    'merchant_id', coalesce(v_merchant, ''),
    'sapo_store_id', coalesce(v_store_id, ''),
    'has_cron_url', v_func_url is not null and btrim(v_func_url) <> '',
    'has_cron_secret', v_cron_secret is not null and btrim(v_cron_secret) <> '',
    'has_extension_key', v_ext_key is not null and btrim(v_ext_key) <> '',
    'cron_active', v_cron_active
  );
end;
$$;
revoke all on function public.admin_get_sapo_sync_status() from public, anon;
grant execute on function public.admin_get_sapo_sync_status() to authenticated;

-- Admin lưu cấu hình Sapo FnB & URL Edge Function (đồng thời tự tạo cron_secret / extension_key nếu chưa có)
create or replace function public.admin_save_sapo_config(
  p_function_url text,
  p_merchant_id text,
  p_sapo_store_id text,
  p_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing text;
begin
  if not public.is_admin() then
    raise exception 'Chỉ quản trị viên mới có quyền cấu hình đồng bộ Sapo' using errcode = '42501';
  end if;

  if p_function_url is not null and btrim(p_function_url) <> '' then
    perform public._upsert_vault_secret('sapo_sync_function_url', btrim(p_function_url));
  end if;
  if p_merchant_id is not null and btrim(p_merchant_id) <> '' then
    perform public._upsert_vault_secret('sapo_fnb_merchant_id', btrim(p_merchant_id));
  end if;
  if p_sapo_store_id is not null and btrim(p_sapo_store_id) <> '' then
    perform public._upsert_vault_secret('sapo_fnb_store_id', btrim(p_sapo_store_id));
  end if;
  if p_token is not null and btrim(p_token) <> '' then
    perform public._upsert_vault_secret('sapo_fnb_token', btrim(p_token));
  end if;

  select ds.decrypted_secret into v_existing from vault.decrypted_secrets ds where ds.name = 'sapo_sync_cron_secret' limit 1;
  if v_existing is null or btrim(v_existing) = '' then
    perform public._upsert_vault_secret(
      'sapo_sync_cron_secret',
      'sx_cron_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    );
  end if;

  select ds.decrypted_secret into v_existing from vault.decrypted_secrets ds where ds.name = 'sapo_extension_key' limit 1;
  if v_existing is null or btrim(v_existing) = '' then
    perform public._upsert_vault_secret(
      'sapo_extension_key',
      'sx_ext_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    );
  end if;

  return public.admin_get_sapo_sync_status();
end;
$$;
revoke all on function public.admin_save_sapo_config(text, text, text, text) from public, anon;
grant execute on function public.admin_save_sapo_config(text, text, text, text) to authenticated;

-- Admin lấy hoặc xoay vòng (đổi mới) Mã kết nối Extension để chia sẻ cho máy thu ngân/quản lý khác
create or replace function public.admin_get_or_rotate_sapo_extension_key(p_rotate boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key      text;
  v_func_url text;
begin
  if not public.is_admin() then
    raise exception 'Chỉ quản trị viên mới có quyền lấy mã Extension' using errcode = '42501';
  end if;

  select ds.decrypted_secret into v_key from vault.decrypted_secrets ds where ds.name = 'sapo_extension_key' limit 1;
  if p_rotate or v_key is null or btrim(v_key) = '' then
    v_key := 'sx_ext_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    perform public._upsert_vault_secret('sapo_extension_key', v_key);
  end if;

  select ds.decrypted_secret into v_func_url from vault.decrypted_secrets ds where ds.name = 'sapo_sync_function_url' limit 1;

  return jsonb_build_object(
    'extension_key', v_key,
    'function_url', coalesce(v_func_url, '')
  );
end;
$$;
revoke all on function public.admin_get_or_rotate_sapo_extension_key(boolean) from public, anon;
grant execute on function public.admin_get_or_rotate_sapo_extension_key(boolean) to authenticated;

-- Hàm được pg_cron gọi lúc 20:00 UTC (= 03:00 sáng giờ Việt Nam) mỗi ngày
create or replace function public.trigger_sapo_daily_sync()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  select ds.decrypted_secret into v_url from vault.decrypted_secrets ds where ds.name = 'sapo_sync_function_url' limit 1;
  select ds.decrypted_secret into v_secret from vault.decrypted_secrets ds where ds.name = 'sapo_sync_cron_secret' limit 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    raise warning 'trigger_sapo_daily_sync: chưa cấu hình sapo_sync_function_url hoặc sapo_sync_cron_secret';
    return;
  end if;

  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('action', 'sync', 'trigger_source', 'cron'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret)
  );
end;
$$;
revoke all on function public.trigger_sapo_daily_sync() from public, anon, authenticated;

-- Đọc / lưu Sapo secrets từ Edge Function (chỉ service_role gọi được qua PostgREST)
create or replace function public.service_get_sapo_vault()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token       text;
  v_merchant    text;
  v_store_id    text;
  v_cron_secret text;
  v_ext_key     text;
begin
  select ds.decrypted_secret into v_token from vault.decrypted_secrets ds where ds.name = 'sapo_fnb_token' limit 1;
  select ds.decrypted_secret into v_merchant from vault.decrypted_secrets ds where ds.name = 'sapo_fnb_merchant_id' limit 1;
  select ds.decrypted_secret into v_store_id from vault.decrypted_secrets ds where ds.name = 'sapo_fnb_store_id' limit 1;
  select ds.decrypted_secret into v_cron_secret from vault.decrypted_secrets ds where ds.name = 'sapo_sync_cron_secret' limit 1;
  select ds.decrypted_secret into v_ext_key from vault.decrypted_secrets ds where ds.name = 'sapo_extension_key' limit 1;

  return jsonb_build_object(
    'token', coalesce(v_token, ''),
    'merchant_id', coalesce(v_merchant, ''),
    'sapo_store_id', coalesce(v_store_id, ''),
    'cron_secret', coalesce(v_cron_secret, ''),
    'extension_key', coalesce(v_ext_key, '')
  );
end;
$$;
revoke all on function public.service_get_sapo_vault() from public, anon, authenticated;
grant execute on function public.service_get_sapo_vault() to service_role;

create or replace function public.service_save_sapo_token(
  p_token text,
  p_merchant_id text default null,
  p_sapo_store_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_token is null or btrim(p_token) = '' then
    raise exception 'Token Sapo không được để trống';
  end if;
  perform public._upsert_vault_secret('sapo_fnb_token', btrim(p_token));
  if p_merchant_id is not null and btrim(p_merchant_id) <> '' then
    perform public._upsert_vault_secret('sapo_fnb_merchant_id', btrim(p_merchant_id));
  end if;
  if p_sapo_store_id is not null and btrim(p_sapo_store_id) <> '' then
    perform public._upsert_vault_secret('sapo_fnb_store_id', btrim(p_sapo_store_id));
  end if;
end;
$$;
revoke all on function public.service_save_sapo_token(text, text, text) from public, anon, authenticated;
grant execute on function public.service_save_sapo_token(text, text, text) to service_role;

-- Đặt lịch pg_cron an toàn (nếu môi trường Postgres hỗ trợ pg_cron)
do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  if exists (select 1 from cron.job where jobname = 'sapo-fnb-daily-sync') then
    perform cron.unschedule('sapo-fnb-daily-sync');
  end if;
  perform cron.schedule('sapo-fnb-daily-sync', '0 20 * * *', $job$select public.trigger_sapo_daily_sync();$job$);
exception when others then
  raise warning 'Không thể cấu hình pg_cron tự động: %', sqlerrm;
end $$;
