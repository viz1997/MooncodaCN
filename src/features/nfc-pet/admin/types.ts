/**
 * 后台「NFC 吊牌」—— 视图模型 / 错误码（2026-12-13）
 *
 * 类型单独放：`"use server"` 文件里 re-export 类型会被 Turbopack 当成
 * server action 注册，运行时 ReferenceError → 整页 500。
 */

export type AdminPetTagErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "MIGRATION_MISSING"
  | "SAVE_FAILED"
  | "CODE_COLLISION";

export type AdminPetTagActionState =
  | { ok: true; message?: string }
  | { ok: false; code: AdminPetTagErrorCode };
