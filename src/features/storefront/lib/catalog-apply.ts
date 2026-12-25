/**
 * 把后台配置**盖到**商城目录上 —— 纯函数(零 DB 依赖)
 *
 * ## 这份文件干什么
 *
 * 后台 `/admin/products` 管的是 DB 的 `product` 表(**6 个型号**),
 * 商城目录是代码里的 **12 件设计**。工作室 2026-11-14 的要求:
 * 「电商产品获取后台配置管理好的产品」⇒ 目录要**跟着后台走**:
 *
 * - 某个型号**下架** ⇒ 那几件设计从商城消失
 * - 改了**型号名** ⇒ 商品页上的型号标签跟着改
 * - 改了**排序** ⇒ 商城网格里的先后跟着改
 *
 * 纯函数那一半在这里(能被单测直接喂一份手写的数据),
 * 「读 DB」那一半在 `price-source.ts`。
 *
 * ## ⚠️ 粒度:后台管的是**型号**,商城卖的是**设计**
 *
 * | 粒度 | 数量 | 例子 |
 * |---|---|---|
 * | 型号(后台管的) | 6 | R / A / P / RM / LB / M |
 * | 设计(商城卖的) | 12 | 4 钥匙扣 + 4 手办 + 4 冰箱贴 |
 *
 * ⇒ **一个型号下架 ⇒ 那一组设计全部下架**。
 *
 * ## 系列顺序 = `WJP_SERIES` 代码常量(后台管不了)
 *
 * 「系列」(钥匙扣 / 手办 / 冰箱贴)是**营销资产** —— 首页色带 / 系列 chip /
 * 作品集 showcase 都摆 `WJP_SERIES.map(...)`,系列**之间**的顺序因此是
 * **代码常量**决定的。
 *
 * 后台的 `sortOrder` 只管**系列之内**哪个型号排前面。
 * 两条规则不打架:系列不动,系列内按后台排。
 *
 * ## 排序不会改变今天的样子
 *
 * 种子脚本按 `PRODUCT_TYPES` 的顺序写 `sortOrder`(R=10 / A=20 / P=30 /
 * RM=40 / LB=50 / M=60),而商城代码里的顺序恰好是同一个 ⇒
 * **接上后台之后,网格顺序一个字节都不变**(工作室改 `sortOrder` 才变)。
 */

import { WJP_SERIES } from "@/features/marketing/components/storefront/wjp-store-data";
import type { AiStyle, StorefrontProduct } from "../types";
import type {
  CatalogSource,
  CatalogTypeConfig,
  CatalogTypeRow,
  StorefrontDesignConfig,
  StorefrontDesignRow,
  StorefrontDetailBlock,
  StorefrontDetailBlockInput,
  StorefrontStyleConfig,
  StorefrontStyleRowInput,
} from "./catalog-source-types";
import type { FigureTypeOption } from "./figure-matrix";
import { figureTypeOptions } from "./figure-matrix";

/** 「上架」那个字面值 —— DB 里只有它算上架 */
export const CATALOG_STATUS_ACTIVE = "active";

/**
 * 两份类型列表一样吗(2026-12-22)
 *
 * `applyDesignConfig` 每次都重算 `figureTypes` ⇒ 得比一下才知道
 * 「真的变了」还是「重算出同一个数组」。
 */
function sameFigureTypes(
  a: readonly FigureTypeOption[] | undefined,
  b: readonly FigureTypeOption[] | undefined
): boolean {
  if (a === b) return true;
  // 没配 figureTypes(undefined)跟「推出来是空列表」是一回事
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every((option, index) => option.key === right[index]?.key);
}

/* -------------------------------------------------------------------------- */
/*  造一份目录来源                                                             */
/* -------------------------------------------------------------------------- */

/** 空串 ⇒ `null`(=「没配」,用代码常量兜底) */
function normalizeText(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  return text ? text : null;
}

/** 图片列表归一化 —— 空数组 / 全空串 ⇒ `null`(= 没配) */
function normalizeImages(
  value: readonly string[] | null | undefined
): string[] | null {
  if (!value) return null;
  const images = value
    .map((entry) => (entry ?? "").trim())
    .filter((entry) => entry.length > 0);
  return images.length > 0 ? images : null;
}

