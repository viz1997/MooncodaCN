/**
 * 外部生图历史记录（2026-12-01）
 *
 * 工作室报的是：「外部生图的历史记录怎么没有」。
 *
 * 根因是一条链：
 *   1. 免登录页的任务是**匿名 job**（`userId = null`）
 *   2. `photo` 表是 NOT NULL 外键、只装「有归属用户」的结果 ⇒ 外部生图一条
 *      photo 都没落
 *   3. 唯一的列表接口是登录态 + photo 驱动的 ⇒ 免登录访客看不到
 *
 * 修法：历史从 `image_job.resultUrls` 出来，归属靠新加的
 * `image_job.external_key_id`。这一组把三处都钉死：
 *
 *   1. **写** —— submit 建单时写 `externalKeyId`（生产走 verify，dev 兜底解析）
 *   2. **读** —— `GET /api/image-gen/jobs` 按 `external_key_id` 查，只返回
 *      completed 的结果，只给展示字段
 *   3. **看** —— `/ext` 页面渲染「最近生成」，刷新 / 生成完成后重新拉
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
const SERVICE = "src/features/image-gen/lib/generation-service.ts";
const SUBMIT = "src/app/api/image-gen/submit/route.ts";
const LIST_ROUTE = "src/app/api/image-gen/jobs/route.ts";
const VIEW = "src/features/image-gen/components/ext-image-gen-view.tsx";
const MIGRATION = "scripts/apply-image-job-external-key-schema.ts";
const HELPER = "src/lib/require-external-api-key.ts";

// ============================================
// 1. 写 —— 归属列 + 建单时写入
// ============================================

describe("任务归属（写）", () => {
  it("image_job 有 external_key_id 列（可空）", () => {
    const src = read(SCHEMA);
    const start = src.indexOf("export const imageJob = pgTable");
    const next = src.indexOf("\nexport const", start + 10);
    const block = src.slice(start, next > 0 ? next : undefined);
    const line = block
      .split("\n")
      .find((l) => l.includes('externalKeyId: text("external_key_id")'));
    expect(line).toBeTruthy();
    // 可空 = 普通登录用户的任务没有归属，老任务也不回填
    expect(line).not.toContain("notNull");
  });

  it("createImageJob 接受并写入 externalKeyId", () => {
    const src = read(SERVICE);
    expect(src).toContain("externalKeyId?: string | null");
    expect(src).toContain("externalKeyId: externalKeyId ?? null");
  });

  it("submit 把凭据对应的 keyId 写进去（两种外部凭据同一个 keyId）", () => {
    const src = read(SUBMIT);
    expect(src).toContain("externalKeyId: externalKeyVerify?.ok");
    expect(src).toContain("externalKeyVerify.keyId");
    expect(src).toContain("resolveExternalCredentialKeyId(req)");
  });

  it("显式外部凭据 ⇒ 匿名 job（凭据优先于 session）", () => {
    const src = read(SUBMIT);
    expect(src).toContain("credentialKind ? null : sessionUserId");
  });

  it("dev 模式也解析归属（不是放行开关）", () => {
    const src = read(HELPER);
    expect(src).toContain(
      "export async function resolveExternalCredentialKeyId"
    );
    expect(src).toContain("classifyExternalCredential");
  });
});

// ============================================
// 2. 读 —— 历史列表接口
// ============================================

describe("历史列表接口（读）", () => {
  it("路由存在，且显式声明 runtime / maxDuration", () => {
    expect(exists(LIST_ROUTE)).toBe(true);
    const src = read(LIST_ROUTE);
    expect(src).toContain('export const runtime = "nodejs"');
    expect(src).toContain("export const maxDuration");
  });

  it("按 external_key_id 归属过滤（不是 userId / photo）", () => {
    const src = read(LIST_ROUTE);
    expect(src).toContain("eq(imageJob.externalKeyId, keyId)");
    // 注释里解释「为什么不用 photo」不算 —— 只看真的有没有查那张表
    expect(src).not.toContain("from(photo)");
    expect(src).not.toContain("eq(imageJob.userId");
  });

  it("只返回 completed 的结果，按时间倒序", () => {
    const src = read(LIST_ROUTE);
    expect(src).toContain('eq(imageJob.status, "completed")');
    expect(src).toContain("desc(imageJob.createdAt)");
  });

  it("只给展示字段（不返回 userId / prompt / taskId）", () => {
    const src = read(LIST_ROUTE);
    expect(src).toContain("resultUrls: imageJob.resultUrls");
    expect(src).not.toContain("userId: imageJob.userId");
    expect(src).not.toContain("prompt: imageJob.prompt");
    expect(src).not.toContain("taskId: imageJob.taskId");
  });

  it("没有代理商凭据 ⇒ 401（历史不跟浏览器 session 走）", () => {
    const src = read(LIST_ROUTE);
    expect(src).toContain("AUTH_REQUIRED");
    expect(src).toContain("requireExternalApiKey");
    expect(src).toContain("resolveExternalCredentialKeyId");
  });
});

// ============================================
// 3. 看 —— /ext 页面的历史栏
// ============================================

describe("免登录页的历史栏（看）", () => {
  it("页面拉历史接口", () => {
    const src = read(VIEW);
    expect(src).toContain("/api/image-gen/jobs?limit=");
    expect(src).toContain("x-api-key");
  });

  it("历史记录在右上角图标里按需打开（不再堆在页面里）", () => {
    const src = read(VIEW);
    expect(src).toContain('setPicker("history")');
    expect(src).toContain('picker === "history"');
    expect(src).toContain("历史记录");
    // 旧的常驻历史条文案没了
    expect(src).not.toContain("最近生成");
  });

  it("跳过当前这一单（避免同一批图出现两次）", () => {
    const src = read(VIEW);
    expect(src).toContain("job.id !== jobId");
  });

  it("生成完成后重新拉历史", () => {
    const src = read(VIEW);
    expect(src).toContain("void refreshHistory()");
  });

  it("历史读不到不影响生图（失败静默）", () => {
    const src = read(VIEW);
    const effectAt = src.indexOf("const refreshHistory");
    expect(effectAt).toBeGreaterThan(-1);
    expect(src.slice(effectAt, effectAt + 900)).toContain("catch");
  });
});

// ============================================
// 4. 迁移脚本 —— 只加列，不回填
// ============================================

describe("迁移脚本", () => {
  it("脚本存在，幂等，支持 dry-run", () => {
    expect(exists(MIGRATION)).toBe(true);
    const src = read(MIGRATION);
    expect(src).toContain("ADD COLUMN IF NOT EXISTS");
    expect(src).toContain("CREATE INDEX IF NOT EXISTS");
    expect(src).toContain("--dry-run");
  });

  it("不回填老任务（没有归属，补不出来）", () => {
    const src = read(MIGRATION);
    expect(src).not.toMatch(/UPDATE\s+"?image_job"?/i);
  });

  it("package.json 登记了迁移命令", () => {
    expect(read("package.json")).toContain(
      "migrate:apply-image-job-external-key"
    );
  });
});
