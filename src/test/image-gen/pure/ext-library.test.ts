/**
 * 代理商免登录页的资产库（2026-12-02）
 *
 * 工作室的要求：「记住上传的参考图，方便以后引用和复用历史参考图」+
 * 「代理商新增自定义提示词并记录，方便复用」。
 *
 * - `GET / POST /api/image-gen/library`
 * - 两张表按 `external_key_id` 归属
 * - 页面上传 / 引用时自动记图；提示词可保存为常用提示词并点击填入
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const exists = (rel: string) => existsSync(join(ROOT, rel));

const ROUTE = "src/app/api/image-gen/library/route.ts";
const VIEW = "src/features/image-gen/components/ext-image-gen-view.tsx";
const SCHEMA = "src/db/schema.ts";
const MIGRATION = "scripts/apply-external-library-schema.ts";

describe("资产库接口", () => {
  it("路由存在，显式 runtime / maxDuration", () => {
    expect(exists(ROUTE)).toBe(true);
    const src = read(ROUTE);
    expect(src).toContain('export const runtime = "nodejs"');
    expect(src).toContain("export const maxDuration");
  });

  it("只认外部凭据，归属写 external_key_id", () => {
    const src = read(ROUTE);
    expect(src).toContain("requireExternalApiKey");
    expect(src).toContain("resolveExternalCredentialKeyId");
    expect(src).toContain("externalKeyId: keyId");
    expect(src).toContain("AUTH_REQUIRED");
  });

  it("参考图按 (key,url) 去重，提示词按内容 hash 去重", () => {
    const src = read(ROUTE);
    expect(src).toContain("onConflictDoNothing");
    expect(src).toContain("externalReferenceImage.externalKeyId");
    expect(src).toContain("externalReferenceImage.url");
    expect(src).toContain('createHash("sha256")');
    expect(src).toContain("onConflictDoUpdate");
    expect(src).toContain("externalPrompt.contentHash");
  });

  it("GET 返回历史参考图和常用提示词", () => {
    const src = read(ROUTE);
    expect(src).toContain("images");
    expect(src).toContain("prompts");
    expect(src).toContain("externalReferenceImage");
    expect(src).toContain("externalPrompt");
  });
});

describe("页面上复用资产库", () => {
  it("资产库按需加载（打开对应弹窗才拉取）", () => {
    const src = read(VIEW);
    expect(src).toContain("/api/image-gen/library");
    expect(src).toContain("refreshLibrary");
    expect(src).toContain('if (picker === "images" || picker === "prompts")');
    expect(src).toContain('if (picker === "history")');
  });

  it("上传 / 引用参考图时自动记住", () => {
    const src = read(VIEW);
    expect(src).toContain("rememberLibraryImage");
    expect(src).toContain("rememberLibraryImage(json.url as string)");
    expect(src).toContain("void rememberLibraryImage(url)");
  });

  it("可以保存当前提示词，并在弹窗里选择常用提示词", () => {
    const src = read(VIEW);
    expect(src).toContain("handleSavePrompt");
    expect(src).toContain('picker === "prompts"');
    expect(src).toContain("setPrompt(item.content)");
  });

  it("历史参考图在弹窗里点一下加进当前参考图", () => {
    const src = read(VIEW);
    expect(src).toContain('picker === "images"');
    expect(src).toContain('title="历史参考图"');
    expect(src).toContain("addReferenceUrl(item.url)");
  });

  it("三个历史入口都是图标 + 弹窗，不直接堆在页面上", () => {
    const src = read(VIEW);
    expect(src).toContain("ExtPickerModal");
    expect(src).toContain('setPicker("images")');
    expect(src).toContain('setPicker("prompts")');
    expect(src).toContain('setPicker("history")');
  });
});

describe("schema + 迁移", () => {
  it("两张表都在 schema 里", () => {
    const src = read(SCHEMA);
    expect(src).toContain('"external_reference_image"');
    expect(src).toContain('"external_prompt"');
    expect(src).toContain('contentHash: text("content_hash")');
  });

  it("迁移脚本存在且幂等、不播种", () => {
    expect(exists(MIGRATION)).toBe(true);
    const src = read(MIGRATION);
    expect(src).toContain("CREATE TABLE IF NOT EXISTS");
    expect(src).toContain("CREATE UNIQUE INDEX IF NOT EXISTS");
    expect(src).toContain("--dry-run");
    expect(src).not.toMatch(/INSERT\s+INTO/i);
  });

  it("package.json / schema-drift 都登记了", () => {
    expect(read("package.json")).toContain("migrate:apply-external-library");
    const drift = read("src/features/shared/lib/schema-drift.ts");
    expect(drift).toContain("external_reference_image");
    expect(drift).toContain("external_prompt");
  });
});
