/**
 * 商城风格模板（Go `masks`，2026-12-02）
 *
 * 工作室要「接入 go 商城风格模板管理」—— 在本站后台增删改查。
 * 这一组守住：
 *
 * 1. 归一化：字段兜底 / effectSpec / status / config JSON
 * 2. 客户端：固定服务 key、mask/service/* 路径、增删改查
 * 3. 页面 / action / 导航 / 中英文 key
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  normalizeEffectSpec,
  normalizeMaskStatus,
  normalizeShopMask,
  normalizeShopMaskList,
  parseMaskConfigJson,
  stringifyMaskConfig,
} from "@/features/shop-masks/lib/normalize";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

const CLIENT = "src/features/shop-masks/lib/mask-client.ts";
const ACTIONS = "src/features/shop-masks/admin/actions.ts";
const VIEW =
  "src/features/shop-masks/admin/components/shop-masks-admin-view.tsx";
const PAGE = "src/app/[locale]/(admin)/admin/shop-masks/page.tsx";

// ============================================
// 1. 归一化
// ============================================

describe("风格模板归一化", () => {
  it("effectSpec 只认 1x1 / 2x2 / 3x3，其余回落 1x1", () => {
    expect(normalizeEffectSpec("2x2")).toBe("2x2");
    expect(normalizeEffectSpec("3x3")).toBe("3x3");
    expect(normalizeEffectSpec("4x4")).toBe("1x1");
    expect(normalizeEffectSpec("")).toBe("1x1");
  });

  it("status 只认 active，其余一律 inactive", () => {
    expect(normalizeMaskStatus("active")).toBe("active");
    expect(normalizeMaskStatus("inactive")).toBe("inactive");
    expect(normalizeMaskStatus("")).toBe("inactive");
    expect(normalizeMaskStatus("archived")).toBe("inactive");
  });

  it("单条模板：字段兜底 + config 对象 / null", () => {
    const mask = normalizeShopMask({
      id: "m1",
      name: "复古",
      prompt: "p",
      config: { model: "x" },
      effectSpec: "2x2",
      status: "active",
      price: 9.9,
    });
    expect(mask?.id).toBe("m1");
    expect(mask?.config).toEqual({ model: "x" });
    expect(mask?.effectSpec).toBe("2x2");
    expect(mask?.status).toBe("active");
    expect(mask?.price).toBe(9.9);
    expect(mask?.thumbnailUrl).toBe("");
  });

  it("没有 id / id 非字符串的脏数据丢掉", () => {
    expect(normalizeShopMask({ name: "x" })).toBeNull();
    expect(normalizeShopMask({ id: 1 })).toBeNull();
  });

  it("列表只收合法项", () => {
    expect(
      normalizeShopMaskList([{ id: "a" }, { name: "bad" }, { id: "b" }])
    ).toHaveLength(2);
    expect(normalizeShopMaskList(null)).toEqual([]);
  });

  it("config JSON：空 = null；非法 = undefined；对象原样", () => {
    expect(parseMaskConfigJson("")).toBeNull();
    expect(parseMaskConfigJson("{bad")).toBeUndefined();
    expect(parseMaskConfigJson("[]")).toBeUndefined();
    expect(parseMaskConfigJson('{"a":1}')).toEqual({ a: 1 });
    expect(stringifyMaskConfig(null)).toBe("");
    expect(stringifyMaskConfig({ a: 1 })).toContain('"a": 1');
  });
});

// ============================================
// 2. 客户端 / action
// ============================================

describe("商城风格模板客户端", () => {
  it("走 mask/service/* + 固定 X-Effect-Service-Key，不碰管理员 token", () => {
    const src = read(CLIENT);
    expect(src).toContain("/v1/mask/service/list");
    expect(src).toContain("/v1/mask/service/add");
    expect(src).toContain("/v1/mask/service/update");
    expect(src).toContain("/v1/mask/service/delete");
    expect(src).toContain("X-Effect-Service-Key");
    expect(src).not.toContain("Token:");
    expect(src).not.toContain("@/db");
  });

  it("action 用商城接入设置里的 API Key，失败走 {ok:false, code}", () => {
    const src = read(ACTIONS);
    expect(src.startsWith('"use server"')).toBe(true);
    expect(src).toContain("getResolvedShopAdminSettings");
    expect(src).toContain("settings.serviceKey");
    expect(src).toContain("ok: false");
    expect(src).not.toMatch(/export type \{/);
    // 不直接碰 db
    expect(src).not.toContain("@/db");
  });

  it("页面存在，客户端视图只有三个 action", () => {
    expect(read(PAGE)).toContain("ShopMasksAdminView");
    const src = read(VIEW);
    expect(src).toContain("adminListShopMasksAction");
    expect(src).toContain("adminSaveShopMaskAction");
    expect(src).toContain("adminDeleteShopMaskAction");
    // 就地编辑，不开弹窗
    expect(src).not.toContain("<Modal");
    expect(src).not.toContain("Dialog");
  });
});

// ============================================
// 3. 导航 / i18n
// ============================================

describe("导航", () => {
  it("商品管理下有「商城风格模板」", () => {
    const nav = read("src/config/nav.ts");
    expect(nav).toContain('title: "商城风格模板"');
    expect(nav).toContain('href: "/admin/shop-masks"');
    expect(read("src/features/admin/components/admin-sidebar.tsx")).toContain(
      '商城风格模板: t("nav.shopMasks")'
    );
  });

  it("中英文都有 nav.shopMasks", () => {
    const zh = JSON.parse(read("messages/zh.json")) as {
      AdminSidebar: { nav: Record<string, string> };
    };
    const en = JSON.parse(read("messages/en.json")) as {
      AdminSidebar: { nav: Record<string, string> };
    };
    expect(zh.AdminSidebar.nav.shopMasks).toBe("商城风格模板");
    expect(en.AdminSidebar.nav.shopMasks).toBe("Shop Style Templates");
  });
});
