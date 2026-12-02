/**
 * 商城生图记录（2026-12-02）
 *
 * 工作室要「在这个项目里查询 / 下载商城的生图记录，不用去那个项目」。
 * **只查、只下，不导入** —— 记录还在对方 MongoDB，本站实时打对方的只读
 * 后台接口，图片经本站代理。
 *
 * 这一组守住：
 *
 * 1. 纯函数：路径白名单 / 代理地址 / 筛选 query / 信封 / 字段归一化
 * 2. 客户端：环境变量、`Token` 头、不缓存、超时、错误分类、token 不外泄
 * 3. 后台页 / action / 图片代理：只读、只有管理员、只放行两条路径
 * 4. 导航与中英文 key
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getShopEffectRecordDetail,
  listShopEffectRecords,
  ShopAdminError,
} from "@/features/shop-effect-records/lib/admin-client";
import {
  buildListQuery,
  buildProxyImageUrl,
  isAllowedUpstreamPath,
  normalizeShopEffectDetail,
  normalizeShopEffectList,
  normalizeShopEffectRecord,
  resolveUpstreamUrl,
  unwrapAdminEnvelope,
} from "@/features/shop-effect-records/lib/normalize";
import {
  maskShopAdminSecret,
  normalizeShopAdminBase,
  resolveShopAdminSettings,
  SHOP_ADMIN_SETTING_KEYS,
} from "@/features/shop-effect-records/lib/settings";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function exists(rel: string): boolean {
  return existsSync(join(ROOT, rel));
}

const CLIENT = "src/features/shop-effect-records/lib/admin-client.ts";
const NORMALIZE = "src/features/shop-effect-records/lib/normalize.ts";
const ACTIONS = "src/features/shop-effect-records/admin/actions.ts";
const VIEW =
  "src/features/shop-effect-records/admin/components/shop-effect-records-admin-view.tsx";
const ROUTE = "src/app/api/admin/shop-effect-records/image/route.ts";
const PAGE = "src/app/[locale]/(admin)/admin/shop-effect-records/page.tsx";
const SETTINGS_STORE = "src/features/shop-effect-records/lib/settings-store.ts";
const SETTINGS_VIEW =
  "src/features/shop-effect-records/admin/components/shop-admin-settings-view.tsx";
const SETTINGS_PAGE = "src/app/[locale]/(admin)/admin/shop-settings/page.tsx";
const MIGRATION_SETTING = "scripts/apply-shop-admin-setting-schema.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

// ============================================
// 1. 纯函数
// ============================================

describe("图片路径白名单", () => {
  it("只放行 /v1/effect/ 与 /v1/image/，且必须带 token", () => {
    expect(
      isAllowedUpstreamPath("/v1/effect/65f0abc_4f0e?token=1700000000.abc")
    ).toBe(true);
    expect(
      isAllowedUpstreamPath("/v1/image/65f0abc?token=1700000000.abc")
    ).toBe(true);
  });

  it("绝对地址 / 协议相对 / 目录穿越 / 别的路径 / 多余参数全部拒绝", () => {
    expect(isAllowedUpstreamPath("https://evil.example/x")).toBe(false);
    expect(isAllowedUpstreamPath("//evil.example/v1/image/a?token=1")).toBe(
      false
    );
    expect(isAllowedUpstreamPath("/v1/effect/../secret?token=1")).toBe(false);
    expect(isAllowedUpstreamPath("/v1/order/abc?token=1")).toBe(false);
    expect(isAllowedUpstreamPath("/v2/effect/abc?token=1")).toBe(false);
    expect(isAllowedUpstreamPath("/v1/effect/abc")).toBe(false);
    expect(isAllowedUpstreamPath("/v1/effect/abc?token=1&x=2")).toBe(false);
    expect(isAllowedUpstreamPath("/v1/effect/abc\\def?token=1")).toBe(false);
  });

  it("代理地址是本域的 /api/admin/... 且 path 被编码", () => {
    const url = buildProxyImageUrl("/v1/effect/abc_def?token=1.aa");
    expect(url).toContain("/api/admin/shop-effect-records/image?path=");
    const parsed = new URL(url ?? "", "https://example.com");
    expect(parsed.searchParams.get("path")).toBe(
      "/v1/effect/abc_def?token=1.aa"
    );
    expect(buildProxyImageUrl("https://evil.example/x")).toBeNull();
  });

  it("允许部署前缀（/figcloud/api/v1/...）—— 线上商城就是这个形状", () => {
    expect(isAllowedUpstreamPath("/figcloud/api/v1/image/p?token=1.aa")).toBe(
      true
    );
    expect(
      isAllowedUpstreamPath("/figcloud/api/v1/effect/e_f?token=1.aa")
    ).toBe(true);
    // 不能借前缀去别的路径
    expect(isAllowedUpstreamPath("/figcloud/api/v1/order/x?token=1.aa")).toBe(
      false
    );
  });

  it("绝对地址只取 pathname + search（域名用后台配置的那一个）", () => {
    const url = buildProxyImageUrl(
      "https://internal.svc/figcloud/api/v1/image/p?token=1.aa"
    );
    expect(url).toContain("/api/admin/shop-effect-records/image?path=");
    const parsed = new URL(url ?? "", "https://example.com");
    expect(parsed.searchParams.get("path")).toBe(
      "/figcloud/api/v1/image/p?token=1.aa"
    );
  });

  it("resolveUpstreamUrl：带前缀的 base 与图片路径不会重复拼", () => {
    expect(
      resolveUpstreamUrl(
        "https://host/figcloud/api",
        "/figcloud/api/v1/effect/a?token=t"
      )
    ).toBe("https://host/figcloud/api/v1/effect/a?token=t");
    expect(
      resolveUpstreamUrl("https://host/figcloud/api", "/v1/effect/a?token=t")
    ).toBe("https://host/figcloud/api/v1/effect/a?token=t");
    expect(
      resolveUpstreamUrl("https://host", "/figcloud/api/v1/image/p?token=t")
    ).toBe("https://host/figcloud/api/v1/image/p?token=t");
  });
});

describe("筛选 query", () => {
  it("page/pageSize 总在，空筛选不带上", () => {
    const query = buildListQuery({ page: 2, pageSize: 50, userId: "  " });
    expect(query).toContain("page=2");
    expect(query).toContain("pageSize=50");
    expect(query).not.toContain("userId");
  });

  it("pageSize 夹在 1~100，page 最小 1", () => {
    expect(buildListQuery({ page: 0, pageSize: 1000 })).toContain(
      "page=1&pageSize=100"
    );
  });

  it("筛选值会 trim", () => {
    const query = buildListQuery({ username: "  alice  " });
    expect(query).toContain("username=alice");
  });
});

describe("信封与字段归一化", () => {
  it("code=200 才算成功；失败把 msg 带出来", () => {
    expect(unwrapAdminEnvelope({ code: 200, data: { ok: 1 } })).toEqual({
      ok: true,
      data: { ok: 1 },
    });
    const failed = unwrapAdminEnvelope({ code: 401, msg: "invalid token" });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.message).toBe("invalid token");
  });

  it("列表/详情字段逐项兜底，图片改写成代理地址", () => {
    const record = normalizeShopEffectRecord({
      id: "abc",
      userId: "u1",
      username: "alice",
      status: "completed",
      seed: 123,
      generationTime: 4567,
      imageUrls: ["/v1/effect/abc_f1?token=t"],
      photoUrl: "/v1/image/p1?token=t",
      subEffectIds: ["x"],
      isSlice: false,
    });
    expect(record?.id).toBe("abc");
    expect(record?.seed).toBe(123);
    expect(record?.imageUrls[0]).toContain(
      "/api/admin/shop-effect-records/image?path="
    );
    expect(record?.photoUrl).toContain(
      "/api/admin/shop-effect-records/image?path="
    );
    expect(record?.effectFileIds).toEqual([]);
    expect(record?.maskName).toBe("");
  });

  it("没有 id 的脏数据直接丢掉；非法图片地址被过滤", () => {
    expect(normalizeShopEffectRecord({ userId: "u" })).toBeNull();
    const record = normalizeShopEffectRecord({
      id: "abc",
      imageUrls: ["https://evil.example/x", "/v1/effect/a?token=t"],
      photoUrl: "javascript:alert(1)",
    });
    expect(record?.imageUrls).toHaveLength(1);
    expect(record?.photoUrl).toBeNull();
  });

  it("列表 data 的 total/page/pageSize 缺失时有兜底", () => {
    const result = normalizeShopEffectList({ effects: [{ id: "a" }] }, 20);
    expect(result.total).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
  });

  it("详情 data 的 record / group 都能读", () => {
    const detail = normalizeShopEffectDetail({
      record: { id: "a" },
      group: [{ id: "a" }, { id: "b" }],
    });
    expect(detail.record?.id).toBe("a");
    expect(detail.group).toHaveLength(2);
  });
});

// ============================================
// 2. 配置解析（纯函数）
// ============================================

const CONFIG = {
  baseUrl: "https://shop.example.com",
  token: "secret-token",
};

describe("商城接入配置的回退链", () => {
  it("地址只接受 http / https，末尾斜杠去掉", () => {
    expect(normalizeShopAdminBase(" https://shop.example.com/// ")).toBe(
      "https://shop.example.com"
    );
    expect(normalizeShopAdminBase("http://10.0.0.1:8080/figcloud/api/")).toBe(
      "http://10.0.0.1:8080/figcloud/api"
    );
    expect(normalizeShopAdminBase("ftp://example.com")).toBeNull();
    expect(normalizeShopAdminBase("not a url")).toBeNull();
    expect(normalizeShopAdminBase("")).toBeNull();
  });

  it("没有 DB 行 ⇒ 用环境变量", () => {
    const resolved = resolveShopAdminSettings([], {
      apiBase: "https://env.example.com",
      adminToken: "env-token",
    });
    expect(resolved.configured).toBe(true);
    expect(resolved.apiBase).toBe("https://env.example.com");
    expect(resolved.apiBaseSource).toBe("env");
    expect(resolved.adminTokenSource).toBe("env");
  });

  it("DB 行赢过环境变量", () => {
    const resolved = resolveShopAdminSettings(
      [
        {
          key: SHOP_ADMIN_SETTING_KEYS.apiBase,
          value: "https://db.example.com",
        },
        { key: SHOP_ADMIN_SETTING_KEYS.adminToken, value: "db-token" },
      ],
      { apiBase: "https://env.example.com", adminToken: "env-token" }
    );
    expect(resolved.apiBase).toBe("https://db.example.com");
    expect(resolved.adminToken).toBe("db-token");
    expect(resolved.apiBaseSource).toBe("db");
    expect(resolved.adminTokenSource).toBe("db");
  });

  it("DB 存了空串 ⇒ 明确关掉，不回退环境变量", () => {
    const resolved = resolveShopAdminSettings(
      [
        { key: SHOP_ADMIN_SETTING_KEYS.apiBase, value: "" },
        { key: SHOP_ADMIN_SETTING_KEYS.adminToken, value: "" },
      ],
      { apiBase: "https://env.example.com", adminToken: "env-token" }
    );
    expect(resolved.configured).toBe(false);
    expect(resolved.apiBaseSource).toBe("db");
    expect(resolved.apiBase).toBe("");
    expect(resolved.issue).toContain("地址");
  });

  it("地址不合法 ⇒ 视为未配置（带一句人话）", () => {
    const resolved = resolveShopAdminSettings(
      [{ key: SHOP_ADMIN_SETTING_KEYS.apiBase, value: "javascript:alert(1)" }],
      { adminToken: "t" }
    );
    expect(resolved.configured).toBe(false);
    expect(resolved.issue).toContain("http");
  });

  it("token 掩码只给最后 4 位", () => {
    expect(maskShopAdminSecret("abcdef123456")).toBe("…3456");
    expect(maskShopAdminSecret("")).toBeNull();
    expect(maskShopAdminSecret("abc")).toBe("••••");
  });

  it("API Key 优先于管理员 token", () => {
    const service = resolveShopAdminSettings(
      [
        {
          key: SHOP_ADMIN_SETTING_KEYS.apiBase,
          value: "https://db.example.com",
        },
        { key: SHOP_ADMIN_SETTING_KEYS.serviceKey, value: "svc-key" },
        { key: SHOP_ADMIN_SETTING_KEYS.adminToken, value: "admin-token" },
      ],
      {}
    );
    expect(service.authMode).toBe("service");
    expect(service.serviceKey).toBe("svc-key");

    const adminOnly = resolveShopAdminSettings(
      [{ key: SHOP_ADMIN_SETTING_KEYS.adminToken, value: "admin-token" }],
      { apiBase: "https://env.example.com" }
    );
    expect(adminOnly.authMode).toBe("admin");
    expect(adminOnly.adminToken).toBe("admin-token");
  });
});

// ============================================
// 3. 上游客户端（配置由外面传进来）
// ============================================

describe("上游客户端", () => {
  it("列表请求带 Token 头、不带缓存、路径固定", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: { effects: [{ id: "a" }], total: 1, page: 1, pageSize: 20 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await listShopEffectRecords(
      { page: 1, pageSize: 20 },
      CONFIG
    );
    expect(result.records[0]?.id).toBe("a");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://shop.example.com/v1/effect/admin/list?page=1&pageSize=20"
    );
    expect((init.headers as Record<string, string>).Token).toBe("secret-token");
    expect(init.cache).toBe("no-store");
  });

  it("配了 API Key ⇒ 走 service 路径 + X-Effect-Service-Key", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: 200,
            data: { effects: [], total: 0, page: 1, pageSize: 20 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
    );
    vi.stubGlobal("fetch", fetchMock);

    await listShopEffectRecords(
      { page: 1, pageSize: 20 },
      { baseUrl: "https://shop.example.com", serviceKey: "svc-key" }
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://shop.example.com/v1/effect/service/list?page=1&pageSize=20"
    );
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Effect-Service-Key"]).toBe("svc-key");
    expect(headers.Token).toBeUndefined();
  });

  it("401 ⇒ NO_PERMISSION；非 JSON ⇒ BAD_RESPONSE；effectId 非法 ⇒ INVALID_INPUT", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ code: 401, msg: "invalid token" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          })
      )
    );
    await expect(listShopEffectRecords({}, CONFIG)).rejects.toMatchObject({
      code: "NO_PERMISSION",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>oops</html>", { status: 200 }))
    );
    await expect(listShopEffectRecords({}, CONFIG)).rejects.toMatchObject({
      code: "BAD_RESPONSE",
    });

    await expect(
      getShopEffectRecordDetail("../etc", CONFIG)
    ).rejects.toBeInstanceOf(ShopAdminError);
  });

  it("客户端不读环境变量 / 不碰 DB —— 配置只用传进来的那一份", () => {
    const src = read(CLIENT);
    expect(src).not.toContain("process.env");
    expect(src).not.toContain("@/db");
    expect(src).toContain('cache: "no-store"');
    expect(src).toContain("AbortSignal.timeout");
    // 不记 token
    expect(src).not.toMatch(/console\.(log|error)\([^)]*token/i);
  });
});

// ============================================
// 3. action / 图片代理 / 页面
// ============================================

describe("后台 action", () => {
  it("是 server action，失败走 {ok:false, code}，不 throw", () => {
    const src = read(ACTIONS);
    expect(src.startsWith('"use server"')).toBe(true);
    expect(src).toContain("adminAction");
    expect(src).toContain("ok: false");
    expect(src).toContain("code: error.code");
    // 不写库
    expect(src).not.toContain("@/db");
    // 类型不在这个文件里 re-export
    expect(src).not.toMatch(/export type \{/);
  });
});

describe("图片代理路由", () => {
  it("存在、runtime/maxDuration 明确、只给管理员", () => {
    expect(exists(ROUTE)).toBe(true);
    const src = read(ROUTE);
    expect(src).toContain('export const runtime = "nodejs"');
    expect(src).toContain("export const maxDuration");
    expect(src).toContain("auth.api.getSession");
    expect(src).toContain('session.user.role !== "admin"');
  });

  it("只走白名单路径 + 同域代理 + 支持下载", () => {
    const src = read(ROUTE);
    expect(src).toContain("isAllowedUpstreamPath");
    expect(src).toContain("getResolvedShopAdminSettings");
    expect(src).toContain('request.nextUrl.searchParams.get("path")');
    expect(src).toContain('searchParams.get("download") === "1"');
    expect(src).toContain("Content-Disposition");
    expect(src).toContain("X-Content-Type-Options");
    // 不接受任意 URL
    expect(src).not.toContain('searchParams.get("url")');
    // 不写库
    expect(src).not.toContain("@/db");
  });

  it("页面存在，只渲染客户端视图", () => {
    expect(exists(PAGE)).toBe(true);
    const src = read(PAGE);
    expect(src).toContain("ShopEffectRecordsAdminView");
  });

  it("客户端视图不碰服务端配置（只走 action）", () => {
    const src = read(VIEW);
    expect(src).toContain("adminListShopEffectRecordsAction");
    expect(src).toContain("adminGetShopEffectRecordDetailAction");
    expect(src).not.toContain("admin-client");
    // 只显示环境变量名做配置提示，不读它的值
    expect(src).not.toContain("process.env.SHOP_ADMIN_TOKEN");
    expect(src).not.toContain("getResolvedShopAdminSettings");
    expect(src).not.toContain("@/db");
  });
});

describe("只查 / 只下，不导入", () => {
  it("查询链路没有 DB / Mongo 驱动（只有设置表是本站的）", () => {
    for (const file of [CLIENT, NORMALIZE, ROUTE]) {
      const src = read(file);
      expect(src, file).not.toContain("@/db");
      expect(src, file).not.toContain("mongodb");
      expect(src, file).not.toContain("drizzle");
    }
  });

  it("设置读写只落在本站 shop_admin_setting 表", () => {
    const src = read(SETTINGS_STORE);
    expect(src).toContain("shopAdminSetting");
    expect(src).toContain("describeDbError");
    expect(src).toContain("cache(");
    // 不碰对方的 Mongo
    expect(src).not.toContain("mongodb");
  });
});

// ============================================
// 4. 商城接入设置（地址 + token 存 DB）
// ============================================

describe("商城接入设置", () => {
  it("schema 有 shop_admin_setting（key/value）", () => {
    const src = read("src/db/schema.ts");
    expect(src).toContain('pgTable("shop_admin_setting"');
    expect(src).toContain('key: text("key").primaryKey()');
    expect(src).toContain('value: text("value").notNull()');
  });

  it("迁移脚本幂等 / dry-run / 不播种", () => {
    expect(exists(MIGRATION_SETTING)).toBe(true);
    const src = read(MIGRATION_SETTING);
    expect(src).toContain("CREATE TABLE IF NOT EXISTS");
    expect(src).toContain("--dry-run");
    expect(src).toContain("printDatabaseTarget");
    // 不写任何一行
    expect(src).not.toMatch(/INSERT\s+INTO/i);
  });

  it("package.json + schema-drift 都登记了命令", () => {
    expect(read("package.json")).toContain(
      '"migrate:apply-shop-admin-setting"'
    );
    const drift = read("src/features/shared/lib/schema-drift.ts");
    expect(drift).toContain("shop_admin_setting:");
    expect(drift).toContain('"pnpm migrate:apply-shop-admin-setting"');
  });

  it("设置 action：读 / 存 / 删，三种都有，且 token 原文不进返回值", () => {
    const src = read(ACTIONS);
    expect(src).toContain("adminGetShopAdminSettingsAction");
    expect(src).toContain("adminSaveShopAdminSettingsAction");
    expect(src).toContain("adminDeleteShopAdminSettingsAction");
    expect(src).toContain("saveShopAdminSettings");
    expect(src).toContain("deleteShopAdminSettings");
    // 回给浏览器的是 hasServiceKey / tokenHint 这些，不是密钥原文
    expect(src).toContain(
      "const { serviceKey, adminToken, ...rest } = settings"
    );
    expect(src).toContain("hasServiceKey");
    expect(src).toContain("serviceKeyHint");
    expect(src).toContain("hasToken");
    expect(src).toContain("tokenHint");
    // 保存前校验地址
    expect(src).toContain("normalizeShopAdminBase");
    expect(src).toContain("INVALID_URL");
  });

  it("设置页存在、不开弹窗、token 不回显", () => {
    expect(exists(SETTINGS_PAGE)).toBe(true);
    expect(read(SETTINGS_PAGE)).toContain("ShopAdminSettingsView");
    const src = read(SETTINGS_VIEW);
    expect(src).toContain("Input.Password");
    expect(src).toContain("API Key（推荐）");
    expect(src).toContain("X-Effect-Service-Key");
    expect(src).toContain("留空 = 保持已保存的 API Key");
    expect(src).toContain("留空 = 保持已保存的 token");
    expect(src).toContain("删除后台配置");
    expect(src).toContain("serviceKeyHint");
    expect(src).toContain("tokenHint");
    // 客户端不读 env / 不 import 服务端 store
    expect(src).not.toContain("process.env");
    expect(src).not.toContain("settings-store");
    expect(src).not.toContain("@/db");
    // 不展示 token / API Key 原文字段（只看掩码）
    expect(src).not.toMatch(/view\.token(?!Hint)/);
    expect(src).not.toMatch(/view\.serviceKey(?!Hint|Source)/);
  });

  it("导航「设置 → 商城接入」+ 中英文 key", () => {
    const nav = read("src/config/nav.ts");
    expect(nav).toContain('title: "商城接入"');
    expect(nav).toContain('href: "/admin/shop-settings"');
    expect(read("src/features/admin/components/admin-sidebar.tsx")).toContain(
      '商城接入: t("nav.shopSettings")'
    );

    const zh = JSON.parse(read("messages/zh.json")) as {
      AdminSidebar: { nav: Record<string, string> };
    };
    const en = JSON.parse(read("messages/en.json")) as {
      AdminSidebar: { nav: Record<string, string> };
    };
    expect(zh.AdminSidebar.nav.shopSettings).toBe("商城接入");
    expect(en.AdminSidebar.nav.shopSettings).toBe("Shop Integration");
  });
});

// ============================================
// 4. 导航 / i18n
// ============================================

describe("后台导航", () => {
  it("侧边栏有「生图记录」，指向 /admin/shop-effect-records", () => {
    const src = read("src/config/nav.ts");
    expect(src).toContain('title: "生图记录"');
    expect(src).toContain('href: "/admin/shop-effect-records"');
    expect(read("src/features/admin/components/admin-sidebar.tsx")).toContain(
      '生图记录: t("nav.shopEffectRecords")'
    );
  });

  it("中英文都有 nav.shopEffectRecords", () => {
    const zh = JSON.parse(read("messages/zh.json")) as {
      AdminSidebar: { nav: Record<string, string> };
    };
    const en = JSON.parse(read("messages/en.json")) as {
      AdminSidebar: { nav: Record<string, string> };
    };
    expect(zh.AdminSidebar.nav.shopEffectRecords).toBe("生图记录");
    expect(en.AdminSidebar.nav.shopEffectRecords).toBe("Effect Records");
  });
});
