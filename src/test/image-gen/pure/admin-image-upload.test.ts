/**
 * 后台封面图上上传（2026-12-02）
 *
 * 工作室的要求：「后台管理的提示词、产品模板允许上传图片作为封面图」。
 *
 * 做法：一个共用的 `ImageUploadInput`（点击 / 拖拽上传 + 手动 URL + 预览 +
 * 移除），接到这几个表单上：
 *   - 提示词模板（gpt-image TemplateFormDialog）
 *   - 效果模板（ProductEffectForm）
 *   - 商品（ProductFormDialog）
 *   - 产品线（ProductLineFormDialog）
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const exists = (rel: string) => existsSync(join(ROOT, rel));

const UPLOAD_INPUT =
  "src/features/image-gen/admin/components/image-upload-input.tsx";

describe("封面上传组件", () => {
  it("存在，并且走 /api/public/upload", () => {
    expect(exists(UPLOAD_INPUT)).toBe(true);
    const src = read(UPLOAD_INPUT);
    expect(src).toContain("/api/public/upload");
    expect(src).toContain("useDropZone");
    expect(src).toContain("image/jpeg,image/png,image/webp");
    expect(src).toContain("5 * 1024 * 1024");
  });

  it("支持预览 / 手动 URL / 移除", () => {
    const src = read(UPLOAD_INPUT);
    expect(src).toContain("上传图片");
    expect(src).toContain("移除");
    expect(src).toContain("value");
    expect(src).toContain("onChange");
  });

  it("可以从资产库选择已有图片", () => {
    const src = read(UPLOAD_INPUT);
    expect(src).toContain("从资产库选择");
    expect(src).toContain("AdminAssetPickerDialog");
    const picker =
      "src/features/image-gen/admin/components/admin-asset-picker-dialog.tsx";
    expect(exists(picker)).toBe(true);
    expect(read(picker)).toContain("adminListFilesAction");
    expect(read(picker)).toContain("publicUrl");
    // 只列图片
    expect(read(picker)).toContain("isImage");
  });

  it("效果模板不再有积分定价（太复杂，已去掉）", () => {
    const src = read(
      "src/features/image-gen/admin/components/product-effect-form.tsx"
    );
    expect(src).not.toContain("定价（按规格加价）");
    expect(src).not.toContain("价格（分）");
    expect(src).not.toContain("priceRules");
    expect(src).not.toContain("updatePromptTemplatePricesAction");
  });

  it("四个表单都接上了", () => {
    const files = [
      "src/features/gpt-image/admin/components/template-form-dialog.tsx",
      "src/features/image-gen/admin/components/product-effect-form.tsx",
      "src/features/image-gen/admin/components/product-form-dialog.tsx",
      "src/features/image-gen/admin/components/product-line-form-dialog.tsx",
    ];
    for (const file of files) {
      const src = read(file);
      expect(src, `${file} 没接 ImageUploadInput`).toContain(
        "ImageUploadInput"
      );
      // 原来的「封面图 URL」输入框不该再直接摆一个裸 Input
      expect(src).not.toContain('label="封面图 URL"');
      expect(src).not.toContain('label="预览图 URL"');
    }
  });
});
