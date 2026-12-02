/**
 * GPT-Image 业务 Zod 校验
 */

import { z } from "zod";
import { PLATFORMS } from "./product-catalog";

/** 单个提示词变量结构（Phase A 起 image-gen 工作台复用） */
export const promptVariableSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "变量名不能为空")
    .max(64, "变量名过长")
    .regex(
      /^[a-zA-Z_][a-zA-Z0-9_]*$/,
      "变量名仅允许字母/数字/下划线且不能以数字开头"
    ),
  label: z.string().trim().min(1, "变量显示名不能为空").max(64),
  defaultValue: z.string().max(32000).default(""),
  required: z.boolean().default(false),
  description: z.string().max(500).optional(),
  options: z.array(z.string().min(1)).max(50).optional(),
});

/** 创建/更新提示词模板 */
export const promptTemplateSchema = z.object({
  name: z.string().trim().min(1, "模板名称不能为空").max(100),
  description: z.string().trim().min(1, "描述不能为空").max(500),
  prompt: z.string().trim().min(1, "提示词不能为空").max(32000),
  size: z
    .enum([
      "1024x1024",
      "1344x768",
      "768x1344",
      "1440x720",
      "720x1440",
      "1152x864",
      "864x1152",
    ])
    .default("1024x1024"),
  candidateCount: z.number().int().min(1).max(9).default(4),
  coverUrl: z.string().url().nullable().optional(),
  /** 2026-12-02：模板自带默认参考图，生成时自动带上 */
  referenceImageUrl: z.string().url().nullable().optional(),
  isActive: z.boolean().default(true),
  // 2026-09-01：候选输出模式（默认 'grid' 兼容老模板）
  //  - grid：n=1 + prompt 末尾追加宫格指令，让 Lingting 一次返 1 张拼接图
  //  - separate：n=candidateCount + 不追加指令，让 Lingting 一次返 N 张独立图
  outputMode: z.enum(["grid", "separate"]).default("grid"),
  // Phase A 起新增：image-gen 工作台复用 —— {{变量}} 替换 + 按效果锁模型 + 价格
  variables: z.array(promptVariableSchema).max(20).default([]),
  model: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .nullable()
    .optional()
    .transform((v) => v || "doubao"),
  price: z.number().int().min(0).max(9999).default(0),
  /**
   * 2026-09-07：关联商品类别（管理员下订单时只挑型号）。
   * - 运行时校验对齐 PRODUCT_TYPES 字典（lib/product-catalog.ts）
   * - nullable 允许 ToC 老模板继续可用
   */
  productTypeCode: z
    .string()
    .trim()
    .min(1)
    .max(8)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export { PLATFORMS as ORDER_PLATFORMS } from "./product-catalog";
/** 订单来源平台（共享类型在 types.ts，字典在 product-catalog.ts）
 *
 * 2026-09-11：5 项老字典（taobao/douyin/xiaohongshu/kol/partner）扩到 8 项，
 * 字典移到 product-catalog.ts 的 PLATFORMS / PlatformCode。OrderPlatform /
 * OrderPlatformLabelMap 仍 re-export 出来给旧调用点。
 *
 * zod schema 需要 readonly tuple of string literals；这里从 PLATFORMS 派生
 * 一个 `PLATFORM_CODES` 常量给 z.enum 用。
 */
export type { OrderPlatform } from "./types";

const PLATFORM_CODES = PLATFORMS.map((p) => p.code) as [
  (typeof PLATFORMS)[number]["code"],
  ...(typeof PLATFORMS)[number]["code"][],
];

/** 创建订单 */
export const promptOrderCreateSchema = z
  .object({
    orderNo: z.string().trim().min(1, "订单号不能为空").max(64),
    templateId: z.string().min(1, "模板 ID 必填"),
    // 用户名选填，留空时存 ""（DB 列 notNull 但允许默认空串）
    recipientName: z.string().trim().max(64).optional().default(""),
    // 平台选填，不指定为 undefined
    platform: z.enum(PLATFORM_CODES).optional(),
    /**
     * 2026-09-11：渠道订单号（与 platform 配对；空串/null = 未填）。
     * trim 后服务端二次校验；capability-gated（非 LB canPlatform=true 静默归 null）。
     */
    platformOrderNo: z
      .string()
      .trim()
      .max(64, "渠道订单号过长")
      .nullable()
      .optional(),
    /**
     * 用户可上传的批次次数（默认 1）。总容量 = uploadCount × imagesPerUpload。
     * 历史遗留字段"上传图片数量"的实际语义是批次数，被误解为张数。
     * 单批上传几张图见 imagesPerUpload。
     */
    uploadCount: z.number().int().min(1).max(50).default(1),
    /**
     * 每批上传的原图参考图数量（1-3，默认 3）。
     * 用户一次"上传"操作可塞 imagesPerUpload 张图，全部塞进去算占满一批。
     * 2026-08-15 起从隐式 1 放宽到 1-3，由用户/管理员每次下单时设置。
     */
    imagesPerUpload: z.number().int().min(1).max(3).default(3),
    /**
     * 用户主动重新生成次数上限（仅 imageIdx 单图路径计数）。
     * 批量重跑 / FAILED 一键重试不计。
     */
    regenerateLimit: z.number().int().min(0).max(20).default(5),
    /**
     * 覆盖已有订单 —— 传 existingId 时走 updateOrder 分支，保留 token/状态/上传内容。
     * null/undefined 表示全新创建。
     */
    replaceOrderId: z.string().min(1).optional(),
    /** 产品型号（R/A/P/RM/LB，单字母） */
    productTypeCode: z.string().min(1).max(8).optional(),
    /** 尺寸（厘米数字字符串 4/6/8/11） */
    productSize: z.string().min(1).max(8).optional(),
    /** 配件（leather/pvc/bracket），部分型号无配件选项，可选 */
    accessoryCode: z.string().min(1).max(16).optional(),
  })
  // 三件套**自洽性**校验：ToC 订单允许三件套全 null；
  // 只要给了尺寸 / 配件，就必须同时给型号。
  //
  // ⚠️ 这里**不再判「型号 / 尺寸 / 配件是不是字典里的那一档」**（2026-11-14）——
  //   zod 的 `superRefine` 是**同步**的，读不了 DB ⇒ 尺寸 / 配件清单改从
  //   **目录字典**（`catalog-dictionary.ts`）来，后台新加的尺寸才会被认。
  //   权威的那一次校验在**服务层**
  //   （`admin-services.ts::createOrder` / `updateOrder`）—— 那里能
  //   `await getCatalogDictionary()`。
  //   消息跟老的那份逐字相同 ⇒ 用户看到的报错还是那句话。
  .superRefine((data, ctx) => {
    if (!data.productTypeCode && (data.productSize || data.accessoryCode)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["productTypeCode"],
        message: "未选择产品型号时，不能指定尺寸或配件",
      });
    }
  });

