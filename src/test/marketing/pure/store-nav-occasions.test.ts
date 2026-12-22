/**
 * 顶部导航 + 场景商品页(2026-12-22)
 *
 * 工作室要求:左上角放品牌名 Mooncoda;左上角增加「场景商品」「全部」,
 * 点击进入页面;优化移动端。
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

const NAV_DATA =
  "src/features/marketing/components/storefront/occasion-data.ts";
const HEADER =
  "src/features/marketing/components/storefront/wjp-store-header.tsx";
const OCCASIONS_PAGE =
  "src/app/[locale]/(marketing-atelier)/occasions/page.tsx";

describe("左上角导航:场景商品 / 全部", () => {
  it("STORE_NAV 有「场景商品」→ /occasions", () => {
    const src = read(NAV_DATA);
    const item = src.match(/\{[^}]*id: "scenes"[^}]*\}/);
    expect(item, "应该有 scenes 这一项").not.toBeNull();
    expect(item?.[0]).toContain('label: "场景商品"');
    expect(item?.[0]).toContain('href: "/occasions"');
  });

  it("「作品」改名为「全部」,仍指向 /products(测试守卫兼容)", () => {
    const src = read(NAV_DATA);
    const item = src.match(/\{[^}]*id: "works"[^}]*\}/);
    expect(item).not.toBeNull();
    expect(item?.[0]).toContain('label: "全部"');
    expect(item?.[0]).toContain('href: "/products"');
  });
});

describe("Header: 品牌全端居中", () => {
  it("品牌 Mooncoda 居中(不再在左侧重复一份)", () => {
    const src = read(HEADER);
    expect(src).toContain("Mooncoda");
    expect(src).toContain(
      "absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2"
    );
    expect(src).not.toMatch(
      /hidden shrink-0 select-none items-baseline[^"]*lg:flex/
    );
  });

  it("移动端搜索按钮有交互 + 展开搜索面板", () => {
    const src = read(HEADER);
    expect(src).toContain("mobileSearchOpen");
    expect(src).toContain("setMobileSearchOpen");
    // 移动端面板在 xl 以下可见
    expect(src).toContain("xl:hidden");
  });
});

describe("全部商品页 /products —— 直接展示全部商品", () => {
  const PRODUCTS_PAGE =
    "src/app/[locale]/(marketing-atelier)/products/page.tsx";

  it("用完整商品网格 ShopGrid 渲染(不再挂首页那套 StoreHero)", () => {
    const src = read(PRODUCTS_PAGE);
    expect(src).toContain("ShopGrid");
    expect(src).toContain('sectionId="all"');
    expect(src).toContain("syncUrl");
    expect(src).not.toContain("<StoreHero");
    expect(src).not.toContain("<FeaturedProducts");
  });

  it("点顶部导航「全部」时会清掉筛选,保证看到全部商品", () => {
    const src = read(HEADER);
    expect(src).toContain("resetShopFilter");
    expect(src).toContain('link.id === "works"');
    expect(src).toContain("resetAll");
  });
});

describe("场景商品页 /occasions", () => {
  it("路由存在且每张场景卡都落到 /products?occasion=", () => {
    expect(existsSync(join(ROOT, OCCASIONS_PAGE))).toBe(true);
    const src = read(OCCASIONS_PAGE);
    expect(src).toContain("OCCASIONS");
    expect(src).toContain("/products?occasion=");
    expect(src).toContain("atelier-container");
  });
});
