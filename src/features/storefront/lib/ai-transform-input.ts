/**
 * `/api/store/ai/transform` 的入参 schema —— 抽成共享模块（2026-12-22）
 *
 * ## 为什么抽出来
 *
 * 之前这个 schema 只写在 route.ts 里，测试只能靠**扫文件**确认
 * 「有没有手写型号白名单」—— 改个文件名就漏。
 *
 * 现在它是可导入的纯函数，测试直接跑 `safeParse`：
 * 8 个型号 code 全过、未知 code 被拒、图片格式不对被拒。
 *
 * ## 为什么型号白名单必须派生
 *
 * 原来手写 `z.enum(["R","A","P","RM","LB","M"])`，漏了后来加的两个
 * 手办型号 `H`（半身胸像）、`K`（钥匙扣手办）⇒ 选这两个手办必 400，
 * 而且报的是「imageDataUrl 必须 data URL + aiStyleId + productTypeCode」
 * —— **跟图片一点关系都没有**，用户完全看不懂。
 *
 * ⚠️ 别再手写这个列表 —— 从 `PRODUCT_TYPE_CODES` 派生，以后加型号不会再漏。
 */

import { z } from "zod";

import { PRODUCT_TYPE_CODES } from "@/features/storefront/types";

/** 服务端认得的图片 data URL 格式（客户端会先归一化成这几种） */
export const TRANSFORM_IMAGE_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp);base64,/;

export const aiTransformInputSchema = z.object({
  /** base64 data URL：`data:image/png;base64,iVBOR...` */
  imageDataUrl: z.string().regex(TRANSFORM_IMAGE_DATA_URL_REGEX),
  aiStyleId: z.string().min(1),
  /**
   * 商品 handle —— 用来解析**这件商品自定义的风格**
   * （后台自由填写的风格不在全局字典里）。
   */
  productHandle: z.string().max(200).optional(),
  /**
   * 型号 code —— **8 个全都要**，从 `PRODUCT_TYPE_CODES` 派生。
   */
  productTypeCode: z.enum(PRODUCT_TYPE_CODES),
  /**
   * 生图定制用的效果模板（`product_effect.id` = maskId）。
   *
   * 有值 ⇒ 按它的**提示词模板**出图；空 ⇒ 沿用商品自带的 AI 风格 prompt。
   */
  maskId: z.string().max(200).optional(),
});

export type AiTransformInput = z.infer<typeof aiTransformInputSchema>;