/** 用户上传原图（dataUrl 数组） */
export const uploadImagesSchema = z.object({
  images: z
    .array(z.string().min(1))
    .min(1, "至少上传一张图片")
    .max(50, "一次最多上传 50 张"),
});

/** 用户提交选择 */
export const selectCandidatesSchema = z.object({
  selections: z.array(z.number().int().min(0).max(8)).min(1, "请至少选择一张"),
});

/** 模板 ID 路径参数 */
export const templateIdSchema = z.object({
  id: z.string().min(1),
});

/** 订单 token 路径参数 */
export const orderTokenSchema = z.object({
  token: z.string().min(1),
});

/** 效果图路径参数 */
export const candidatePathSchema = z.object({
  token: z.string().min(1),
  imageIdx: z.coerce.number().int().min(0),
  candIdx: z.coerce.number().int().min(0),
});

/** 原图路径参数 */
export const orderImageQuerySchema = z.object({
  index: z.coerce.number().int().min(0),
});

export type PromptTemplateInput = z.infer<typeof promptTemplateSchema>;
export type PromptOrderCreateInput = z.infer<typeof promptOrderCreateSchema>;
export type UploadImagesInput = z.infer<typeof uploadImagesSchema>;
export type SelectCandidatesInput = z.infer<typeof selectCandidatesSchema>;
