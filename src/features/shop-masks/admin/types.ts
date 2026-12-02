/**
 * /admin/shop-masks 的 action 返回类型
 *
 * 类型不能放在 `"use server"` 文件里 re-export（Turbopack 会把它注册成
 * server action → 运行时 ReferenceError → 整页 500）。
 */

import type { ShopMask, ShopMaskErrorCode } from "../lib/types";

export type ShopMaskListActionResult =
  | { ok: true; data: ShopMask[] }
  | { ok: false; code: ShopMaskErrorCode; message: string };

export type ShopMaskWriteActionResult =
  | { ok: true; data?: ShopMask }
  | { ok: false; code: ShopMaskErrorCode; message: string };
