/**
 * NFC 宠物吊牌 —— 数据读写（2026-12-13）
 *
 * 只有 **server** 能 import（`@/db` / R2 都在里面）。
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import { NFC_TAG_BASE_URL } from "@/config/nfc-tag";
import { db } from "@/db";
import {
  nfcTag,
  type PetHealthRecordRow,
  type PetLinkRow,
  type PetProfileRow,
  petHealthRecord,
  petLink,
  petProfile,
  petScanDaily,
  petWhisper,
} from "@/db/schema";
import { getPublicUrl, hasPublicBase } from "@/features/image-gen/lib/r2";

import {
  MAX_PET_LINKS,
  netdiskPlatformOf,
  normalizeNetdiskUrl,
} from "./netdisk";
import { generatePetCode, normalizePetCode, tagUrl } from "./pet-code";
import { type PetMood, petDayKey } from "./pet-moments";
import { normalizePetTheme } from "./pet-theme";
import { parseTraits } from "./pet-traits";
import type {
  AdminTagRow,
  NfcTagStatus,
  PetErrorCode,
  PetLinkView,
  PetOwnerView,
  PetPublicView,
  PetRecordKind,
  PetRecordView,
  PetSpecies,
  PetWhisperView,
} from "./types";

/* -------------------------------------------------------------------------- */
/*  基础换算                                                                    */
/* -------------------------------------------------------------------------- */

/** 只存 object key；渲染时按当前 R2 公开域名拼 URL（换域名历史图还能用） */
function photoUrl(key: string | null): string | null {
  if (!key) return null;
  // 演示 / 外链图片：已经是绝对地址就原样用（后台播种示例内容时会用到）
  if (/^https?:\/\//i.test(key)) return key;
  return hasPublicBase() ? getPublicUrl(key) : null;
}

/** 「今天」按北京时间 —— 扫码统计 / 心情都用它（实现在 `pet-moments.ts`） */
export { petDayKey };

/** 一条记录最多存多少条（防滥用；正常一只宠物十几年也就几十条） */
const MAX_RECORDS = 60;

/** 业主提交的一条记录（没有 id —— 每次保存是整体替换） */
export type PetRecordInput = {
  kind: PetRecordKind;
  title: string;
  recordedAt: string;
  nextDueAt: string | null;
  note: string | null;
};

/** 业主提交的一条网盘链接（每次保存整体替换） */
export type PetLinkInput = {
  title: string;
  url: string;
};

function toRecordView(row: PetHealthRecordRow): PetRecordView {
  return {
    id: row.id,
    kind: row.kind as PetRecordKind,
    title: row.title,
    recordedAt: row.recordedAt,
    nextDueAt: row.nextDueAt,
    note: row.note,
  };
}

function toLinkView(row: PetLinkRow): PetLinkView {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    // 存的时候已经校验过白名单；库被手改过时按「外部链接」兜底显示
    platform: netdiskPlatformOf(row.url) ?? "",
  };
}

function toPublicView(
  row: PetProfileRow,
  records: PetRecordView[],
  links: PetLinkView[]
): PetPublicView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    species: row.species as PetSpecies,
    breed: row.breed,
    gender: row.gender,
    birthday: row.birthday,
    adoptedAt: row.adoptedAt,
    traits: parseTraits(row.traits),
    weightKg: row.weightKg,
    neutered: row.neutered,
    vaccinated: row.vaccinated,
    records,
    links,
    theme: normalizePetTheme(row.theme),
    bio: row.bio,
    avatarUrl: photoUrl(row.avatarKey),
    coverUrl: photoUrl(row.coverKey),
    lostMode: row.lostMode,
    lostNote: row.lostNote,
    contactPhone: row.contactPhone,
    contactWechat: row.contactWechat,
    status: row.status,
  };
}

