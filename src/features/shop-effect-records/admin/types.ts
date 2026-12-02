/**
 * /admin/shop-effect-records 的 action 返回类型
 *
 * 类型**不能**放在 `"use server"` 文件里 re-export —— Turbopack 会把它注册成
 * server action，运行时引用一个不存在的类型绑定 → `ReferenceError` → 整页 500。
 */

import type {
  ShopEffectDetailResult,
  ShopEffectErrorCode,
  ShopEffectListResult,
} from "../lib/types";

export type ShopEffectListActionResult =
  | { ok: true; data: ShopEffectListResult }
  | { ok: false; code: ShopEffectErrorCode; message: string };

export type ShopEffectDetailActionResult =
  | { ok: true; data: ShopEffectDetailResult }
  | { ok: false; code: ShopEffectErrorCode; message: string };
