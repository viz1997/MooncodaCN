import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BreadcrumbJsonLd } from "@/components/seo/json-ld";
import { siteConfig } from "@/config";
import { ProductDetail } from "@/features/storefront/components/product-detail";
import { getStorefrontProduct } from "@/features/storefront/lib/storefront-catalog";

/**
 * 商品详情页 —— **资料从 DB 来**(2026-12-08)
 *
 * 后台 `/admin/storefront-designs` 改的是**设计级**资料(标题 / 副标题 /
 * 描述 / 图 / 封面 / 徽章 / 工期)。详情页的 `<title>` / OpenGraph /
 * 面包屑 JSON-LD 都按后台配置渲染,不再读代码常量 —— 否则后台改了标题,
 * 页面正文(客户端 fetch)换了、浏览器标签页和 SEO 还是旧标题。
 *
 * 跟首页 / 作品集一样 `force-dynamic`:`getStorefrontProduct()` 内部有
 * `await connection()`,后台改完刷新就变(不用重新部署)。
 *
 * 下架 / 不存在 ⇒ `null` ⇒ 404(跟 `/api/store/products/[handle]` 同一口径)。
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ handle: string }>;
}): Promise<Metadata> {
  const { handle } = await params;
  const product = await getStorefrontProduct(handle);
  if (!product) return { title: "Not Found" };

  const url = `${siteConfig.url}/product/${handle}`;
  return {
    title: product.title,
    description: product.subtitle,
    alternates: { canonical: url },
    openGraph: {
      title: product.title,
      description: product.subtitle,
      type: "website",
      url,
      siteName: siteConfig.name,
      images: product.thumbnail ? [product.thumbnail] : undefined,
    },
  };
}

export default async function AtelierProductDetailPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const product = await getStorefrontProduct(handle);
  if (!product) notFound();

  return (
    <>
      <BreadcrumbJsonLd
        items={[
          { name: "首页", url: "/" },
          { name: product.seriesName, url: `/#${product.seriesId}` },
          { name: product.title, url: `/product/${handle}` },
        ]}
      />
      <ProductDetail handle={handle} />
    </>
  );
}
