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
 *
 * 2026-12-26 商品详情改版(参考业界优秀定制商品详情页):
 *  - 桌面端图廊 sticky(往下看参数时主图一直在)
 *  - 价格 / 制作周期 / 主 CTA 上浮到首屏,下方紧接权益与定制能力卡片
 *  - 新增「四步定制」流程说明 + 下单前 FAQ(售后痛点前置回答)
 *  - 商品详情图文块保持瀑布流
 */

"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Maximize2,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Truck,
  Upload,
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
import {
  StorefrontFillImage,
  StorefrontIntrinsicImage,
} from "./storefront-image";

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
  // 下单前 FAQ 手风琴 —— 默认展开第一条
  const [openFaq, setOpenFaq] = React.useState<number | null>(0);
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
        <div className="mb-6 h-4 w-52 animate-pulse rounded bg-muted" />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-14">
          <div className="aspect-square animate-pulse rounded-2xl bg-muted" />
          <div className="space-y-4">
            <div className="h-4 w-24 animate-pulse rounded bg-muted" />
            <div className="h-10 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-6 w-1/2 animate-pulse rounded bg-muted" />
            <div className="h-20 w-full animate-pulse rounded-2xl bg-muted" />
            <div className="h-12 w-full animate-pulse rounded-full bg-muted" />
            <div className="h-28 w-full animate-pulse rounded-2xl bg-muted" />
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

  /** 四步定制流程 —— 对齐当前下单流程:先选风格再上传照片 */
  const customSteps = [
    {
      icon: Palette,
      title: "选择风格",
      desc: "先挑喜欢的画风 / 款式,不用提前准备照片。",
    },
    {
      icon: Upload,
      title: "上传照片",
      desc: "选一张主体清晰的正面照,支持 JPG / PNG / WebP。",
    },
    {
      icon: Sparkles,
      title: "生成定制预览",
      desc: "AI 生成效果图,满意后再选材质、尺寸与配件。",
    },
    {
      icon: ShieldCheck,
      title: "手工精修发货",
      desc: `工作室手工修整,约 ${product.leadTimeDays} 天内发货,包邮。`,
    },
  ];

  /** 下单前 FAQ —— 把定制类商品最常见的顾虑前置回答 */
  const faqs = [
    {
      q: "定制流程是怎样的?",
      a: "先选风格,再上传照片生成定制预览;确认效果后选择材质、尺寸与配件,加入购物袋并下单。",
    },
    {
      q: "需要怎样准备照片?",
      a: "建议一张光线充足、主体清晰的正面照。支持 JPG / PNG / WebP,10MB 以内;多人或宠物合影也可以。",
    },
    {
      q: "多久能发货?",
      a: `工作室手工精修,一般 ${product.leadTimeDays} 天内发货,全国包邮。加急可在规格里勾选。`,
    },
    {
      q: "工艺问题怎么办?",
      a: "定制商品不支持无理由退货,但工艺问题免费重做。收到货后 3 天内联系客服并保留开箱视频即可。",
    },
  ];

  return (
    <div className="bg-background">
      <div className="atelier-container pb-28 pt-6 lg:pb-16 lg:pt-10">
        {/* Breadcrumb */}
        <nav className="mb-6 flex items-center gap-2 text-xs text-muted-foreground">
          <Link href="/" className="transition-colors hover:text-foreground">
            首页
          </Link>
          <span>/</span>
          <span className="capitalize transition-colors hover:text-foreground">
            {product.seriesName}
          </span>
          <span>/</span>
          <span className="truncate text-foreground">{product.title}</span>
        </nav>

        {/* Main grid: gallery + info */}
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-14">
          {/* Gallery —— 桌面端 sticky,往下看参数时主图一直在 */}
          <div className="lg:sticky lg:top-24 lg:self-start">
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              {/* Thumbnails */}
              <div className="flex gap-2 overflow-x-auto sm:w-20 sm:flex-col sm:overflow-x-visible">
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
                      <StorefrontFillImage
                        src={img}
                        alt=""
                        sizes="80px"
                        className="object-cover"
                        loading="lazy"
                      />
                      {isBefore && (
                        <span className="absolute bottom-0.5 left-0.5 rounded bg-background/85 px-1 py-0 text-[8px] font-medium uppercase">
                          Before
                        </span>
                      )}
                      {i === 0 && (
                        <span className="absolute bottom-0.5 left-0.5 rounded bg-background/85 px-1 py-0 text-[8px] font-medium uppercase">
                          After
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Main image —— 落在该商品所属场合的色带上(Foggy Dog 商品页的标志布局) */}
              <div
                className="group relative aspect-square flex-1 overflow-hidden rounded-2xl shadow-sm ring-1 ring-black/5"
                style={{ backgroundColor: washForHandle(handle) }}
              >
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label="放大查看图片"
                  className="block h-full w-full cursor-zoom-in p-3 text-left sm:p-5"
                >
                  <motion.div
                    key={activeImage}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.3 }}
                    className="relative h-full w-full overflow-hidden rounded-lg"
                  >
                    <StorefrontFillImage
                      src={gallery[activeImage] ?? product.thumbnail}
                      alt={`${product.title} — 第 ${activeImage + 1} 张`}
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 640px"
                      className="rounded-lg object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                      preload={activeImage === 0}
                    />
                  </motion.div>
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

            {/* 图廊下方信任提示 —— 桌面端补充信息密度 */}
            <ul className="mt-4 hidden grid-cols-3 gap-2 text-center text-[11px] text-muted-foreground lg:grid">
              <li className="rounded-xl border border-border/60 bg-secondary/25 px-3 py-2.5">
                1 对 1 定制预览
              </li>
              <li className="rounded-xl border border-border/60 bg-secondary/25 px-3 py-2.5">
                手工精修 · 包邮
              </li>
              <li className="rounded-xl border border-border/60 bg-secondary/25 px-3 py-2.5">
                工艺问题免费重做
              </li>
            </ul>
          </div>

          {/* Info */}
          <div className="flex flex-col">
            <div className="flex items-center justify-between gap-3">
              <p className="eyebrow" style={{ color: product.accent }}>
                {product.seriesName}
              </p>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="size-3.5 text-[var(--primary)]" />
                工作室直营 · 手工制作
              </div>
            </div>

            <h1 className="mt-2 font-serif text-3xl font-medium tracking-tight text-balance sm:text-4xl">
              {product.title}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground text-pretty">
              {product.subtitle}
            </p>

            {/* 评分 */}
            <div className="mt-3 flex items-center gap-3">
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

            {/* 价格 + 制作周期 —— 首屏核心信息卡 */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/60 bg-secondary/40 px-4 py-3.5">
              <div className="flex items-baseline gap-2">
                <span className="font-serif text-3xl text-[var(--accent)]">
                  {formatCents(product.basePriceCents)}
                </span>
                <span className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  起
                </span>
                <span className="ml-1 text-[11px] text-muted-foreground">
                  按材质 / 尺寸 / 风格实时计价
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-full border border-border/60 bg-background/80 px-3 py-1.5 text-xs">
                <Clock className="size-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">制作周期</span>
                <span className="font-medium">{product.leadTimeDays} 天</span>
              </div>
            </div>

            {/* CTA */}
            <div ref={ctaRef} className="mt-4">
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
              <p className="mt-2.5 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                <Sparkles className="size-3.5 text-[var(--accent)]" />
                先选风格 → 上传照片 → 生成定制预览
              </p>
            </div>

            {/* Perks */}
            <ul className="mt-4 grid grid-cols-3 gap-2">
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

            {/* Custom options summary */}
            <div className="mt-6 rounded-2xl border border-border/60 bg-secondary/40 p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wand2 className="size-4 text-[var(--accent)]" />
                  <p className="eyebrow">自定义能力</p>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  下单前都可调整
                </span>
              </div>
              <dl className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-border/50 bg-background/60 p-3">
                  <dt className="text-[11px] text-muted-foreground">风格</dt>
                  <dd className="mt-1 text-sm font-medium">
                    {product.figureTypes && product.figureTypes.length > 1
                      ? `${product.figureTypes.length} 种类型 · ${figureAxes.arts.length} 种风格 × ${figureAxes.themes.length} 款款式`
                      : `${product.aiStyles.length} 种 AI 风格`}
                  </dd>
                  <p className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">
                    {product.figureTypes && product.figureTypes.length > 1
                      ? product.figureTypes.map((t) => t.name).join(" / ")
                      : product.aiStyles
                          .slice(0, 3)
                          .map((s) => s.name)
                          .join(" / ")}
                    {!product.figureTypes && product.aiStyles.length > 3
                      ? " 等"
                      : ""}
                  </p>
                </div>
                <div className="rounded-xl border border-border/50 bg-background/60 p-3">
                  <dt className="text-[11px] text-muted-foreground">材质</dt>
                  <dd className="mt-1 text-sm font-medium">
                    {product.materials.length} 种材质
                  </dd>
                  <p className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">
                    {product.materials.map((m) => m.name).join(" / ")}
                  </p>
                </div>
                <div className="rounded-xl border border-border/50 bg-background/60 p-3">
                  <dt className="text-[11px] text-muted-foreground">尺寸</dt>
                  <dd className="mt-1 text-sm font-medium">
                    {product.sizes.length} 种尺寸
                  </dd>
                  <p className="mt-1 line-clamp-1 text-[11px] text-muted-foreground">
                    {product.sizes
                      .map((s) => formatSizeCompact(s.cm))
                      .join(" / ")}
                  </p>
                </div>
                <div className="rounded-xl border border-border/50 bg-background/60 p-3">
                  <dt className="text-[11px] text-muted-foreground">刻字</dt>
                  <dd className="mt-1 text-sm font-medium">
                    {product.canEngrave ? "支持背面刻字" : "3D 造型件不做刻字"}
                  </dd>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {product.canEngrave ? "+¥3,可选" : "以材质细节呈现"}
                  </p>
                </div>
              </dl>
            </div>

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
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-2.5 py-1 text-xs font-medium transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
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

            <Separator className="my-5" />

            {/* Tabs —— 分段胶囊 */}
            <Tabs defaultValue="description" className="mt-2">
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
                className="mt-4 space-y-3 rounded-xl border border-border/60 bg-secondary/20 p-4 text-sm leading-relaxed text-muted-foreground"
              >
                <p className="text-pretty">{product.description}</p>
                {product.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {product.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-border/60 bg-background/70 px-2.5 py-0.5 text-[11px]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </TabsContent>
              <TabsContent
                value="details"
                className="mt-4 rounded-xl border border-border/60 bg-secondary/20 p-4 text-sm leading-relaxed text-muted-foreground"
              >
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <div>
                    <dt className="text-[11px] text-muted-foreground/80">
                      类型
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {product.typeLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground/80">
                      系列
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {product.seriesName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground/80">
                      起售价
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {formatCents(product.basePriceCents)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground/80">
                      制作周期
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {product.leadTimeDays} 天
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[11px] text-muted-foreground/80">
                      可选材质
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {product.materials.map((m) => m.name).join(" / ")}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-[11px] text-muted-foreground/80">
                      可选尺寸
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {product.sizes
                        .map((s) => formatSizeCompact(s.cm))
                        .join(" / ")}
                    </dd>
                  </div>
                </dl>
              </TabsContent>
              <TabsContent
                value="shipping"
                className="mt-4 rounded-xl border border-border/60 bg-secondary/20 p-4 text-sm leading-relaxed text-muted-foreground"
              >
                <ul className="space-y-2">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--primary)]" />
                    <span>
                      工作室手工精修,{product.leadTimeDays} 天内发货,全国包邮。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--primary)]" />
                    <span>定制商品不支持无理由退货,但工艺问题免费重做。</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--primary)]" />
                    <span>
                      收到后请保留开箱视频,签收 3 天内可联系客服处理售后。
                    </span>
                  </li>
                </ul>
              </TabsContent>
            </Tabs>
          </div>
        </div>

        {/* 四步定制流程 —— 对标优秀定制商品页,降低下单门槛 */}
        <section className="mt-16 border-t border-border/60 pt-12 lg:mt-24">
          <div className="mb-8 text-center">
            <p className="eyebrow mb-2.5 text-[var(--accent)]">定制流程</p>
            <h2 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">
              四步完成专属定制
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground text-pretty">
              不用先准备照片 —— 先挑风格,再上传照片生成预览,满意后再选规格下单。
            </p>
          </div>
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {customSteps.map((step, index) => (
              <li
                key={step.title}
                className="rounded-2xl border border-border/60 bg-secondary/20 p-5 transition-colors hover:border-[var(--primary)]/30"
              >
                <div className="mb-4 flex items-center justify-between">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-background text-[var(--primary)] shadow-sm">
                    <step.icon className="size-5" />
                  </span>
                  <span className="font-serif text-2xl text-border">
                    0{index + 1}
                  </span>
                </div>
                <p className="text-sm font-medium">{step.title}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground text-pretty">
                  {step.desc}
                </p>
              </li>
            ))}
          </ol>
        </section>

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
                    className="mb-6 break-inside-avoid overflow-hidden rounded-xl border border-border/60 bg-background shadow-sm transition-shadow duration-300 hover:shadow-md"
                  >
                    <div className="overflow-hidden bg-secondary/20">
                      <StorefrontIntrinsicImage
                        src={block.image}
                        alt={
                          block.title ?? `${product.title} 详情图 ${index + 1}`
                        }
                        width={1200}
                        height={1200}
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 400px"
                        className="block h-auto w-full object-cover transition-transform duration-500 hover:scale-[1.02]"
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

        {/* 下单前 FAQ —— 把定制类商品常见顾虑前置回答 */}
        <section className="mt-16 border-t border-border/60 pt-12 lg:mt-24">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14">
            <div>
              <p className="eyebrow mb-2.5 text-[var(--accent)]">购买与服务</p>
              <h2 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">
                下单前你可能想知道
              </h2>
              <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground text-pretty">
                每一件作品都由工作室单独制作。从选风格到发货,每一步都可以先看到效果再决定。
              </p>
              <ul className="mt-5 space-y-2 text-sm text-muted-foreground">
                {perks.map((perk) => (
                  <li key={perk.label} className="flex items-center gap-2">
                    <perk.icon className="size-4 shrink-0 text-[var(--primary)]" />
                    {perk.label}
                  </li>
                ))}
              </ul>
            </div>
            <div className="divide-y divide-border/60 rounded-2xl border border-border/60 bg-secondary/20">
              {faqs.map((faq, index) => {
                const isOpen = openFaq === index;
                return (
                  <div key={faq.q} className="p-4 sm:p-5">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : index)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-3 text-left text-sm font-medium"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown
                        className={`size-4 shrink-0 text-muted-foreground transition-transform duration-200 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {isOpen ? (
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">
                        {faq.a}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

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
        <div className="mt-12 border-t pt-8 lg:mt-16">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-foreground/70 transition-colors hover:text-foreground"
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
            <motion.div
              key={activeImage}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="relative h-[85vh] w-[92vw] max-w-[92vw] sm:w-[85vw]"
              onClick={(event) => event.stopPropagation()}
            >
              <StorefrontFillImage
                src={gallery[activeImage] ?? product.thumbnail}
                alt={`${product.title} — 第 ${activeImage + 1} 张`}
                sizes="90vw"
                className="object-contain drop-shadow-2xl"
                preload
              />
            </motion.div>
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
        <StorefrontFillImage
          src={product.thumbnail}
          alt={product.title}
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 300px"
          className="object-cover transition-transform duration-700 group-hover:scale-[1.06]"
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
