/**
 * 商城接入设置 —— 数据库读写 + 回退链组装（**服务端专用**）
 *
 * 纯逻辑在 `settings.ts`（零 import，能进 unit project）。这里只做四件事：
 *
 * 1. 读：`shop_admin_setting` 两行 → 键值
 * 2. 组装：`DB → 环境变量 → 未配置`（逐字段，见 `settings.ts`）
 * 3. 写：后台保存时 upsert（一个事务），或删掉两行回退环境变量
 * 4. 兜底：DB 读挂了 → **退回环境变量**，并记一条日志；绝不把异常抛进
 *    查询链路（后台页打不开比「配置读不到」严重得多）
 *
 * ⚠️ **只准服务端 import** —— 这个文件 import 了 `@/db`。客户端组件要的是
 * admin action 拼好的视图模型（带掩码，不带 token 原文）。
 */

import { inArray } from "drizzle-orm";
import { cache } from "react";

import { db } from "@/db";
import { shopAdminSetting } from "@/db/schema";
import { describeDbError } from "@/features/shared/lib/db-error";

import {
  type ResolvedShopAdminSettings,
  resolveShopAdminSettings,
  SHOP_ADMIN_SETTING_KEYS,
  type ShopAdminSettingRowLite,
} from "./settings";

/**
 * 生效值 + 读库诊断
 *
 * ⚠️ 带 `token` **原文** —— 只在服务端流转。给浏览器的视图由 admin action
 * 重新拼（只带 `hasToken` / `tokenHint`）。
 */
export interface ShopAdminSettingsState extends ResolvedShopAdminSettings {
  /** 表还没建（迁移脚本没跑） */
  migrationMissing: boolean;
  /** 读库失败（已回退环境变量） */
  readFailed: boolean;
}

function envValues() {
  return {
    apiBase: process.env.SHOP_ADMIN_API_BASE,
    serviceKey: process.env.SHOP_ADMIN_SERVICE_KEY,
    adminToken: process.env.SHOP_ADMIN_TOKEN,
  };
}

/** 直读两行（不带缓存）—— 后台保存后要看到真话 */
export async function readShopAdminSettingRows(): Promise<
  ShopAdminSettingRowLite[]
> {
  return db
    .select({ key: shopAdminSetting.key, value: shopAdminSetting.value })
    .from(shopAdminSetting);
}

/**
 * 生效值 —— 按请求缓存（同一个请求内只查一次）
 *
 * 后台保存后是**新请求** ⇒ 立刻看到新值，不需要 `revalidateTag`。
 */
export const getResolvedShopAdminSettings = cache(
  async (): Promise<ShopAdminSettingsState> => {
    let rows: ShopAdminSettingRowLite[] = [];
    let migrationMissing = false;
    let readFailed = false;

    try {
      rows = await readShopAdminSettingRows();
    } catch (error) {
      readFailed = true;
      migrationMissing = describeDbError(error).missingRelation;
      console.error(
        "[shop-effect-records] 读取商城接入设置失败，回退环境变量:",
        describeDbError(error).message
      );
    }

    return {
      ...resolveShopAdminSettings(rows, envValues()),
      migrationMissing,
      readFailed,
    };
  }
);

/**
 * 保存设置
 *
 * - `apiBase` 总是写入（空串 = 明确关掉）
 * - `serviceKey` / `adminToken` 非空才写入（空 = 保持原值）
 * - `clearServiceKey` / `clearAdminToken` = 显式清空已保存的值
 */
export async function saveShopAdminSettings(input: {
  apiBase: string;
  serviceKey?: string | undefined;
  clearServiceKey?: boolean | undefined;
  adminToken?: string | undefined;
  clearAdminToken?: boolean | undefined;
}): Promise<void> {
  const now = new Date();

  const secretWrites: Array<{
    key: (typeof SHOP_ADMIN_SETTING_KEYS)[keyof typeof SHOP_ADMIN_SETTING_KEYS];
    value: string;
  }> = [];
  if (input.clearServiceKey) {
    secretWrites.push({
      key: SHOP_ADMIN_SETTING_KEYS.serviceKey,
      value: "",
    });
  } else if (input.serviceKey?.trim()) {
    secretWrites.push({
      key: SHOP_ADMIN_SETTING_KEYS.serviceKey,
      value: input.serviceKey.trim(),
    });
  }
  if (input.clearAdminToken) {
    secretWrites.push({
      key: SHOP_ADMIN_SETTING_KEYS.adminToken,
      value: "",
    });
  } else if (input.adminToken?.trim()) {
    secretWrites.push({
      key: SHOP_ADMIN_SETTING_KEYS.adminToken,
      value: input.adminToken.trim(),
    });
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(shopAdminSetting)
      .values({
        key: SHOP_ADMIN_SETTING_KEYS.apiBase,
        value: input.apiBase.trim(),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: shopAdminSetting.key,
        set: { value: input.apiBase.trim(), updatedAt: now },
      });

    for (const write of secretWrites) {
      await tx
        .insert(shopAdminSetting)
        .values({ key: write.key, value: write.value, updatedAt: now })
        .onConflictDoUpdate({
          target: shopAdminSetting.key,
          set: { value: write.value, updatedAt: now },
        });
    }
  });
}

/** 删除全部配置行 —— 回退环境变量 */
export async function deleteShopAdminSettings(): Promise<void> {
  await db
    .delete(shopAdminSetting)
    .where(
      inArray(shopAdminSetting.key, [
        SHOP_ADMIN_SETTING_KEYS.apiBase,
        SHOP_ADMIN_SETTING_KEYS.serviceKey,
        SHOP_ADMIN_SETTING_KEYS.adminToken,
      ])
    );
}
