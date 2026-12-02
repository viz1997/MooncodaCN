/**
 * 商城后端（Mooncada / Go）生图记录 —— **只读** client
 *
 * 2026-12-02 新增。记录本身仍然留在对方的 MongoDB，这里**不导入、不落库**，
 * 每次查询都实时打对方的只读后台接口：
 *
 *   GET {base}/v1/effect/admin/list   分页 + 筛选
 *   GET {base}/v1/effect/admin/detail 单条 + 同组切片
 *
 * 鉴权用对方平台管理员的 `Token` 头。**配置从外面传进来** —— 这个文件
 * 不读环境变量、不碰 DB，配置的解析在 `settings-store.ts`（服务端）。
 * 这样单测可以直接喂一个假的 config，不需要起数据库。
 *
 * ## 安全
 *
 * - 不接收任何用户给的 URL —— 只拼两个固定路径
 * - 图片代理的路径也只放行 `/v1/effect/`、`/v1/image/`（见 `normalize.ts`）
 * - `cache: "no-store"` —— 记录是活的，缓存住会看到旧数据
 * - token 不进日志 / 不随错误消息带出去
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

/** 解析好的接入配置（只在服务端流转） */
export interface ShopAdminConfig {
  /** 规范化后的地址（末尾斜杠已去掉） */
  baseUrl: string;
  /**
   * 服务员 key —— 配了它就走 `/v1/effect/service/*` + `X-Effect-Service-Key`
   * （推荐；对方固定配置，不会过期）。
   */
  serviceKey?: string | undefined;
  /**
   * 平台管理员 token —— 没有服务 key 时的兜底，走 `/v1/effect/admin/*` +
   * `Token` 头（兼容对方还没升级的情况）。
   */
  token?: string | undefined;
}

export class ShopAdminError extends Error {
  constructor(
    readonly code: ShopEffectErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ShopAdminError";
  }
}

interface AuthChoice {
  prefix: "/v1/effect/service" | "/v1/effect/admin";
  headers: Record<string, string>;
}

function chooseAuth(config: ShopAdminConfig): AuthChoice {
  const serviceKey = config.serviceKey?.trim() ?? "";
  if (serviceKey) {
    return {
      prefix: "/v1/effect/service",
      headers: { "X-Effect-Service-Key": serviceKey },
    };
  }
  const token = config.token?.trim() ?? "";
  if (token) {
    return { prefix: "/v1/effect/admin", headers: { Token: token } };
  }
  throw new ShopAdminError("NOT_CONFIGURED", "还没配置 API Key");
}

async function fetchEnvelope(
  pathAndQuery: string,
  config: ShopAdminConfig
): Promise<unknown> {
  const auth = chooseAuth(config);
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${auth.prefix}${pathAndQuery}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        ...auth.headers,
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
  params: ShopEffectListParams,
  config: ShopAdminConfig
): Promise<ShopEffectListResult> {
  const query = buildListQuery(params);
  const data = await fetchEnvelope(`/list?${query}`, config);
  return normalizeShopEffectList(data, params.pageSize ?? 20);
}

/** 单条记录详情（含同组切片） */
export async function getShopEffectRecordDetail(
  effectId: string,
  config: ShopAdminConfig
): Promise<ShopEffectDetailResult> {
  const trimmed = effectId.trim();
  if (!/^[A-Za-z0-9]{1,64}$/.test(trimmed)) {
    throw new ShopAdminError("INVALID_INPUT", "effectId 不合法");
  }
  const data = await fetchEnvelope(
    `/detail?effectId=${encodeURIComponent(trimmed)}`,
    config
  );
  return normalizeShopEffectDetail(data);
}
