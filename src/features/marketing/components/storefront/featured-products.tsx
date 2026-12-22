"use client";

/**
 * 全部作品(锚点 #all)—— **作品集页(`/products`)的这一段**。
 *
 * 2026-11-17:顶部导航「作品」改成指向作品集页 `/products` ⇒ 顶部导航「作品」
 * 落的就是**这一页**(这一页还多摆系列色带 + 真实案例墙)。
 *
 * 2026-10-21 第二次改版:
 *  - **12 宫格 → 横向滚动条**。原先 4 个 occasion 色带已经各铺了 3 张卡
 *    (共 12 件),这里再来个 12 宫格 = 24 张卡 / 10 个 section 里 5 个网格。
 *    改成一条不换行的横向滚动条,形态上就跟上面的整屏色带区分开了,
 *    同时保留「一次看全」的入口。
 *  - **品类从死掉的 SeriesShowcase 收编成这里的筛选 chip**。上一版把品类
 *    「降级」成了一个 3 张图 0 张卡、点了没反应的空壳(它原本链的
 *    `/products?s=` 页面根本不读 searchParams)。现在它是一个真的二级轴:
 *    点 chip 就地过滤滚动条里的卡片。
 *
 * 筛选值存在 zustand(`useShopFilter`)而不是本地 useState:移动端菜单里
 * 也有一个「按形态」二级列表,它点完直接滚到这里并预设好 chip —— 两棵子树
 * 共享同一个值。见 `@/features/storefront/hooks/use-shop-filter.ts`。
 *
 * 滚动实现:snap-x + scrollBy 按钮(桌面端没有可见滚动条,必须有按钮
 * 才知道下面还有东西)。卡片宽度固定,容器 overflow-x-auto。
 * 2026-12-22 视觉升级:滚动条两端渐隐遮罩 + 胶囊筛选工具条 + 空状态卡片。
 *
 * ## `products` 从 props 来(2026-11-08)
 *
 * 以前直接 `import { MOCK_PRODUCTS }` —— 价是**代码常量**,后台
 * `/admin/products` 改了基础价,商城网页不变。
 *
 * 现在商品由**服务端父组件**取好传下来(价已经是 DB 里的),客户端**一个价
 * 都不算**。
 */

import { ChevronLeft, ChevronRight, PackageOpen, X } from "lucide-react";
import * as React from "react";

import { useShopFilter } from "@/features/storefront/hooks/use-shop-filter";
import type { StorefrontProduct } from "@/features/storefront/types";
import { usePathname, useRouter } from "@/i18n/routing";

import { OCCASIONS } from "./occasion-data";
import { ProductCard } from "./product-card";
import { WJP_SERIES } from "./wjp-store-data";

type SeriesFilter = "all" | string;

