import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 「生成效果图后不小心关闭窗口后找不到对应的记录了」—— 2026-12-09
 *
 * 商城定制工坊的 AI 预览原来**只存在浏览器内存里**：关掉窗口那张图就
 * 再也找不回来了（R2 上还在，但没有记录指向它）。
 *
 * 这个文件守住这条链路的四个环节 —— 全是文件扫描，不碰 DB / 网络：
 *
 * 1. **落库** —— 生图接口写一条 `ai_preview`（异步任务带 task_id）
 * 2. **补落库** —— 轮询接口出图 / 失败时更新那一条（用户可能已经关了窗口）
 * 3. **找回来** —— `/account/ai-previews` 列表 + 头像下拉入口 + 工坊里的链接
 * 4. **迁移** —— 脚本幂等、不播种
 */

const ROOT = resolve(process.cwd());

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), "utf8");
}

const SCHEMA = read("src/db/schema.ts");
const STORE = read("src/features/storefront/lib/ai-preview-store.ts");
const TRANSFORM = read("src/app/api/store/ai/transform/route.ts");
const POLL = read("src/app/api/store/ai/transform/poll/route.ts");
const LIST_API = read("src/app/api/account/ai-previews/route.ts");
const PAGE = read(
  "src/app/[locale]/(marketing-atelier)/account/ai-previews/page.tsx"
);
const GALLERY = read(
  "src/features/storefront/components/ai-preview-gallery.tsx"
);
const HEADER = read(
  "src/features/marketing/components/storefront/wjp-store-header.tsx"
);
const WORKSHOP = read("src/features/storefront/components/custom-workshop.tsx");
const MODAL_STORE = read(
  "src/features/storefront/hooks/use-storefront-modal.ts"
);
const MIGRATION = read("scripts/apply-ai-preview-schema.ts");
const PKG = read("package.json");

describe("ai_preview 表", () => {
  it("建表 + 归属 / 上游任务号 / 效果图 / 状态都在", () => {
    expect(SCHEMA).toContain('pgTable(\n  "ai_preview"');
    expect(SCHEMA).toMatch(/"ai_preview"/);
    expect(SCHEMA).toMatch(/userId: text\("user_id"\)\.notNull\(\)/);
    expect(SCHEMA).toMatch(/taskId: text\("task_id"\)/);
    expect(SCHEMA).toMatch(/previewImageUrl: text\("preview_image_url"\)/);
    expect(SCHEMA).toContain("aiPreviewStatusValues");
  });

  it("按用户 + 时间查（列表），按 task_id 查（补落库）", () => {
    expect(SCHEMA).toContain("ai_preview_user_created_idx");
    expect(SCHEMA).toContain("ai_preview_task_id_idx");
  });
});

describe("落库", () => {
  it("生图接口写记录，异步任务把 task_id 带上", () => {
    expect(TRANSFORM).toContain("createAiPreview");
    expect(TRANSFORM).toMatch(/status: "processing"/);
    expect(TRANSFORM).toMatch(/taskId: submitted\.taskId/);
    // 记录失败不许打断生成
    expect(TRANSFORM).toContain("写预览记录失败");
  });

  it("轮询接口出图 / 失败时更新那一条", () => {
    expect(POLL).toContain("completeAiPreviewByTaskId");
    expect(POLL).toContain("failAiPreviewByTaskId");
  });
});

describe("找回来", () => {
  it("列表接口只查自己的，并且会顺手查上游", () => {
    expect(STORE).toContain("listUserAiPreviews");
    expect(STORE).toContain("eq(aiPreview.userId, userId)");
    expect(STORE).toContain("dispatchQueryImageTask");
    expect(STORE).toMatch(/RECONCILE_THROTTLE_MS\s*=\s*15_000/);
  });

  it("接口要登录（401）", () => {
    expect(LIST_API).toContain("getServerSession");
    expect(LIST_API).toContain("UNAUTHORIZED");
    expect(LIST_API).toContain("listUserAiPreviews");
  });

  it("页面在 /account/ai-previews，未登录跳登录页", () => {
    expect(
      existsSync(
        resolve(
          ROOT,
          "src/app/[locale]/(marketing-atelier)/account/ai-previews/page.tsx"
        )
      )
    ).toBe(true);
    expect(PAGE).toContain(
      'redirect("/sign-in?callbackUrl=/account/ai-previews")'
    );
    expect(PAGE).toContain("AiPreviewGallery");
  });

  it("头像下拉 + 工坊里都有入口", () => {
    expect(HEADER).toContain("/account/ai-previews");
    expect(HEADER).toContain("Sparkles");
    expect(WORKSHOP).toContain("/account/ai-previews");
  });

  it("列表里还有生成中的行就轮询", () => {
    expect(GALLERY).toContain("/api/account/ai-previews");
    expect(GALLERY).toMatch(/POLL_INTERVAL_MS\s*=\s*8000/);
    expect(GALLERY).toContain("hasProcessing");
  });

  it("「继续定制」带着原图/预览图/风格直接恢复到规格步骤", () => {
    expect(PAGE).toContain("getStorefrontProducts");
    expect(PAGE).toContain("products={products}");
    expect(GALLERY).toContain("resumeCustomize");
    expect(GALLERY).toContain("handleResume");
    expect(GALLERY).toContain("products.find");
    expect(GALLERY).toContain("uploadedImage: preview.originalImageUrl");
    expect(GALLERY).toContain("previewImageUrl: preview.previewImageUrl");
    expect(GALLERY).toContain("styleId: preview.styleId");

    expect(MODAL_STORE).toContain("customizeResume");
    expect(MODAL_STORE).toContain("resumeCustomize");
    expect(WORKSHOP).toContain("customizeResume");
    expect(WORKSHOP).toContain("customizeResume.previewImageUrl");
    expect(WORKSHOP).toContain("customizeResume.originalImageUrl");
    expect(WORKSHOP).toContain("customizeResume.uploadedImage");
    expect(WORKSHOP).toContain(
      'setPhase(styleMatches ? "configure" : "style")'
    );
    // 恢复时的原图是 R2 地址;重新生成前转回 data URL
    expect(WORKSHOP).toContain("imageSourceToDataUrl");
    expect(WORKSHOP).toContain("imageDataUrl,");
  });
});

describe("迁移脚本", () => {
  it("幂等、不播种", () => {
    expect(MIGRATION).toContain('CREATE TABLE IF NOT EXISTS "ai_preview"');
    expect(MIGRATION).toContain("CREATE INDEX IF NOT EXISTS");
    expect(MIGRATION).toContain("--dry-run");
    // 不播种任何一行
    expect(MIGRATION).not.toMatch(/INSERT\s+INTO/i);
  });

  it("登记了 pnpm 脚本", () => {
    expect(PKG).toContain('"migrate:apply-ai-preview"');
  });
});