/** 逐风格的效果模板归一化 —— 空对象 / 全空串 ⇒ `null`(= 没配) */
function normalizeStyleMasks(
  value: Record<string, unknown> | null | undefined
): Record<string, string> | null {
  if (!value || typeof value !== "object") return null;
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    const styleId = key.trim();
    const maskId = typeof raw === "string" ? raw.trim() : "";
    if (styleId && maskId) out[styleId] = maskId;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * 设计级的**风格列表**归一化（2026-12-09）
 *
 * 兼容两种形状：
 * - 新（自由填写）：`{ id, name, nameEn?, surchargeCents?, maskId? }`
 * - 老（2026-12-08 字典风格）：`{ styleId, name?, maskId? }` ⇒ `id = styleId`
 *
 * 只认有 id 的条目、按 id 去重；空数组 ⇒ `null`(= 没配 ⇒ 全局默认)。
 */
function normalizeStyles(
  value: readonly StorefrontStyleRowInput[] | null | undefined
): StorefrontStyleConfig[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const out: StorefrontStyleConfig[] = [];
  for (const entry of value) {
    const id = (entry?.id ?? entry?.styleId ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: normalizeText(entry?.name),
      nameEn: normalizeText(entry?.nameEn),
      surchargeCents:
        typeof entry?.surchargeCents === "number" &&
        Number.isFinite(entry.surchargeCents) &&
        entry.surchargeCents >= 0
          ? Math.round(entry.surchargeCents)
          : null,
      maskId: normalizeText(entry?.maskId),
      // 类型归属(2026-12-22)—— 手办商品靠它把风格切成 4 组
      figureType: normalizeText(entry?.figureType),
    });
  }
  return out.length > 0 ? out : null;
}

/**
 * 商品详情图文块归一化（2026-12-25）
 *
 * 只认有图片的块（没图的块在详情页上没有意义）；标题 / 描述去首尾空白，
 * 空串 ⇒ null。全空 ⇒ null（= 不显示详情图文区）。
 */
function normalizeDetailBlocks(
  value: readonly StorefrontDetailBlockInput[] | null | undefined
): StorefrontDetailBlock[] | null {
  if (!Array.isArray(value)) return null;
  const out: StorefrontDetailBlock[] = [];
  for (const entry of value) {
    const image = normalizeText(entry?.image);
    if (!image) continue;
    out.push({
      image,
      title: normalizeText(entry?.title),
      description: normalizeText(entry?.description),
    });
  }
  return out.length > 0 ? out : null;
}

/** 两份详情图文块内容一样吗（用于「没变就原样返回」） */
function sameDetailBlocks(
  a: readonly StorefrontDetailBlock[] | undefined,
  b: readonly StorefrontDetailBlock[] | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  return a.every(
    (block, index) =>
      block.image === b[index]?.image &&
      block.title === b[index]?.title &&
      block.description === b[index]?.description
  );
}

/**
 * 把设计级的风格列表盖到全局风格字典上（2026-12-09）
 *
 * - 没配 `styles` ⇒ 原样返回全局字典（今天那 6 个风格，行为不变）
 * - 配了 ⇒ **按配置的顺序 / 子集**输出；名字、加价都可以**自由填**
 * - `id` 在字典里有 ⇒ 用它当底（prompt / 尺寸 / swatch / 默认加价）
 * - `id` 是自定义的（`sty_…`）⇒ 用一套中性默认值
 *
 * ⚠️ 结算按 `surchargeCents` 算钱（`pricing.ts`）—— 这里产出的就是那份数。
 */
export function applyStyleOverrides(
  dictionary: readonly AiStyle[],
  styles: readonly StorefrontStyleConfig[] | null | undefined,
  fallbackMaskId: string | null
): AiStyle[] {
  if (!styles || styles.length === 0) {
    return [...dictionary];
  }
  const byId = new Map(dictionary.map((style) => [style.id, style]));
  const out: AiStyle[] = [];
  for (const config of styles) {
    const base = byId.get(config.id);
    out.push({
      id: config.id,
      name: normalizeText(config.name) ?? base?.name ?? config.id,
      nameEn:
        normalizeText(config.nameEn) ??
        base?.nameEn ??
        normalizeText(config.name) ??
        config.id,
      prompt: base?.prompt ?? "",
      surchargeCents:
        typeof config.surchargeCents === "number" && config.surchargeCents >= 0
          ? config.surchargeCents
          : (base?.surchargeCents ?? 0),
      outputSize: base?.outputSize ?? "1024x1024",
      swatch: base?.swatch ?? "#9CA3AF",
      estimatedLatencySec: base?.estimatedLatencySec ?? 0,
      maskId: normalizeText(config.maskId) ?? fallbackMaskId,
      // 类型归属(2026-12-22)—— 保留 DB 里配的那一维
      figureType: normalizeText(config.figureType) ?? base?.figureType ?? null,
    });
  }
  return out.length > 0 ? out : [...dictionary];
}

