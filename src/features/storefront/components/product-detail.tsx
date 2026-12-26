/**
 * ProductDetail —— 1:1 移植自 atelier `product-detail.tsx`
 *
 * 适配差异:
 *  - useCartStore → useStorefrontModal(useStorefrontModal.setCustomize 触发 CustomWorkshop)
 *  - useFormatPrice → formatCents
 *  - next/link Link → @/i18n/routing Link
 *  - 客户端取数改走 useProduct(handle)(TanStack Query → /api/store/products/[handle])
 *  - 文案中文化(¥ / 天 / 工艺文案)
 *  - related 卡片 inline 渲染(无独立 ProductCard,避免跨模块耦合)
 *
 * Customize CTA 行为:setCustomize(product) + router.push("/"),让根 layout 挂载的
 * <CustomWorkshop /> 自动弹出。完全对齐 atelier 行为。
 *
 * 2026-10-21 换肤(参考 The Foggy Dog):
 *  - 主图落在该商品所属场合的柔和色带上(washForHandle),不匹配则 bone 暖纸底
 *  - 新增「也适合这些场合」chips —— 场合为主的信息架构在详情页的落点,
 *    点 chip 回首页对应色带
 *  - 价格走玫瑰 --accent,主 CTA 走墨绿 --primary,标题字重降到 medium
 *    (衬线大字在 600 以上显笨)
 */

"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Maximize2,
  RotateCcw,
  ShieldCheck,
  Star,
  Truck,
  Wand2,
  X,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  occasionsForHandle,
  washForHandle,
} from "@/features/marketing/components/storefront/occasion-data";
import { Link, useRouter } from "@/i18n/routing";
import { formatCents } from "@/lib/money";

import { useProduct } from "../hooks/use-products";
import { useRequireSignIn } from "../hooks/use-require-sign-in";
import { useStorefrontModal } from "../hooks/use-storefront-modal";
import { figureAxisOptions } from "../lib/figure-matrix";
import { formatSizeCompact } from "../lib/size-format";
import type { StorefrontProduct } from "../types";

const perks = [
  { icon: Truck, label: "包邮" },
  { icon: RotateCcw, label: "工艺问题免费重做" },
  { icon: ShieldCheck, label: "工作室手工精修" },
];

