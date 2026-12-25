"use server";

/**
 * /admin/storefront-designs —— 商城「设计级」资料后台 server actions(2026-12-08)
 *
 * ## 这一组 action 干什么
 *
 * 工作室报的「商城产品没有使用后台管理的对应商品」—— 因为后台一直只管
 * **6 个型号**,商城卖的是 **12 件设计**。这组 action 是**设计级**资料的配置
 * 入口:改标题 / 副标题 / 描述 / 图 / 封面 / 徽章 / 工期 / 上架 / 排序。
 *
 * - `adminListStorefrontDesignsAction` —— 读列表(12 件设计,每件一行)
 * - `adminSaveStorefrontDesignAction` —— 保存一件设计的覆盖资料
 * - `adminResetStorefrontDesignAction` —— 重置(删掉覆盖行,回落到代码默认)
 *
 * ## 出错返回 `{ok:false, code}`,不 throw
 *
 * throw 会被 next-safe-action 糊成「服务器错误」—— 工作室根本不知道是哪儿
 * 错了(是 handle 不在目录里?是表还没建?)。所以这里把**能预见的**失败都
 * 变成一个 code,界面照着 code 给话。
 *
 * ## 「use server」文件只导出 async 函数
 *
 * 类型**不能**在这里 re-export —— Turbopack 会把它注册成 server action,
 * 运行时引用一个不存在的类型绑定 → `ReferenceError` → 整个页面 500
 * (见 `src/test/repo/pure/use-server-exports.test.ts`)。类型全在 `./design-types.ts`。
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { describeDbError } from "@/features/shared/lib/db-error";
import { MOCK_PRODUCTS } from "@/features/storefront/lib/mock-catalog";
import { adminAction } from "@/lib/safe-action";

import {
  deleteStorefrontDesign,
  listStorefrontDesignOverrides,
  upsertStorefrontDesign,
} from "./design-store";
import {
  type AdminDesignListResult,
  type AdminDesignWriteResult,
  buildAdminDesignRows,
  type DesignDefaultRef,
  toAdminOverrideValues,
} from "./design-types";

const withAdminDesignAction = (name: string) =>
  adminAction.metadata({ action: `admin.storefront-design.${name}` });

/** 后台这一页 */
const REVALIDATE_PATH = "/[locale]/admin/storefront-designs";

/**
 * 每写完都要刷商城的路径
 *
 * 设计级的资料改了,商城立刻要看到 —— 刷首页 / 作品集 / 商品详情。
 * 跟 `image-gen/admin/actions.ts` 的 `revalidateStorefrontProductPaths()`
 * 同一个口径(那几页是 `force-dynamic` + `connection()`,刷的是客户端 Router
 * Cache 和 Full Route Cache)。
 */
function revalidateStorefrontPaths(): void {
  revalidatePath("/[locale]", "page");
  revalidatePath("/[locale]/products", "page");
  revalidatePath("/[locale]/product/[handle]", "page");
}

/* -------------------------------------------------------------------------- */
/*  代码默认值                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 把商城目录(代码常量)**映射成**后台要的默认值
 *
 * 后台列表里的 12 件设计就是从这里来的 —— **列的是代码里真的有的设计**,
 * 不是库里那几行覆盖。库里没有的设计照样列(它用代码默认值)。
 */
function buildDesignDefaults(): DesignDefaultRef[] {
  return MOCK_PRODUCTS.map((product) => ({
    handle: product.handle,
    productTypeCode: product.productTypeCode,
    title: product.title,
    titleEn: product.titleEn,
    subtitle: product.subtitle,
    subtitleEn: product.subtitleEn,
    description: product.description,
    thumbnail: product.thumbnail,
    coverUrl: product.originalPhoto,
    images: product.images ?? [],
    badge: product.badge ?? "",
    leadTimeDays: product.leadTimeDays,
    maskId: product.maskId ?? null,
    aiStyles: product.aiStyles.map((style) => ({
      id: style.id,
      name: style.name,
    })),
    detailBlocks: product.detailBlocks ?? [],
    typeLabel: product.typeLabel,
    typeLabelEn: product.typeLabelEn,
    seriesName: product.seriesName,
    seriesNameEn: product.seriesNameEn,
  }));
}