/**
 * 从 DB 的行造一份**设计级**配置表(handle → 配置)
 *
 * **纯函数** —— 只吃行。空串 / 空数组一律归一化成 `null`(= 没配)。
 */
export function buildDesignConfigs(
  rows: readonly StorefrontDesignRow[]
): Map<string, StorefrontDesignConfig> {
  const designs = new Map<string, StorefrontDesignConfig>();
  for (const row of rows) {
    if (!row.handle) continue;
    designs.set(row.handle, {
      handle: row.handle,
      title: normalizeText(row.title),
      titleEn: normalizeText(row.titleEn),
      subtitle: normalizeText(row.subtitle),
      subtitleEn: normalizeText(row.subtitleEn),
      description: normalizeText(row.description),
      thumbnail: normalizeText(row.thumbnail),
      coverUrl: normalizeText(row.coverUrl),
      images: normalizeImages(row.images),
      badge: normalizeText(row.badge),
      leadTimeDays:
        typeof row.leadTimeDays === "number" &&
        Number.isFinite(row.leadTimeDays)
          ? row.leadTimeDays
          : null,
      isActive: typeof row.isActive === "boolean" ? row.isActive : null,
      sortOrder:
        typeof row.sortOrder === "number" && Number.isFinite(row.sortOrder)
          ? row.sortOrder
          : null,
      maskId: normalizeText(row.maskId),
      styleMasks: normalizeStyleMasks(row.styleMasks),
      styles: normalizeStyles(row.styles),
      detailBlocks: normalizeDetailBlocks(row.detailBlocks),
    });
  }
  return designs;
}

/**
 * 从 DB 的行造一份目录来源
 *
 * **纯函数** —— 不知道 DB 在哪儿,只吃行。
 *
 * `designs` 是**设计级**覆盖(2026-12-08),可选 —— 不传 = 没有设计级覆盖。
 */
export function buildCatalogSource(
  rows: readonly CatalogTypeRow[],
  degraded = false,
  readError: string | null = null,
  designs?: ReadonlyMap<string, StorefrontDesignConfig>
): CatalogSource {
  const types = new Map<string, CatalogTypeConfig>();
  for (const row of rows) {
    types.set(row.code, {
      code: row.code,
      name: normalizeText(row.name),
      nameEn: normalizeText(row.nameEn),
      status: row.status,
      sortOrder: row.sortOrder,
      accent: normalizeText(row.accent),
    });
  }
  // ⚠️ `exactOptionalPropertyTypes: true` —— 不能给可选的 `designs` 显式赋
  // `undefined`。没有设计级覆盖时**整个键都不带**(而非 `designs: undefined`)。
  return designs
    ? { types, designs, degraded, readError }
    : { types, degraded, readError };
}

/** 空目录(读失败时的兜底)—— 型号配置按代码常量走,设计级覆盖保留 */
export function emptyCatalogSource(
  readError: string | null,
  designs?: ReadonlyMap<string, StorefrontDesignConfig>
): CatalogSource {
  return buildCatalogSource([], true, readError, designs);
}

/* -------------------------------------------------------------------------- */
/*  上架 / 下架                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 这个型号**在不在架上**
 *
 * 三态(跟小程序那条链路 `image-gen/lib/product-capability.ts` 一个口径):
 *
 * | DB 里 | 结果 |
 * |---|---|
 * | **没有这一行** | **上架** —— 回退代码默认(后台没管过它) |
 * | 有这一行,`status === "active"` | 上架 |
 * | 有这一行,`status` 是别的 | **下架** |
 *
 * ⚠️ **只有 `status === "active"` 才上架** —— 认不出来的一律当下架。
 * 那是小程序那条链路的口径(不是我们的),两边必须一样,否则同一件商品
 * 在小程序上买得到、在商城上买不到。
 *
 * ⚠️ **「没有行 ⇒ 上架」是刻意的** —— DB 读失败 / 后台还没播种过这一项时,
 * 商城要照常显示 12 件设计(而不是空店)。真要下架,后台存一行
 * `status = inactive` 就行。
 */
