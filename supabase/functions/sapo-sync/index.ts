// Edge Function đồng bộ hoá đơn từ Sapo FnB (fnb.mysapo.vn/admin/orders.json) về Sổ Xanh (cửa hàng bundau).
// Hỗ trợ 4 nguồn gọi hợp lệ:
//   1. pg_cron hàng ngày lúc 03:00 sáng giờ VN (header x-cron-secret)
//   2. Extension 1 chạm trên trình duyệt (header x-extension-key)
//   3. Admin Sổ Xanh (Authorization Bearer JWT, kiểm tra is_admin())
//   4. Bot GitHub Actions (header x-github-oidc, thẻ do GitHub ký; xem tools/sapo-token-bot)
import "@supabase/functions-js/edge-runtime.d.ts";
import { createSupabaseContext } from "@supabase/server";
import { createClient } from "@supabase/supabase-js";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  compareInvoicesByDate,
  decodeJwtExp,
  GITHUB_OIDC_AUDIENCE,
  isAllowedGithubRun,
  mapSapoOrdersToInvoices,
  splitDateRange,
  vnDayRangeUnix,
  yesterdayVN,
  type SapoInvoiceRow,
  type SapoOrder,
} from "./lib.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-extension-key, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const STORE_CODE = "bundau";
const PAGE_LIMIT = 100;
const DB_CHUNK = 400;
const MAX_RANGE_DAYS = 31;
const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";
const githubKeys = createRemoteJWKSet(new URL(`${GITHUB_ISSUER}/.well-known/jwks`));

type VaultConfig = {
  token: string;
  merchant_id: string;
  sapo_store_id: string;
  cron_secret: string;
  extension_key: string;
};

type SyncBody =
  | { action: "get_login" }
  | {
      action: "save_token";
      token: string;
      merchant_id?: string;
      sapo_store_id?: string;
      verify?: boolean;
    }
  | {
      action?: "sync";
      from_date?: string;
      to_date?: string;
      dry_run?: boolean;
      trigger_source?: "cron" | "manual" | "extension";
    };

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

function fail(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return reply({ error: message, ...extra }, status);
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function isGithubBot(token: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, githubKeys, {
      issuer: GITHUB_ISSUER,
      audience: GITHUB_OIDC_AUDIENCE,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    return isAllowedGithubRun(payload);
  } catch {
    return false;
  }
}

class SapoAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

async function fetchSapoOrdersPage(
  cfg: { token: string; merchantId: string; sapoStoreId: string },
  page: number,
  limit: number,
  fromUnix: number,
  toUnix: number,
): Promise<SapoOrder[]> {
  const url = `https://fnb.mysapo.vn/admin/orders.json?page=${page}&limit=${limit}&from=${fromUnix}&to=${toUnix}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-fnb-token": cfg.token,
      "x-merchant-id": cfg.merchantId,
      "x-store-id": cfg.sapoStoreId,
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new SapoAuthError("Token Sapo FnB đã hết hạn hoặc bị thu hồi. Vui lòng mở Sapo và bấm Extension cập nhật lại token.", res.status);
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Sapo trả về lỗi HTTP ${res.status}${txt ? `: ${txt.slice(0, 160)}` : ""}`);
  }

  const json = (await res.json()) as { orders?: SapoOrder[] };
  return Array.isArray(json.orders) ? json.orders : [];
}

async function fetchSapoOrdersRange(
  cfg: { token: string; merchantId: string; sapoStoreId: string },
  fromDate: string,
  toDate: string,
): Promise<SapoOrder[]> {
  const chunks = splitDateRange(fromDate, toDate, 7);
  const all: SapoOrder[] = [];
  for (const ch of chunks) {
    const { from } = vnDayRangeUnix(ch.from);
    const { to } = vnDayRangeUnix(ch.to);
    for (let page = 1; page <= 100; page++) {
      const batch = await fetchSapoOrdersPage(cfg, page, PAGE_LIMIT, from, to);
      all.push(...batch);
      if (batch.length < PAGE_LIMIT) break;
    }
  }
  return all;
}

