/**
 * 定制工坊(3D 手办 · Custom Workshop)UI 口径(2026-12-22)
 *
 * 守住这一轮的三条要求:
 * 1. 风格步骤底栏摘要不再显示尺寸(只留「单人 · Q版 · 常规」= aiStyle.name)
 * 2. 不显示上传的图片文件名
 * 3. 上传图 / 原图 / 预览图可点击放大预览(zoomImage lightbox)
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const WORKSHOP = readFileSync(
  join(ROOT, "src/features/storefront/components/custom-workshop.tsx"),
  "utf8"
);

describe("定制工坊风格步骤底栏", () => {
  it("底栏摘要不再拼尺寸(只显示 aiStyle.name)", () => {
    expect(WORKSHOP).not.toContain("formatSizeWithInches(selectedSizeCm)} ·");
    // aiStyle?.name 摘要仍在
    expect(WORKSHOP).toContain("{aiStyle?.name}");
  });
});

describe("不显示图片文件名", () => {
  it("上传步 / 风格步都不渲染文件名占位", () => {
    expect(WORKSHOP).not.toContain("已上传图片");
    expect(WORKSHOP).not.toContain("未命名图片");
    expect(WORKSHOP).not.toContain("uploadedFileName ??");
  });
});

describe("图片点击放大预览", () => {
  it("有 zoomImage 状态与 lightbox 容器", () => {
    expect(WORKSHOP).toContain("const [zoomImage, setZoomImage]");
    expect(WORKSHOP).toContain('aria-label="图片预览"');
    expect(WORKSHOP).toContain("放大预览");
  });

  it("上传图 / 原图 / 预览图都能点开(≥3 处 setZoomImage 调用)", () => {
    const calls = WORKSHOP.match(/setZoomImage\(/g) ?? [];
    // 赋值声明不算调用:实际调用点 >= 4(上传步 + 原图 + 规格预览 + 确认两步)
    expect(calls.length).toBeGreaterThanOrEqual(4);
    expect(WORKSHOP).toContain("setZoomImage(uploadedImage)");
    expect(WORKSHOP).toContain("setZoomImage(previewUrl)");
    expect(WORKSHOP).toContain("setZoomImage(originalImageUrl)");
  });
});

describe("生图弹窗只能点关闭按钮关闭", () => {
  it("点遮罩 / 外部与按 Esc 不会关闭弹窗", () => {
    expect(WORKSHOP).toContain(
      "onInteractOutside={(event) => event.preventDefault()}"
    );
    expect(WORKSHOP).toContain(
      "onPointerDownOutside={(event) => event.preventDefault()}"
    );
    expect(WORKSHOP).toContain(
      "onEscapeKeyDown={(event) => event.preventDefault()}"
    );
  });

  it("右上角关闭按钮仍然能关掉弹窗", () => {
    expect(WORKSHOP).toContain('aria-label="关闭"');
    expect(WORKSHOP).toContain("onClick={() => setCustomize(null)}");
  });
});