export function isCatalogTypeActive(
  typeCode: string,
  source: CatalogSource
): boolean {
  const config = source.types.get(typeCode);
  if (!config) return true;
  return config.status === CATALOG_STATUS_ACTIVE;
}

/* -------------------------------------------------------------------------- */
/*  盖                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 把后台配的**型号名 / 强调色**盖到一件设计上
 *
 * 盖的是 `typeLabel` / `typeLabelEn`(**型号名**,不是设计标题)跟 `accent`。
 *
 * **没配(空串)就不盖** —— 用回代码常量。
 *
 * ⚠️ **`description` / `coverUrl` / `leadTimeDays` 不盖** —— 那是**型号级**
 * 的字段,盖到**设计级**的字段上会把 4 件设计变成同一张图 / 同一段文案 /
 * 同一个工期。理由见 CLAUDE.md「电商产品读后台配置」那一节。
 */
export function applyCatalogConfig(
  item: StorefrontProduct,
  source: CatalogSource
): StorefrontProduct {
  const config = source.types.get(item.productTypeCode);
  if (!config) return item;

  const typeLabel = config.name ?? item.typeLabel;
  const typeLabelEn = config.nameEn ?? item.typeLabelEn;
  const accent = config.accent ?? item.accent;

  if (
    typeLabel === item.typeLabel &&
    typeLabelEn === item.typeLabelEn &&
    accent === item.accent
  ) {
    return item;
  }
  return { ...item, typeLabel, typeLabelEn, accent };
}

/* -------------------------------------------------------------------------- */
/*  设计级(2026-12-08)                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 这件设计**在不在架上**(设计级)
 *
 * | DB 里 | 结果 |
 * |---|---|
 * | **没有这一行** / `isActive` 是 null | **上架** —— 回退代码默认 |
 * | `isActive === true` | 上架 |
 * | `isActive === false` | **下架** |
 */
export function isDesignActive(handle: string, source: CatalogSource): boolean {
  const config = source.designs?.get(handle);
  if (!config) return true;
  if (config.isActive === null) return true;
  return config.isActive;
}

/**
 * 这件设计的风格列表（2026-12-09）
 *
 * 三级口径（从新到旧）：
 * 1. `styles`（每件设计自己的风格列表）
 * 2. `styleMasks`（2026-12-08 的逐风格 mask 列，保留兼容）
 * 3. 全局默认（`item.aiStyles`，12 件设计同一套）
 */
function buildDesignAiStyles(
  item: StorefrontProduct,
  config: StorefrontDesignConfig
): AiStyle[] {
  const fallbackMaskId = config.maskId ?? item.maskId ?? null;
  if (config.styles && config.styles.length > 0) {
    return applyStyleOverrides(item.aiStyles, config.styles, fallbackMaskId);
  }
  if (config.styleMasks) {
    return item.aiStyles.map((style) => ({
      ...style,
      maskId: config.styleMasks?.[style.id] ?? style.maskId ?? null,
    }));
  }
  return item.aiStyles;
}

/**
 * 把后台配的**设计级资料**盖到一件设计上(2026-12-08)
 *
 * 盖的是:`title` / `titleEn` / `subtitle` / `subtitleEn` / `description` /
 * `thumbnail` / `images` / `badge` / `leadTimeDays`,以及 `coverUrl` →
 * `originalPhoto`。
 *
 * **逐字段兜底** —— 哪一列是 null,就用回代码常量(`mock-catalog.ts`)那个值。
 * 没配(或整行不存在)就原样返回。
 */
