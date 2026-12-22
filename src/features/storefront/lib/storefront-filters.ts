/**
 * 作品集页(`/products`)的 URL 筛选参数解析(2026-12-22)
 *
 * 支持两种查询参数:
 * - `?series=s_figure` —— 品类(钥匙扣 / 手办 / 冰箱贴),值必须是 `WJP_SERIES[].id`
 * - `?occasion=birthday` —— 场合(生日礼物 / 毕业季 / 纪念日 / 节日限定),值必须是 `OCCASIONS[].id`
 *
 * 认不出来的一律当没传(不让脏 URL 把列表筛成空)。
 * 纯函数,零 DB / 零 Node 依赖 —— 客户端和服务端都能用。
 */

import { OCCASIONS } from "@/features/marketing/components/storefront/occasion-data";
import { WJP_SERIES } from "@/features/marketing/components/storefront/wjp-store-data";

export interface StorefrontFilterSearchParams {
  series?: string | string[] | undefined;
  occasion?: string | string[] | undefined;
}

export interface StorefrontFilters {
  /** 合法的 `series` id;非法 / 没传 = null */
  series: string | null;
  /** 合法的 `occasion` id;非法 / 没传 = null */
  occasion: string | null;
}

function firstValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  if (typeof value === "string") return value;
  return null;
}

export function parseStorefrontFilters(
  params: StorefrontFilterSearchParams
): StorefrontFilters {
  const rawSeries = firstValue(params.series);
  const rawOccasion = firstValue(params.occasion);

  const series =
    rawSeries && WJP_SERIES.some((s) => s.id === rawSeries) ? rawSeries : null;
  const occasion =
    rawOccasion && OCCASIONS.some((o) => o.id === rawOccasion)
      ? rawOccasion
      : null;

  return { series, occasion };
}
