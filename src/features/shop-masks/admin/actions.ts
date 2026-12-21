"use server";

/**
 * /admin/shop-masks —— 商城风格模板管理（Go 后端 `masks`）
 *
 * 2026-12-02 新增。走对方固定服务 key 的 `mask/service/*` 接口：
 * 列表 / 新增 / 编辑 / 删除。鉴权只用「设置 → 商城接入」里的 API Key，
 * 不需要管理员登录 token。
 *
 * 出错返回 `{ok:false, code, message}`，不 throw。
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { duplicateName } from "@/features/shared/lib/duplicate";
import { getResolvedShopAdminSettings } from "@/features/shop-effect-records/lib/settings-store";
import { adminAction } from "@/lib/safe-action";

import {
  deleteShopMask,
  listShopMasks,
  type ShopMaskClientConfig,
  ShopMaskError,
  saveShopMask,
} from "../lib/mask-client";
import {
  SHOP_MASK_EFFECT_SPECS,
  SHOP_MASK_STATUSES,
  type ShopMaskErrorCode,
} from "../lib/types";
import type {
  ShopMaskListActionResult,
  ShopMaskWriteActionResult,
} from "./types";

const withShopMaskAction = (name: string) =>
  adminAction.metadata({ action: `admin.shopMasks.${name}` });

const saveSchema = z.object({
  id: z.string().trim().max(64).optional(),
  name: z.string().trim().min(1).max(200),
  prompt: z.string().trim().min(1).max(20_000),
  description: z.string().max(2_000).optional(),
  /** AI 配置（JSON 对象）；空 = null */
  config: z.record(z.string(), z.unknown()).nullable().optional(),
  thumbnailUrl: z.string().max(2_048).optional(),
  category: z.string().max(200).optional(),
  price: z.number().min(0).max(1_000_000_000).optional(),
  effectSpec: z.enum(SHOP_MASK_EFFECT_SPECS),
  status: z.enum(SHOP_MASK_STATUSES),
});

const deleteSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

function toFailure(error: unknown): {
  ok: false;
  code: ShopMaskErrorCode;
  message: string;
} {
  if (error instanceof ShopMaskError) {
    return { ok: false, code: error.code, message: error.message };
  }
  return { ok: false, code: "UPSTREAM_ERROR", message: "操作失败，请稍后重试" };
}

async function requireConfig(): Promise<
  { ok: true; config: ShopMaskClientConfig } | { ok: false; message: string }
> {
  const settings = await getResolvedShopAdminSettings();
  if (!settings.configured || !settings.serviceKey) {
    return {
      ok: false,
      message: "商城接入还没配好（需要地址 + API Key）",
    };
  }
  return {
    ok: true,
    config: { baseUrl: settings.apiBase, serviceKey: settings.serviceKey },
  };
}

export const adminListShopMasksAction = withShopMaskAction("list")
  .schema(z.object({}))
  .action(async (): Promise<ShopMaskListActionResult> => {
    const resolved = await requireConfig();
    if (!resolved.ok) {
      return {
        ok: false,
        code: "NOT_CONFIGURED",
        message: resolved.message,
      };
    }
    try {
      return { ok: true, data: await listShopMasks(resolved.config) };
    } catch (error) {
      return toFailure(error);
    }
  });

export const adminSaveShopMaskAction = withShopMaskAction("save")
  .schema(saveSchema)
  .action(async ({ parsedInput }): Promise<ShopMaskWriteActionResult> => {
    const resolved = await requireConfig();
    if (!resolved.ok) {
      return {
        ok: false,
        code: "NOT_CONFIGURED",
        message: resolved.message,
      };
    }
    try {
      const data = await saveShopMask(resolved.config, {
        id: parsedInput.id,
        name: parsedInput.name,
        prompt: parsedInput.prompt,
        description: parsedInput.description ?? "",
        config: parsedInput.config ?? null,
        thumbnailUrl: parsedInput.thumbnailUrl ?? "",
        category: parsedInput.category ?? "",
        price: parsedInput.price ?? 0,
        effectSpec: parsedInput.effectSpec,
        status: parsedInput.status,
      });
      revalidatePath("/[locale]/admin/shop-masks", "page");
      return { ok: true, data };
    } catch (error) {
      return toFailure(error);
    }
  });

/**
 * 复制商城风格模板(2026-12-21)
 *
 * Go 后端没有「按 id 取单条」的接口,先拉列表找到源记录,再以
 * **不带 id** 的入参调 add —— 新 id 由后端分配。名字加 (副本)。
 */
export const adminDuplicateShopMaskAction = withShopMaskAction("duplicate")
  .schema(z.object({ id: z.string().min(1) }))
  .action(async ({ parsedInput }): Promise<ShopMaskWriteActionResult> => {
    const resolved = await requireConfig();
    if (!resolved.ok) {
      return { ok: false, code: "NOT_CONFIGURED", message: resolved.message };
    }
    try {
      const list = await listShopMasks(resolved.config);
      const source = list.find((m) => m.id === parsedInput.id);
      if (!source) {
        return {
          ok: false,
          code: "BAD_RESPONSE",
          message: "模板不存在，请刷新后重试",
        };
      }
      const data = await saveShopMask(resolved.config, {
        // 不带 id ⇒ 走 /v1/mask/service/add,后端分配新 id
        name: duplicateName(source.name, 200),
        prompt: source.prompt,
        description: source.description,
        config: source.config,
        thumbnailUrl: source.thumbnailUrl,
        category: source.category,
        price: source.price,
        effectSpec: source.effectSpec,
        status: source.status,
      });
      revalidatePath("/[locale]/admin/shop-masks", "page");
      return { ok: true, data };
    } catch (error) {
      return toFailure(error);
    }
  });

export const adminDeleteShopMaskAction = withShopMaskAction("delete")
  .schema(deleteSchema)
  .action(async ({ parsedInput }): Promise<ShopMaskWriteActionResult> => {
    const resolved = await requireConfig();
    if (!resolved.ok) {
      return {
        ok: false,
        code: "NOT_CONFIGURED",
        message: resolved.message,
      };
    }
    try {
      await deleteShopMask(resolved.config, parsedInput.id);
      revalidatePath("/[locale]/admin/shop-masks", "page");
      return { ok: true };
    } catch (error) {
      return toFailure(error);
    }
  });
