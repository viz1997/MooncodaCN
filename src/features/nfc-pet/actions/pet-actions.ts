"use server";

/**
 * NFC 宠物吊牌 —— 业主侧 server actions（2026-12-13）
 *
 * 业务失败**返回** `{ok:false, code}`，不 throw（next-safe-action 会把异常
 * 糊成「服务器错误」）。类型放在 `lib/types.ts` —— 这个文件只导出 async 函数。
 */

import { z } from "zod";

import { protectedAction } from "@/lib/safe-action";
import { isNetdiskUrl, MAX_PET_LINKS } from "../lib/netdisk";
import { PET_MOODS } from "../lib/pet-moments";
import {
  addPetWhisper,
  claimPetByToken,
  deletePetWhisper,
  type PetUpdateInput,
  setPetMood,
  updatePetForOwner,
} from "../lib/pet-store";
import type { PetErrorCode } from "../lib/types";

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

const petFields = {
  name: z.string().trim().min(1).max(40),
  species: z.enum(["dog", "cat", "other"]),
  breed: nullableText(40),
  gender: z.enum(["male", "female", "unknown"]),
  birthday: dateText,
  adoptedAt: dateText,
  traits: nullableText(120),
  weightKg: nullableText(20),
  neutered: z
    .boolean()
    .nullish()
    .transform((value) => value ?? null),
  vaccinated: z
    .boolean()
    .nullish()
    .transform((value) => value ?? null),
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
  bio: nullableText(500),
  theme: z.enum(["cream", "ink", "blossom", "forest", "dusk"]),
  lostMode: z.boolean(),
  lostNote: nullableText(200),
  contactPhone: nullableText(30),
  contactWechat: nullableText(60),
  avatarKey: nullableText(512),
  coverKey: nullableText(512),
};

function buildInput(data: {
  name: string;
  species: "dog" | "cat" | "other";
  breed: string | null;
  gender: "male" | "female" | "unknown";
  birthday: string | null;
  adoptedAt: string | null;
  traits: string | null;
  weightKg: string | null;
  neutered: boolean | null;
  vaccinated: boolean | null;
  records: Array<{
    kind: "vaccine" | "health";
    title: string;
    recordedAt: string;
    nextDueAt: string | null;
    note: string | null;
  }>;
  links: Array<{ title: string; url: string }>;
  bio: string | null;
  theme: string;
  lostMode: boolean;
  lostNote: string | null;
  contactPhone: string | null;
  contactWechat: string | null;
  avatarKey: string | null;
  coverKey: string | null;
}): PetUpdateInput {
  return {
    name: data.name,
    species: data.species,
    breed: data.breed,
    gender: data.gender,
    birthday: data.birthday,
    adoptedAt: data.adoptedAt,
    traits: data.traits,
    weightKg: data.weightKg,
    neutered: data.neutered,
    vaccinated: data.vaccinated,
    records: data.records,
    links: data.links,
    bio: data.bio,
    theme: data.theme,
    lostMode: data.lostMode,
    lostNote: data.lostNote,
    contactPhone: data.contactPhone,
    contactWechat: data.contactWechat,
    avatarKey: data.avatarKey,
    coverKey: data.coverKey,
  };
}

/** 保存我的宠物资料 */
export const savePetAction = protectedAction
  .metadata({ action: "nfcPet.save" })
  .schema(z.object({ profileId: z.string().min(1).max(64), ...petFields }))
  .action(async ({ parsedInput, ctx }) => {
    const { profileId, ...rest } = parsedInput;
    return updatePetForOwner(ctx.userId, profileId, buildInput(rest));
  });

/** 用认领 token 认领档案（顺手保存第一版资料） */
export const claimPetAction = protectedAction
  .metadata({ action: "nfcPet.claim" })
  .schema(
    z.object({
      token: z.string().trim().min(16).max(128),
      ...petFields,
    })
  )
  .action(async ({ parsedInput, ctx }) => {
    const { token, ...rest } = parsedInput;
    return claimPetByToken(ctx.userId, token, buildInput(rest));
  });

/** 设「今天的心情」（null = 不显示） */
export const setPetMoodAction = protectedAction
  .metadata({ action: "nfcPet.setMood" })
  .schema(
    z.object({
      profileId: z.string().min(1).max(64),
      mood: z.enum(PET_MOODS).nullable(),
    })
  )
  .action(
    async ({
      parsedInput,
      ctx,
    }): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> =>
      setPetMood(ctx.userId, parsedInput.profileId, parsedInput.mood)
  );

/** 写一条悄悄话 */
export const addPetWhisperAction = protectedAction
  .metadata({ action: "nfcPet.addWhisper" })
  .schema(
    z.object({
      profileId: z.string().min(1).max(64),
      content: z.string().trim().min(1).max(500),
    })
  )
  .action(
    async ({
      parsedInput,
      ctx,
    }): Promise<{ ok: true; id: string } | { ok: false; code: PetErrorCode }> =>
      addPetWhisper(ctx.userId, parsedInput.profileId, parsedInput.content)
  );

/** 删一条悄悄话 */
export const deletePetWhisperAction = protectedAction
  .metadata({ action: "nfcPet.deleteWhisper" })
  .schema(
    z.object({
      profileId: z.string().min(1).max(64),
      whisperId: z.string().min(1).max(64),
    })
  )
  .action(
    async ({
      parsedInput,
      ctx,
    }): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> =>
      deletePetWhisper(ctx.userId, parsedInput.profileId, parsedInput.whisperId)
  );
