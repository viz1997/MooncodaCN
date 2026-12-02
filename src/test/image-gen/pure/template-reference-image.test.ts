/**
 * 提示词模板「默认参考图」（2026-12-02）
 *
 * 工作室的原话：「提示词模板需要支持配置参考图，就是默认带上参考图，这样的话
 * ai 生成就会参考我们提供的效果」。
 *
 * 这一组守住五件事：
 *
 *   1. **列在** —— `prompt_template.reference_image_url`（可空）
 *   2. **后台能配** —— 表单里有一个默认参考图字段（可上传 / 选资产 / 粘 URL）
 *   3. **读得到** —— templates 接口把 `referenceImageUrl` 带出去（/ext 页据此
 *      显示「参考图」徽标）
 *   4. **生成时自动带上** —— submit 路由把模板参考图排在用户参考图**前面**，
 *      且去重、用户参考图上限不变（外部 3 张 / 工作台 10 张）
 *   5. **迁移 / 命令 / 漂移映射** —— 幂等脚本、package.json、schema-drift 齐全
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function exists(rel: string): boolean {
  return existsSync(join(ROOT, rel));
}

const SCHEMA = "src/db/schema.ts";
const MIGRATION = "scripts/apply-prompt-template-reference-image-schema.ts";
const SUBMIT = "src/app/api/image-gen/submit/route.ts";
const TEMPLATES = "src/app/api/image-gen/templates/route.ts";
const ADMIN_FORM =
  "src/features/gpt-image/admin/components/template-form-dialog.tsx";
const ADMIN_SERVICES = "src/features/gpt-image/lib/admin-services.ts";
const VALIDATION = "src/features/gpt-image/lib/validation.ts";
const EXTRACT_VIEW = "src/features/image-gen/components/ext-image-gen-view.tsx";
const DRIFT = "src/features/shared/lib/schema-drift.ts";

describe("schema：prompt_template.reference_image_url", () => {
  it("列在 promptTemplate 上，且可空（老模板不带默认参考图）", () => {
    const src = read(SCHEMA);
    const start = src.indexOf("export const promptTemplate = pgTable");
    expect(start).toBeGreaterThan(-1);
    const next = src.indexOf("\nexport const", start + 10);
    const block = src.slice(start, next > 0 ? next : undefined);
    const line = block
      .split("\n")
      .find((l) =>
        l.includes('referenceImageUrl: text("reference_image_url")')
      );
    expect(line).toBeTruthy();
    expect(line).not.toContain("notNull");
  });
});

describe("迁移脚本", () => {
  it("幂等 / 可 dry-run / 不回填任何一行", () => {
    expect(exists(MIGRATION)).toBe(true);
    const src = read(MIGRATION);
    expect(src).toContain("ADD COLUMN IF NOT EXISTS");
    expect(src).toContain('"reference_image_url" text');
    expect(src).toContain("--dry-run");
    expect(src).toContain("printDatabaseTarget");
    // 不回填：脚本里不许有 UPDATE
    expect(src).not.toMatch(/UPDATE\s+"?prompt_template"?/i);
  });

  it("package.json 登记了命令", () => {
    expect(read("package.json")).toContain(
      '"migrate:apply-prompt-template-reference-image"'
    );
  });

  it("schema-drift 知道这一列该跑哪条命令（列映射 + 顺序表都在）", () => {
    const src = read(DRIFT);
    expect(src).toContain('"prompt_template.reference_image_url"');
    expect(src).toContain(
      '"pnpm migrate:apply-prompt-template-reference-image",'
    );
  });
});

describe("后台：模板表单能配默认参考图", () => {
  it("表单里有受控字段 + ImageUploadInput（上传 / 资产 / URL 三样都走组件）", () => {
    const src = read(ADMIN_FORM);
    expect(src).toContain("referenceImageUrl");
    expect(src).toContain('label="默认参考图（可选）"');
    expect(src).toContain("<ImageUploadInput");
    expect(src).toContain("value={referenceImageUrl}");
    expect(src).toContain("onChange={setReferenceImageUrl}");
    // 空串 ⇒ null（清掉默认参考图）
    expect(src).toContain(
      "referenceImageUrl: referenceImageUrl.trim() || null"
    );
  });

  it("编辑时把已有值加载回表单", () => {
    expect(read(ADMIN_FORM)).toContain(
      'setReferenceImageUrl(template.referenceImageUrl ?? "")'
    );
  });

  it("校验接受 URL / null / 省略", () => {
    const src = read(VALIDATION);
    expect(src).toContain(
      "referenceImageUrl: z.string().url().nullable().optional()"
    );
  });

  it("新增 / 更新 / 三个列表都带上这一列", () => {
    const src = read(ADMIN_SERVICES);
    expect(src).toContain("referenceImageUrl: input.referenceImageUrl ?? null");
    // 三个读取路径（列表 / 下单下拉 / 工作台）
    const hits = src
      .split("\n")
      .filter((l) => l.includes("referenceImageUrl: t.referenceImageUrl"));
    expect(hits.length).toBeGreaterThanOrEqual(3);
    // 更新参数类型里有它
    expect(src).toContain("referenceImageUrl: string | null | undefined;");
  });
});

describe("生成时自动带上模板参考图", () => {
  it("submit 路由在选了模板时取模板的 referenceImageUrl", () => {
    const src = read(SUBMIT);
    expect(src).toContain(
      "templateReferenceUrl = tmpl?.referenceImageUrl ?? null"
    );
  });

  it("模板参考图排在最前面，并跟用户参考图一起去重", () => {
    const src = read(SUBMIT);
    const at = src.indexOf("const refImageUrls = Array.from(");
    expect(at).toBeGreaterThan(-1);
    const block = src.slice(at, at + 400);
    expect(block).toContain("new Set([");
    expect(block).toContain(
      "templateReferenceUrl ? [templateReferenceUrl] : []"
    );
    expect(block).toContain("...userRefImageUrls");
  });

  it("用户参考图上限不变（外部 3 / 登录 10），模板那张不算在用户额度里", () => {
    const src = read(SUBMIT);
    expect(src).toContain("const maxUserRefs = credentialKind ? 3 : 10;");
    expect(src).toContain("userRefImageUrls.length > maxUserRefs");
    // 额度检查在合并模板参考图之前
    const limitAt = src.indexOf("userRefImageUrls.length > maxUserRefs");
    const mergeAt = src.indexOf("const refImageUrls = Array.from(");
    expect(limitAt).toBeGreaterThan(-1);
    expect(mergeAt).toBeGreaterThan(limitAt);
  });

  it("templates 接口把 referenceImageUrl 带出去（/ext 才能显示徽标）", () => {
    const src = read(TEMPLATES);
    expect(src).toContain("referenceImageUrl: true");
    expect(src).toContain("referenceImageUrl: tmpl?.referenceImageUrl ?? null");
  });

  it("/ext 页的模板类型有这一列，且选了带参考图的模板会提示", () => {
    const src = read(EXTRACT_VIEW);
    expect(src).toContain("referenceImageUrl?: string | null;");
    expect(src).toContain("t.referenceImageUrl");
    expect(src).toContain("参考图");
  });
});
