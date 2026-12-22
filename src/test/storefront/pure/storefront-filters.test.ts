/**
 * 作品集页 URL 筛选(2026-12-22)
 *
 * 守住:
 * 1. `?series=` / `?occasion=` 只认合法 id,脏参数忽略
 * 2. 场合色带 / 系列卡 / 品类条都指向 `/products?…`(不再是死锚点 `/#all`)
 * 3. `/products` 把 URL 参数同步进 useShopFilter,FeaturedProducts 按场合筛
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseStorefrontFilters } from "@/features/storefront/lib/storefront-filters";

const ROOT = process.cwd();
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("parseStorefrontFilters", () => {
  it("没传 / 空对象 ⇒ 两条都是 null", () => {
    expect(parseStorefrontFilters({})).toEqual({
      series: null,
      occasion: null,
    });
  });

  it("合法 series / occasion 原样返回", () => {
    expect(
      parseStorefrontFilters({ series: "s_figure", occasion: "birthday" })
    ).toEqual({ series: "s_figure", occasion: "birthday" });
  });

  it("非法 / 不存在的 id 一律当没传(不把列表筛成空)", () => {
    expect(
      parseStorefrontFilters({ series: "evil", occasion: "nope" })
    ).toEqual({ series: null, occasion: null });
  });

  it("重复参数(数组)取第一个", () => {
    expect(
      parseStorefrontFilters({
        series: ["s_keychain", "s_figure"],
        occasion: ["graduation", "birthday"],
      })
    ).toEqual({ series: "s_keychain", occasion: "graduation" });
  });
});

describe("入口都能带参数落到 /products", () => {
  it("场合色带整块是 Link 到 /products?occasion=…", () => {
    const src = read(
      "src/features/marketing/components/storefront/occasion-shelf.tsx"
    );
    expect(src).toContain("/products?occasion=");
    expect(src).toContain("<Link");
  });

  it("系列卡片指向 /products?series=…(不再链死锚点 /#all)", () => {
    const src = read(
      "src/features/marketing/components/storefront/series-showcase.tsx"
    );
    expect(src).toContain("/products?series=");
    expect(src).not.toContain('href="/#all"');
  });

  it("首页品类条 3 张系列卡也指向 /products?series=…", () => {
    const src = read(
      "src/features/marketing/components/storefront/category-strip.tsx"
    );
    expect(src).toContain("/products?series=");
  });

  it("/products 解析 searchParams 并挂 ShopFilterSync", () => {
    const page = read("src/app/[locale]/(marketing-atelier)/products/page.tsx");
    expect(page).toContain("searchParams");
    expect(page).toContain("parseStorefrontFilters");
    expect(page).toContain("<ShopFilterSync");
  });

  it("ShopFilterSync 把参数写进 useShopFilter", () => {
    const src = read(
      "src/features/marketing/components/storefront/shop-filter-sync.tsx"
    );
    expect(src).toContain("applyFilter");
  });

  it("FeaturedProducts 支持按场合过滤 + 清理场合 chip + 改 URL", () => {
    const src = read(
      "src/features/marketing/components/storefront/featured-products.tsx"
    );
    expect(src).toContain("OCCASIONS");
    expect(src).toContain("occasionHandles");
    expect(src).toContain("clearOccasion");
    expect(src).toContain("updateUrl");
  });
});
