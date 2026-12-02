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
  getShopAdminConfig,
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
  unwrapAdminEnvelope,
} from "@/features/shop-effect-records/lib/normalize";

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

const ORIGINAL_ENV = {
  base: process.env.SHOP_ADMIN_API_BASE,
  token: process.env.SHOP_ADMIN_TOKEN,
};

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_ENV.base === undefined) {
    delete process.env.SHOP_ADMIN_API_BASE;
  } else {
    process.env.SHOP_ADMIN_API_BASE = ORIGINAL_ENV.base;
  }
  if (ORIGINAL_ENV.token === undefined) {
    delete process.env.SHOP_ADMIN_TOKEN;
  } else {
    process.env.SHOP_ADMIN_TOKEN = ORIGINAL_ENV.token;
  }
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
// 2. 上游客户端
// ============================================

describe("上游客户端", () => {
  it("没配置 / 地址非法 / 协议不对 ⇒ null", () => {
    delete process.env.SHOP_ADMIN_API_BASE;
    delete process.env.SHOP_ADMIN_TOKEN;
    expect(getShopAdminConfig()).toBeNull();

    process.env.SHOP_ADMIN_API_BASE = "not a url";
    process.env.SHOP_ADMIN_TOKEN = "t";
    expect(getShopAdminConfig()).toBeNull();

    process.env.SHOP_ADMIN_API_BASE = "ftp://example.com";
    expect(getShopAdminConfig()).toBeNull();
  });

  it("地址末尾斜杠会被剥掉", () => {
    process.env.SHOP_ADMIN_API_BASE = "https://shop.example.com///";
    process.env.SHOP_ADMIN_TOKEN = "secret";
    expect(getShopAdminConfig()).toEqual({
      baseUrl: "https://shop.example.com",
      token: "secret",
    });
  });

  it("列表请求带 Token 头、不带缓存、路径固定", async () => {
    process.env.SHOP_ADMIN_API_BASE = "https://shop.example.com";
    process.env.SHOP_ADMIN_TOKEN = "secret-token";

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

    const result = await listShopEffectRecords({ page: 1, pageSize: 20 });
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

  it("401 ⇒ NO_PERMISSION；非 JSON ⇒ BAD_RESPONSE；effectId 非法 ⇒ INVALID_INPUT", async () => {
    process.env.SHOP_ADMIN_API_BASE = "https://shop.example.com";
    process.env.SHOP_ADMIN_TOKEN = "secret-token";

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
    await expect(listShopEffectRecords({})).rejects.toMatchObject({
      code: "NO_PERMISSION",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>oops</html>", { status: 200 }))
    );
    await expect(listShopEffectRecords({})).rejects.toMatchObject({
      code: "BAD_RESPONSE",
    });

    await expect(getShopEffectRecordDetail("../etc")).rejects.toBeInstanceOf(
      ShopAdminError
    );
  });

  it("没配置就查询 ⇒ NOT_CONFIGURED（不带 token / 不发请求）", async () => {
    delete process.env.SHOP_ADMIN_API_BASE;
    delete process.env.SHOP_ADMIN_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(listShopEffectRecords({})).rejects.toMatchObject({
      code: "NOT_CONFIGURED",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("客户端只读环境变量，不把 token 写进返回值 / 日志", () => {
    const src = read(CLIENT);
    expect(src).toContain("SHOP_ADMIN_API_BASE");
    expect(src).toContain("SHOP_ADMIN_TOKEN");
    // 不许用构建期内联的 NEXT_PUBLIC_ 前缀读 token
    expect(src).not.toContain("process.env.NEXT_PUBLIC_");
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
    expect(src).toContain("getShopAdminConfig");
    expect(src).toContain("isShopAdminConfigured");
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
    expect(src).not.toContain("getShopAdminConfig");
    expect(src).not.toContain("@/db");
  });
});

describe("只查 / 只下，不导入", () => {
  it("整个特性目录没有 DB / Mongo 驱动", () => {
    for (const file of [CLIENT, NORMALIZE, ACTIONS, VIEW, ROUTE]) {
      const src = read(file);
      expect(src, file).not.toContain("@/db");
      expect(src, file).not.toContain("mongodb");
      expect(src, file).not.toContain("drizzle");
    }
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