export function FeaturedProducts({
  locale,
  products,
}: {
  locale: "zh" | "en";
  products: StorefrontProduct[];
}) {
  const isZh = locale === "zh";
  const series = useShopFilter((s) => s.series);
  const occasion = useShopFilter((s) => s.occasion);
  const selectSeries = useShopFilter((s) => s.selectSeries);
  const clearOccasion = useShopFilter((s) => s.clearOccasion);
  const router = useRouter();
  const pathname = usePathname();
  const railRef = React.useRef<HTMLDivElement>(null);
  const [atStart, setAtStart] = React.useState(true);
  const [atEnd, setAtEnd] = React.useState(false);

  const occasionDef = occasion
    ? (OCCASIONS.find((o) => o.id === occasion) ?? null)
    : null;
  const occasionHandles = new Set(occasionDef?.handles ?? []);

  const bySeries =
    series === "all" ? products : products.filter((p) => p.seriesId === series);
  const shown: StorefrontProduct[] = occasionDef
    ? bySeries.filter((p) => occasionHandles.has(p.handle))
    : bySeries;

  /**
   * 把筛选写进 URL(`/products?series=…&occasion=…`)—— 可分享 / 可刷新还原。
   * 改了 chip 之后 URL 跟着变,不然刷新会回到进来时带的那组参数。
   */
  const updateUrl = React.useCallback(
    (nextSeries: string, nextOccasion: string | null) => {
      const query: Record<string, string> = {};
      if (nextSeries !== "all") query.series = nextSeries;
      if (nextOccasion) query.occasion = nextOccasion;
      router.replace({ pathname, query }, { scroll: false });
    },
    [pathname, router]
  );

  // 滚动位置 → 两端按钮的禁用态
  const syncEdges = React.useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    setAtStart(el.scrollLeft <= 4);
    setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
  }, []);

  // 换筛选后卡片数量变、rail 的 scrollWidth 跟着变,atStart / atEnd 必须重算,
  // 否则「下一屏」按钮会带着上一轮的禁用态。effect 体内读不到 series/occasion,
  // biome 判它多余,属误报 —— 所以必须显式列入依赖。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 见上,series/occasion 是必要的
  React.useEffect(() => {
    syncEdges();
  }, [syncEdges, series, occasion]);

  const nudge = (dir: 1 | -1) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.round(el.clientWidth * 0.8),
      behavior: "smooth",
    });
  };

  // chip id 必须是 `s.id`(= product.seriesId),不能用 `s.handle`
  // —— handle 是 "keychain" 而 seriesId 是 "s_keychain",拿 handle 去比
  // seriesId 会让每个品类 chip 都过滤出 0 件
  const chips: { id: SeriesFilter; label: string }[] = [
    { id: "all", label: isZh ? "全部" : "All" },
    ...WJP_SERIES.map((s) => ({
      id: s.id,
      label: isZh ? s.name : s.nameEn,
    })),
  ];

  return (
    <section
      id="all"
      className="relative scroll-mt-16 bg-background py-16 lg:py-24"
    >
      <div className="atelier-container">
        {/* Header —— eyebrow + 衬线标题 + 两端的滚动按钮 */}
        <div className="mb-7 flex flex-col gap-6 lg:mb-9 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <p className="eyebrow mb-3 flex items-center gap-2.5 text-[var(--accent)]">
              <span className="h-px w-6 bg-[var(--accent)]/60" aria-hidden />
              {isZh ? "全部作品" : "All Work"}
            </p>
            <h2 className="font-serif text-3xl font-medium leading-[1.08] tracking-[-0.03em] text-balance sm:text-4xl lg:text-[2.75rem]">
              {isZh
                ? `${products.length} 件都能定制`
                : `${products.length} pieces, all customizable`}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground text-pretty sm:text-base">
              {isZh
                ? "按形态筛一筛,或者横向拖着看。"
                : "Filter by form, or drag sideways."}
            </p>
          </div>

          {/* 滚动按钮 —— 桌面端滚动条不可见,靠它提示右边还有 */}
          <div className="hidden shrink-0 items-center gap-2.5 lg:flex">
            <button
              type="button"
              onClick={() => nudge(-1)}
              disabled={atStart}
              aria-label={isZh ? "向左" : "Scroll left"}
              className="grid size-10 place-items-center rounded-full border border-border/70 bg-background text-foreground/70 shadow-sm transition-all duration-300 hover:border-[var(--accent)] hover:text-[var(--accent)] hover:shadow-md active:scale-95 disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => nudge(1)}
              disabled={atEnd}
              aria-label={isZh ? "向右" : "Scroll right"}
              className="grid size-10 place-items-center rounded-full border border-border/70 bg-background text-foreground/70 shadow-sm transition-all duration-300 hover:border-[var(--accent)] hover:text-[var(--accent)] hover:shadow-md active:scale-95 disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>

        {/* 品类筛选 + 场合 chip + 数量 —— 胶囊工具条 */}
        <div className="mb-7 flex flex-col gap-3 rounded-2xl border border-border/60 bg-background/75 p-2.5 shadow-[0_18px_44px_-34px_rgba(0,0,0,0.4)] backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between">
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
      </div>

      {shown.length === 0 ? (
        <div className="atelier-container">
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
              onClick={() => {
                selectSeries("all");
                clearOccasion();
                updateUrl("all", null);
              }}
              className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background px-4 py-2 text-xs font-medium text-foreground shadow-sm transition-all duration-300 hover:border-[var(--primary)] hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)] active:scale-95"
            >
              <X className="size-3.5" />
              {isZh ? "清除筛选" : "Clear filters"}
            </button>
          </div>
        </div>
      ) : (
        /* 横向滚动条 —— 全宽出血,卡片在容器内 snap;两端渐隐提示还有内容 */
        <div className="relative">
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-background to-transparent transition-opacity duration-300 sm:w-16 ${
              atStart ? "opacity-0" : "opacity-100"
            }`}
          />
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-background to-transparent transition-opacity duration-300 sm:w-16 ${
              atEnd ? "opacity-0" : "opacity-100"
            }`}
          />
          <div
            ref={railRef}
            onScroll={syncEdges}
            className="flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-smooth px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-6 lg:px-8"
          >
            {shown.map((product, i) => (
              <div
                key={product.handle}
                className="w-[70vw] min-w-[224px] max-w-[272px] shrink-0 snap-start"
              >
                <ProductCard
                  product={product}
                  index={i}
                  locale={locale}
                  priority={i < 3}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
