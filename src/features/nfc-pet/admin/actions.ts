"use server";

/**
 * 后台「NFC 吊牌」server actions（2026-12-13）
 *
 * 失败**返回** `{ok:false, code}`，不 throw —— 否则 next-safe-action 会把它
 * 糊成「服务器错误」，工作室根本不知道是哪儿错了。
 */

import { z } from "zod";

import { NFC_TAG_BASE_URL } from "@/config/nfc-tag";
import { adminAction } from "@/lib/safe-action";
import { isNetdiskUrl, MAX_PET_LINKS } from "../lib/netdisk";
import { claimPath } from "../lib/pet-code";
import {
  adminFillProfile,
  adminMarkTag,
  createTagBatch,
  getTagProfileId,
  issueClaimToken,
} from "../lib/pet-store";
import type { AdminPetTagErrorCode } from "./types";

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value && value.length > 0 ? value : null));

const dateText = z
  .string()
  .trim()
  .nullish()
  .transform((value) => {
    if (!value) return null;
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  });

function codeOf(error: unknown): AdminPetTagErrorCode {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("does not exist") || message.includes("relation")) {
    return "MIGRATION_MISSING";
  }
  if (message.includes("PET_CODE_COLLISION")) return "CODE_COLLISION";
  return "SAVE_FAILED";
}

/** 批量生成吊牌（同时建 draft 档案） */
export const createTagsAction = adminAction
  .metadata({ action: "admin.nfcPet.createTags" })
  .schema(
    z.object({
      count: z.number().int().min(1).max(100),
      note: nullableText(120),
    })
  )
  .action(async ({ parsedInput }) => {
    try {
      return await createTagBatch(parsedInput.count, parsedInput.note);
    } catch (error) {
      console.error("[admin/pet-tags] 生成失败:", error);
      return { ok: false as const, code: codeOf(error) };
    }
  });

/** 生成认领链接（7 天有效） */
export const issueClaimAction = adminAction
  .metadata({ action: "admin.nfcPet.issueClaim" })
  .schema(z.object({ tagId: z.string().min(1).max(64) }))
  .action(async ({ parsedInput }) => {
    try {
      const profileId = await getTagProfileId(parsedInput.tagId);
      if (!profileId) {
        return { ok: false as const, code: "NOT_FOUND" as const };
      }
      const token = await issueClaimToken(profileId);
      return {
        ok: true as const,
        claimUrl: `${NFC_TAG_BASE_URL}${claimPath(token)}`,
      };
    } catch (error) {
      console.error("[admin/pet-tags] 认领链接失败:", error);
      return { ok: false as const, code: codeOf(error) };
    }
  });

/** 标记已写 / 已锁（可回填 UID） */
export const markTagAction = adminAction
  .metadata({ action: "admin.nfcPet.markTag" })
  .schema(
    z.object({
      tagId: z.string().min(1).max(64),
      status: z.enum(["blank", "written", "locked", "retired"]),
      tagUid: nullableText(64),
    })
  )
  .action(async ({ parsedInput }) => {
    try {
      return await adminMarkTag(
        parsedInput.tagId,
        parsedInput.status,
        parsedInput.tagUid
      );
    } catch (error) {
      console.error("[admin/pet-tags] 标记失败:", error);
      return { ok: false as const, code: codeOf(error) };
    }
  });

/** 工作室代填（客户不认领时的第二条路） */
export const fillProfileAction = adminAction
  .metadata({ action: "admin.nfcPet.fillProfile" })
  .schema(
    z.object({
      tagId: z.string().min(1).max(64),
      name: z.string().trim().min(1).max(40),
      species: z.enum(["dog", "cat", "other"]),
      breed: nullableText(40),
      traits: nullableText(120),
      bio: nullableText(500),
      theme: z.enum(["cream", "ink", "blossom", "forest", "dusk"]),
      lostMode: z.boolean(),
      lostNote: nullableText(200),
      contactPhone: nullableText(30),
      contactWechat: nullableText(60),
      records: z
        .array(
          z.object({
            kind: z.enum(["vaccine", "health"]),
            title: z.string().trim().min(1).max(40),
            recordedAt: z
              .string()
              .trim()
              .regex(/^\d{4}-\d{2}-\d{2}$/),
            nextDueAt: dateText,
            note: nullableText(200),
          })
        )
        .max(60)
        .default([]),
      links: z
        .array(
          z.object({
            title: z
              .string()
              .trim()
              .max(40)
              .nullish()
              .transform((value) => value ?? ""),
            url: z
              .string()
              .trim()
              .min(1)
              .max(500)
              .refine((value) => isNetdiskUrl(value), {
                message: "ONLY_NETDISK_URLS",
              }),
          })
        )
        .max(MAX_PET_LINKS)
        .default([]),
    })
  )
  .action(async ({ parsedInput }) => {
    try {
      const { tagId, ...rest } = parsedInput;
      return await adminFillProfile(tagId, rest);
    } catch (error) {
      console.error("[admin/pet-tags] 代填失败:", error);
      return { ok: false as const, code: codeOf(error) };
    }
  });
