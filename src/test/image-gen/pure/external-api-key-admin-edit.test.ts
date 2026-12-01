/**
 * 外部生图 · 代理商就地编辑（2026-12-01）
 *
 * 工作室报的是：「外部生图新增代理商后无法修改」。
 *
 * 当时这一页只有「新建 / 启用停用 / 删除」—— 名称、月配额、模板白名单创建完
 * 就再也改不了，而服务端的 `updateExternalApiKeyAdminAction` 明明支持这些字段。
 *
 * 这一组守住「编辑入口真的接上了」，而且**不开第二个弹窗**（工作室口味：
 * 配置在页面上直接处理）：
 *
 *   1. 行尾有「编辑」按钮
 *   2. 点开是**就地展开**的表单（不是 Modal）
 *   3. 保存走 update action，带 name / monthlyQuota / allowedMasks
 *   4. 打开编辑时把当前行的值灌进表单
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

const VIEW =
  "src/features/image-gen/admin/components/external-api-keys-admin-view.tsx";
const ACTIONS = "src/features/image-gen/admin/actions.ts";

describe("代理商就地编辑", () => {
  it("行尾有「编辑」按钮（Pencil 图标）", () => {
    const src = read(VIEW);
    expect(src).toContain("Pencil");
    expect(src).toContain("编辑");
    expect(src).toContain("handleStartEdit");
  });

  it("编辑是**就地展开**，不是第二个弹窗", () => {
    const src = read(VIEW);
    expect(src).toContain("editingKey?.id === k.id");
    // 编辑表单直接挂在列表行里
    expect(src).toContain("就地编辑");
    // 只有创建 / rawKey 两个 Modal，编辑没有自己的 Modal
    const modalCount = (src.match(/<Modal\b/g) ?? []).length;
    expect(modalCount).toBe(2);
  });

  it("打开编辑时把当前行的值灌进表单", () => {
    const src = read(VIEW);
    expect(src).toContain("editForm.setFieldsValue");
    expect(src).toContain("editingKey.allowedMasks.join");
  });

  it("保存走 update action，三个字段都带上", () => {
    const src = read(VIEW);
    expect(src).toContain("executeUpdateAsync");
    expect(src).toContain("name: values.name");
    expect(src).toContain("monthlyQuota: values.monthlyQuota");
    expect(src).toContain(
      "allowedMasks: parseMasksText(values.allowedMasksText)"
    );
  });

  it("服务端 update action 支持这几个字段", () => {
    const src = read(ACTIONS);
    expect(src).toContain("updateExternalApiKeyAdminAction");
    expect(src).toContain("updateExternalApiKeySchema");
    expect(src).toContain("monthlyQuota:");
    expect(src).toContain("allowedMasks:");
  });
});
