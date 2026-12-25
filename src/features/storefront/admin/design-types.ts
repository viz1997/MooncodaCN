/**
 * 「商城设计」后台的**视图模型**(2026-12-08)
 *
 * ## 为什么要有这一页
 *
 * 工作室报的:「商城产品没有使用后台管理的对应商品」。
 *
 * 根因:后台一直管的只有 `product` 表(**6 个型号**:R / A / P / RM / LB / M),
 * 而商城卖的是 **12 件设计**(4 钥匙扣 + 4 手办 + 4 冰箱贴)。型号级的
 * `name` / `description` / `cover_url` 盖到设计级上会把 4 件设计变成同一张图 /
 * 同一段文案 ⇒ `applyCatalogConfig()` **刻意不盖**这几个字段 ⇒ 工作室在后台
 * 改了型号的封面,商城那几件设计**纹丝不动**。
 *
 * ⇒ 这一页管的是**设计级**资料(`storefront_design` 表,键 = handle)。
 *
 * ## 为什么单独一个文件
 *
 * 类型**不能**放在 `"use server"` 文件里 —— Turbopack 会把那个文件里的每一个
 * export 都注册成 server action,类型 re-export 会注册出一个不存在的 action,
 * 运行时 `ReferenceError` → 整个页面 500
 * (见 `src/test/repo/pure/use-server-exports.test.ts`)。
 *
 * ## 为什么零 DB 依赖
 *
 * `DesignDefaultRef` / `AdminDesignOverrideSource` 都是**结构化接口**(不是
 * Drizzle 的行类型)⇒ 这个文件不 import `@/db` ⇒ 能进 vitest 的 `unit` project
 * 直接测。
 */

import type {
  StorefrontDetailBlock,
  StorefrontDetailBlockInput,
  StorefrontStyleConfig,
  StorefrontStyleRowInput,
} from "@/features/storefront/lib/catalog-source-types";

/* -------------------------------------------------------------------------- */
/*  错误码                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 后台错误码 —— 界面按码查文案
 *
 * - `DESIGN_NOT_FOUND` —— 填的 handle 不在商城目录里
 * - `INVALID_FIELD` —— 某个字段不合法(比如工期填了负数)
 * - `MIGRATION_MISSING` —— 迁移脚本还没跑(表不在)
 * - `SAVE_FAILED` —— 其它
 */
export type AdminDesignErrorCode =
  | "DESIGN_NOT_FOUND"
  | "INVALID_FIELD"
  | "MIGRATION_MISSING"
  | "SAVE_FAILED";

/**
 * 错误码 → i18n key
 *
 * **一张表** —— 别写 if-else 链。缺一个 key,`/en` 的后台就会漏中文。
 */
export const DESIGN_ERROR_TEXT_KEYS: Record<AdminDesignErrorCode, string> = {
  DESIGN_NOT_FOUND: "errors.DESIGN_NOT_FOUND",
  INVALID_FIELD: "errors.INVALID_FIELD",
  MIGRATION_MISSING: "errors.MIGRATION_MISSING",
  SAVE_FAILED: "errors.SAVE_FAILED",
};

/* -------------------------------------------------------------------------- */
/*  代码默认值(种子)                                                           */
/* -------------------------------------------------------------------------- */

/**
 * 一件设计在**代码里**的默认资料
 *
 * 字段跟 `StorefrontProduct` 对得上 ⇒ 可以直接从 `MOCK_PRODUCTS` 映射过来。
 *
 * **这就是「没配的时候商城显示什么」** —— 后台表单里每一栏的 placeholder
 * 用它,「重置」也是把覆盖删掉、回落到它。
 */
export interface DesignDefaultRef {
  handle: string;
  /** 这件设计所属的型号（R / A / P / RM / LB / M）—— SKU / 价格挂在这一层 */
  productTypeCode: string;
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  description: string;
  thumbnail: string;
  /** 渲染前原图(= `StorefrontProduct.originalPhoto`) */
  coverUrl: string;
  images: string[];
  /** 徽章(空串 = 没有徽章) */
  badge: string;
  leadTimeDays: number;
  /** 生图定制用哪个效果模板(maskId)—— 可空 */
  maskId?: string | null;
  /** 可选风格(逐风格配效果模板用)—— 可空 */
  aiStyles?: { id: string; name: string }[];
  /** 商品详情图文块（2026-12-25）—— 代码默认（目前为空，只在后台配） */
  detailBlocks?: StorefrontDetailBlock[];
  typeLabel: string;
  typeLabelEn: string;
  seriesName: string;
  seriesNameEn: string;
}

