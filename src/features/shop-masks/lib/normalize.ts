/**
 * 商城风格模板的归一化 —— 纯函数（零 import）
 *
 * 对方的 `Mask` JSON：
 * `{ id, name, description, prompt, config, thumbnailUrl, category, price,
 *    effectSpec, status }`
 *
 * 逐字段兜底；`effectSpec` 只认 1x1 / 2x2 / 3x3（非法回落 1x1），
 * `status` 只认 active / inactive（非法回落 inactive —— 不把未知状态当上架）。
 */

import type { ShopMask, ShopMaskEffectSpec, ShopMaskStatus } from "./types";

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function normalizeEffectSpec(value: unknown): ShopMaskEffectSpec {
  const raw = asString(value);
  return raw === "2x2" || raw === "3x3" ? raw : "1x1";
}

export function normalizeMaskStatus(value: unknown): ShopMaskStatus {
  return asString(value) === "active" ? "active" : "inactive";
}

/** 单条模板归一化（没有 id 的脏数据丢掉） */
export function normalizeShopMask(raw: unknown): ShopMask | null {
  const item = asObject(raw);
  const id = asString(item.id);
  if (!id) return null;

  const configRaw = item.config;
  const config =
    configRaw && typeof configRaw === "object" && !Array.isArray(configRaw)
      ? (configRaw as Record<string, unknown>)
      : null;

  return {
    id,
    name: asString(item.name),
    description: asString(item.description),
    prompt: asString(item.prompt),
    config,
    thumbnailUrl: asString(item.thumbnailUrl),
    category: asString(item.category),
    price: asNumber(item.price),
    effectSpec: normalizeEffectSpec(item.effectSpec),
    status: normalizeMaskStatus(item.status),
  };
}

/** 列表 data（数组）→ 视图列表 */
export function normalizeShopMaskList(data: unknown): ShopMask[] {
  return Array.isArray(data)
    ? data
        .map(normalizeShopMask)
        .filter((item): item is ShopMask => item !== null)
    : [];
}

/** 表单里的 JSON 文本 → 对象（空 = null；非法 = undefined） */
export function parseMaskConfigJson(
  text: string
): Record<string, unknown> | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** 模板 → 表单 JSON 文本 */
export function stringifyMaskConfig(
  config: Record<string, unknown> | null
): string {
  if (!config || Object.keys(config).length === 0) return "";
  return JSON.stringify(config, null, 2);
}
