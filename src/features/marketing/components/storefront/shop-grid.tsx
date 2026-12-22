"use client";

/**
 * 商品网格 —— 首页的「货架」。
 *
 * ## 为什么要有这一段
 *
 * 2026-11-01 之前首页没有货架:12 件商品散在四段整屏场合色带里,每段 3 件。
 * 读起来是「四篇图文」,不是「一个店」—— 想比价的人得滚四屏,想看全部的人
 * 得滚到最底下。这正是「不像商城」的另一半原因(另一半是首屏没有价目)。
 *
 * 现在:首屏是公告条 + 商品拼贴 + 品类导航,再往下是这一段 12 件的网格。
 * 网格是唯一的目录 —— 12 件各出现一次,场合色带退成「按场合选购」的入口。
 *
 * ## 两条筛选轴
 *
 *  - **品类**(chip 行):全部 / 钥匙扣 / Q版手办 / 冰箱贴
 *  - **场合**(可关闭的小 chip):从下面的场合色带点「看生日礼物」带过来的
 *
 * 两条轴同时生效时取交集。筛选值在 `useShopFilter` 里 —— 品类导航条和场合
 * 色带都在这个网格之外,没法靠 props 传。
 *
 * ## `products` 从 props 来(2026-11-08)
 *
 * 以前这个组件直接 `import { MOCK_PRODUCTS }` —— 价是**代码常量**,
 * 后台 `/admin/products` 改了基础价,商城网页不变。
 *
 * 现在商品由**服务端父组件**取好传下来(价已经是 DB 里的),客户端**一个价
 * 都不算**。
 *
 * 2026-12-22 视觉升级:筛选工具条胶囊化 + 计数徽章 + 空状态卡片;
 * `/products` 页头已经有主标题 ⇒ sectionId="all" 时不再重复渲染大标题。
 */

import { PackageOpen, X } from "lucide-react";
import * as React from "react";

import { useShopFilter } from "@/features/storefront/hooks/use-shop-filter";
import type { StorefrontProduct } from "@/features/storefront/types";
import { usePathname, useRouter } from "@/i18n/routing";

import { OCCASIONS } from "./occasion-data";
import { ProductCard } from "./product-card";
import { WJP_SERIES } from "./wjp-store-data";