/* -------------------------------------------------------------------------- */
/*  库里的覆盖行(可能压根没有)                                                  */
/* -------------------------------------------------------------------------- */

/**
 * DB `storefront_design` 的一行 —— 只声明这个模块用得到的字段
 *
 * **每一列都可空** —— null = 「没配」,回退到 `DesignDefaultRef`。
 * `images` 是 jsonb,存 `string[] | null`。
 */
export interface AdminDesignOverrideSource {
  handle: string;
  title: string | null;
  titleEn: string | null;
  subtitle: string | null;
  subtitleEn: string | null;
  description: string | null;
  thumbnail: string | null;
  coverUrl: string | null;
  images: string[] | null;
  badge: string | null;
  leadTimeDays: number | null;
  isActive: boolean | null;
  sortOrder: number | null;
  /** 生图定制用的效果模板 id(productEffect.id),可空 */
  maskId?: string | null;
  /** 逐风格的效果模板：styleId → maskId（2026-12-08，已被 `styles` 取代） */
  styleMasks?: Record<string, string> | null;
  /** 设计级的风格列表（2026-12-09）—— 原始行 */
  styles?: readonly StorefrontStyleRowInput[] | null;
  /** 商品详情图文块（2026-12-25）—— 原始行 */
  detailBlocks?: readonly StorefrontDetailBlockInput[] | null;
  updatedAt: Date | null;
}

/* -------------------------------------------------------------------------- */
/*  表单里那一份覆盖值(全是「没配 = null」)                                     */
/* -------------------------------------------------------------------------- */

/** 一件设计的覆盖值 —— 空串 / null = 没配 ⇒ 用代码默认 */
export interface AdminDesignOverrideValues {
  title: string | null;
  titleEn: string | null;
  subtitle: string | null;
  subtitleEn: string | null;
  description: string | null;
  thumbnail: string | null;
  coverUrl: string | null;
  images: string[] | null;
  badge: string | null;
  leadTimeDays: number | null;
  /** null = 没配(⇒ 上架);false = **下架** */
  isActive: boolean | null;
  sortOrder: number | null;
  /** 生图定制用的效果模板 id(productEffect.id)—— null = 不指定 */
  maskId: string | null;
  /** 逐风格的效果模板：styleId → maskId（2026-12-08，已被 `styles` 取代） */
  styleMasks: Record<string, string> | null;
  /** 设计级的风格列表（2026-12-09）—— null = 不配(用全局默认) */
  styles: StorefrontStyleConfig[] | null;
  /** 商品详情图文块（2026-12-25）—— null = 没配(不显示详情图文区) */
  detailBlocks: StorefrontDetailBlock[] | null;
}

/* -------------------------------------------------------------------------- */
/*  表格的一行                                                                  */
/* -------------------------------------------------------------------------- */

export interface AdminDesignRow {
  /** 商城那件设计的 handle —— 跟 `storefront_order_item.product_handle` 同一个字符串 */
  handle: string;
  /** 这件设计所属的型号（SKU 价格区块用它去读型号 / SKU） */
  productTypeCode: string;
  typeLabel: string;
  typeLabelEn: string;
  seriesName: string;
  seriesNameEn: string;

  /* ---- 标签 / 描述(展示用:有效值 = 覆盖 ?? 默认) ---- */
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  description: string;
  thumbnail: string;
  coverUrl: string;
  images: string[];
  badge: string;
  leadTimeDays: number;

  /* ---- 上架 / 排序(有效值) ---- */
  /** 这件设计**现在**在不在架上(型号级 × 设计级,这里只看设计级这一层;`null` ⇒ true) */
  isActive: boolean;
  /** 设计级排序权重 —— null = 没配(排在配过的后面) */
  sortOrder: number | null;
  /** 生图定制用的效果模板 id(productEffect.id)—— null = 不指定 */
  maskId: string | null;
  /** 逐风格的效果模板：styleId → maskId（2026-12-08，已被 `styles` 取代） */
  styleMasks: Record<string, string> | null;
  /** 设计级的风格列表（2026-12-09）—— null = 用全局默认 */
  styles: StorefrontStyleConfig[] | null;
  /** 商品详情图文块（2026-12-25）—— 有效值（覆盖 ?? 默认，空数组 = 没有） */
  detailBlocks: StorefrontDetailBlock[];
  /** 这件商品可选的**风格字典**(后台逐风格配效果模板时从里面挑) */
  aiStyles: { id: string; name: string }[];