/** 读一份档案的记录（新的在前；疫苗 / 健康各自分组由页面自己做） */
async function listRecordsFor(profileId: string): Promise<PetRecordView[]> {
  const rows = await db
    .select()
    .from(petHealthRecord)
    .where(eq(petHealthRecord.profileId, profileId))
    .orderBy(desc(petHealthRecord.recordedAt), asc(petHealthRecord.sortOrder));
  return rows.map(toRecordView);
}

/** 读一份档案的网盘链接（按保存顺序） */
async function listLinksFor(profileId: string): Promise<PetLinkView[]> {
  const rows = await db
    .select()
    .from(petLink)
    .where(eq(petLink.profileId, profileId))
    .orderBy(asc(petLink.sortOrder), asc(petLink.createdAt));
  return rows.map(toLinkView);
}

/**
 * 整体替换一份档案的记录（保存 / 认领 / 代填都走它）
 *
 * 孩子的记录是「一叠卡片」，整体替换比逐条 diff 简单也不会漏。调用方负责
 * **先校验归属**（这个函数只认 profileId）。
 */
async function replaceRecords(
  profileId: string,
  records: PetRecordInput[]
): Promise<void> {
  const cleaned = records
    .filter((record) => record.title.trim().length > 0)
    .slice(0, MAX_RECORDS);
  await db.transaction(async (tx) => {
    await tx
      .delete(petHealthRecord)
      .where(eq(petHealthRecord.profileId, profileId));
    if (cleaned.length === 0) return;
    await tx.insert(petHealthRecord).values(
      cleaned.map((record, index) => ({
        id: nanoid(),
        profileId,
        kind: record.kind,
        title: record.title.trim(),
        recordedAt: record.recordedAt,
        nextDueAt: record.nextDueAt,
        note: record.note,
        sortOrder: index,
      }))
    );
  });
}

/**
 * 整体替换一份档案的网盘链接（保存 / 认领 / 代填都走它）
 *
 * 只收**白名单网盘 + http(s)** 的地址；校验不过的整条丢掉（服务端 schema
 * 已经先拒过一次，这里兜的是「手改库 / 老客户端」）。
 */
async function replaceLinks(
  profileId: string,
  links: PetLinkInput[]
): Promise<void> {
  const cleaned: Array<{ title: string; url: string }> = [];
  for (const link of links) {
    const url = normalizeNetdiskUrl(link.url);
    if (!url) continue;
    cleaned.push({ title: link.title.trim().slice(0, 40), url });
    if (cleaned.length >= MAX_PET_LINKS) break;
  }
  await db.transaction(async (tx) => {
    await tx.delete(petLink).where(eq(petLink.profileId, profileId));
    if (cleaned.length === 0) return;
    await tx.insert(petLink).values(
      cleaned.map((link, index) => ({
        id: nanoid(),
        profileId,
        title: link.title,
        url: link.url,
        sortOrder: index,
      }))
    );
  });
}

/* -------------------------------------------------------------------------- */
/*  公开页                                                                      */
/* -------------------------------------------------------------------------- */

/** 按码取档案（公开页用）—— 找不到 / 码非法都返回 null */
export async function getPetByCode(
  rawCode: string
): Promise<PetPublicView | null> {
  const code = normalizePetCode(rawCode);
  if (!code) return null;
  const [row] = await db
    .select()
    .from(petProfile)
    .where(eq(petProfile.code, code))
    .limit(1);
  if (!row) return null;
  const records = await listRecordsFor(row.id);
  const links = await listLinksFor(row.id);
  return toPublicView(row, records, links);
}

/**
 * 这个码是不是**当前用户**的宠物（公开页上决定要不要给「编辑」按钮）
 *
 * 只查一列，走 `code` 唯一索引；未登录时调用方根本不会问。
 */
export async function isPetOwnerForCode(
  rawCode: string,
  userId: string
): Promise<boolean> {
  const code = normalizePetCode(rawCode);
  if (!code || !userId) return false;
  const [row] = await db
    .select({ id: petProfile.id })
    .from(petProfile)
    .where(and(eq(petProfile.code, code), eq(petProfile.ownerUserId, userId)))
    .limit(1);
  return !!row;
}

