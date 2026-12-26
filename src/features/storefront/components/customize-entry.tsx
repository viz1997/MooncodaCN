/**
 * CustomizeEntry —— 品类选择层(2026-10-22 新增)
 *
 * ## 它解决什么
 *
 * 导航和 Hero 的「定制」是**无商品入口**,但 `CustomWorkshop` 是商品作用域的
 * (`if (!product) return null`)。这两者之前链 `/image-gen` —— 那是登录后的
 * SaaS 工作台,`proxy.ts` 会把未登录访客弹到 `/sign-in?callbackUrl=/image-gen`,
 * 于是公开店铺的访客点「定制」直接撞登录墙,而 `/api/store/*` 定制链路
 * 被白白绕开。（2026-11-13 起那条公开的生图路由也删了 —— 工作室不要公开的生图页面；生图能力还在控制台的 `/dashboard/generate`）
 *
 * 现在:点「定制」→ 选一个品类 → 该品类的代表商品交给 `CustomWorkshop`。
 *
 * 2026-11-02:生图要登录。品类选择层本身照常开着(逛品类不花钱),
 * 但选完品类要进 `CustomWorkshop` 传照片生成时,未登录会被送去
 * `/sign-in`(见 `use-require-sign-in.ts`)。
 *
 * ## 为什么按「品类」而不是「场合」在这里选
 *
 * 定制工作台第三步(Configure)要选材质 / 尺寸,而材质和尺寸都是**按品类**给的
 * (`product.sizes` / `product.materials`)。场合(生日 / 毕业)不带任何规格信息,
 * 在这里选场合反而多一步且没有意义。品类是规格的最小充分维度。
 *
 * ## 代表商品怎么来的
 *
 * 每个品类取商品列表里该 `seriesId` 的第一件。选完品类后
 * CustomWorkshop 的 Configure 阶段仍然能改尺寸 / 材质 / 刻字,代表商品只提供
 * 品类骨架(aiStyles / sizes / materials / 价格档),不会锁死用户的选择。
 *
 * 挂载在 `(marketing-atelier)/layout.tsx`,与 CartDrawer / ProductQuickView /
 * CustomWorkshop 并列。portal 指向 `.atelier-root`,否则拿不到 atelier 的
 * 颜色 token(见 use-atelier-container.ts)。
 *
 * ## 商品从服务端来(2026-11-08)
 *
 * 以前这里直接 `import { MOCK_PRODUCTS }` —— 价是**代码常量**,后台
 * `/admin/products` 改了基础价,品类选择层上那个「起 ¥19」不会变。
 *
 * 现在走 `useProducts()` —— 它打的是 `/api/store/products`,那个接口读
 * **DB 的价**(见 `price-source.ts`)。客户端**一个价都不算**,价是服务端给的。
 *
 * **为什么这里用 hook 而不是 props** —— 这个组件挂在
 * `(marketing-atelier)/layout.tsx` 上,而那个 layout 管着 `/cart` /
 * `/checkout` / `/product/[handle]`(12 个 SSG 页)。要传 props 就得让 layout
 * 取价,layout 一变动态,**整组页面都跟着变成动态渲染** —— 那些页面本来
 * 不显示目录价,不值当。`wjp-store-header.tsx` 早就是这个写法了。
 */

"use client";

import { ArrowRight, X } from "lucide-react";
import { useLocale } from "next-intl";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { WJP_SERIES } from "@/features/marketing/components/storefront/wjp-store-data";
import { resolveSeriesFromPrices } from "@/features/storefront/lib/series-pricing";
import { formatCents } from "@/lib/money";

import { useAtelierContainer } from "../hooks/use-atelier-container";
import { useProducts } from "../hooks/use-products";
import { useRequireSignIn } from "../hooks/use-require-sign-in";
import { useStorefrontModal } from "../hooks/use-storefront-modal";
import { StorefrontFillImage } from "./storefront-image";