export function ShopGrid({
  locale,
  products,
  sectionId = "works",
  syncUrl = false,
}: {
  locale: "zh" | "en";
  products: StorefrontProduct[];
  /** section 的锚点 id —— 首页是 `works`,`/products` 用 `all` */
  sectionId?: string;
  /** 是否把筛选写进 URL(只在 `/products` 开,首页筛选不改地址栏) */
  syncUrl?: boolean;
}) {
  const isZh = locale === "zh";
  const series = useShopFilter((s) => s.series);
  const occasion = useShopFilter((s) => s.occasion);
  const selectSeries = useShopFilter((s) => s.selectSeries);
  const clearOccasion = useShopFilter((s) => s.clearOccasion);
  const router = useRouter();
  const pathname = usePathname();

  const updateUrl = React.useCallback(
    (nextSeries: string, nextOccasion: string | null) => {
      if (!syncUrl) return;
      const query: Record<string, string> = {};
      if (nextSeries !== "all") query.series = nextSeries;
      if (nextOccasion) query.occasion = nextOccasion;
      router.replace({ pathname, query }, { scroll: false });
    },
    [pathname, router, syncUrl]
  );

  const occasionDef = occasion
    ? (OCCASIONS.find((o) => o.id === occasion) ?? null)
    : null;
  const occasionHandles = new Set(occasionDef?.handles ?? []);

  const shown: StorefrontProduct[] = products.filter(
    (p) =>
      (series === "all" || p.seriesId === series) &&
      (!occasionDef || occasionHandles.has(p.handle))
  );

  const chips = [
    { id: "all", label: isZh ? "全部" : "All" },
    ...WJP_SERIES.map((s) => ({
      id: s.id,
      label: isZh ? s.name : s.nameEn,
    })),
  ];

  // `/products` 页头已经有主标题,这里只摆筛选工具条
  const showHeading = sectionId !== "all";

  const resetFilters = () => {
    selectSeries("all");
    clearOccasion();
    updateUrl("all", null);
  };

  return (
    // id="works" —— 首页那 12 件网格的锚点。
    // scroll-mt-16 = sticky header 高度,锚点跳转不被遮。
    //
    // 顶部导航「作品」**不再落这儿**(2026-11-17 改成作品集页 `/products`)——
    // 落这儿的是 hero 的「看全部商品」按钮(`store-hero.tsx` 的 `href="#works"`)。
    // footer 的「全部作品」落的也是 `/products`。
    <section
      id={sectionId}
      className={`relative scroll-mt-16 overflow-hidden bg-background ${
        showHeading ? "py-12 sm:py-16 lg:py-24" : "pb-16 pt-4 lg:pb-24 lg:pt-6"
      }`}
    >
      {showHeading ? (
        <div
          aria-hidden
          className="pointer-events-none absolute -left-32 top-10 size-80 rounded-full bg-[var(--accent)]/10 blur-3xl"
        />
      ) : null}

      <div className="atelier-container relative">
        {showHeading ? (
          <div className="mb-7 max-w-xl lg:mb-9">
            <p className="eyebrow mb-3 flex items-center gap-2.5 text-[var(--accent)]">
              <span className="h-px w-6 bg-[var(--accent)]/60" aria-hidden />
              {isZh ? "全部商品" : "Everything we make"}
            </p>
            <h2 className="font-serif text-3xl font-medium leading-[1.08] tracking-[-0.03em] text-balance sm:text-4xl lg:text-[2.75rem]">
              {isZh
                ? `${products.length} 件都能定制`
                : `${products.length} pieces, all customizable`}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground text-pretty sm:text-base">
              {isZh
                ? "每件都可以换成你自己的照片 —— 选一款,上传照片,就能做成你的。"
                : "Swap in your own photo on any of them — pick one, upload a photo, and make it yours."}
            </p>
          </div>
        ) : null}

        {/* 筛选工具条 —— 胶囊 chip + 场合筛选 + 数量徽章 */}
        <div className="mb-8 flex flex-col gap-3 rounded-2xl border border-border/60 bg-background/75 p-2.5 shadow-[0_18px_44px_-34px_rgba(0,0,0,0.4)] backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between lg:mb-10">
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((c) => {
              const active = series === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    selectSeries(c.id);
                    updateUrl(c.id, occasion);
                  }}
                  aria-pressed={active}
                  className={`rounded-full border px-4 py-2 text-xs font-medium transition-all duration-300 active:scale-95 ${
                    active
                      ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] shadow-[0_10px_24px_-14px_var(--primary)]"
                      : "border-border/70 bg-background/60 text-muted-foreground hover:-translate-y-px hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}

            {occasionDef ? (
              <button
                type="button"
                onClick={() => {
                  clearOccasion();
                  updateUrl(series, null);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] shadow-[0_10px_24px_-16px_var(--accent)] transition-all duration-300 hover:brightness-105 active:scale-95"
              >
                {isZh ? "场合" : "Occasion"}:{" "}
                {isZh ? occasionDef.label : occasionDef.labelEn}
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <span
            className="inline-flex shrink-0 items-center self-start rounded-full bg-secondary/60 px-3 py-1.5 text-[11px] font-medium text-muted-foreground tabular-nums sm:self-auto"
            aria-live="polite"
          >
            {isZh
              ? `${shown.length} / ${products.length} 件`
              : `${shown.length} / ${products.length} items`}
          </span>
        </div>

        {shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-border/80 bg-secondary/25 px-6 py-16 text-center">
            <span className="mb-4 grid size-12 place-items-center rounded-full bg-background text-[var(--accent)] shadow-sm ring-1 ring-border/60">
              <PackageOpen className="size-5" />
            </span>
            <p className="font-serif text-lg font-medium tracking-tight text-foreground">
              {isZh
                ? "这个组合下暂时没有商品"
                : "Nothing matches that combination"}
            </p>
            <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
              {isZh
                ? "换个品类,或清掉场合筛选再看看。"
                : "Try another category, or clear the occasion filter."}
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background px-4 py-2 text-xs font-medium text-foreground shadow-sm transition-all duration-300 hover:border-[var(--primary)] hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)] active:scale-95"
            >
              <X className="size-3.5" />
              {isZh ? "清除筛选" : "Clear filters"}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 items-start gap-x-5 gap-y-10 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-12">
            {shown.map((product, i) => (
              <ProductCard
                key={product.handle}
                product={product}
                index={i}
                locale={locale}
                priority={i < 4}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