/* -------------------------------------------------------------------------- */
/*  校验                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 一件设计的 handle
 *
 * ⚠️ **只认商城目录里真的有的 handle** —— 键是
 * `storefront_order_item.product_handle` 那个字符串,填错一个字母,覆盖就挂在
 * 一件不存在的设计上。
 */
const handleSchema = z
  .string()
  .min(1, "handle 必填")
  .max(64, "handle 太长了")
  .refine((handle) => MOCK_PRODUCTS.some((p) => p.handle === handle), {
    message: "这个 handle 不在商城目录里",
  });

/** 保存一件设计的覆盖资料的入参(空串 / null = 没配) */
const designSchema = z.object({
  handle: handleSchema,
  title: z.string().max(120).nullish(),
  titleEn: z.string().max(120).nullish(),
  subtitle: z.string().max(200).nullish(),
  subtitleEn: z.string().max(200).nullish(),
  description: z.string().max(2000).nullish(),
  thumbnail: z.string().max(2048).nullish(),
  coverUrl: z.string().max(2048).nullish(),
  images: z.array(z.string().max(2048)).max(20).nullish(),
  badge: z.string().max(40).nullish(),
  /** 制作天数 —— 空 = 用代码默认 */
  leadTimeDays: z.number().int().min(0).max(365).nullish(),
  /** 下架开关 —— `true` = 下架(存 `isActive = false`);否则上架(存 `null`) */
  hidden: z.boolean().nullish(),
  /** 设计级排序 —— 空 = 没配(排在配过的后面) */
  sortOrder: z.number().int().min(0).max(100000).nullish(),
  /** 生图定制用的效果模板 id(productEffect.id)—— 空 = 不指定 */
  maskId: z.string().max(200).nullish(),
  /** 逐风格的效果模板：styleId → maskId（2026-12-08，已被 styles 取代） */
  styleMasks: z.record(z.string(), z.string().max(200)).nullish(),
  /**
   * 设计级的风格列表（2026-12-09）—— 每件商品自己的风格 + 各用哪个效果模板
   *
   * `styleId` 必须来自全局风格字典（价格按它算）；只接受有 `styleId` 的条目。
   */
  styles: z
    .array(
      z.object({
        /** 稳定 id（自定义风格 `sty_…`） */
        id: z.string().min(2).max(80),
        /** 展示名（自由填写） */
        name: z.string().max(60).nullish(),
        nameEn: z.string().max(60).nullish(),
        /** 加价（分）—— 结算按它算钱 */
        surchargeCents: z.number().int().min(0).max(10_000_000).nullish(),
        maskId: z.string().max(200).nullish(),
        /**
         * 类型归属（2026-12-22）—— `single` / `couple` / `human_pet` / `pet_only`
         *
         * 手办商品里「类型」是**商品内的选择项**,前端按这一维把风格分组。
         * 后台保存时必须原样带回,否则保存一次就把类型分组抹平了。
         */
        figureType: z.string().max(40).nullish(),
      })
    )
    .max(200)
    .nullish(),
  /**
   * 商品详情图文块（2026-12-25）—— 每块：图片 URL + 标题 + 描述。
   * 只认有图片的块（服务端归一化时把空图块过滤掉）。
   */
  detailBlocks: z
    .array(
      z.object({
        image: z.string().max(2048),
        title: z.string().max(200).nullish(),
        description: z.string().max(4000).nullish(),
      })
    )
    .max(40)
    .nullish(),
});

/** 空串 ⇒ null(跟 `types.ts` 同一个口径) */
function textOrNull(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  return text ? text : null;
}

