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

/** 后台「商城接入」当前生效值（不含任何密钥原文） */
export interface ShopAdminSettingsView {
  apiBase: string;
  apiBaseSource: "db" | "env" | "none";
  serviceKeySource: "db" | "env" | "none";
  adminTokenSource: "db" | "env" | "none";
  hasServiceKey: boolean;
  serviceKeyHint: string | null;
  hasToken: boolean;
  tokenHint: string | null;
  authMode: "service" | "admin" | null;
  configured: boolean;
  issue: string | null;
  envApiBaseConfigured: boolean;
  envServiceKeyConfigured: boolean;
  envTokenConfigured: boolean;
  migrationMissing: boolean;
  readFailed: boolean;
}

export type ShopAdminSettingsActionResult =
  | { ok: true; data: ShopAdminSettingsView }
  | { ok: false; code: ShopEffectErrorCode; message: string };

export type ShopAdminSettingsWriteResult =
  | { ok: true }
  | { ok: false; code: ShopEffectErrorCode; message: string };
