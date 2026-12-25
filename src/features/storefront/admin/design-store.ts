/**
 * 商城「设计级」资料的读写(2026-12-08)
 *
 * ## 这张表管什么
 *
 * 后台一直管的只有 `product` 表(**6 个型号**),商城卖的是 **12 件设计**。
 * 型号级资料盖到设计级上会把 4 件设计变成同一张图 / 同一段文案 —— 所以
 * `applyCatalogConfig()` **刻意不盖** `title` / `description` / `cover` 这几个
 * 字段,工作室在后台改了型号封面,商城那几件设计纹丝不动。
 *
 * ⇒ `storefront_design` 按 **handle** 存设计级资料,补上型号级管不到的那一层。
 *
 * ## 每一列都可空 —— null = 用代码默认
 *
 * **不播种**(迁移脚本一行都不写)⇒ 跑完迁移线上行为一个字节都不变。
 * 工作室第一次在后台保存某个字段,那一列才有值;没配的列一律回退到
 * `mock-catalog.ts` 的代码常量。
 *
 * ## 读失败不抛
 *
 * 这张表**不在收钱的链路上**(价 / 上架硬闸另有 `PriceSource`)⇒ 读不到就当
 * 「没配过设计级覆盖」,让商城照常显示,而不是 500。
 */

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { storefrontDesign } from "@/db/schema";
import type {
  StorefrontDetailBlock,
  StorefrontStyleConfig,
} from "@/features/storefront/lib/catalog-source-types";
import type { AdminDesignOverrideSource } from "./design-types";

/** 后台列表 / 目录装配都用它读 —— 全部的设计级覆盖行 */
export async function listStorefrontDesignOverrides(): Promise<
  AdminDesignOverrideSource[]
> {
  const rows = await db
    .select({
      handle: storefrontDesign.handle,
      title: storefrontDesign.title,
      titleEn: storefrontDesign.titleEn,
      subtitle: storefrontDesign.subtitle,
      subtitleEn: storefrontDesign.subtitleEn,
      description: storefrontDesign.description,
      thumbnail: storefrontDesign.thumbnail,
      coverUrl: storefrontDesign.coverUrl,
      images: storefrontDesign.images,
      badge: storefrontDesign.badge,
      leadTimeDays: storefrontDesign.leadTimeDays,
      isActive: storefrontDesign.isActive,
      sortOrder: storefrontDesign.sortOrder,
      maskId: storefrontDesign.maskId,
      styleMasks: storefrontDesign.styleMasks,
      styles: storefrontDesign.styles,
      detailBlocks: storefrontDesign.detailBlocks,
      updatedAt: storefrontDesign.updatedAt,
    })
    .from(storefrontDesign);
  return rows;
}

/**
 * 新增 / 改一件设计的覆盖资料
 *
 * handle 是主键 ⇒ 重复保存就是覆盖。
 *
 * ⚠️ **每一列都写**(哪怕是 null)—— 「保存」是一次完整覆盖:工作室把某一栏
 * 清空、点保存,那一栏就该回落到代码默认(null),不能留着上一次的旧值。
 */
export async function upsertStorefrontDesign(input: {
  handle: string;
  title: string | null;
  titleEn: string | null;
  subtitle: string | null;
  subtitleEn: string | null;
  description: string | null;
  thumbnail: string | null;
  coverUrl: string | null;
  images: string[] | null;
  badge: string | null;
  leadTimeDays: number | null;
  isActive: boolean | null;
  sortOrder: number | null;
  maskId: string | null;
  styleMasks: Record<string, string> | null;
  styles: StorefrontStyleConfig[] | null;
  detailBlocks: StorefrontDetailBlock[] | null;
}): Promise<void> {
  const now = new Date();
  await db
    .insert(storefrontDesign)
    .values({
      handle: input.handle,
      title: input.title,
      titleEn: input.titleEn,
      subtitle: input.subtitle,
      subtitleEn: input.subtitleEn,
      description: input.description,
      thumbnail: input.thumbnail,
      coverUrl: input.coverUrl,
      images: input.images,
      badge: input.badge,
      leadTimeDays: input.leadTimeDays,
      isActive: input.isActive,
      sortOrder: input.sortOrder,
      maskId: input.maskId,
      styleMasks: input.styleMasks,
      styles: input.styles,
      detailBlocks: input.detailBlocks,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: storefrontDesign.handle,
      set: {
        title: input.title,
        titleEn: input.titleEn,
        subtitle: input.subtitle,
        subtitleEn: input.subtitleEn,
        description: input.description,
        thumbnail: input.thumbnail,
        coverUrl: input.coverUrl,
        images: input.images,
        badge: input.badge,
        leadTimeDays: input.leadTimeDays,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
        maskId: input.maskId,
        styleMasks: input.styleMasks,
        styles: input.styles,
        detailBlocks: input.detailBlocks,
        updatedAt: now,
      },
    });
}

/**
 * 「重置」一件设计 —— 删掉覆盖行,回落到代码默认
 *
 * 删行(不是写一行的 null)⇒ `hasOverride` 回到 false,界面显示「用代码默认」。
 */
export async function deleteStorefrontDesign(handle: string): Promise<void> {
  await db.delete(storefrontDesign).where(eq(storefrontDesign.handle, handle));
}