export function applyDesignConfig(
  item: StorefrontProduct,
  source: CatalogSource
): StorefrontProduct {
  const config = source.designs?.get(item.handle);
  if (!config) return item;

  const next: StorefrontProduct = {
    ...item,
    title: config.title ?? item.title,
    titleEn: config.titleEn ?? item.titleEn,
    subtitle: config.subtitle ?? item.subtitle,
    subtitleEn: config.subtitleEn ?? item.subtitleEn,
    description: config.description ?? item.description,
    thumbnail: config.thumbnail ?? item.thumbnail,
    images: config.images ? [...config.images] : item.images,
    originalPhoto: config.coverUrl ?? item.originalPhoto,
    badge: config.badge ?? item.badge,
    leadTimeDays: config.leadTimeDays ?? item.leadTimeDays,
    maskId: config.maskId ?? item.maskId ?? null,
    aiStyles: buildDesignAiStyles(item, config),
    // 详情图文块 —— 复制一份，不把内部数组漏出去；没配就不加这个键
    ...(config.detailBlocks
      ? {
          detailBlocks: config.detailBlocks.map((block) => ({ ...block })),
        }
      : {}),
  };

  // 类型选择项(2026-12-22)—— 跟着风格列表走
  // DB 覆盖了风格 ⇒ 覆盖行里的 `figureType` 才是真的 ⇒ 重新推一次。
  next.figureTypes = figureTypeOptions(next.aiStyles);

  // 没变就原样返回(省一次重渲染)
  const unchanged =
    next.title === item.title &&
    next.titleEn === item.titleEn &&
    next.subtitle === item.subtitle &&
    next.subtitleEn === item.subtitleEn &&
    next.description === item.description &&
    next.thumbnail === item.thumbnail &&
    next.images === item.images &&
    next.originalPhoto === item.originalPhoto &&
    next.badge === item.badge &&
    next.leadTimeDays === item.leadTimeDays &&
    (next.maskId ?? null) === (item.maskId ?? null) &&
    next.aiStyles === item.aiStyles &&
    sameDetailBlocks(next.detailBlocks, item.detailBlocks) &&
    sameFigureTypes(next.figureTypes, item.figureTypes);

  return unchanged ? item : next;
}

/* -------------------------------------------------------------------------- */
/*  排序                                                                       */
/* -------------------------------------------------------------------------- */

/** 系列 → 序号 —— `WJP_SERIES` 的顺序就是系列之间的顺序 */
const SERIES_RANK = new Map<string, number>(
  WJP_SERIES.map((series, index) => [series.id, index])
);

/** 不在 `WJP_SERIES` 里的系列排最后 */
function seriesRank(seriesId: string): number {
  return SERIES_RANK.get(seriesId) ?? WJP_SERIES.length;
}

/**
 * 这个设计的排序权重 —— 后台配的 `sortOrder`
 *
 * **没有 DB 行 ⇒ 排最后**(`Number.MAX_SAFE_INTEGER`)。
 *
 * ⚠️ **不能用 `Infinity`** —— 两个都没有 DB 行的设计一比就是
 * `Infinity - Infinity = NaN` ⇒ 比较函数返回 `NaN` ⇒ 排序行为未定义
 * (V8 容忍,但别的引擎不一定)。`MAX_SAFE_INTEGER` 相减是 `0`,稳。
 */
function sortWeight(item: StorefrontProduct, source: CatalogSource): number {
  const config = source.types.get(item.productTypeCode);
  return config ? config.sortOrder : Number.MAX_SAFE_INTEGER;
}

/**
 * 这个设计的**设计级**排序权重(2026-12-08)
 *
 * 后台在 `/admin/storefront-designs` 里给每件设计填的 `sortOrder`。
 *
 * **没有这一行 / 没填 ⇒ 排最后**(`Number.MAX_SAFE_INTEGER`)——
 * ⇒ **设计级排在型号级前面**:工作室在后台给某几件设计排了序,它们就排到
 * 那组的前面;没排的落到后面(同组内仍按型号级 `sortOrder` + 代码原序)。
 *
 * ⚠️ 空表时**所有设计都是 `MAX_SAFE_INTEGER`** ⇒ 设计级这一层全是平局
 * ⇒ 退化成「型号级排序 + 代码原序」= **今天的样子一个字节都不变**。
 */
function designWeight(item: StorefrontProduct, source: CatalogSource): number {
  const config = source.designs?.get(item.handle);
  return config?.sortOrder ?? Number.MAX_SAFE_INTEGER;
}

/**
 * 目录排序 —— **系列之间**按 `WJP_SERIES`,**系列之内**按后台的 `sortOrder`
 *
 * 系列之内的层级(从粗到细):
 *
 * 1. **设计级** `sortOrder`(2026-12-08,没有 ⇒ 排最后)
 * 2. **型号级** `sortOrder`
 * 3. 代码里的原序
 *
 * 同一个 `sortOrder` ⇒ 保持上层的原序(用原下标兜底)。
 */
export function sortCatalogItems(
  items: readonly StorefrontProduct[],
  source: CatalogSource
): StorefrontProduct[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const rank = seriesRank(a.item.seriesId) - seriesRank(b.item.seriesId);
      if (rank !== 0) return rank;
      const design =
        designWeight(a.item, source) - designWeight(b.item, source);
      if (design !== 0) return design;
      const weight = sortWeight(a.item, source) - sortWeight(b.item, source);
      if (weight !== 0) return weight;
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}