  /* ---- 代码默认(表单 placeholder + 重置回落到它) ---- */
  defaults: DesignDefaultRef;

  /* ---- 覆盖值(表单里那几栏的初始值) ---- */
  override: AdminDesignOverrideValues;

  /* ---- 元信息 ---- */
  /** 表里有没有这一行(配没配过) */
  hasOverride: boolean;
  /** 覆盖了几个字段(「已改 N 项」)—— 上架 / 排序 / 文本都算 */
  overriddenFieldCount: number;
  /** 最后一次改的时间(ISO 字符串)—— 没配过是 null */
  updatedAt: string | null;
}

/* -------------------------------------------------------------------------- */
/*  纯函数                                                                      */
/* -------------------------------------------------------------------------- */

/** 空串 ⇒ null(空串跟「没配」是同一件事) */
function textOrNull(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  return text ? text : null;
}

/** 图片列表归一化 —— 全空 / 空数组 ⇒ null */
function imagesOrNull(
  value: readonly string[] | null | undefined
): string[] | null {
  if (!value) return null;
  const images = value
    .map((entry) => (entry ?? "").trim())
    .filter((entry) => entry.length > 0);
  return images.length > 0 ? images : null;
}

/** 逐风格映射归一化 —— 空对象 / 全空串 ⇒ null */
function styleMasksOrNull(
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
 * 设计级风格列表归一化（2026-12-09）
 *
 * 兼容新（自由填写）和老（字典 `styleId`）两种形状；只认有 id 的条目、去重。
 * 空数组 ⇒ null（= 用全局默认风格列表）。
 */
function stylesOrNull(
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
      name: textOrNull(entry?.name),
      nameEn: textOrNull(entry?.nameEn),
      surchargeCents:
        typeof entry?.surchargeCents === "number" &&
        Number.isFinite(entry.surchargeCents) &&
        entry.surchargeCents >= 0
          ? Math.round(entry.surchargeCents)
          : null,
      maskId: textOrNull(entry?.maskId),
      // 类型归属(2026-12-22)—— 手办商品里按它把风格分组
      figureType: textOrNull(entry?.figureType),
    });
  }
  return out.length > 0 ? out : null;
}

/**
 * 商品详情图文块归一化（2026-12-25）
 *
 * 跟 `catalog-apply.ts` 的 `normalizeDetailBlocks` 同一个口径：
 * 只认有图片的块、去首尾空白、全空 ⇒ null。
 */
function detailBlocksOrNull(
  value: readonly StorefrontDetailBlockInput[] | null | undefined
): StorefrontDetailBlock[] | null {
  if (!Array.isArray(value)) return null;
  const out: StorefrontDetailBlock[] = [];
  for (const entry of value) {
    const image = textOrNull(entry?.image);
    if (!image) continue;
    out.push({
      image,
      title: textOrNull(entry?.title),
      description: textOrNull(entry?.description),
    });
  }
  return out.length > 0 ? out : null;
}

/** 从库里的行造「覆盖值」那一份(把空串归一化成 null) */
export function toAdminOverrideValues(
  row: AdminDesignOverrideSource | null
): AdminDesignOverrideValues {
  return {
    title: textOrNull(row?.title),
    titleEn: textOrNull(row?.titleEn),
    subtitle: textOrNull(row?.subtitle),
    subtitleEn: textOrNull(row?.subtitleEn),
    description: textOrNull(row?.description),
    thumbnail: textOrNull(row?.thumbnail),
    coverUrl: textOrNull(row?.coverUrl),
    images: imagesOrNull(row?.images),
    badge: textOrNull(row?.badge),
    leadTimeDays:
      typeof row?.leadTimeDays === "number" && Number.isFinite(row.leadTimeDays)
        ? row.leadTimeDays
        : null,
    isActive: typeof row?.isActive === "boolean" ? row.isActive : null,
    sortOrder:
      typeof row?.sortOrder === "number" && Number.isFinite(row.sortOrder)
        ? row.sortOrder
        : null,
    maskId: textOrNull(row?.maskId),
    styleMasks: styleMasksOrNull(row?.styleMasks),
    styles: stylesOrNull(row?.styles),
    detailBlocks: detailBlocksOrNull(row?.detailBlocks),
  };
}

