import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { canOptimizeStorefrontImage } from "@/features/storefront/components/storefront-image";

const ROOT = resolve(process.cwd());
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("商城缩略图方案(2026-12-26)", () => {
  it("白名单:只有 R2 公开域 / Unsplash 种子图走 next/image 优化", () => {
    expect(
      canOptimizeStorefrontImage(
        "https://pub-55d5c25dd8f74ef0b9a58c21df1e516c.r2.dev/product-images/a.webp"
      )
    ).toBe(true);
    expect(
      canOptimizeStorefrontImage(
        "https://images.unsplash.com/photo-123?auto=format&w=1200"
      )
    ).toBe(true);
    expect(canOptimizeStorefrontImage("https://example.com/a.png")).toBe(false);
    expect(canOptimizeStorefrontImage("http://pub-x.r2.dev/a.webp")).toBe(
      false
    );
    expect(canOptimizeStorefrontImage("data:image/png;base64,AAAA")).toBe(
      false
    );
    expect(canOptimizeStorefrontImage("/local/a.png")).toBe(false);
    expect(canOptimizeStorefrontImage("")).toBe(false);
  });

  it("next.config 放行同样的远程图片域名 + 长缓存 + webp", () => {
    const cfg = read("next.config.mjs");
    expect(cfg).toContain("images:");
    expect(cfg).toContain('hostname: "*.r2.dev"');
    expect(cfg).toContain('hostname: "images.unsplash.com"');
    expect(cfg).toContain('formats: ["image/webp"]');
    expect(cfg).toContain("minimumCacheTTL");
  });

  it("详情页 / 商品卡 / 搜索下拉 / 购物车都走缩略图组件并带 sizes", () => {
    const detail = read(
      "src/features/storefront/components/product-detail.tsx"
    );
    expect(detail).toContain("StorefrontFillImage");
    expect(detail).toContain("StorefrontIntrinsicImage");
    expect(detail).toContain('sizes="80px"');
    expect(detail).toContain("max-width: 640px");
    expect(detail).not.toContain("motion.img");
    expect(detail).not.toContain("<img\n");

    const card = read(
      "src/features/marketing/components/storefront/product-card.tsx"
    );
    expect(card).toContain("StorefrontFillImage");
    expect(card).toContain("sizes=");

    const hero = read(
      "src/features/marketing/components/storefront/store-hero.tsx"
    );
    expect(hero).toContain("StorefrontFillImage");
    expect(hero).toContain("sizes=");

    const header = read(
      "src/features/marketing/components/storefront/wjp-store-header.tsx"
    );
    expect(header).toContain("StorefrontFillImage");
    expect(header).toContain('sizes="48px"');

    const cart = read("src/features/storefront/components/cart-drawer.tsx");
    expect(cart).toContain("StorefrontFillImage");
  });
});
