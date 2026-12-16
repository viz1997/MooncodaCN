/**
 * NFC 宠物吊牌 —— 视图类型 + 错误码（2026-12-13）
 *
 * 类型**不放在** `"use server"` 文件里（Turbopack 会把类型 re-export 当成
 * server action 注册，运行时 ReferenceError → 整页 500）。
 */

import type { PetThemeId } from "./pet-theme";

export type PetSpecies = "dog" | "cat" | "other";
export type PetGender = "male" | "female" | "unknown";
export type PetStatus = "draft" | "active" | "disabled";
export type NfcTagStatus = "blank" | "written" | "locked" | "retired";

/** 一条疫苗 / 健康记录（访客也看得到） */
export type PetRecordKind = "vaccine" | "health";

export type PetRecordView = {
  id: string;
  kind: PetRecordKind;
  /** 疫苗名 / 体检 / 驱虫 / 就诊 … */
  title: string;
  /** 发生日期（YYYY-MM-DD） */
  recordedAt: string;
  /** 下次到期日（YYYY-MM-DD，可空） */
  nextDueAt: string | null;
  note: string | null;
};

/** 一条「悄悄话」（只有主人看得到；页面已不再展示，类型留着给老数据） */
export type PetWhisperView = {
  id: string;
  content: string;
  isPublic: boolean;
  createdAt: string;
};

/** 一条网盘链接（页面渲染成外链，媒体留在主人自己的网盘） */
export type PetLinkView = {
  id: string;
  /** 标题（空串时页面用平台名兜底） */
  title: string;
  url: string;
  /** 平台名，比如「百度网盘」 */
  platform: string;
};

/** 公开页要的所有东西（已经换成可直接渲染的 URL） */
export type PetPublicView = {
  id: string;
  code: string;
  name: string;
  species: PetSpecies;
  breed: string | null;
  gender: PetGender;
  birthday: string | null;
  adoptedAt: string | null;
  /** 性格标签（已拆好、去重、最多 6 个） */
  traits: string[];
  /** 体重（自由文本；没填是 null） */
  weightKg: string | null;
  /** 是否绝育 / 疫苗（null = 没填，不显示徽标） */
  neutered: boolean | null;
  vaccinated: boolean | null;
  /** 疫苗 / 健康记录（访客也看得到） */
  records: PetRecordView[];
  /** 网盘链接（访客也看得到） */
  links: PetLinkView[];
  /** 页面风格模板（见 `pet-theme.ts`） */
  theme: PetThemeId;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  lostMode: boolean;
  lostNote: string | null;
  contactPhone: string | null;
  contactWechat: string | null;
  status: PetStatus;
};

/** 业主自己看到的（多了 id / 绑定信息 / 原始 object key） */
export type PetOwnerView = PetPublicView & {
  id: string;
  /** 业主编辑时要把这两个原样带回去（不然一保存就把图清了） */
  avatarKey: string | null;
  coverKey: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 后台一行吊牌 */
export type AdminTagRow = {
  tagId: string;
  code: string;
  tagUid: string | null;
  tagStatus: NfcTagStatus;
  profileId: string | null;
  petName: string;
  petStatus: PetStatus | null;
  hasOwner: boolean;
  writtenAt: string | null;
  lockedAt: string | null;
  createdAt: string;
  /** 写进标签的完整 URL（后台直接复制） */
  url: string;
};

/** 业主 / 认领 / 后台共用的错误码 */
export type PetErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CLAIM_EXPIRED"
  | "CLAIM_USED"
  | "TOO_MANY_PHOTOS"
  | "TOO_MANY_WHISPERS"
  | "MIGRATION_MISSING"
  | "SAVE_FAILED";