/**
 * 覆盖了几个字段
 *
 * 上架 / 排序也算 —— 工作室点一次「下架」或填一个 `sortOrder`,界面就该
 * 显示「已改 1 项」,不能让那两栏看起来「什么都没配」。
 */
export function countOverrides(values: AdminDesignOverrideValues): number {
  let count = 0;
  if (values.title !== null) count += 1;
  if (values.titleEn !== null) count += 1;
  if (values.subtitle !== null) count += 1;
  if (values.subtitleEn !== null) count += 1;
  if (values.description !== null) count += 1;
  if (values.thumbnail !== null) count += 1;
  if (values.coverUrl !== null) count += 1;
  if (values.images !== null) count += 1;
  if (values.badge !== null) count += 1;
  if (values.leadTimeDays !== null) count += 1;
  if (values.isActive !== null) count += 1;
  if (values.sortOrder !== null) count += 1;
  if (values.maskId !== null) count += 1;
  if (values.styleMasks !== null) count += 1;
  if (values.styles !== null) count += 1;
  if (values.detailBlocks !== null) count += 1;
  return count;
}

/**
 * 把「设计 + 库里那一行覆盖」拼成表格的一行
 *
 * 纯函数 —— 不碰 DB、不碰网络 ⇒ 能进 unit project。
 *
 * **有效值 = 覆盖 ?? 默认** —— 逐字段兜底,跟商城目录那边
 * (`applyDesignConfig`)是同一个口径。
 */
export function toAdminDesignRow(
  design: DesignDefaultRef,
  row: AdminDesignOverrideSource | null
): AdminDesignRow {
  const override = toAdminOverrideValues(row);
  return {
    handle: design.handle,
    productTypeCode: design.productTypeCode,
    typeLabel: design.typeLabel,
    typeLabelEn: design.typeLabelEn,
    seriesName: design.seriesName,
    seriesNameEn: design.seriesNameEn,

    title: override.title ?? design.title,
    titleEn: override.titleEn ?? design.titleEn,
    subtitle: override.subtitle ?? design.subtitle,
    subtitleEn: override.subtitleEn ?? design.subtitleEn,
    description: override.description ?? design.description,
    thumbnail: override.thumbnail ?? design.thumbnail,
    coverUrl: override.coverUrl ?? design.coverUrl,
    images: override.images ?? design.images,
    badge: override.badge ?? design.badge,
    leadTimeDays: override.leadTimeDays ?? design.leadTimeDays,
    isActive: override.isActive ?? true,
    sortOrder: override.sortOrder,
    maskId: override.maskId ?? design.maskId ?? null,
    styleMasks: override.styleMasks,
    styles: override.styles,
    detailBlocks: override.detailBlocks ?? design.detailBlocks ?? [],
    aiStyles: design.aiStyles ?? [],

    defaults: design,
    override,

    hasOverride: Boolean(row),
    overriddenFieldCount: countOverrides(override),
    updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

/**
 * 把 12 件设计 + 库里那些覆盖拼成完整的表格
 *
 * ⚠️ **只列商城目录里的设计** —— 表里有、设计没了的行(设计从代码里删掉了)
 * **不列**。后台这一页是「给哪件设计配资料」,摆一个买不到的设计在里头
 * 只会让工作室以为还能配。
 */
export function buildAdminDesignRows(
  designs: readonly DesignDefaultRef[],
  rows: readonly AdminDesignOverrideSource[]
): AdminDesignRow[] {
  const byHandle = new Map<string, AdminDesignOverrideSource>();
  for (const row of rows) byHandle.set(row.handle, row);

  return designs.map((design) =>
    toAdminDesignRow(design, byHandle.get(design.handle) ?? null)
  );
}

/* -------------------------------------------------------------------------- */
/*  Action 返回                                                                 */
/* -------------------------------------------------------------------------- */

/** 列表 action 的返回 */
export type AdminDesignListResult =
  | { ok: true; rows: AdminDesignRow[] }
  | { ok: false; code: AdminDesignErrorCode };

/**
 * 写操作的返回
 *
 * **不 throw** —— throw 会被 next-safe-action 糊成「服务器错误」,工作室
 * 根本不知道是哪儿错了。跟 `features/coupon/admin/actions.ts` 同一个方言。
 */
export type AdminDesignWriteResult =
  | { ok: true }
  | { ok: false; code: AdminDesignErrorCode };
