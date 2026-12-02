/**
 * 商城后端生图记录 —— **纯函数**的归一化层
 *
 * 上游（Go 服务）的字段已经是 camelCase，但这一层仍然逐字段取值 + 兜底：
 *
 * - 对方是另一个项目，字段类型不能当契约用（`seed` 可能是 null / 数字）
 * - 结果图 / 原图给的是**相对路径 + 签名 token**，浏览器不能直接用 ⇒
 *   统一改写成**本站代理地址**（`/api/admin/shop-effect-records/image?...`）
 * - 只放行 `/v1/effect/` 与 `/v1/image/` 两条路径 ⇒ 代理路由不会被拿来
 *   访问任意地址（SSRF）
 *
 * **零 import**（只 import type）⇒ 能进 vitest 的 `unit` project。
 */

import type {
  ShopEffectDetailResult,
  ShopEffectListParams,
  ShopEffectListResult,
  ShopEffectRecord,
} from "./types";

const IMAGE_PROXY_PATH = "/api/admin/shop-effect-records/image";

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && !!item)
    : [];
}

/**
 * 上游图片路径是否允许走本站代理
 *
 * 认这两种结尾：
 *   - `.../v1/effect/<effectId[_fileId]>?token=...`
 *   - `.../v1/image/<photoId>?token=...`
 *
 * 允许前面带部署前缀（商城后端挂在 `/figcloud/api` 下，图片路径就是
 * `/figcloud/api/v1/...`；不带前缀的 `/v1/...` 也认）。
 *
 * 拒绝绝对地址、协议相对地址、`..`、反斜杠、额外的 query 参数。
 */
export function isAllowedUpstreamPath(value: string): boolean {
  if (!value || value.length > 4096) return false;
  if (value.includes("\\") || value.includes("..") || value.includes("://")) {
    return false;
  }
  if (!value.startsWith("/")) return false;

  const queryIndex = value.indexOf("?");
  const pathname = queryIndex >= 0 ? value.slice(0, queryIndex) : value;
  // 前缀只能是安全段（figcloud / api / …），最后必须落在 /v1/(effect|image)/<id>
  if (
    !/^(?:\/[A-Za-z0-9._-]+)*\/v1\/(effect|image)\/[A-Za-z0-9._-]+$/.test(
      pathname
    )
  ) {
    return false;
  }

  if (queryIndex < 0) return false;
  const query = new URLSearchParams(value.slice(queryIndex + 1));
  for (const key of query.keys()) {
    if (key !== "token") return false;
  }
  return Boolean(query.get("token"));
}

/**
 * 上游可能返回**相对路径**（列表）也可能是**绝对地址**（service detail
 * 会给 Flow 拼好绝对地址）。
 *
 * 绝对地址只取 `pathname + search` —— 域名一律用后台配的商城地址，
 * 不会变成一个能访问任意站点的代理（SSRF）。
 */
export function normalizeUpstreamImagePath(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;

  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const url = new URL(raw);
      const path = `${url.pathname}${url.search}`;
      return isAllowedUpstreamPath(path) ? path : null;
    } catch {
      return null;
    }
  }

  return isAllowedUpstreamPath(raw) ? raw : null;
}

/** 上游路径 / 绝对地址 → 本站代理地址 */
export function buildProxyImageUrl(upstreamPath: string): string | null {
  const path = normalizeUpstreamImagePath(upstreamPath);
  if (!path) return null;
  const params = new URLSearchParams({ path });
  return `${IMAGE_PROXY_PATH}?${params.toString()}`;
}

/**
 * 把上游图片路径拼到商城后端地址上
 *
 * `apiBase` 可能是 `https://host/figcloud/api`，而路径也可能是
 * `/figcloud/api/v1/...`（已经带前缀）或 `/v1/...`（不带）：
 *
 * - 路径已经以 base 的 pathname 开头 ⇒ `origin + path`
 * - 否则 ⇒ `apiBase + path`
 */