/**
 * 记一次扫码 —— **只做按天聚合**
 *
 * 失败不影响页面（调用方用 `after()` 触发，外面还会 catch）。
 */
export async function recordPetScan(profileId: string): Promise<void> {
  const day = petDayKey();
  await db
    .insert(petScanDaily)
    .values({ profileId, day, count: 1 })
    .onConflictDoUpdate({
      target: [petScanDaily.profileId, petScanDaily.day],
      set: { count: sql`${petScanDaily.count} + 1` },
    });
}

/* -------------------------------------------------------------------------- */
/*  业主                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 独立编辑页用：按短码取**自己**的那只（带 object key）
 *
 * 归属校验在 WHERE 里 —— 不是自己的码查出来就是 null。
 */
export async function getPetForOwnerByCode(
  userId: string,
  rawCode: string
): Promise<PetOwnerView | null> {
  const code = normalizePetCode(rawCode);
  if (!code) return null;
  const [row] = await db
    .select()
    .from(petProfile)
    .where(and(eq(petProfile.code, code), eq(petProfile.ownerUserId, userId)))
    .limit(1);
  if (!row) return null;
  const records = await listRecordsFor(row.id);
  const links = await listLinksFor(row.id);
  return {
    ...toPublicView(row, records, links),
    id: row.id,
    avatarKey: row.avatarKey,
    coverKey: row.coverKey,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 我的宠物列表 */ export async function listPetsForOwner(
  userId: string
): Promise<PetOwnerView[]> {
  const rows = await db
    .select()
    .from(petProfile)
    .where(eq(petProfile.ownerUserId, userId))
    .orderBy(desc(petProfile.updatedAt));
  if (rows.length === 0) return [];

  const recordRows = await db
    .select()
    .from(petHealthRecord)
    .where(
      inArray(
        petHealthRecord.profileId,
        rows.map((row) => row.id)
      )
    )
    .orderBy(desc(petHealthRecord.recordedAt), asc(petHealthRecord.sortOrder));
  const recordsByProfile = new Map<string, PetRecordView[]>();
  for (const record of recordRows) {
    const list = recordsByProfile.get(record.profileId) ?? [];
    list.push(toRecordView(record));
    recordsByProfile.set(record.profileId, list);
  }

  const linkRows = await db
    .select()
    .from(petLink)
    .where(
      inArray(
        petLink.profileId,
        rows.map((row) => row.id)
      )
    )
    .orderBy(asc(petLink.sortOrder), asc(petLink.createdAt));
  const linksByProfile = new Map<string, PetLinkView[]>();
  for (const link of linkRows) {
    const list = linksByProfile.get(link.profileId) ?? [];
    list.push(toLinkView(link));
    linksByProfile.set(link.profileId, list);
  }

  return rows.map((row) => ({
    ...toPublicView(
      row,
      recordsByProfile.get(row.id) ?? [],
      linksByProfile.get(row.id) ?? []
    ),
    id: row.id,
    avatarKey: row.avatarKey,
    coverKey: row.coverKey,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export type PetUpdateInput = {
  name: string;
  species: PetSpecies;
  breed: string | null;
  gender: "male" | "female" | "unknown";
  birthday: string | null;
  adoptedAt: string | null;
  /** 逗号分隔的原文（解析在 `parseTraits`） */
  traits: string | null;
  weightKg: string | null;
  neutered: boolean | null;
  vaccinated: boolean | null;
  /** 疫苗 / 健康记录（整体替换） */
  records: PetRecordInput[];
  /** 网盘链接（整体替换；只收白名单域名） */
  links: PetLinkInput[];
  bio: string | null;
  /** 页面风格模板（`pet-theme.ts` 的 id；非法值在 `toPublicView` 里兜底） */
  theme: string;
  lostMode: boolean;
  lostNote: string | null;
  contactPhone: string | null;
  contactWechat: string | null;
  avatarKey: string | null;
  coverKey: string | null;
};

/** 改档案（归属校验在 WHERE 里 —— 不是先查再改） */
export async function updatePetForOwner(
  userId: string,
  profileId: string,
  input: PetUpdateInput
): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> {
  const result = await db
    .update(petProfile)
    .set({
      name: input.name,
      species: input.species,
      breed: input.breed,
      gender: input.gender,
      birthday: input.birthday,
      adoptedAt: input.adoptedAt,
      traits: input.traits,
      weightKg: input.weightKg,
      neutered: input.neutered,
      vaccinated: input.vaccinated,
      bio: input.bio,
      theme: input.theme,
      lostMode: input.lostMode,
      lostNote: input.lostNote,
      contactPhone: input.contactPhone,
      contactWechat: input.contactWechat,
      avatarKey: input.avatarKey,
      coverKey: input.coverKey,
      updatedAt: new Date(),
    })
    .where(
      and(eq(petProfile.id, profileId), eq(petProfile.ownerUserId, userId))
    )
    .returning({ id: petProfile.id });
  if (result.length === 0) return { ok: false, code: "NOT_FOUND" };
  // 归属已经校验过了（上面的 UPDATE 命中才算数）—— 再整体替换记录 / 链接
  await replaceRecords(profileId, input.records);
  await replaceLinks(profileId, input.links);
  return { ok: true };
}

/** 换「今天的心情」（null = 不显示）—— 归属校验在 WHERE 里 */
export async function setPetMood(
  userId: string,
  profileId: string,
  mood: PetMood | null
): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> {
  const result = await db
    .update(petProfile)
    .set({
      mood,
      // 不带日期的心情没有意义 —— 隔天要自动「过期」
      moodDay: mood ? petDayKey() : null,
      updatedAt: new Date(),
    })
    .where(
      and(eq(petProfile.id, profileId), eq(petProfile.ownerUserId, userId))
    )
    .returning({ id: petProfile.id });
  if (result.length === 0) return { ok: false, code: "NOT_FOUND" };
  return { ok: true };
}

/** 一份档案最多存多少条悄悄话（页面上只摆最近 60 条） */
const MAX_WHISPERS = 500;

/** 悄悄话（最近 60 条，新的在前）—— 只有主人看得到 */
export async function listPetWhispers(
  profileId: string
): Promise<PetWhisperView[]> {
  const rows = await db
    .select()
    .from(petWhisper)
    .where(eq(petWhisper.profileId, profileId))
    .orderBy(desc(petWhisper.createdAt))
    .limit(60);
  return rows.map((row) => ({
    id: row.id,
    content: row.content,
    isPublic: row.isPublic,
    createdAt: row.createdAt.toISOString(),
  }));
}

/** 写一条悄悄话（必须是自己档案下的） */
export async function addPetWhisper(
  userId: string,
  profileId: string,
  content: string
): Promise<{ ok: true; id: string } | { ok: false; code: PetErrorCode }> {
  const [owned] = await db
    .select({ id: petProfile.id })
    .from(petProfile)
    .where(
      and(eq(petProfile.id, profileId), eq(petProfile.ownerUserId, userId))
    )
    .limit(1);
  if (!owned) return { ok: false, code: "NOT_FOUND" };

  const countRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(petWhisper)
    .where(eq(petWhisper.profileId, profileId));
  if ((countRows[0]?.count ?? 0) >= MAX_WHISPERS) {
    return { ok: false, code: "TOO_MANY_WHISPERS" };
  }

  const id = nanoid();
  await db.insert(petWhisper).values({ id, profileId, content });
  return { ok: true, id };
}

/** 删一条悄悄话（必须是自己档案下的） */
export async function deletePetWhisper(
  userId: string,
  profileId: string,
  whisperId: string
): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> {
  const [owned] = await db
    .select({ id: petProfile.id })
    .from(petProfile)
    .where(
      and(eq(petProfile.id, profileId), eq(petProfile.ownerUserId, userId))
    )
    .limit(1);
  if (!owned) return { ok: false, code: "NOT_FOUND" };
  await db
    .delete(petWhisper)
    .where(
      and(eq(petWhisper.id, whisperId), eq(petWhisper.profileId, profileId))
    );
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/*  认领                                                                        */
/* -------------------------------------------------------------------------- */

/** 生成认领 token（48 位 hex，7 天过期） */
export async function issueClaimToken(profileId: string): Promise<string> {
  const token = randomBytes(24).toString("hex");
  await db
    .update(petProfile)
    .set({
      claimToken: token,
      claimExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
      updatedAt: new Date(),
    })
    .where(eq(petProfile.id, profileId));
  return token;
}

/** 认领页读一次（不消费 token） */
export async function getClaimableProfile(token: string): Promise<{
  code: string;
  name: string;
  expired: boolean;
  used: boolean;
} | null> {
  const [row] = await db
    .select({
      code: petProfile.code,
      name: petProfile.name,
      ownerUserId: petProfile.ownerUserId,
      claimExpiresAt: petProfile.claimExpiresAt,
    })
    .from(petProfile)
    .where(eq(petProfile.claimToken, token))
    .limit(1);
  if (!row) return null;
  return {
    code: row.code,
    name: row.name,
    expired: !!row.claimExpiresAt && row.claimExpiresAt.getTime() < Date.now(),
    used: !!row.ownerUserId,
  };
}

/** 认领（把档案挂到当前账号上）+ 顺手保存第一版资料 */
export async function claimPetByToken(
  userId: string,
  token: string,
  input: PetUpdateInput
): Promise<{ ok: true; code: string } | { ok: false; code: PetErrorCode }> {
  const [row] = await db
    .select({
      id: petProfile.id,
      code: petProfile.code,
      ownerUserId: petProfile.ownerUserId,
      claimExpiresAt: petProfile.claimExpiresAt,
    })
    .from(petProfile)
    .where(eq(petProfile.claimToken, token))
    .limit(1);
  if (!row) return { ok: false, code: "NOT_FOUND" };
  if (row.ownerUserId && row.ownerUserId !== userId) {
    return { ok: false, code: "CLAIM_USED" };
  }
  if (row.claimExpiresAt && row.claimExpiresAt.getTime() < Date.now()) {
    return { ok: false, code: "CLAIM_EXPIRED" };
  }

  const updated = await db
    .update(petProfile)
    .set({
      ownerUserId: userId,
      status: "active",
      name: input.name,
      species: input.species,
      breed: input.breed,
      gender: input.gender,
      birthday: input.birthday,
      adoptedAt: input.adoptedAt,
      traits: input.traits,
      weightKg: input.weightKg,
      neutered: input.neutered,
      vaccinated: input.vaccinated,
      bio: input.bio,
      theme: input.theme,
      lostMode: input.lostMode,
      lostNote: input.lostNote,
      contactPhone: input.contactPhone,
      contactWechat: input.contactWechat,
      claimToken: null,
      claimExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(petProfile.id, row.id),
        or(isNull(petProfile.ownerUserId), eq(petProfile.ownerUserId, userId))
      )
    )
    .returning({ code: petProfile.code });
  if (updated.length === 0) return { ok: false, code: "CLAIM_USED" };
  await replaceRecords(row.id, input.records);
  await replaceLinks(row.id, input.links);
  return { ok: true, code: updated[0]!.code };
}

/* -------------------------------------------------------------------------- */
/*  后台                                                                        */
/* -------------------------------------------------------------------------- */

/** 批量生成吊牌：一张卡一份（draft）档案 */
export async function createTagBatch(
  count: number,
  note?: string | null
): Promise<{ ok: true; created: number } | { ok: false; code: PetErrorCode }> {
  const n = Math.min(Math.max(1, Math.floor(count)), 100);
  await db.transaction(async (tx) => {
    for (let i = 0; i < n; i++) {
      let code = "";
      for (let attempt = 0; attempt < 6; attempt++) {
        const candidate = generatePetCode();
        const existing = await tx
          .select({ id: petProfile.id })
          .from(petProfile)
          .where(eq(petProfile.code, candidate))
          .limit(1);
        if (existing.length === 0) {
          code = candidate;
          break;
        }
      }
      if (!code) throw new Error("PET_CODE_COLLISION");

      const profileId = nanoid();
      const tagId = nanoid();
      await tx.insert(petProfile).values({
        id: profileId,
        code,
        name: "",
        status: "draft",
        lostMode: true,
      });
      await tx.insert(nfcTag).values({
        id: tagId,
        code,
        profileId,
        status: "blank",
        ...(note ? { note } : {}),
      });
    }
  });
  return { ok: true, created: n };
}

/** 后台列表（最近 500 张） */
export async function adminListTags(): Promise<AdminTagRow[]> {
  const rows = await db
    .select({ tag: nfcTag, profile: petProfile })
    .from(nfcTag)
    .leftJoin(petProfile, eq(nfcTag.profileId, petProfile.id))
    .orderBy(desc(nfcTag.createdAt))
    .limit(500);

  return rows.map(({ tag, profile }) => ({
    tagId: tag.id,
    code: tag.code,
    tagUid: tag.tagUid,
    tagStatus: tag.status,
    profileId: tag.profileId,
    petName: profile?.name ?? "",
    petStatus: profile?.status ?? null,
    hasOwner: !!profile?.ownerUserId,
    writtenAt: tag.writtenAt?.toISOString() ?? null,
    lockedAt: tag.lockedAt?.toISOString() ?? null,
    createdAt: tag.createdAt.toISOString(),
    url: tagUrl(NFC_TAG_BASE_URL, tag.code),
  }));
}

/** 取一张吊牌绑定的档案 id */
export async function getTagProfileId(tagId: string): Promise<string | null> {
  const [row] = await db
    .select({ profileId: nfcTag.profileId })
    .from(nfcTag)
    .where(eq(nfcTag.id, tagId))
    .limit(1);
  return row?.profileId ?? null;
}

/** 标记已写 / 已锁（可回填 UID） */
export async function adminMarkTag(
  tagId: string,
  status: NfcTagStatus,
  tagUid?: string | null
): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> {
  const now = new Date();
  const result = await db
    .update(nfcTag)
    .set({
      status,
      ...(tagUid ? { tagUid } : {}),
      ...(status === "written" ? { writtenAt: now } : {}),
      ...(status === "locked" ? { lockedAt: now } : {}),
    })
    .where(eq(nfcTag.id, tagId))
    .returning({ id: nfcTag.id });
  if (result.length === 0) return { ok: false, code: "NOT_FOUND" };
  return { ok: true };
}

/**
 * 工作室代填（「两个保留」里的第二个）——
 *
 * 客户不会自己认领时，工作室直接把内容填好，公开页立刻可用；
 * `ownerUserId` 仍是 null（客户以后还能认领）。
 */
export async function adminFillProfile(
  tagId: string,
  input: {
    name: string;
    species: PetSpecies;
    breed: string | null;
    traits: string | null;
    bio: string | null;
    theme: string;
    lostMode: boolean;
    lostNote: string | null;
    contactPhone: string | null;
    contactWechat: string | null;
    records: PetRecordInput[];
    links: PetLinkInput[];
  }
): Promise<{ ok: true } | { ok: false; code: PetErrorCode }> {
  const profileId = await getTagProfileId(tagId);
  if (!profileId) return { ok: false, code: "NOT_FOUND" };
  await db
    .update(petProfile)
    .set({
      name: input.name,
      species: input.species,
      breed: input.breed,
      traits: input.traits,
      bio: input.bio,
      theme: input.theme,
      lostMode: input.lostMode,
      lostNote: input.lostNote,
      contactPhone: input.contactPhone,
      contactWechat: input.contactWechat,
      status: "active",
      updatedAt: new Date(),
    })
    .where(eq(petProfile.id, profileId));
  await replaceRecords(profileId, input.records);
  await replaceLinks(profileId, input.links);
  return { ok: true };
}
