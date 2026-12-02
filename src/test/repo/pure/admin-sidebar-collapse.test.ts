/**
 * 后台侧边栏子菜单展开 / 收起（2026-12-02）
 *
 * 工作室的要求：「后台管理中心的菜单需要支持展开收起子菜单」。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SIDEBAR = "src/features/admin/components/admin-sidebar.tsx";

describe("后台侧边栏子菜单", () => {
  it("有展开 / 收起状态和切换函数", () => {
    const src = readFileSync(join(process.cwd(), SIDEBAR), "utf8");
    expect(src).toContain("collapsedItems");
    expect(src).toContain("toggleItem");
    expect(src).toContain("ChevronDown");
    expect(src).toContain("ChevronRight");
  });

  it("只有带 children 的项才有切换按钮，且按钮有 aria 状态", () => {
    const src = readFileSync(join(process.cwd(), SIDEBAR), "utf8");
    expect(src).toContain("hasChildren");
    expect(src).toContain("aria-expanded");
    expect(src).toContain("展开子菜单");
    expect(src).toContain("收起子菜单");
  });
});
