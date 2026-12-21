/**
 * 后台「复制」的命名口径(2026-12-21)
 */

import { describe, expect, it } from "vitest";

import {
  DUPLICATE_NAME_SUFFIX,
  duplicateName,
} from "@/features/shared/lib/duplicate";

describe("duplicateName", () => {
  it("后缀是半角括号的 (副本)", () => {
    expect(DUPLICATE_NAME_SUFFIX).toBe(" (副本)");
    expect(duplicateName("Q版全身 · 中国朝代服饰")).toBe(
      "Q版全身 · 中国朝代服饰 (副本)"
    );
  });

  it("先 trim,空名字给兜底", () => {
    expect(duplicateName("  测试  ")).toBe("测试 (副本)");
    expect(duplicateName("")).toBe("未命名 (副本)");
    expect(duplicateName("   ")).toBe("未命名 (副本)");
  });

  it("超长时截断原名但保留后缀", () => {
    const long = "A".repeat(300);
    const result = duplicateName(long, 20);
    expect(result).toBe(
      `${"A".repeat(20 - DUPLICATE_NAME_SUFFIX.length)}${DUPLICATE_NAME_SUFFIX}`
    );
    expect(result.length).toBe(20);
  });

  it("maxLength 非法时用宽松上限,不抛错", () => {
    expect(duplicateName("测试", 0)).toBe("测试 (副本)");
    expect(duplicateName("测试", -10)).toBe("测试 (副本)");
    expect(duplicateName("测试", Number.NaN)).toBe("测试 (副本)");
  });
});
