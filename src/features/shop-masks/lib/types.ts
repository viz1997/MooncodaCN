/**
 * 商城后端（Mooncada / Go）「风格模板」类型
 *
 * 2026-12-02 新增。对应对方 `masks` 集合 / 后台「风格模板管理」那一页：
 * 名称、提示词、AI 配置（JSON）、缩略图、分类、价格、效果图规格（1x1 /
 * 2x2 / 3x3）、状态。
 *
 * CRUD 走对方的 `mask/service/*` 只读/写接口（固定服务 key）。
 */

export const SHOP_MASK_EFFECT_SPECS = ["1x1", "2x2", "3x3"] as const;
export type ShopMaskEffectSpec = (typeof SHOP_MASK_EFFECT_SPECS)[number];

export const SHOP_MASK_STATUSES = ["active", "inactive"] as const;
export type ShopMaskStatus = (typeof SHOP_MASK_STATUSES)[number];

export interface ShopMask {
  id: string;
  name: string;
  description: string;
  prompt: string;
  /** AI 配置（对方的 `config` 字段），可能是空 */
  config: Record<string, unknown> | null;
  thumbnailUrl: string;
  category: string;
  price: number;
  effectSpec: ShopMaskEffectSpec;
  status: ShopMaskStatus;
}

/** 新增 / 编辑提交体 */
export interface ShopMaskInput {
  /** 有 = 编辑，没有 = 新增 */
  id?: string | undefined;
  name: string;
  prompt: string;
  description: string;
  config: Record<string, unknown> | null;
  thumbnailUrl: string;
  category: string;
  price: number;
  effectSpec: ShopMaskEffectSpec;
  status: ShopMaskStatus;
}

export type ShopMaskErrorCode =
  | "NOT_CONFIGURED"
  | "NO_PERMISSION"
  | "INVALID_INPUT"
  | "TIMEOUT"
  | "UPSTREAM_ERROR"
  | "BAD_RESPONSE";
