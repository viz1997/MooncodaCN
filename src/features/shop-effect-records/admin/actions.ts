"use server";

/**
 * /admin/shop-effect-records —— 商城生图记录的**只读**查询 action
 * /admin/shop-settings    —— 商城接入设置（地址 + 管理员 token）
 *
 * 记录不写库、不导入：每次调用都实时打对方 Go 服务的只读后台接口。
 * 设置存本站 `shop_admin_setting` 表 ⇒ 后台改完即时生效，不用重新部署。
 *
 * 出错返回 `{ ok:false, code, message }`，不 throw —— throw 会被
 * next-safe-action 糊成「服务器错误」，界面就不知道是没配置、没权限还是超时。
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { describeDbError } from "@/features/shared/lib/db-error";
import { adminAction } from "@/lib/safe-action";

import {
  getShopEffectRecordDetail,
  listShopEffectRecords,
  ShopAdminError,
} from "../lib/admin-client";
import { normalizeShopAdminBase } from "../lib/settings";
import {
  deleteShopAdminSettings,
  getResolvedShopAdminSettings,
  saveShopAdminSettings,
} from "../lib/settings-store";
import type { ShopEffectErrorCode } from "../lib/types";
import type {
  ShopAdminSettingsActionResult,
  ShopAdminSettingsView,
  ShopAdminSettingsWriteResult,
  ShopEffectDetailActionResult,
  ShopEffectListActionResult,
} from "./types";

const withShopEffectAction = (name: string) =>
  adminAction.metadata({ action: `admin.shopEffectRecords.${name}` });

const listSchema = z.object({
  page: z.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
  userId: z.string().trim().max(200).optional(),
  username: z.string().trim().max(200).optional(),
  maskId: z.string().trim().max(200).optional(),
  photoId: z.string().trim().max(200).optional(),
  status: z.string().trim().max(40).optional(),
  batchId: z.string().trim().max(200).optional(),
  keyword: z.string().trim().max(200).optional(),
  /** RFC3339（界面把 DatePicker 转成 ISO 再传） */
  from: z.string().trim().max(64).optional(),
  to: z.string().trim().max(64).optional(),
});

const detailSchema = z.object({
  effectId: z.string().trim().min(1).max(64),
});

const saveSettingsSchema = z.object({
  /** 空串 = 明确关掉 */
  apiBase: z.string().max(2048),
  /** 推荐：固定服务 key（不会过期） */
  serviceKey: z.string().max(4096).optional(),
  clearServiceKey: z.boolean().optional(),
  /** 兼容旧接口：平台管理员 token（可选） */
  adminToken: z.string().max(4096).optional(),
  clearAdminToken: z.boolean().optional(),
});

function toFailure(error: unknown): {
  ok: false;
  code: ShopEffectErrorCode;
  message: string;
} {
  if (error instanceof ShopAdminError) {
    return { ok: false, code: error.code, message: error.message };
  }
  return { ok: false, code: "UPSTREAM_ERROR", message: "查询失败，请稍后重试" };
}

function toWriteFailure(error: unknown): {
  ok: false;
  code: ShopEffectErrorCode;
  message: string;
} {
  const info = describeDbError(error);
  if (info.missingRelation) {
    return {
      ok: false,
      code: "MIGRATION_MISSING",
      message: "数据库还没升级（shop_admin_setting 表不存在），先跑迁移脚本",
    };
  }
  return { ok: false, code: "SAVE_FAILED", message: "保存失败，请稍后重试" };
}

/** 记录页 / 设置页都要用的「生效配置」 */
async function requireShopAdminConfig() {
  const settings = await getResolvedShopAdminSettings();
  if (!settings.configured) {
    return {
      error: {
        ok: false as const,
        code: "NOT_CONFIGURED" as const,
        message: settings.issue ?? "商城后端还没配置",
      },
    };
  }
  return {
    config: {
      baseUrl: settings.apiBase,
      serviceKey: settings.serviceKey,
      token: settings.adminToken,
    },
  };
}

export const adminListShopEffectRecordsAction = withShopEffectAction("list")
  .schema(listSchema)
  .action(async ({ parsedInput }): Promise<ShopEffectListActionResult> => {
    const resolved = await requireShopAdminConfig();
    if ("error" in resolved) return resolved.error;
    try {
      const data = await listShopEffectRecords(
        {
          ...parsedInput,
          page: parsedInput.page ?? 1,
          pageSize: parsedInput.pageSize ?? 20,
        },
        resolved.config
      );
      return { ok: true, data };
    } catch (error) {
      return toFailure(error);
    }
  });

export const adminGetShopEffectRecordDetailAction = withShopEffectAction(
  "detail"
)
  .schema(detailSchema)
  .action(async ({ parsedInput }): Promise<ShopEffectDetailActionResult> => {
    const resolved = await requireShopAdminConfig();
    if ("error" in resolved) return resolved.error;
    try {
      const data = await getShopEffectRecordDetail(
        parsedInput.effectId,
        resolved.config
      );
      return { ok: true, data };
    } catch (error) {
      return toFailure(error);
    }
  });

/* -------------------------------------------------------------------------- */
/*  商城接入设置                                                                */
/* -------------------------------------------------------------------------- */

export const adminGetShopAdminSettingsAction = withShopEffectAction(
  "getSettings"
)
  .schema(z.object({}))
  .action(async (): Promise<ShopAdminSettingsActionResult> => {
    try {
      const settings = await getResolvedShopAdminSettings();
      const { serviceKey, adminToken, ...rest } = settings;
      const data: ShopAdminSettingsView = {
        ...rest,
        hasServiceKey: Boolean(serviceKey),
        serviceKeyHint: serviceKey ? `…${serviceKey.slice(-4)}` : null,
        hasToken: Boolean(adminToken),
        tokenHint: adminToken ? `…${adminToken.slice(-4)}` : null,
      };
      return { ok: true, data };
    } catch (error) {
      return toWriteFailure(error);
    }
  });

export const adminSaveShopAdminSettingsAction = withShopEffectAction(
  "saveSettings"
)
  .schema(saveSettingsSchema)
  .action(async ({ parsedInput }): Promise<ShopAdminSettingsWriteResult> => {
    const rawBase = parsedInput.apiBase.trim();
    const normalized = normalizeShopAdminBase(rawBase);
    if (rawBase && !normalized) {
      return {
        ok: false,
        code: "INVALID_URL",
        message: "商城后端地址必须是 http / https 地址",
      };
    }

    try {
      await saveShopAdminSettings({
        apiBase: normalized ?? "",
        serviceKey: parsedInput.serviceKey,
        clearServiceKey: parsedInput.clearServiceKey,
        adminToken: parsedInput.adminToken,
        clearAdminToken: parsedInput.clearAdminToken,
      });
      revalidatePath("/[locale]/admin/shop-settings", "page");
      revalidatePath("/[locale]/admin/shop-effect-records", "page");
      return { ok: true };
    } catch (error) {
      return toWriteFailure(error);
    }
  });

export const adminDeleteShopAdminSettingsAction = withShopEffectAction(
  "deleteSettings"
)
  .schema(z.object({}))
  .action(async (): Promise<ShopAdminSettingsWriteResult> => {
    try {
      await deleteShopAdminSettings();
      revalidatePath("/[locale]/admin/shop-settings", "page");
      revalidatePath("/[locale]/admin/shop-effect-records", "page");
      return { ok: true };
    } catch (error) {
      return toWriteFailure(error);
    }
  });