/** 图片列表归一化 —— 全空 ⇒ null */
function imagesOrNull(
  value: readonly string[] | null | undefined
): string[] | null {
  if (!value) return null;
  const images = value
    .map((entry) => (entry ?? "").trim())
    .filter((entry) => entry.length > 0);
  return images.length > 0 ? images : null;
}

/** 逐风格效果模板归一化 —— 空对象 / 全空串 ⇒ null */
function styleMasksOrNull(
  value: Record<string, string> | null | undefined
): Record<string, string> | null {
  if (!value) return null;
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    const styleId = key.trim();
    const maskId = (raw ?? "").trim();
    if (styleId && maskId) out[styleId] = maskId;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 设计级风格列表归一化 —— 只认有 id 的条目、去重、空串 ⇒ null（2026-12-09） */
function stylesOrNull(
  value:
    | readonly {
        id: string;
        name?: string | null | undefined;
        nameEn?: string | null | undefined;
        surchargeCents?: number | null | undefined;
        maskId?: string | null | undefined;
        figureType?: string | null | undefined;
      }[]
    | null
    | undefined
) {
  if (!value) return null;
  const seen = new Set<string>();
  const out: {
    id: string;
    name: string | null;
    nameEn: string | null;
    surchargeCents: number | null;
    maskId: string | null;
    figureType: string | null;
  }[] = [];
  for (const entry of value) {
    const id = (entry?.id ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: textOrNull(entry.name),
      nameEn: textOrNull(entry.nameEn),
      surchargeCents:
        typeof entry.surchargeCents === "number" &&
        Number.isFinite(entry.surchargeCents) &&
        entry.surchargeCents >= 0
          ? Math.round(entry.surchargeCents)
          : null,
      maskId: textOrNull(entry.maskId),
      // 类型归属(2026-12-22)—— 存回去,否则后台保存一次就把分组抹平
      figureType: textOrNull(entry.figureType),
    });
  }
  return out.length > 0 ? out : null;
}

