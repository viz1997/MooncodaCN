/**
 * 商城视觉与交互升级(2026-12-22)
 *
 * 参考优秀独立站的高质感细节,落在仓库里的几条硬约束:
 *  - 商品卡 hover 微抬升 + 图片缩放 + 查看详情浮层
 *  - 商品详情:点击大图 lightbox(Esc 关闭 / 左右键切图)+ 移动端常驻 CTA
 *  - 页脚深色墨绿收尾 + 收尾 CTA
 *  - 顶栏滚动毛玻璃 / 导航下划线动效
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

const HERO = "src/features/marketing/components/storefront/store-hero.tsx";
const CARD = "src/features/marketing/components/storefront/product-card.tsx";
const CATEGORY =
  "src/features/marketing/components/storefront/category-strip.tsx";
const OCCASION =
  "src/features/marketing/components/storefront/occasion-shelf.tsx";
const DETAIL = "src/features/storefront/components/product-detail.tsx";
const FOOTER = "src/features/marketing/components/storefront/store-footer.tsx";
const SERVICE =
  "src/features/marketing/components/storefront/service-contact-dialog.tsx";
const HEADER =
  "src/features/marketing/components/storefront/wjp-store-header.tsx";
const SHOP_GRID = "src/features/marketing/components/storefront/shop-grid.tsx";
const FEATURED =
  "src/features/marketing/components/storefront/featured-products.tsx";
const PRODUCTS_PAGE = "src/app/[locale]/(marketing-atelier)/products/page.tsx";

describe("首页视觉层次", () => {
  it("hero 有柔和氛围光斑 + 胶囊主 CTA + 价格锚点 chips", () => {
    const src = read(HERO);
    expect(src).toContain("blur-3xl");
    expect(src).toContain("rounded-full bg-[var(--primary)]");
    expect(src).toContain(
      "rounded-full border border-border/70 bg-background/60"
    );
    expect(src).toContain("hover:-translate-y-0.5");
  });

  it("品类卡 / 场合色带 hover 有抬升与图片缩放", () => {
    const category = read(CATEGORY);
    expect(category).toContain("hover:-translate-y-1");
    expect(category).toContain("group-hover:scale-105");
    expect(category).toContain("ArrowUpRight");
    const occasion = read(OCCASION);
    expect(occasion).toContain("rounded-2xl");
    expect(occasion).toContain("group-hover:scale-[1.04]");
    expect(occasion).toContain("group-hover:bg-[var(--accent)]");
  });
});

describe("商品卡交互", () => {
  it("hover 抬升 + 浮层详情提示 + 胶囊同款定制按钮", () => {
    const src = read(CARD);
    expect(src).toContain("group-hover:-translate-y-1");
    expect(src).toContain("group-hover:scale-[1.06]");
    expect(src).toContain("group-hover:opacity-100");
    expect(src).toContain("rounded-full border border-border/70 bg-background");
    expect(src).toContain("查看详情");
  });
});

describe("商品详情:lightbox + 移动端常驻 CTA", () => {
  it("点击主图打开 lightbox,支持 Esc / 左右键 / 锁滚动", () => {
    const src = read(DETAIL);
    expect(src).toContain("setLightboxOpen(true)");
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-modal="true"');
    expect(src).toContain('event.key === "Escape"');
    expect(src).toContain('event.key === "ArrowLeft"');
    expect(src).toContain('event.key === "ArrowRight"');
    expect(src).toContain('document.body.style.overflow = "hidden"');
    expect(src).toContain("点击放大");
  });

  it("主 CTA 离开视口后移动端底部浮出常驻定制条", () => {
    const src = read(DETAIL);
    expect(src).toContain("IntersectionObserver");
    expect(src).toContain("showStickyCta");
    expect(src).toContain("fixed inset-x-0 bottom-0");
    expect(src).toContain("safe-area-inset-bottom");
    expect(src).toContain("lg:hidden");
  });

  it("主 CTA / 权益卡走胶囊与卡片化样式", () => {
    const src = read(DETAIL);
    expect(src).toContain("rounded-full bg-[var(--primary)]");
    expect(src).toContain("grid grid-cols-3 gap-2");
    expect(src).toContain("shadow-lg shadow-[var(--primary)]/15");
  });

  it("参考优秀独立站:图廊 sticky + 首屏价格卡 + 四步定制 + FAQ", () => {
    const src = read(DETAIL);
    expect(src).toContain("lg:sticky lg:top-24 lg:self-start");
    expect(src).toContain("按材质 / 尺寸 / 风格实时计价");
    expect(src).toContain("四步完成专属定制");
    expect(src).toContain("下单前你可能想知道");
    expect(src).toContain("先选风格 → 上传照片 → 生成定制预览");
  });
});

describe("页脚与顶栏的高级感", () => {
  it("页脚是墨绿深色 + 收尾大标题 CTA", () => {
    const src = read(FOOTER);
    expect(src).toContain("bg-[var(--primary)]");
    expect(src).toContain("text-[var(--primary-foreground)]");
    expect(src).toContain("把你珍视的瞬间，做成拿得出手的礼物。");
    expect(src).toContain("浏览全部作品");
    expect(src).toContain("blur-3xl");
  });

  it("客服入口跟着页脚用浅色文字", () => {
    const src = read(SERVICE);
    expect(src).toContain("text-[var(--primary-foreground)]/60");
    expect(src).toContain("hover:text-[var(--primary-foreground)]");
  });

  it("顶栏滚动后毛玻璃 + 导航下划线动效", () => {
    const src = read(HEADER);
    expect(src).toContain("backdrop-blur-xl");
    expect(src).toContain("hover:after:w-full");
    expect(src).toContain(
      "transition-[background-color,border-color,box-shadow]"
    );
  });
});

describe("商品网格与横向滚动条", () => {
  it("全部商品网格有胶囊工具条 + 数量徽章 + 空状态卡片", () => {
    const src = read(SHOP_GRID);
    expect(src).toContain("rounded-2xl border border-border/60");
    expect(src).toContain("shadow-[0_10px_24px_-14px_var(--primary)]");
    expect(src).toContain('aria-live="polite"');
    expect(src).toContain("清除筛选");
    expect(src).toContain("PackageOpen");
  });

  it("/products 头部的标题不与网格内标题重复", () => {
    const page = read(PRODUCTS_PAGE);
    expect(page).toContain('{isZh ? "全部商品" : "All Products"}');
    const grid = read(SHOP_GRID);
    expect(grid).toContain('sectionId !== "all"');
    expect(grid).toContain("showHeading");
  });

  it("横向滚动条两端有渐隐遮罩 + 胶囊筛选工具条", () => {
    const src = read(FEATURED);
    expect(src).toContain("bg-gradient-to-r from-background to-transparent");
    expect(src).toContain("bg-gradient-to-l from-background to-transparent");
    expect(src).toContain('atStart ? "opacity-0" : "opacity-100"');
    expect(src).toContain('atEnd ? "opacity-0" : "opacity-100"');
    expect(src).toContain("rounded-full border px-4 py-2 text-xs font-medium");
  });

  it("商品详情 tabs 走分段胶囊 + 内容卡片,相关推荐带入口按钮", () => {
    const src = read(DETAIL);
    expect(src).toContain(
      "rounded-full border border-border/60 bg-secondary/40 p-1"
    );
    expect(src).toContain("data-[state=active]:bg-background");
    expect(src).toContain('value="description"');
    expect(src).toContain('href="/products"');
    expect(src).toContain("border-t border-border/60 pt-12");
  });
});
