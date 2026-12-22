/**
 * 商品表单的「值 ↔ 入参」换算（2026-12-21 从 product-form-dialog.tsx 抽出来）
 *
 * ## 为什么抽出来
 *
 * 换算逻辑有两个特点：
 *
 * 1. **纯函数**（不碰 DB、不碰 React）
 * 2. **有坑** —— 基础价单位是「分」但表单用「元」；效果模板 id 空串要转 null
 *
 * ⇒ 放在 client component 里就只能靠手点后台来验，纯单元测试够不着。
 * 抽到这里就能直接跑 `pnpm test:run`。
 *
 * 组件文件仍然 re-export 这三个符号，老的 import 路径不用改。
 */

import { z } from "zod";
import type { AdminProduct } from "@/features/image-gen/lib/db-products";
import {
  DEFAULT_PRODUCT_COMPOSITION,
  DEFAULT_PRODUCT_THEME,
  PRODUCT_ART_STYLE_VALUES,
  PRODUCT_COMPOSITION_VALUES,
  PRODUCT_STYLE_KIND_VALUES,
  PRODUCT_THEME_VALUES,
  type ProductArtStyle,
  type ProductComposition,
  type ProductStyleKind,
  type ProductTheme,
} from "@/features/image-gen/lib/product-style";

/**
 * 商品表单的 zod schema（2026-12-21 从 admin/actions.ts 抽出来）
 *
 * 抽出来是为了能纯单元测试 —— `admin/actions.ts` 是 `"use server"` 模块，
 * import 它会连 DB（`@/db` 在没有 DATABASE_URL 时直接抛）。
 */
export const productFormSchema = z.object({
  code: z
    .string()
    .min(1)
    // 产品码同时是 SKU 前缀，锁死大写字母 + 数字，避免拼出歧义 SKU
    .regex(/^[A-Z][A-Z0-9]*$/, "产品码只能是大写字母和数字（如 R / RM / M）"),
  name: z.string().min(1, "请输入商品名称"),
  nameEn: z.string().default(""),
  category: z.string().default("keychain"),
  description: z.string().default(""),
  coverUrl: z.union([z.literal(""), z.string().url("封面必须是合法 URL")]),
  /** 基础价，单位「分」；表单里也是分，展示时才 /100 */
  basePriceCents: z.number().int().min(0).default(0),
  leadTimeDays: z.number().int().min(0).max(365).default(7),
  accent: z.string().default(""),
  /**
   * 款式（2026-12-21）：全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣
   *
   * 空串 =「未设置」—— 早期商品本来就没有这个维度，迁移后留空即可。
   */
  styleKind: z.enum(PRODUCT_STYLE_KIND_VALUES).or(z.literal("")).default(""),
  /** 画风（2026-12-21）：写实 / Q版；空串 = 未设置 */
  artStyle: z.enum(PRODUCT_ART_STYLE_VALUES).or(z.literal("")).default(""),
  /** 主题（2026-12-21）：常规（默认）/ 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪 */
  theme: z.enum(PRODUCT_THEME_VALUES).default("normal"),
  /** 构图类型（2026-12-21）：单人（默认）/ 双人 / 人宠 */
  composition: z.enum(PRODUCT_COMPOSITION_VALUES).default("single"),
  /**
   * 关联效果模板（2026-12-21）= product_effect.id
   *
   * null / 空串 = 未关联。引用合法性在 action 里查（不建 DB FK，
   * 免得删模板时被外键锁死）。
   */
  effectTemplateId: z
    .union([z.string().min(1), z.literal(""), z.null()])
    .default(null),
  status: z.enum(["active", "inactive"]).default("active"),
  sortOrder: z.number().int().default(0),
});

/** 表单值 —— 基础价用「元」，submit 时换算成分 */
export interface ProductFormValues {
  code: string;
  name: string;
  nameEn: string;
  category: string;
  description: string;
  coverUrl: string;
  basePriceYuan: number;
  leadTimeDays: number;
  accent: string;
  status: "active" | "inactive";
  sortOrder: number;
  /** 款式（全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣）；"" = 未设置 */
  styleKind: ProductStyleKind | "";
  /** 画风（写实 / Q版）；"" = 未设置 */
  artStyle: ProductArtStyle | "";
  /** 主题（常规 / 生日 / …） */
  theme: ProductTheme;
  /** 构图类型（单人 / 双人 / 人宠） */
  composition: ProductComposition;
  /** 关联的效果模板 id（= product_effect.id）；"" = 未关联 */
  effectTemplateId: string;
}

/** 表单值 → action 入参 */
export interface ProductFormInput {
  code: string;
  name: string;
  nameEn: string;
  category: string;
  description: string;
  coverUrl: string;
  basePriceCents: number;
  leadTimeDays: number;
  accent: string;
  status: "active" | "inactive";
  sortOrder: number;
  styleKind: ProductStyleKind | "";
  artStyle: ProductArtStyle | "";
  theme: ProductTheme;
  composition: ProductComposition;
  effectTemplateId: string | null;
}

/** 回填：DB 行 → 表单值 */
export function productToFormValues(p: AdminProduct): ProductFormValues {
  return {
    code: p.code,
    name: p.name,
    nameEn: p.nameEn,
    category: p.category,
    description: p.description,
    coverUrl: p.coverUrl,
    basePriceYuan: p.basePriceCents / 100,
    leadTimeDays: p.leadTimeDays,
    accent: p.accent,
    status: p.status,
    sortOrder: p.sortOrder,
    styleKind: p.styleKind ?? "",
    artStyle: p.artStyle ?? "",
    theme: p.theme ?? DEFAULT_PRODUCT_THEME,
    composition: p.composition ?? DEFAULT_PRODUCT_COMPOSITION,
    effectTemplateId: p.effectTemplateId ?? "",
  };
}

/**
 * 表单值 → action 入参
 *
 * - 基础价：元 → 分（`Math.round` —— 浮点乘法会出 1899.9999999999998）
 * - 效果模板 id：空串 → `null`（= 解除关联；DB 列存 null，不存空串）
 */
export function formValuesToInput(v: ProductFormValues): ProductFormInput {
  return {
    ...v,
    basePriceCents: Math.round(v.basePriceYuan * 100),
    effectTemplateId: v.effectTemplateId ? v.effectTemplateId : null,
  };
}