export function ProductDetail({ handle }: { handle: string }) {
  const router = useRouter();
  const setCustomize = useStorefrontModal((s) => s.setCustomize);
  const setQuickView = useStorefrontModal((s) => s.setQuickView);
  // 2026-11-02:生图要登录 —— 未登录点「定制」先去登录页
  const requireSignIn = useRequireSignIn();
  const query = useProduct(handle);

  const product = query.data?.product ?? null;
  const related = query.data?.related ?? [];

  /**
   * 手办商品的 AI 风格已经拆成「风格 × 款式」两层(2026-12-22)
   * ⇒ 文案跟着改:不再报「64 种 AI 风格」,报「2 种风格 × 8 款款式」。
   */
  const figureAxes = figureAxisOptions(product?.aiStyles ?? []);

  // 场合色带 —— 主图底色 + 「也适合这些场合」chips 都从这里取。
  // 用 handle 而不是 product.handle:查询还没回来时也能出占位底色。
  const occasions = React.useMemo(() => occasionsForHandle(handle), [handle]);

  const [activeImage, setActiveImage] = React.useState(0);
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  const ctaRef = React.useRef<HTMLDivElement>(null);
  const [showStickyCta, setShowStickyCta] = React.useState(false);

  // Build gallery: finished → original → extras (must be above early returns)
  const gallery = React.useMemo(() => {
    if (!product) return [] as string[];
    const imgs = [
      product.finishedPhoto,
      product.originalPhoto,
      ...product.images,
    ];
    return Array.from(new Set(imgs));
  }, [product]);

  // Reset active image when handle changes
  React.useEffect(() => {
    setActiveImage(0);
    setLightboxOpen(false);
  }, [handle]);

  // 主 CTA 离开视口之后,移动端底部浮出常驻定制条
  React.useEffect(() => {
    const el = ctaRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setShowStickyCta(
          !entry.isIntersecting && entry.boundingClientRect.top < 0
        );
      },
      { threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [product]);

  // 大图预览:Esc 关闭、左右键切图、锁住页面滚动
  React.useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightboxOpen(false);
      } else if (event.key === "ArrowLeft" && gallery.length > 0) {
        setActiveImage(
          (current) => (current - 1 + gallery.length) % gallery.length
        );
      } else if (event.key === "ArrowRight" && gallery.length > 0) {
        setActiveImage((current) => (current + 1) % gallery.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [lightboxOpen, gallery]);

  const handleCustomize = () => {
    if (!product) return;
    // 2026-11-02:生图要登录 —— 未登录先去 /sign-in,登录后回本页再点一次
    requireSignIn(() => {
      setCustomize(product);
      // 跳回根 / 让 layout 挂载的 <CustomWorkshop /> 自动弹出
      router.push("/");
    });
  };

  const handleRelatedQuickView = (p: StorefrontProduct) => {
    setQuickView(p);
  };

  if (query.isLoading) {
    return (
      <div className="atelier-container py-10">
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-12">
          <div className="aspect-square bg-muted rounded-lg animate-pulse" />
          <div className="space-y-4">
            <div className="h-4 w-24 bg-muted rounded animate-pulse" />
            <div className="h-10 w-3/4 bg-muted rounded animate-pulse" />
            <div className="h-6 w-1/2 bg-muted rounded animate-pulse" />
            <div className="h-40 w-full bg-muted rounded animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (query.isError || !product) {
    return (
      <div className="atelier-container py-20 text-center">
        <h1 className="font-serif text-3xl mb-3">找不到这件作品</h1>
        <p className="text-sm text-muted-foreground mb-6">
          产品 {handle} 不存在或已下架。
        </p>
        <Button asChild>
          <Link href="/">返回首页</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="bg-background">
      <div className="atelier-container pb-28 pt-6 lg:pb-12 lg:pt-10">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-xs text-muted-foreground mb-6">
          <Link href="/" className="hover:text-foreground transition-colors">
            首页
          </Link>
          <span>/</span>
          <span className="hover:text-foreground transition-colors capitalize">
            {product.seriesName}
          </span>
          <span>/</span>
          <span className="text-foreground truncate">{product.title}</span>
        </nav>

        {/* Main grid: gallery + info */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-12">
          {/* Gallery */}
          <div className="flex flex-col-reverse sm:flex-row gap-3">
            {/* Thumbnails */}
            <div className="flex sm:flex-col gap-2 sm:w-20 overflow-x-auto sm:overflow-x-visible">
              {gallery.map((img, i) => {
                const isActive = activeImage === i;
                const isBefore = i === 1;
                return (
                  <button
                    // biome-ignore lint/suspicious/noArrayIndexKey: gallery 顺序固定
                    key={`${img}-${i}`}
                    type="button"
                    onClick={() => {
                      setActiveImage(i);
                    }}
                    className={`relative size-16 shrink-0 overflow-hidden rounded-xl border-2 transition-all duration-300 sm:size-20 ${
                      isActive
                        ? "border-[var(--primary)] shadow-md"
                        : "border-transparent opacity-65 hover:-translate-y-0.5 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={img}
                      alt=""
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                    {isBefore && (
                      <span className="absolute bottom-0.5 left-0.5 px-1 py-0 text-[8px] font-medium uppercase rounded bg-background/85">
                        Before
                      </span>
                    )}
                    {i === 0 && (
                      <span className="absolute bottom-0.5 left-0.5 px-1 py-0 text-[8px] font-medium uppercase rounded bg-background/85">
                        After
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Main image —— 落在该商品所属场合的色带上(Foggy Dog 商品页的标志布局) */}
            <div
              className="group relative aspect-square flex-1 overflow-hidden rounded-xl shadow-sm ring-1 ring-black/5"
              style={{ backgroundColor: washForHandle(handle) }}
            >
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                aria-label="放大查看图片"
                className="block h-full w-full cursor-zoom-in p-3 text-left sm:p-5"
              >
                <motion.img
                  key={activeImage}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.3 }}
                  src={gallery[activeImage]}
                  alt={`${product.title} — 第 ${activeImage + 1} 张`}
                  className="h-full w-full rounded-lg object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                />
              </button>
              {/* Navigation arrows */}
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  const next =
                    (activeImage - 1 + gallery.length) % gallery.length;
                  setActiveImage(next);
                }}
                className="absolute left-3 top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-background/85 shadow-sm backdrop-blur transition-all hover:scale-105 hover:bg-background"
                aria-label="上一张"
              >
                <ChevronLeft className="size-4" />
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  const next = (activeImage + 1) % gallery.length;
                  setActiveImage(next);
                }}
                className="absolute right-3 top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-background/85 shadow-sm backdrop-blur transition-all hover:scale-105 hover:bg-background"
                aria-label="下一张"
              >
                <ChevronRight className="size-4" />
              </button>
              {/* Image counter */}
              <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-background/85 px-2.5 py-1 text-[11px] font-medium backdrop-blur">
                {activeImage + 1} / {gallery.length}
              </span>
              <span className="pointer-events-none absolute right-3 top-3 hidden items-center gap-1.5 rounded-full bg-background/85 px-2.5 py-1 text-[10px] font-medium text-foreground opacity-0 shadow-sm backdrop-blur transition-opacity duration-300 group-hover:opacity-100 sm:inline-flex">
                <Maximize2 className="size-3" />
                点击放大
              </span>
              {product.badge && (
                <span className="pointer-events-none absolute left-3 top-3 inline-flex items-center rounded-full bg-foreground px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-background shadow-sm">
                  {product.badge}
                </span>
              )}
            </div>
          </div>

          {/* Info */}
          <div className="flex flex-col">
            <p className="eyebrow mb-2" style={{ color: product.accent }}>
              {product.seriesName}
            </p>
            <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight text-balance">
              {product.title}
            </h1>
            <p className="text-sm text-muted-foreground mt-2 text-pretty">
              {product.subtitle}
            </p>

            {/* 「也适合这些场合」—— 场合为主的信息架构在详情页的落点,
                点 chip 回首页对应色带。这是新品唯一的反向曝光入口。 */}
            {occasions.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  也适合这些场合:
                </span>
                {occasions.map((o) => (
                  <Link
                    key={o.id}
                    href={`/#${o.id}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border border-border/70 hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                  >
                    <span
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: o.wash }}
                    />
                    {o.label}
                  </Link>
                ))}
              </div>
            ) : null}

            <div className="flex items-center gap-3 mt-3">
              <div className="flex items-center gap-1">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star
                    // biome-ignore lint/suspicious/noArrayIndexKey: 固定 5 颗星
                    key={i}
                    className={`size-4 ${
                      i < Math.floor(product.rating)
                        ? "fill-foreground text-foreground"
                        : "text-border"
                    }`}
                  />
                ))}
              </div>
              <span className="text-sm text-muted-foreground">
                {product.rating.toFixed(1)} ·{" "}
                {product.ratingCount.toLocaleString()} 条评价
              </span>
            </div>

            <div className="flex items-baseline gap-2 mt-5">
              <span className="font-serif text-3xl text-[var(--accent)]">
                {formatCents(product.basePriceCents)}
              </span>
              <span className="text-xs text-muted-foreground uppercase tracking-[0.12em]">
                起
              </span>
            </div>

            {/* Custom options summary */}
            <div className="mt-6 p-4 bg-secondary/60 rounded-lg border border-border/60">
              <div className="flex items-center gap-2 mb-3">
                <Wand2 className="size-4 text-[var(--accent)]" />
                <p className="eyebrow">自定义能力</p>
              </div>
              <ul className="space-y-2 text-sm text-pretty">
                <li className="flex items-start gap-2">
                  <span className="size-1 rounded-full bg-accent mt-1.5 shrink-0" />
                  <span>
                    <span className="font-medium">
                      {product.figureTypes && product.figureTypes.length > 1
                        ? `${product.figureTypes.length} 种类型 · ${figureAxes.arts.length} 种风格 × ${figureAxes.themes.length} 款款式`
                        : `${product.aiStyles.length} 种 AI 风格`}
                    </span>{" "}
                    —{" "}
                    {product.figureTypes && product.figureTypes.length > 1
                      ? product.figureTypes.map((t) => t.name).join(" / ")
                      : product.aiStyles
                          .slice(0, 3)
                          .map((s) => s.name)
                          .join(" / ")}
                    {!product.figureTypes && product.aiStyles.length > 3
                      ? " 等"
                      : ""}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="size-1 rounded-full bg-accent mt-1.5 shrink-0" />
                  <span>
                    <span className="font-medium">
                      {product.materials.length} 种材质
                    </span>{" "}
                    — {product.materials.map((m) => m.name).join(" / ")}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="size-1 rounded-full bg-accent mt-1.5 shrink-0" />
                  <span>
                    <span className="font-medium">
                      {product.sizes.length} 种尺寸
                    </span>{" "}
                    —{" "}
                    {product.sizes
                      .map((s) => formatSizeCompact(s.cm))
                      .join(" / ")}
                  </span>
                </li>
                {/* 刻字按型号能力开合 —— 手办 / 冰箱贴是 3D 造型件,不做表面刻字 */}
                {product.canEngrave && (
                  <li className="flex items-start gap-2">
                    <span className="size-1 rounded-full bg-accent mt-1.5 shrink-0" />
                    <span>可选背面刻字(+¥3)</span>
                  </li>
                )}
              </ul>
            </div>

            {/* Lead time */}
            <div className="flex items-center gap-2 mt-4 text-sm">
              <Clock className="size-4 text-muted-foreground" />
              <span className="text-muted-foreground">制作周期:</span>
              <span className="font-medium">{product.leadTimeDays} 天</span>
            </div>

            <Separator className="my-5" />

            {/* CTA */}
            <div ref={ctaRef}>
              <Button
                onClick={handleCustomize}
                size="lg"
                className="group h-12 w-full rounded-full bg-[var(--primary)] px-7 text-sm font-medium text-[var(--primary-foreground)] shadow-lg shadow-[var(--primary)]/15 transition-all duration-300 hover:-translate-y-0.5 hover:bg-[var(--primary)]/92 hover:shadow-xl"
                type="button"
              >
                <Wand2 className="mr-2 size-4" />
                定制此作品
                <ArrowRight className="ml-2 size-4 transition-transform group-hover:translate-x-0.5" />
              </Button>
            </div>

            {/* Perks */}
            <ul className="mt-6 grid grid-cols-3 gap-2">
              {perks.map((p) => (
                <li
                  key={p.label}
                  className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-secondary/35 px-2 py-3 text-center text-[11px] leading-snug text-muted-foreground sm:flex-row sm:gap-2 sm:text-xs"
                >
                  <p.icon className="size-4 shrink-0 text-[var(--primary)]" />
                  <span>{p.label}</span>
                </li>
              ))}
            </ul>

            {/* Tabs —— 分段胶囊 */}
            <Tabs defaultValue="description" className="mt-8">
              <TabsList className="inline-flex h-auto w-full items-center justify-start gap-1 rounded-full border border-border/60 bg-secondary/40 p-1">
                {(
                  [
                    ["description", "描述"],
                    ["details", "详情"],
                    ["shipping", "配送"],
                  ] as const
                ).map(([value, label]) => (
                  <TabsTrigger
                    key={value}
                    value={value}
                    className="flex-1 rounded-full px-4 py-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground transition-all data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm sm:flex-none"
                  >
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
              <TabsContent
                value="description"
                className="mt-4 rounded-xl border border-border/60 bg-secondary/20 p-4 text-sm leading-relaxed text-muted-foreground text-pretty"
              >
                {product.description}
              </TabsContent>
              <TabsContent
                value="details"
                className="mt-4 rounded-xl border border-border/60 bg-secondary/20 p-4 text-sm leading-relaxed text-muted-foreground"
              >
                <ul className="space-y-1.5">
                  {product.tags.map((t) => (
                    <li key={t} className="flex items-center gap-2">
                      <span className="size-1 rounded-full bg-accent" />
                      {t}
                    </li>
                  ))}
                  <li className="flex items-center gap-2">
                    <span className="size-1 rounded-full bg-accent" />
                    类型:{product.typeLabel}
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="size-1 rounded-full bg-accent" />
                    起售价:{formatCents(product.basePriceCents)}
                  </li>
                </ul>
              </TabsContent>
              <TabsContent
                value="shipping"
                className="mt-4 rounded-xl border border-border/60 bg-secondary/20 p-4 text-sm leading-relaxed text-muted-foreground text-pretty"
              >
                工作室手工精修,{product.leadTimeDays} 天内发货。包邮。
                定制商品不支持退货,但工艺问题免费重做。
              </TabsContent>
            </Tabs>
          </div>
        </div>

        {/* 商品详情图文（2026-12-25）—— 后台按设计配置的图文块，瀑布流展示 */}
        {product.detailBlocks && product.detailBlocks.length > 0 ? (
          <section className="mt-16 border-t border-border/60 pt-12 lg:mt-24">
            <div className="mx-auto max-w-6xl">
              <div className="mb-8 text-center">
                <p className="eyebrow mb-2.5 text-[var(--accent)]">商品详情</p>
                <h2 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">
                  细节与说明
                </h2>
              </div>
              {/* 瀑布流 —— CSS 多列，图片高度不一致也能自然错落 */}
              <div className="columns-1 gap-6 sm:columns-2 lg:columns-3">
                {product.detailBlocks.map((block, index) => (
                  <figure
                    // biome-ignore lint/suspicious/noArrayIndexKey: 顺序就是后台排的顺序
                    key={`${block.image}-${index}`}
                    className="mb-6 break-inside-avoid overflow-hidden rounded-xl border border-border/60 bg-background shadow-sm"
                  >
                    <div className="bg-secondary/20">
                      <img
                        src={block.image}
                        alt={
                          block.title ?? `${product.title} 详情图 ${index + 1}`
                        }
                        className="block h-auto w-full object-cover"
                        loading="lazy"
                      />
                    </div>
                    {block.title || block.description ? (
                      <figcaption className="space-y-2 p-4">
                        {block.title ? (
                          <h3 className="font-serif text-lg font-medium tracking-tight">
                            {block.title}
                          </h3>
                        ) : null}
                        {block.description ? (
                          <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
                            {block.description}
                          </p>
                        ) : null}
                      </figcaption>
                    ) : null}
                  </figure>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {/* Related products */}
        {related.length > 0 && (
          <section className="mt-16 border-t border-border/60 pt-12 lg:mt-24">
            <div className="mb-7 flex items-end justify-between gap-4">
              <div>
                <p className="eyebrow mb-2.5 flex items-center gap-2.5 text-[var(--accent)]">
                  <span
                    className="h-px w-5 bg-[var(--accent)]/60"
                    aria-hidden
                  />
                  {product.seriesName}
                </p>
                <h2 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">
                  你可能也喜欢
                </h2>
              </div>
              <Link
                href="/products"
                className="hidden items-center gap-1.5 rounded-full border border-border/70 bg-background px-4 py-2 text-xs font-medium text-foreground/80 shadow-sm transition-all duration-300 hover:border-[var(--primary)] hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)] sm:inline-flex"
              >
                查看全部
                <ArrowRight className="size-3.5" />
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 lg:grid-cols-4 lg:gap-x-8">
              {related.slice(0, 4).map((p) => (
                <RelatedCard
                  key={p.id}
                  product={p}
                  onQuickView={() => handleRelatedQuickView(p)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Back to home */}
        <div className="mt-12 lg:mt-16 pt-8 border-t">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-foreground/70 hover:text-foreground transition-colors"
          >
            <ArrowLeft className="size-4" />
            返回首页
          </Link>
        </div>
      </div>

      {/* 移动端底部常驻定制条 —— 主 CTA 滚出视口后出现 */}
      <AnimatePresence>
        {showStickyCta ? (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-background/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-14px_40px_-26px_rgba(0,0,0,0.45)] backdrop-blur-xl lg:hidden"
          >
            <div className="mx-auto flex max-w-xl items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-muted-foreground">
                  {product.title}
                </p>
                <p className="atelier-serif text-xl leading-tight text-[var(--accent)] tabular-nums">
                  {formatCents(product.basePriceCents)}
                  <span className="ml-1 font-sans text-[11px] text-muted-foreground">
                    起
                  </span>
                </p>
              </div>
              <Button
                onClick={handleCustomize}
                className="group h-11 shrink-0 rounded-full bg-[var(--primary)] px-6 text-sm font-medium text-[var(--primary-foreground)] shadow-lg shadow-[var(--primary)]/15 transition-all duration-300 hover:bg-[var(--primary)]/92"
                type="button"
              >
                <Wand2 className="mr-1.5 size-4" />
                定制此作品
                <ArrowRight className="ml-1.5 size-4 transition-transform group-hover:translate-x-0.5" />
              </Button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* 大图预览 Lightbox */}
      <AnimatePresence>
        {lightboxOpen ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            role="dialog"
            aria-modal="true"
            aria-label="图片预览"
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm sm:p-8"
            onClick={() => setLightboxOpen(false)}
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="关闭预览"
              className="absolute right-4 top-4 z-10 flex size-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20 sm:right-6 sm:top-6"
            >
              <X className="size-5" />
            </button>
            {gallery.length > 1 ? (
              <>
                <button
                  type="button"
                  aria-label="上一张"
                  onClick={(event) => {
                    event.stopPropagation();
                    setActiveImage(
                      (current) =>
                        (current - 1 + gallery.length) % gallery.length
                    );
                  }}
                  className="absolute left-3 top-1/2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-all hover:scale-105 hover:bg-white/20 sm:left-6"
                >
                  <ChevronLeft className="size-5" />
                </button>
                <button
                  type="button"
                  aria-label="下一张"
                  onClick={(event) => {
                    event.stopPropagation();
                    setActiveImage((current) => (current + 1) % gallery.length);
                  }}
                  className="absolute right-3 top-1/2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-all hover:scale-105 hover:bg-white/20 sm:right-6"
                >
                  <ChevronRight className="size-5" />
                </button>
              </>
            ) : null}
            <motion.img
              key={activeImage}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              src={gallery[activeImage]}
              alt={`${product.title} — 第 ${activeImage + 1} 张`}
              className="max-h-[85vh] max-w-[92vw] rounded-xl object-contain shadow-2xl sm:max-w-[85vw]"
              onClick={(event) => event.stopPropagation()}
            />
            <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-medium text-white/85 backdrop-blur">
              {activeImage + 1} / {gallery.length}
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/**
 * RelatedCard —— 内联简化版卡片(避免新增 ProductCard 跨模块耦合)
 * 点击:push /product/[handle](SPA 跳详情)
 */
function RelatedCard({
  product,
  onQuickView,
}: {
  product: StorefrontProduct;
  onQuickView: () => void;
}) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.4 }}
      className="group flex flex-col"
    >
      <Link
        href={`/product/${product.handle}`}
        className="relative block aspect-square overflow-hidden rounded-xl bg-muted shadow-sm ring-1 ring-border/60 transition-all duration-500 group-hover:-translate-y-1 group-hover:shadow-[0_24px_50px_-32px_rgba(0,0,0,0.4)] group-hover:ring-[var(--accent)]/30"
        aria-label={product.title}
      >
        <img
          src={product.thumbnail}
          alt={product.title}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.06]"
          loading="lazy"
        />
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/35 to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        />
        {product.badge && (
          <span className="absolute left-3 top-3 inline-flex items-center rounded-full border border-white/50 bg-background/85 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.12em] text-foreground/80 shadow-sm backdrop-blur">
            {product.badge}
          </span>
        )}
      </Link>
      <div className="flex flex-col gap-1 pt-3">
        <Link
          href={`/product/${product.handle}`}
          className="line-clamp-2 text-pretty text-sm font-medium transition-colors duration-300 hover:text-[var(--accent)] group-hover:text-[var(--accent)]"
        >
          {product.title}
        </Link>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            <span className="font-medium tabular-nums tracking-tight text-foreground">
              {formatCents(product.basePriceCents)}
            </span>
            <span className="ml-1.5 text-xs">起</span>
          </p>
          {/* 快速预览 —— 独立按钮,不叠在上面的 <Link> 里(旧版是按钮套链接,
              靠 e.preventDefault() 兜底,在某些浏览器里点击会同时触发跳转) */}
          <button
            type="button"
            onClick={onQuickView}
            className="rounded-full border border-border/70 px-2.5 py-1 text-[11px] font-medium text-[var(--primary)] transition-all duration-300 hover:border-[var(--primary)] hover:bg-[var(--primary)] hover:text-[var(--primary-foreground)]"
          >
            快速预览
          </button>
        </div>
      </div>
    </motion.article>
  );
}
