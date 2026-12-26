"use client";

import { motion } from "framer-motion";
import { ArrowRight, Upload } from "lucide-react";
import * as React from "react";
import { StorefrontFillImage } from "@/features/storefront/components/storefront-image";
import { useStorefrontModal } from "@/features/storefront/hooks/use-storefront-modal";
import {
  pickByHandle,
  resolveSeriesFromPrices,
} from "@/features/storefront/lib/series-pricing";
import type { StorefrontProduct } from "@/features/storefront/types";
import { Link } from "@/i18n/routing";
import { formatCents } from "@/lib/money";

import { WJP_SERIES } from "./wjp-store-data";

/**
 * WJP 商店首页 Hero —— 移植自 atelier `store-hero.tsx`。
 *
 * ## 2026-11-01:主图从「一张生活照」换成「四件商品」
 *
 * 原来右侧是一张 Unsplash 生活照(一个大笑的女人),角标写着「Q版手办 ·
 * 起 ¥199」—— 照片里根本没有手办,只有人。这不是配图不当,这是**读起来
 * 完全不像商城**的根源:首屏看不到一件商品、一个价格,读者不知道这家店卖什么。
 *
 * 现在右侧是 2×2 的商品拼贴,四块分别覆盖三个品类(钥匙扣 ¥19 / 冰箱贴
 * ¥39 / 手办 ¥199),每块角上直接写价格和「起」。首屏一眼就知道:卖什么、
 * 多少钱、大概什么形状。
 *
 * 价格锚点也补进了左侧文案 —— 商城的第一屏必须给数字。
 *
 * ## 2026-11-01:补 en locale
 *
 * hero 之前整段写死中文。首页改成商城之后,上面多了一条英文公告条、
 * 下面多了一排英文品类格,中间夹一段中文 hero —— en 页看着像没做完。
 * 现在 hero 接 `locale` prop,文案 / 价格锚点 / CTA / 拼贴上的商品名
 * 全按 locale 走(拼贴用 `titleEn`,不是 `title`)。
 *
 * ## 其它适配差异
 *
 *  - 移除 atelier 的 `useFormatPrice` (Zustand 货币切换)→ 用本仓库的 formatCents
 *  - "How it works" 锚点保留 (#how)
 *  - 主 CTA 从 `<Link href="/image-gen">` 改成按钮 → 开品类选择层(2026-10-22):
 *    `/image-gen` 是登录后的 SaaS 工作台,`proxy.ts` 会把未登录访客弹到
 *    `/sign-in?callbackUrl=/image-gen`。Hero 是访客的第一入口,不该一上来就要登录
 *    —— 匿名本来就能跑 `/api/store/*` 的定制链路。（2026-11-19 那条公开的生图
 *    路由**搬回来了** —— 工作室改口「原来的/image-gen还是要」;但它**仍然不
 *    占导航位**,Hero 的 CTA 照旧只开品类选择层)
 *
 * ## 2026-11-02:生图要登录
 *
 * 上面那段「匿名本来就能跑 `/api/store/*` 的定制链路」已经作废 ——
 * `/api/store/ai/transform` 现在缺会话一律 401(那是一次真花钱的上游 AI 调用)。
 * Hero CTA **仍然只开品类选择层**(逛品类不花钱),但选完品类进工作台时
 * 会先过登录门槛(`use-require-sign-in.ts`)。
 */

/**
 * 首屏拼贴的四件 —— 刻意跨三个品类,让读者看到「什么都能做」。
 *
 * 选图上有个硬约束:这四张缩略图**不能**和下面品类导航条的三张系列封面
 * (`WJP_SERIES[].cover`)撞图。撞了就等于第一屏里同一张照片出现两次,
 * 一眼看过去像「只有一张图」。mock-catalog 里 12 件商品用的图只够这么分,
 * 再多就没有不重复的库存图了。
 */