export default {
  fetch: async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
    if (req.method !== "POST") return fail("Chỉ nhận POST", 405);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) return fail("Thiếu cấu hình Supabase server", 500);

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: vaultRaw, error: vaultErr } = await supabaseAdmin.rpc("service_get_sapo_vault");
    if (vaultErr || !vaultRaw) return fail(vaultErr?.message ?? "Không đọc được Vault Sapo", 500);
    const vault = vaultRaw as VaultConfig;

    const cronHeader = (req.headers.get("x-cron-secret") ?? "").trim();
    const extHeader = (req.headers.get("x-extension-key") ?? "").trim();
    const githubHeader = (req.headers.get("x-github-oidc") ?? "").trim();

    let callerRole: "cron" | "extension" | "manual" | "github" = "manual";
    let callerUserId: string | null = null;

    if (cronHeader) {
      if (!safeEqual(cronHeader, vault.cron_secret)) return fail("Sai cron secret", 401);
      callerRole = "cron";
    } else if (extHeader) {
      if (!safeEqual(extHeader, vault.extension_key)) return fail("Sai mã kết nối Extension", 401);
      callerRole = "extension";
    } else if (githubHeader) {
      if (!(await isGithubBot(githubHeader))) return fail("Thẻ định danh GitHub không hợp lệ", 401);
      callerRole = "github";
    } else {
      const { data: ctx, error: authErr } = await createSupabaseContext(req, { auth: "user" });
      if (authErr) return fail("Bạn cần đăng nhập", authErr.status ?? 401);
      const { data: isAdmin, error: adminErr } = await ctx.supabase.rpc("is_admin");
      if (adminErr) return fail(adminErr.message, 500);
      if (!isAdmin) return fail("Chỉ admin được đồng bộ Sapo", 403);
      const { data: userData } = await ctx.supabase.auth.getUser();
      callerUserId = userData?.user?.id ?? null;
      callerRole = "manual";
    }

    let body: SyncBody;
    try {
      body = (await req.json()) as SyncBody;
    } catch {
      body = { action: "sync" };
    }

    // --- 0. Cấp tài khoản Sapo cho bot GitHub Actions (duy nhất bot được đọc) ---
    if (body.action === "get_login") {
      if (callerRole !== "github") return fail("Không có quyền đọc tài khoản Sapo", 403);
      const ownerPhone = (Deno.env.get("SAPO_OWNER_PHONE") ?? "").trim();
      const username = (Deno.env.get("SAPO_USERNAME") ?? "").trim();
      const password = Deno.env.get("SAPO_PASSWORD") ?? "";
      const missing = Object.entries({ SAPO_OWNER_PHONE: ownerPhone, SAPO_USERNAME: username, SAPO_PASSWORD: password })
        .filter(([, value]) => !value)
        .map(([name]) => name);
      if (missing.length) return fail(`Thiếu ${missing.join(", ")} trong Edge Function Secrets`, 400);
      return reply({ ok: true, owner_phone: ownerPhone, username, password });
    }

    // --- 1. Lưu token mới từ Extension hoặc Admin ---
    if (body.action === "save_token") {
      if (callerRole === "cron") return fail("Cron không dùng save_token", 403);
      const token = (body.token ?? "").trim();
      if (!token) return fail("Thiếu x-fnb-token");
      const exp = decodeJwtExp(token);
      if (!exp) return fail("x-fnb-token không phải JWT hợp lệ");
      if (exp * 1000 <= Date.now()) return fail("Token Sapo đã hết hạn, vui lòng tải lại trang Sapo rồi thử lại");

      const merchantId = (body.merchant_id ?? vault.merchant_id).trim();
      const sapoStoreId = (body.sapo_store_id ?? vault.sapo_store_id).trim();
      if (!merchantId || !sapoStoreId) return fail("Thiếu x-merchant-id hoặc x-store-id");

      if (body.verify !== false) {
        try {
          await fetchSapoOrdersPage({ token, merchantId, sapoStoreId }, 1, 1, 0, 1);
        } catch (e) {
          if (e instanceof SapoAuthError) return fail(e.message, 401);
          return fail(e instanceof Error ? e.message : "Không kiểm tra được token với Sapo", 502);
        }
      }

      const { error: saveErr } = await supabaseAdmin.rpc("service_save_sapo_token", {
        p_token: token,
        p_merchant_id: merchantId,
        p_sapo_store_id: sapoStoreId,
      });
      if (saveErr) return fail(saveErr.message, 500);

      return reply({
        ok: true,
        exp,
        token_tail: token.slice(-6),
        merchant_id: merchantId,
        sapo_store_id: sapoStoreId,
      });
    }

    // --- 2. Đồng bộ hoặc kiểm tra đối chiếu hoá đơn ---
    const defaultDay = yesterdayVN();
    const fromDate = (body.from_date ?? defaultDay).trim();
    const toDate = (body.to_date ?? fromDate).trim();
    const dryRun = Boolean(body.dry_run);
    // Bot chạy theo lịch nên ghi nhật ký là "cron" (bảng sapo_sync_logs chỉ nhận cron / manual / extension).
    const triggerSource = callerRole === "cron" || callerRole === "github" ? "cron" : (body.trigger_source ?? callerRole);

    let daysCount = 0;
    try {
      const a = vnDayRangeUnix(fromDate);
      const b = vnDayRangeUnix(toDate);
      if (a.from > b.from) return fail("Từ ngày phải nhỏ hơn hoặc bằng đến ngày");
      daysCount = Math.round((b.from - a.from) / 86400) + 1;
      if (daysCount > MAX_RANGE_DAYS) {
        return fail(`Mỗi lần tối đa ${MAX_RANGE_DAYS} ngày (hãy chia nhỏ theo tháng/tuần)`);
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : "Khoảng ngày không hợp lệ");
    }

    const { data: storeRow, error: storeErr } = await supabaseAdmin
      .from("stores")
      .select("id")
      .eq("code", STORE_CODE)
      .single();
    if (storeErr || !storeRow) return fail(`Không tìm thấy cửa hàng ${STORE_CODE}`, 500);
    const storeId = storeRow.id as string;

    const writeLog = async (entry: {
      status: "success" | "token_expired" | "error";
      fetched?: number;
      inserted?: number;
      updated?: number;
      skipped?: number;
      days?: number;
      message?: string;
    }) => {
      if (dryRun) return;
      await supabaseAdmin.from("sapo_sync_logs").insert({
        store_id: storeId,
        from_date: fromDate,
        to_date: toDate,
        trigger_source: triggerSource,
        status: entry.status,
        fetched_count: entry.fetched ?? 0,
        inserted_count: entry.inserted ?? 0,
        updated_count: entry.updated ?? 0,
        skipped_count: entry.skipped ?? 0,
        days_affected: entry.days ?? 0,
        message: entry.message ?? null,
        created_by: callerUserId,
      });
    };

    if (!vault.token || !vault.merchant_id || !vault.sapo_store_id) {
      const msg = "Chưa cấu hình x-fnb-token / x-merchant-id / x-store-id trong Vault";
      await writeLog({ status: "token_expired", message: msg });
      return fail(msg, 400);
    }

    const exp = decodeJwtExp(vault.token);
    if (exp && exp * 1000 <= Date.now()) {
      const msg = "Token Sapo FnB đã hết hạn. Vui lòng mở Sapo và bấm Extension cập nhật lại token.";
      await writeLog({ status: "token_expired", message: msg });
      return fail(msg, 401, { code: "token_expired" });
    }

    let rawOrders: SapoOrder[];
    try {
      rawOrders = await fetchSapoOrdersRange(
        { token: vault.token, merchantId: vault.merchant_id, sapoStoreId: vault.sapo_store_id },
        fromDate,
        toDate,
      );
    } catch (e) {
      if (e instanceof SapoAuthError) {
        await writeLog({ status: "token_expired", message: e.message });
        return fail(e.message, 401, { code: "token_expired" });
      }
      const msg = e instanceof Error ? e.message : "Lỗi gọi Sapo FnB";
      await writeLog({ status: "error", message: msg });
      return fail(msg, 502);
    }

    const { invoices, skipped } = mapSapoOrdersToInvoices(rawOrders);

    if (dryRun) {
      const existing: SapoInvoiceRow[] = [];
      for (let fromIdx = 0; ; fromIdx += 1000) {
        const { data, error } = await supabaseAdmin
          .from("revenue_invoices")
          .select("invoice_code, status, source, payment_method, channel, revenue_date, created_time, paid_time, goods_total, discount, total_paid")
          .eq("store_id", storeId)
          .gte("revenue_date", fromDate)
          .lte("revenue_date", toDate)
          .order("invoice_code")
          .range(fromIdx, fromIdx + 999);
        if (error) return fail(error.message, 500);
        const batch = (data ?? []) as SapoInvoiceRow[];
        existing.push(...batch);
        if (batch.length < 1000) break;
      }
      const days = compareInvoicesByDate(invoices, existing, fromDate, toDate);
      return reply({
        ok: true,
        dry_run: true,
        from_date: fromDate,
        to_date: toDate,
        fetched: rawOrders.length,
        valid: invoices.length,
        skipped,
        days,
      });
    }

    let inserted = 0;
    let updated = 0;
    let daysAffected = 0;
    try {
      for (let i = 0; i < invoices.length; i += DB_CHUNK) {
        const { data, error } = await supabaseAdmin.rpc("sync_sapo_invoices", {
          p_store_code: STORE_CODE,
          p_rows: invoices.slice(i, i + DB_CHUNK),
        });
        if (error) throw new Error(error.message);
        const res = (data ?? {}) as { inserted?: number; updated?: number; days?: number };
        inserted += res.inserted ?? 0;
        updated += res.updated ?? 0;
        daysAffected += res.days ?? 0;
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Lỗi lưu hoá đơn vào Sổ Xanh";
      await writeLog({ status: "error", fetched: rawOrders.length, skipped, message: msg });
      return fail(msg, 500);
    }

    const summaryMsg =
      invoices.length === 0
        ? `Không có hoá đơn nào từ ${fromDate} đến ${toDate}`
        : `Đồng bộ ${invoices.length} hoá đơn (${inserted} mới, ${updated} cập nhật theo Sapo)`;
    await writeLog({
      status: "success",
      fetched: rawOrders.length,
      inserted,
      updated,
      skipped,
      days: daysAffected,
      message: summaryMsg,
    });

    return reply({
      ok: true,
      dry_run: false,
      from_date: fromDate,
      to_date: toDate,
      fetched: rawOrders.length,
      valid: invoices.length,
      skipped,
      inserted,
      updated,
      days: daysAffected,
      message: summaryMsg,
    });
  },
};
