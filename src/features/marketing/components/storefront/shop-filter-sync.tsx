"use client";

/**
 * 把 `/products?series=…&occasion=…` 的 URL 参数同步进 `useShopFilter`
 * (2026-12-22)
 *
 * 目的:让「场合 / 系列」有**可分享、可回退**的进入地址 —— 点色带或系列卡
 * 就会带参数落到作品集页并自动筛好。
 *
 * 没带参数时**不动** store —— 从首页筛完品类再点进 `/products` 时,
 * 原来的「跨页继承筛选」行为保持不变。
 */

import { useEffect } from "react";

import { useShopFilter } from "@/features/storefront/hooks/use-shop-filter";

export function ShopFilterSync({
  series,
  occasion,
}: {
  series: string | null;
  occasion: string | null;
}) {
  useEffect(() => {
    if (!series && !occasion) return;
    useShopFilter.getState().applyFilter({ series, occasion });
  }, [series, occasion]);

  return null;
}