export function resolveUpstreamUrl(
  apiBase: string,
  upstreamPath: string
): string | null {
  const path = normalizeUpstreamImagePath(upstreamPath);
  if (!path) return null;

  let base: URL;
  try {
    base = new URL(apiBase);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;

  const basePath = base.pathname.replace(/\/+$/, "");
  if (basePath && path.startsWith(`${basePath}/`)) {
    return `${base.origin}${path}`;
  }
  return `${apiBase.replace(/\/+$/, "")}${path}`;
}

/** 列表筛选条件 → query string（page / pageSize 总在） */
export function buildListQuery(params: ShopEffectListParams): string {
  const query = new URLSearchParams();
  query.set("page", String(Math.max(1, Math.floor(params.page ?? 1))));
  query.set(
    "pageSize",
    String(Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 20))))
  );

  const optional: Array<[string, string | undefined]> = [
    ["userId", params.userId],
    ["username", params.username],
    ["maskId", params.maskId],
    ["photoId", params.photoId],
    ["status", params.status],
    ["batchId", params.batchId],
    ["keyword", params.keyword],
    ["from", params.from],
    ["to", params.to],
  ];
  for (const [key, value] of optional) {
    const trimmed = value?.trim();
    if (trimmed) query.set(key, trimmed);
  }
  return query.toString();
}

/**
 * 拆上游的 `{ code, msg, data }` 信封
 *
 * `code === 200` 才算成功；其余把对方的 msg 带出来（可能是 401 / 500 的
 * 业务错误，也可能是空）。
 */
export function unwrapAdminEnvelope(
  raw: unknown
): { ok: true; data: unknown } | { ok: false; message: string } {
  const body = asObject(raw);
  const rawCode = body.code;
  const code =
    typeof rawCode === "number"
      ? rawCode
      : typeof rawCode === "string"
        ? Number(rawCode)
        : Number.NaN;
  if (code !== 200) {
    return {
      ok: false,
      message: asString(body.msg) || asString(body.message) || "上游返回失败",
    };
  }
  return { ok: true, data: body.data };
}

/** 单条记录归一化（上游字段逐个取值 + 兜底） */
export function normalizeShopEffectRecord(
  raw: unknown
): ShopEffectRecord | null {
  const item = asObject(raw);
  const id = asString(item.id);
  if (!id) return null;

  const photoUrl = buildProxyImageUrl(asString(item.photoUrl));
  const imageUrls = asStringArray(item.imageUrls)
    .map(buildProxyImageUrl)
    .filter((url): url is string => Boolean(url));

  return {
    id,
    userId: asString(item.userId),
    username: asString(item.username),
    photoId: asString(item.photoId),
    maskId: asString(item.maskId),
    maskName: asString(item.maskName),
    batchId: asString(item.batchId),
    status: asString(item.status),
    modelId: asString(item.modelId),
    promptUsed: asString(item.promptUsed),
    seed: asNumberOrNull(item.seed),
    generationTime: asNumber(item.generationTime),
    apiCallCount: asNumber(item.apiCallCount),
    errorCode: asString(item.errorCode),
    errorMsg: asString(item.errorMsg),
    effectFileIds: asStringArray(item.effectFileIds),
    subEffectIds: asStringArray(item.subEffectIds),
    isSlice: item.isSlice === true,
    parentId: asString(item.parentId),
    sliceCount: asNumber(item.sliceCount),
    createdAt: asString(item.createdAt),
    updatedAt: asString(item.updatedAt),
    photoUrl,
    imageUrls,
  };
}

function normalizeRecords(raw: unknown): ShopEffectRecord[] {
  return Array.isArray(raw)
    ? raw
        .map(normalizeShopEffectRecord)
        .filter((item): item is ShopEffectRecord => item !== null)
    : [];
}

/** 列表 data → 视图结果 */
export function normalizeShopEffectList(
  data: unknown,
  fallbackPageSize = 20
): ShopEffectListResult {
  const body = asObject(data);
  const records = normalizeRecords(body.effects);
  return {
    records,
    total:
      typeof body.total === "number" && Number.isFinite(body.total)
        ? body.total
        : records.length,
    page:
      typeof body.page === "number" && Number.isFinite(body.page)
        ? body.page
        : 1,
    pageSize:
      typeof body.pageSize === "number" && Number.isFinite(body.pageSize)
        ? body.pageSize
        : fallbackPageSize,
  };
}

/** 详情 data → 视图结果 */
export function normalizeShopEffectDetail(
  data: unknown
): ShopEffectDetailResult {
  const body = asObject(data);
  return {
    record: normalizeShopEffectRecord(body.record),
    group: normalizeRecords(body.group),
  };
}
