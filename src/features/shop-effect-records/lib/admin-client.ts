/**
 * 商城后端（Mooncada / Go）生图记录 —— **只读**客户端
 *
 * 2026-12-02 新增。工作室要「在这个项目里查询 / 下载商城的生图记录，不用去
 * 那个项目」。记录本身仍然留在对方的 MongoDB，这里**不导入、不落库**，
 * 每次查询都实时打对方的只读后台接口：
 *
 *   GET {base}/v1/effect/admin/list   分页 + 筛选
 *   GET {base}/v1/effect/admin/detail 单条 + 同组切片
 *
 * 鉴权用对方平台管理员的 `Token` 头。**只在这个文件里读 token** —— 它不会
 * 进 action 的返回值、不会进日志、更不会到浏览器。
 *
 * ## 环境变量（服务端，绝不能用 NEXT_PUBLIC_ 前缀）
 *
 * - `SHOP_ADMIN_API_BASE` —— 对方服务地址，如 `https://shop-api.example.com`
 *   （只接受 http / https；末尾斜杠会被剥掉）
 * - `SHOP_ADMIN_TOKEN`    —— 对方平台管理员 token（`platform_users` 那套登录
 *   拿到的 token，不是商城用户 token）
 *
 * 两个都没配 ⇒ `NOT_CONFIGURED`，后台页会给出配置提示（不显示任何值）。
 *
 * ## 安全
 *
 * - 不接收任何用户给的 URL —— 只拼两个固定路径
 * - 图片代理的路径也只放行 `/v1/effect/`、`/v1/image/`（见 `normalize.ts`）
 * - `cache: "no-store"` —— 记录是活的，缓存住会看到旧数据
 */

import {
  buildListQuery,
  normalizeShopEffectDetail,
  normalizeShopEffectList,
  unwrapAdminEnvelope,
} from "./normalize";
import type {
  ShopEffectDetailResult,
  ShopEffectErrorCode,
  ShopEffectListParams,
  ShopEffectListResult,
} from "./types";

/** 上游请求超时（毫秒）—— 列表是纯 DB 查询，20 秒足够 */
const REQUEST_TIMEOUT_MS = 20_000;

export class ShopAdminError extends Error {
  constructor(
    readonly code: ShopEffectErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ShopAdminError";
  }
}

interface ShopAdminConfig {
  baseUrl: string;
  token: string;
}

/**
 * 读取并校验配置
 *
 * 地址必须能 `new URL` 且是 http / https；不合法跟没配一样处理
 * （宁可说「没配好」，也不要拿着一个半截地址去请求）。
 */
export function getShopAdminConfig(): ShopAdminConfig | null {
  const rawBase = process.env.SHOP_ADMIN_API_BASE?.trim() ?? "";
  const token = process.env.SHOP_ADMIN_TOKEN?.trim() ?? "";
  if (!rawBase || !token) return null;

  let baseUrl: string;
  try {
    const url = new URL(rawBase);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    baseUrl = url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
  return { baseUrl, token };
}

export function isShopAdminConfigured(): boolean {
  return getShopAdminConfig() !== null;
}

function requireConfig(): ShopAdminConfig {
  const config = getShopAdminConfig();
  if (!config) {
    throw new ShopAdminError(
      "NOT_CONFIGURED",
      "未配置商城后端地址或管理员 token"
    );
  }
  return config;
}

async function fetchEnvelope(pathAndQuery: string): Promise<unknown> {
  const { baseUrl, token } = requireConfig();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${pathAndQuery}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        // 对方的 getTokenFromContext 先看 cookie，再看 Token 头
        Token: token,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new ShopAdminError("TIMEOUT", "商城后端响应超时");
    }
    throw new ShopAdminError("UPSTREAM_ERROR", "连不上商城后端");
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new ShopAdminError("BAD_RESPONSE", "商城后端返回的不是 JSON");
  }

  const unwrapped = unwrapAdminEnvelope(raw);
  if (!unwrapped.ok) {
    // 401 / 403 单独给码，界面能说「token 不对 / 没权限」
    if (response.status === 401 || response.status === 403) {
      throw new ShopAdminError(
        "NO_PERMISSION",
        unwrapped.message || "商城后端拒绝了这次请求（token / 权限）"
      );
    }
    throw new ShopAdminError(
      "UPSTREAM_ERROR",
      unwrapped.message || "商城后端返回失败"
    );
  }
  if (!response.ok) {
    throw new ShopAdminError(
      "UPSTREAM_ERROR",
      `商城后端 HTTP ${response.status}`
    );
  }
  return unwrapped.data;
}

/** 分页查询生图记录 */
export async function listShopEffectRecords(
  params: ShopEffectListParams
): Promise<ShopEffectListResult> {
  const query = buildListQuery(params);
  const data = await fetchEnvelope(`/v1/effect/admin/list?${query}`);
  return normalizeShopEffectList(data, params.pageSize ?? 20);
}

/** 单条记录详情（含同组切片） */
export async function getShopEffectRecordDetail(
  effectId: string
): Promise<ShopEffectDetailResult> {
  const trimmed = effectId.trim();
  if (!/^[A-Za-z0-9]{1,64}$/.test(trimmed)) {
    throw new ShopAdminError("INVALID_INPUT", "effectId 不合法");
  }
  const data = await fetchEnvelope(
    `/v1/effect/admin/detail?effectId=${encodeURIComponent(trimmed)}`
  );
  return normalizeShopEffectDetail(data);
}
