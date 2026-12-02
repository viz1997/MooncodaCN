"use server";

/**
 * /admin/shop-effect-records —— 商城生图记录的**只读**查询 action
 *
 * 不写库、不导入：每次调用都实时打对方 Go 服务的只读后台接口。
 * 出错返回 `{ ok:false, code, message }`，不 throw —— throw 会被
 * next-safe-action 糊成「服务器错误」，界面就不知道是没配置、没权限还是超时。
 */

import { z } from "zod";

import { adminAction } from "@/lib/safe-action";

import {
  getShopEffectRecordDetail,
  listShopEffectRecords,
  ShopAdminError,
} from "../lib/admin-client";
import type { ShopEffectErrorCode } from "../lib/types";
import type {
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

export const adminListShopEffectRecordsAction = withShopEffectAction("list")
  .schema(listSchema)
  .action(async ({ parsedInput }): Promise<ShopEffectListActionResult> => {
    try {
      const data = await listShopEffectRecords({
        ...parsedInput,
        page: parsedInput.page ?? 1,
        pageSize: parsedInput.pageSize ?? 20,
      });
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
    try {
      const data = await getShopEffectRecordDetail(parsedInput.effectId);
      return { ok: true, data };
    } catch (error) {
      return toFailure(error);
    }
  });
