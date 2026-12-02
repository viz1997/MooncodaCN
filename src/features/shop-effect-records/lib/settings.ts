/**
 * 商城接入设置 —— **纯函数**（零 import）
 *
 * 2026-12-02：工作室不想每次去浏览器里翻管理员 token —— 改成「**API Key**」
 * 那一套：商城后端配一个固定的服务 key，本站把它存一次就能一直用。
 *
 * 三个值：
 * - `api_base` —— 商城后端地址（http / https，可带子路径）
 * - `service_key` —— **服务员 key**（对方的 `X-Effect-Service-Key`，固定值、
 *   不会过期；推荐）
 * - `admin_token` —— 平台管理员 token（**兼容旧接口**，可选；服务端还没
 *   升级到服务 key 时兜底）
 *
 * ## 回退链（逐字段）
 *
 * `DB 这一行 → 环境变量 → 未配置`
 *
 * 一行**存了**（哪怕是空串）就赢过环境变量；**没有这一行**才看环境变量。
 * 后台「删除配置」= 删掉这些行 ⇒ 回退环境变量。
 *
 * 空串是一个**有意义的取值**（明确关掉），不能当成「没有」—— 否则工作
 * 室清掉配置之后，环境变量里的旧值又悄悄生效了。
 *
 * ## 为什么独立成纯文件
 *
 * 后台页要显示「现在生效的是 DB 还是环境变量」，单测也要逐字段验回退链。
 * 连库那一半在 `settings-store.ts`（那个文件只准服务端 import）。
 */

/** `shop_admin_setting` 表的键 —— 只在这里定义 */
export const SHOP_ADMIN_SETTING_KEYS = {
  apiBase: "api_base",
  serviceKey: "service_key",
  adminToken: "admin_token",
} as const;

export type ShopAdminSettingKey =
  (typeof SHOP_ADMIN_SETTING_KEYS)[keyof typeof SHOP_ADMIN_SETTING_KEYS];

/** 一行设置（只取键值） */
export interface ShopAdminSettingRowLite {
  key: string;
  value: string;
}

/** 环境变量那一档 */
export interface ShopAdminEnvValues {
  apiBase?: string | undefined;
  /** 服务员 key（推荐） */
  serviceKey?: string | undefined;
  /** 平台管理员 token（兼容旧接口） */
  adminToken?: string | undefined;
}

export type ShopAdminSettingSource = "db" | "env" | "none";
/** 这次请求走哪一套鉴权 —— 有服务 key 就优先用它 */
export type ShopAdminAuthMode = "service" | "admin" | null;

/**
 * 生效值（服务端内部用）
 *
 * ⚠️ `serviceKey` / `adminToken` 是**原始值** —— 这个对象只能在服务端流转；
 * 给浏览器的视图模型由 admin action 自己重新拼（只带掩码）。
 */
export interface ResolvedShopAdminSettings {
  /** 规范化后的后端地址（末尾斜杠已去掉）；未配置 / 不合法 ⇒ 空串 */
  apiBase: string;
  serviceKey: string;
  adminToken: string;
  apiBaseSource: ShopAdminSettingSource;
  serviceKeySource: ShopAdminSettingSource;
  adminTokenSource: ShopAdminSettingSource;
  /** 优先 service key，其次 admin token */
  authMode: ShopAdminAuthMode;
  /** 地址合法且至少有一把 key */
  configured: boolean;
  /** 配置有问题时的一句人话（不是密钥） */
  issue: string | null;
  /** 环境变量里配没配（只给后台显示，不回值） */
  envApiBaseConfigured: boolean;
  envServiceKeyConfigured: boolean;
  envTokenConfigured: boolean;
}

/**
 * 规范化一个 http(s) 地址
 *
 * - 去首尾空格、去末尾斜杠
 * - 只接受 http / https
 * - 不合法 ⇒ `null`
 */
export function normalizeShopAdminBase(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** 后台回显用的掩码 —— 只给最后 4 位 */
export function maskShopAdminSecret(secret: string): string | null {
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return "••••";
  return `…${trimmed.slice(-4)}`;
}

/** 按回退链解析出生效值 */
export function resolveShopAdminSettings(
  rows: ShopAdminSettingRowLite[],
  env: ShopAdminEnvValues
): ResolvedShopAdminSettings {
  const dbValues = new Map<string, string>();
  for (const row of rows) dbValues.set(row.key, row.value);

  const hasDbBase = dbValues.has(SHOP_ADMIN_SETTING_KEYS.apiBase);
  const hasDbServiceKey = dbValues.has(SHOP_ADMIN_SETTING_KEYS.serviceKey);
  const hasDbToken = dbValues.has(SHOP_ADMIN_SETTING_KEYS.adminToken);

  const envBaseConfigured = Boolean(env.apiBase?.trim());
  const envServiceKeyConfigured = Boolean(env.serviceKey?.trim());
  const envTokenConfigured = Boolean(env.adminToken?.trim());

  const pick = (
    dbKey: string,
    hasDb: boolean,
    envValue: string | undefined
  ): { value: string; source: ShopAdminSettingSource } => ({
    value: hasDb ? (dbValues.get(dbKey) ?? "") : (envValue ?? ""),
    source: hasDb ? "db" : envValue?.trim() ? "env" : "none",
  });

  const base = pick(SHOP_ADMIN_SETTING_KEYS.apiBase, hasDbBase, env.apiBase);
  const service = pick(
    SHOP_ADMIN_SETTING_KEYS.serviceKey,
    hasDbServiceKey,
    env.serviceKey
  );
  const admin = pick(
    SHOP_ADMIN_SETTING_KEYS.adminToken,
    hasDbToken,
    env.adminToken
  );

  const normalizedBase = normalizeShopAdminBase(base.value);
  const serviceKey = service.value.trim();
  const adminToken = admin.value.trim();
  const authMode: ShopAdminAuthMode = serviceKey
    ? "service"
    : adminToken
      ? "admin"
      : null;

  let issue: string | null = null;
  if (base.value.trim() && !normalizedBase) {
    issue = "商城后端地址不是合法的 http / https 地址";
  } else if (!normalizedBase) {
    issue = "还没配置商城后端地址";
  } else if (!authMode) {
    issue = "还没配置 API Key";
  }

  return {
    apiBase: normalizedBase ?? "",
    serviceKey,
    adminToken,
    apiBaseSource: base.source,
    serviceKeySource: service.source,
    adminTokenSource: admin.source,
    authMode,
    configured: Boolean(normalizedBase && authMode),
    issue,
    envApiBaseConfigured: envBaseConfigured,
    envServiceKeyConfigured: envServiceKeyConfigured,
    envTokenConfigured: envTokenConfigured,
  };
}
