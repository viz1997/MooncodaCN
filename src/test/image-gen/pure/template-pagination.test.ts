/**
 * 提示词模板管理页分页口径(2026-12-21)
 *
 * 守住:page/pageSize 的脏输入兜底、上限、总页数算法。
 * 纯函数直接测,不起数据库。
 */

import { describe, expect, it } from "vitest";

import {
  normalizeTemplatePage,
  TEMPLATE_PAGE_SIZE_DEFAULT,
  TEMPLATE_PAGE_SIZE_MAX,
  templatePageCount,
} from "@/features/gpt-image/lib/template-pagination";

describe("模板分页参数归一化", () => {
  it("缺省走每页 12 条,第 1 页", () => {
    expect(TEMPLATE_PAGE_SIZE_DEFAULT).toBe(12);
    expect(normalizeTemplatePage(undefined, undefined)).toEqual({
      page: 1,
      pageSize: 12,
    });
  });

  it("数字 + URL 字符串都认", () => {
    expect(normalizeTemplatePage(3, 24)).toEqual({ page: 3, pageSize: 24 });
    expect(normalizeTemplatePage("3", "24")).toEqual({
      page: 3,
      pageSize: 24,
    });
  });

  it("page 至少 1 —— 0 / 负数 / NaN / 乱字符串都回到 1", () => {
    for (const raw of [0, -5, Number.NaN, "abc", "", null, undefined]) {
      expect(normalizeTemplatePage(raw).page).toBe(1);
    }
  });

  it("pageSize 夹在 [1, 100] —— 防止一次把全表拉回来", () => {
    expect(TEMPLATE_PAGE_SIZE_MAX).toBe(100);
    expect(normalizeTemplatePage(1, 0).pageSize).toBe(1);
    expect(normalizeTemplatePage(1, -3).pageSize).toBe(1);
    expect(normalizeTemplatePage(1, 1000).pageSize).toBe(100);
    expect(normalizeTemplatePage(1, "9999").pageSize).toBe(100);
  });

  it("小数向下取整", () => {
    expect(normalizeTemplatePage(2.9, 12.8)).toEqual({
      page: 2,
      pageSize: 12,
    });
  });
});

describe("总页数", () => {
  it("空列表也算 1 页,不出现 0 页", () => {
    expect(templatePageCount(0, 12)).toBe(1);
    expect(templatePageCount(-1, 12)).toBe(1);
    expect(templatePageCount(Number.NaN, 12)).toBe(1);
  });

  it("向上取整", () => {
    expect(templatePageCount(80, 12)).toBe(7);
    expect(templatePageCount(24, 12)).toBe(2);
    expect(templatePageCount(25, 12)).toBe(3);
  });
});