/** 详情图文块归一化 —— 只认有图片的块、去首尾空白、全空 ⇒ null（2026-12-25） */
function detailBlocksOrNull(
  value:
    | readonly {
        image?: string | null | undefined;
        title?: string | null | undefined;
        description?: string | null | undefined;
      }[]
    | null
    | undefined
) {
  if (!value) return null;
  const out: {
    image: string;
    title: string | null;
    description: string | null;
  }[] = [];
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

/* -------------------------------------------------------------------------- */
/*  读                                                                         */
/* -------------------------------------------------------------------------- */

export const adminListStorefrontDesignsAction = withAdminDesignAction(
  "list"
).action(async (): Promise<AdminDesignListResult> => {
  try {
    const rows = await listStorefrontDesignOverrides();
    return {
      ok: true,
      rows: buildAdminDesignRows(buildDesignDefaults(), rows),
    };
  } catch (error) {
    const info = describeDbError(error);
    console.error("[storefront] 读设计级配置失败:", info.message || error);
    if (info.missingRelation) {
      return { ok: false, code: "MIGRATION_MISSING" };
    }
    return { ok: false, code: "SAVE_FAILED" };
  }
});

/* -------------------------------------------------------------------------- */
/*  写                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 保存一件设计的覆盖资料
 *
 * **一次完整覆盖** —— 每一栏都写(哪怕 null)。工作室把某一栏清空、点保存,
 * 那一栏就回落到代码默认,不能留着上一次的旧值。
 */
export const adminSaveStorefrontDesignAction = withAdminDesignAction("save")
  .schema(designSchema)
  .action(async ({ parsedInput }): Promise<AdminDesignWriteResult> => {
    try {
      await upsertStorefrontDesign({
        handle: parsedInput.handle,
        title: textOrNull(parsedInput.title),
        titleEn: textOrNull(parsedInput.titleEn),
        subtitle: textOrNull(parsedInput.subtitle),
        subtitleEn: textOrNull(parsedInput.subtitleEn),
        description: textOrNull(parsedInput.description),
        thumbnail: textOrNull(parsedInput.thumbnail),
        coverUrl: textOrNull(parsedInput.coverUrl),
        images: imagesOrNull(parsedInput.images),
        badge: textOrNull(parsedInput.badge),
        leadTimeDays: parsedInput.leadTimeDays ?? null,
        // 下架开关:true = 下架(存 false);否则上架(存 null,回退默认)
        isActive: parsedInput.hidden === true ? false : null,
        sortOrder: parsedInput.sortOrder ?? null,
        maskId: textOrNull(parsedInput.maskId),
        styleMasks: styleMasksOrNull(parsedInput.styleMasks),
        styles: stylesOrNull(parsedInput.styles),
        detailBlocks: detailBlocksOrNull(parsedInput.detailBlocks),
      });
    } catch (error) {
      const info = describeDbError(error);
      console.error("[storefront] 保存设计级配置失败:", info.message || error);
      if (info.missingRelation) {
        return { ok: false, code: "MIGRATION_MISSING" };
      }
      return { ok: false, code: "SAVE_FAILED" };
    }

    revalidatePath(REVALIDATE_PATH, "page");
    revalidateStorefrontPaths();
    return { ok: true };
  });

/** 重置一件设计 —— 删掉覆盖行,回落到代码默认 */
export const adminResetStorefrontDesignAction = withAdminDesignAction("reset")
  .schema(z.object({ handle: handleSchema }))
  .action(async ({ parsedInput }): Promise<AdminDesignWriteResult> => {
    try {
      await deleteStorefrontDesign(parsedInput.handle);
    } catch (error) {
      const info = describeDbError(error);
      console.error("[storefront] 重置设计级配置失败:", info.message || error);
      if (info.missingRelation) {
        return { ok: false, code: "MIGRATION_MISSING" };
      }
      return { ok: false, code: "SAVE_FAILED" };
    }

    revalidatePath(REVALIDATE_PATH, "page");
    revalidateStorefrontPaths();
    return { ok: true };
  });

/**
 * 把一件设计的覆盖资料复制到另一件设计(2026-12-21)
 *
 * 商城的 12 件设计是代码常量里的固定 handle —— 不能凭空新建一件,所以
 * 「复制」= 把源设计的覆盖配置整份写到目标设计上(覆盖目标的覆盖行)。
 * 源设计没有覆盖行 ⇒ 没有东西可复制,返回 DESIGN_NOT_FOUND。
 */
export const adminCopyStorefrontDesignAction = withAdminDesignAction("copy")
  .schema(
    z.object({
      fromHandle: handleSchema,
      toHandle: handleSchema,
    })
  )
  .action(async ({ parsedInput }): Promise<AdminDesignWriteResult> => {
    if (parsedInput.fromHandle === parsedInput.toHandle) {
      return { ok: false, code: "INVALID_FIELD" };
    }
    try {
      const overrides = await listStorefrontDesignOverrides();
      const source = overrides.find((o) => o.handle === parsedInput.fromHandle);
      if (!source) return { ok: false, code: "DESIGN_NOT_FOUND" };

      // 用同一个归一化函数(空串 ⇒ null)把源行整理成 upsert 要的形状
      await upsertStorefrontDesign({
        handle: parsedInput.toHandle,
        ...toAdminOverrideValues(source),
      });
    } catch (error) {
      const info = describeDbError(error);
      console.error("[storefront] 复制设计级配置失败:", info.message || error);
      if (info.missingRelation) {
        return { ok: false, code: "MIGRATION_MISSING" };
      }
      return { ok: false, code: "SAVE_FAILED" };
    }

    revalidatePath(REVALIDATE_PATH, "page");
    revalidateStorefrontPaths();
    return { ok: true };
  });