const HERO_HANDLES = [
  "keychain-travel",
  "figure-full",
  "magnet-frame-6",
  "magnet-leather-badge",
] as const;

/**
 * 首屏那三行价格锚点 —— **品类 id 对上 `WJP_SERIES` 的 id**
 *
 * 以前这三行是写死的字符串(「钥匙扣 ¥19 起」)。后台改了基础价,首屏还是
 * ¥19 —— 又是「改了不生效」。现在从**商品**算:每个品类取最便宜那件的
 * 基础价(= 文案上说的「起」)。
 */
const PRICE_ANCHOR_SERIES = [
  { seriesId: "s_keychain", zh: "钥匙扣", en: "Keychains" },
  { seriesId: "s_magnet", zh: "冰箱贴", en: "Magnets" },
  { seriesId: "s_figure", zh: "手办", en: "Figures" },
] as const;

export function StoreHero({
  locale,
  products,
}: {
  locale: "zh" | "en";
  products: StorefrontProduct[];
}) {
  const isZh = locale === "zh";
  // 「上传照片开始」→ CustomizeEntry(选品类)→ CustomWorkshop
  const openCustomizePicker = useStorefrontModal((s) => s.openCustomizePicker);

  const featured = React.useMemo(
    () => pickByHandle(products, HERO_HANDLES),
    [products]
  );

  // 起售价 —— DB 的价优先,查不到退回 `WJP_SERIES` 里的静态兜底值
  const seriesFrom = React.useMemo(
    () => resolveSeriesFromPrices(products, WJP_SERIES),
    [products]
  );

  return (
    <section className="relative overflow-hidden bg-background">
      {/* 柔和的氛围光斑 —— 让暖纸底有层次,但不抢内容 */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-[12%] -top-40 size-[34rem] rounded-full bg-[var(--accent)]/10 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-56 -left-[10%] size-[28rem] rounded-full bg-[var(--primary)]/10 blur-3xl"
      />
      {/* 顶部一道玫瑰细线 —— The Foggy Dog 的收边手法 */}
      <div
        className="h-px w-full bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent"
        aria-hidden
      />
      <div className="atelier-container relative">
        <div className="grid items-center gap-0 py-12 sm:py-14 lg:grid-cols-2 lg:gap-12 lg:py-20">
          {/* Left: copy —— eyebrow + 大衬线标题 */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="px-1 lg:px-2"
          >
            <p className="eyebrow mb-5 flex items-center gap-2.5 text-[var(--accent)]">
              <span className="h-px w-6 bg-[var(--accent)]/60" aria-hidden />
              {isZh ? "全彩 3D 定制礼品" : "Full-colour 3D custom gifts"}
            </p>
            {/* 三行硬断,不是两行:lg 栏宽约 584px,text-7xl(72px)下
                「变成一件真实的礼物.」是 10 个全角字 ≈ 720px,放不下,
                浏览器只能在「真实的礼 / 物.」处折行 —— 一个孤零零的
                「物.」挂第三行。改成 4 + 6 字的两行断,不再依赖自然折行。 */}
            <h1 className="text-5xl font-medium leading-[0.98] tracking-[-0.03em] text-balance sm:text-6xl lg:text-7xl">
              {isZh ? (
                <>
                  一张照片,
                  <br />
                  变成一件
                  <br />
                  真实的礼物.
                </>
              ) : (
                <>
                  One photo,
                  <br />
                  one real
                  <br />
                  keepsake.
                </>
              )}
            </h1>
            <p className="mt-6 text-base text-muted-foreground max-w-md leading-relaxed text-pretty">
              {isZh
                ? "上传一张照片,挑选 AI 风格,我们把它做成钥匙扣、手办或冰箱贴 —— 每件全彩树脂打印,手工精修。"
                : "Upload a photo, pick an AI style, and we print it in full-colour resin — keychains, figures, fridge magnets. Hand-finished."}
            </p>

            {/* 价格锚点 —— 商城首屏必须给数字
                价从商品算(DB 的基础价),不是写死的字符串。 */}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {PRICE_ANCHOR_SERIES.map((anchor) => {
                const price = formatCents(
                  seriesFrom.get(anchor.seriesId) ?? 0,
                  {
                    locale: isZh ? "zh-CN" : "en",
                  }
                );
                return (
                  <span
                    key={anchor.seriesId}
                    className="inline-flex items-center rounded-full border border-border/70 bg-background/60 px-3 py-1 text-[11px] font-medium tracking-wide text-foreground/75 backdrop-blur"
                  >
                    {isZh
                      ? `${anchor.zh} ${price} 起`
                      : `${anchor.en} from ${price}`}
                  </span>
                );
              })}
            </div>

            <div className="mt-9 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={openCustomizePicker}
                className="group inline-flex items-center gap-2 rounded-full bg-[var(--primary)] px-7 py-3.5 text-sm font-medium text-[var(--primary-foreground)] shadow-lg shadow-[var(--primary)]/15 transition-all duration-300 hover:-translate-y-0.5 hover:opacity-95 hover:shadow-xl"
              >
                <Upload className="size-4" />
                {isZh ? "上传照片开始" : "Upload a photo"}
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </button>
              {/* 同页锚点用原生 <a> —— Link 会带上 locale 前缀,变成一次路由跳转 */}
              <a
                href="#works"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/40 px-7 py-3.5 text-sm font-medium text-[var(--accent)] transition-all duration-300 hover:-translate-y-0.5 hover:bg-[var(--accent)]/8"
              >
                {isZh ? "看全部商品" : `See all ${products.length}`}
                <ArrowRight className="size-4" />
              </a>
            </div>
          </motion.div>

          {/* Right: 商品拼贴 —— 首屏就摆货,不是一张生活照 */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.7, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className="relative mt-10 aspect-square w-full lg:mt-0"
          >
            <div
              aria-hidden
              className="absolute -inset-3 -z-10 hidden rounded-[2rem] border border-[var(--accent)]/20 lg:block"
            />
            <div
              className="relative h-full overflow-hidden rounded-[1.75rem] border border-white/50 p-3 shadow-[0_34px_80px_-52px_rgba(0,0,0,0.45)] sm:p-4"
              // 主图落在浅薄荷色块上,呼应下面的「纪念日」色带。
              // 色值跟 occasion-data.ts 的 anniversary wash 保持一致 —— 改那边要同步改这里。
              style={{ backgroundColor: "oklch(0.930 0.048 160)" }}
            >
              <div className="grid h-full grid-cols-2 grid-rows-2 gap-3 sm:gap-4">
                {featured.map((product, index) => (
                  <Link
                    key={product.handle}
                    href={`/product/${product.handle}`}
                    className="group relative block overflow-hidden rounded-xl bg-muted shadow-sm ring-1 ring-black/5 transition-all duration-500 hover:-translate-y-1 hover:shadow-lg"
                  >
                    <StorefrontFillImage
                      src={product.thumbnail}
                      alt={isZh ? product.title : product.titleEn}
                      sizes="(max-width: 1024px) 50vw, 260px"
                      className="object-cover transition-transform duration-700 group-hover:scale-[1.06]"
                      preload={index === 0}
                      loading={index === 0 ? "eager" : "lazy"}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent" />
                    <div className="absolute inset-x-0 bottom-0 translate-y-0.5 p-2.5 transition-transform duration-500 group-hover:translate-y-0 sm:p-3">
                      <p className="truncate text-xs font-medium text-white">
                        {isZh ? product.title : product.titleEn}
                      </p>
                      <p className="mt-0.5 inline-flex items-center rounded-full bg-black/30 px-2 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur-sm">
                        {formatCents(product.basePriceCents, {
                          locale: isZh ? "zh-CN" : "en",
                        })}{" "}
                        {isZh ? "起" : "from"}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
