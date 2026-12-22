import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";

import { BreadcrumbJsonLd } from "@/components/seo/json-ld";
import { siteConfig } from "@/config";
import { OCCASIONS } from "@/features/marketing/components/storefront/occasion-data";
import { Link } from "@/i18n/routing";

/**
 * 场景商品页 —— `/occasions`(2026-12-22)
 *
 * 顶部导航「场景商品」落在这里:把四个场合(生日礼物 / 毕业季 / 纪念日 /
 * 节日限定)摆成可点的场景卡,点任意一张 ⇒ `/products?occasion=<id>#all`
 * (作品集页自动按该场合筛选)。
 *
 * 数据来自 `occasion-data.ts` 的 `OCCASIONS`(纯常量,不读库)。
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isZh = locale === "zh";

  const title = isZh ? "场景商品 · Mooncoda" : "Shop by Occasion · Mooncoda";
  const description = isZh
    ? "按送礼场景逛 Mooncoda 定制作品:生日礼物、毕业季、纪念日、节日限定,每件都能上传照片定制。"
    : "Browse Mooncoda custom pieces by occasion — birthdays, graduations, anniversaries and seasonal gifts, each customizable with your own photo.";

  return {
    title,
    description,
    alternates: {
      canonical: `${siteConfig.url}/${locale}/occasions`,
      languages: {
        en: `${siteConfig.url}/en/occasions`,
        zh: `${siteConfig.url}/zh/occasions`,
      },
    },
    openGraph: {
      title,
      description,
      type: "website",
      url: `${siteConfig.url}/${locale}/occasions`,
      siteName: siteConfig.name,
    },
  };
}

export default async function OccasionsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const isZh = locale === "zh";

  return (
    <>
      <BreadcrumbJsonLd
        items={[
          { name: isZh ? "首页" : "Home", url: `/${locale}` },
          {
            name: isZh ? "场景商品" : "Scenes",
            url: `/${locale}/occasions`,
          },
        ]}
      />

      <section className="bg-background py-10 lg:py-16">
        <div className="atelier-container">
          <div className="max-w-2xl">
            <p className="eyebrow mb-3 text-[var(--accent)]">
              {isZh ? "按场景选购" : "Shop by occasion"}
            </p>
            <h1 className="font-serif text-3xl tracking-tight text-balance sm:text-4xl lg:text-5xl">
              {isZh ? "场景商品" : "Shop by Occasion"}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground text-pretty sm:text-base">
              {isZh
                ? "从送礼的场合出发 —— 挑一个场景,直接看适合它的定制作品。"
                : "Start from the occasion — pick a moment and see the pieces made for it."}
            </p>
          </div>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:gap-6">
            {OCCASIONS.map((occasion) => (
              <Link
                key={occasion.id}
                href={`/products?occasion=${encodeURIComponent(occasion.id)}#all`}
                className="group overflow-hidden rounded-2xl border border-border/70 shadow-sm transition-all hover:-translate-y-0.5 hover:border-[var(--accent)]/50 hover:shadow-md"
                style={{ backgroundColor: occasion.wash }}
              >
                <div className="aspect-[16/10] overflow-hidden bg-muted/40">
                  <img
                    src={occasion.poster}
                    alt={isZh ? occasion.label : occasion.labelEn}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    loading="lazy"
                  />
                </div>
                <div className="p-5 sm:p-6">
                  <p className="eyebrow mb-2 text-foreground/50">
                    {isZh ? occasion.eyebrow : `Gifts for ${occasion.labelEn}`}
                  </p>
                  <h2 className="flex items-center justify-between gap-3 font-serif text-2xl tracking-tight">
                    <span>{isZh ? occasion.label : occasion.labelEn}</span>
                    <ArrowRight className="size-5 shrink-0 text-[var(--accent)] transition-transform group-hover:translate-x-1" />
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-foreground/65 text-pretty">
                    {isZh ? occasion.tagline : occasion.taglineEn}
                  </p>
                  <p className="mt-3 text-xs font-medium text-[var(--accent)]">
                    {isZh
                      ? `看${occasion.label}的 ${occasion.handles.length} 款`
                      : `See the ${occasion.handles.length} ${occasion.labelEn.toLowerCase()} pieces`}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