export function CustomizeEntry() {
  const locale = useLocale();
  const isZh = locale === "zh";

  const open = useStorefrontModal((s) => s.customizePickerOpen);
  const closePicker = useStorefrontModal((s) => s.closeCustomizePicker);
  const setCustomize = useStorefrontModal((s) => s.setCustomize);
  // 2026-11-02:生图要登录 —— 未登录选完品类,先去登录页再回来
  const requireSignIn = useRequireSignIn();
  const container = useAtelierContainer();

  // 商品(价来自 DB)—— 跟 store header 走同一个接口
  const { data } = useProducts({ limit: 50 });
  const products = React.useMemo(() => data?.products ?? [], [data]);

  // 每个品类的代表商品。filter 保持 WJP_SERIES 的顺序,找不到的品类不渲染 ——
  // 宁可少一个卡片,也不要拿一个空壳商品进工作台(那一步会直接报错退出)。
  const entries = React.useMemo(
    () =>
      WJP_SERIES.map((series) => ({
        series,
        product: products.find((p) => p.seriesId === series.id) ?? null,
      })).filter((e) => e.product !== null),
    [products]
  );

  // 品类「起售价」—— 从商品算(DB 的价),查不到退回静态兜底值
  const seriesFrom = React.useMemo(
    () => resolveSeriesFromPrices(products, WJP_SERIES),
    [products]
  );

  const pick = (product: (typeof entries)[number]["product"]) => {
    if (!product) return;
    requireSignIn(() => {
      // setCustomize 内部会把 customizePickerOpen 关掉并打开 Workshop,
      // 两层 Dialog 不会叠着
      setCustomize(product);
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closePicker()}>
      <DialogContent
        portalContainer={container}
        showCloseButton={false}
        // 标题 + 引导文案都在弹窗正文里,没有独立的 Description 节点。
        aria-describedby={undefined}
        className="w-full sm:max-w-3xl p-0 overflow-hidden"
      >
        <DialogTitle className="sr-only">
          {isZh ? "选择要定制的品类" : "Choose a category to customize"}
        </DialogTitle>

        <Button
          variant="ghost"
          size="icon"
          onClick={closePicker}
          aria-label={isZh ? "关闭" : "Close"}
          className="absolute top-3 right-3 z-10 size-9 rounded-full bg-background/90 backdrop-blur hover:bg-secondary shrink-0"
          type="button"
        >
          <X className="size-5" />
        </Button>

        <div className="px-6 sm:px-8 pt-7 pb-5">
          <p className="eyebrow text-[var(--accent)] mb-3">
            {isZh ? "定制" : "Customize"}
          </p>
          <h2 className="text-2xl sm:text-3xl font-medium tracking-tight leading-[1.1] text-balance">
            {isZh ? "想做一件自己的?" : "Make one that's yours?"}
          </h2>
          <p className="mt-2.5 text-sm text-muted-foreground leading-relaxed text-pretty">
            {isZh
              ? "先选一个品类,接着上传照片、选尺寸和风格、定规格。登录后即可开始定制。"
              : "Pick a form, then upload a photo, choose a size and style, set the specs. Sign in to start."}
          </p>
        </div>

        <div className="grid sm:grid-cols-3 gap-px bg-border/60 border-t">
          {entries.map(({ series, product }, i) => (
            <button
              key={series.id}
              type="button"
              onClick={() => pick(product)}
              className="group flex flex-col text-left bg-background hover:bg-secondary/40 transition-colors motion-safe:animate-in motion-safe:fade-in"
              style={{
                animationDelay: `${i * 60}ms`,
                animationDuration: "400ms",
              }}
            >
              <div className="relative aspect-[4/3] overflow-hidden bg-muted">
                <StorefrontFillImage
                  src={series.cover}
                  alt=""
                  sizes="(max-width: 640px) 100vw, 33vw"
                  className="object-cover transition-transform duration-700 group-hover:scale-105"
                  loading="lazy"
                />
              </div>
              <div className="p-4 sm:p-5 flex flex-col gap-1 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className="size-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: series.accent }}
                  />
                  <span className="text-[11px] text-muted-foreground truncate">
                    {series.tagline}
                  </span>
                </div>
                <p className="text-base font-medium">{series.name}</p>
                <div className="mt-auto pt-3 flex items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    {isZh ? "起 " : "from "}
                    {formatCents(
                      seriesFrom.get(series.id) ?? series.fromPriceCents,
                      { locale: isZh ? "zh-CN" : "en" }
                    )}
                  </p>
                  <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent)]" />
                </div>
              </div>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
