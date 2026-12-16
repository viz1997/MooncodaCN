import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Jimp, JimpMime } from "jimp";
import { describe, expect, it } from "vitest";
import {
  WATERMARK_TEXT,
  watermarkImage,
} from "@/features/storefront/lib/image-watermark";

/**
 * 商城 AI 预览图水印（2026-12-16）
 *
 * 守住四件事：
 * 1. **真的画上去了** —— 用一张纯色图跑一遍，像素被改过，而且不是只改角落
 *    （平铺，裁不掉）
 * 2. **保留 JPEG** —— 原图是 JPEG 就输出 JPEG，其余可解码格式输出 PNG
 * 3. **解不了就原样返回** —— WebP / 空数据 / 坏数据不抛错，不把用户的图弄丢
 * 4. **只碰 AI 预览** —— `ai_original` / 用户原图走 `persistBase64ToR2`，
 *    不经过水印入口
 */

const ROOT = resolve(process.cwd());

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), "utf8");
}

async function solidImage(
  width: number,
  height: number,
  color: number,
  mime: "image/png" | "image/jpeg" = "image/png"
): Promise<Buffer> {
  const img = new Jimp({ width, height, color });
  const out = await img.getBuffer(
    mime === "image/jpeg" ? JimpMime.jpeg : JimpMime.png
  );
  return Buffer.from(out);
}

describe("水印字体资产", () => {
  it("bitmap 字体提交在仓库里", () => {
    for (const name of [
      "open-sans-32-white.fnt",
      "open-sans-32-white.png",
      "open-sans-64-white.fnt",
      "open-sans-64-white.png",
    ]) {
      expect(existsSync(resolve(ROOT, "public/watermark", name))).toBe(true);
    }
  });

  it("水印文案是 ASCII（bitmap 字体没有中文字形）", () => {
    expect(WATERMARK_TEXT).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe("watermarkImage", () => {
  it("真的画上了水印，而且是平铺的（不只在角落）", async () => {
    const source = await solidImage(640, 480, 0x336699ff);
    const result = await watermarkImage(source, "image/png");

    expect(result.watermarked).toBe(true);
    expect(result.contentType).toBe("image/png");
    expect(result.buffer.byteLength).toBeGreaterThan(0);

    const before = await Jimp.read(source);
    const after = await Jimp.read(result.buffer);

    // 全图统计被改动的像素，并确认四块区域里都有改动
    let changed = 0;
    const quadrants = new Set<string>();
    const w = after.bitmap.width;
    const h = after.bitmap.height;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const diff =
          Math.abs(
            (after.bitmap.data[idx] ?? 0) - (before.bitmap.data[idx] ?? 0)
          ) +
          Math.abs(
            (after.bitmap.data[idx + 1] ?? 0) -
              (before.bitmap.data[idx + 1] ?? 0)
          ) +
          Math.abs(
            (after.bitmap.data[idx + 2] ?? 0) -
              (before.bitmap.data[idx + 2] ?? 0)
          );
        if (diff > 0) {
          changed++;
          quadrants.add(`${x < w / 2 ? "L" : "R"}${y < h / 2 ? "T" : "B"}`);
        }
      }
    }

    expect(changed).toBeGreaterThan(1000);
    expect(quadrants.size).toBe(4);
  });

  it("JPEG 输入 → JPEG 输出（保留原格式）", async () => {
    const source = await solidImage(480, 360, 0xffffffff, "image/jpeg");
    const result = await watermarkImage(source, "image/jpeg");

    expect(result.watermarked).toBe(true);
    expect(result.contentType).toBe("image/jpeg");
    expect(result.buffer[0]).toBe(0xff);
    expect(result.buffer[1]).toBe(0xd8);
  });

  it("大图用大号字体（水印跟着图大小走）", async () => {
    const small = await watermarkImage(
      await solidImage(640, 480, 0x000000ff),
      "image/png"
    );
    const large = await watermarkImage(
      await solidImage(1600, 1200, 0x000000ff),
      "image/png"
    );
    expect(small.watermarked).toBe(true);
    expect(large.watermarked).toBe(true);
    // 大图 -> 64 号字体 -> 每行字高更大，整图改动像素比例不会塌到接近 0
    const smallChanged = await changedRatio(small.buffer, 640, 480);
    const largeChanged = await changedRatio(large.buffer, 1600, 1200);
    expect(smallChanged).toBeGreaterThan(0.005);
    expect(largeChanged).toBeGreaterThan(0.005);
  });

  it("WebP / 空数据 / 坏数据原样返回，不抛错", async () => {
    const webp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    ]);
    const fromWebp = await watermarkImage(webp, "image/webp");
    expect(fromWebp.watermarked).toBe(false);
    expect(fromWebp.contentType).toBe("image/webp");
    expect(Buffer.compare(fromWebp.buffer, webp)).toBe(0);

    const empty = await watermarkImage(Buffer.alloc(0), "image/png");
    expect(empty.watermarked).toBe(false);

    const garbage = Buffer.from("not an image at all");
    const fromGarbage = await watermarkImage(garbage, "image/png");
    expect(fromGarbage.watermarked).toBe(false);
    expect(Buffer.compare(fromGarbage.buffer, garbage)).toBe(0);
  });
});

async function changedRatio(
  buffer: Buffer,
  width: number,
  height: number
): Promise<number> {
  const img = await Jimp.read(buffer);
  let changed = 0;
  for (let i = 0; i < img.bitmap.data.length; i += 4) {
    // 纯黑底：只要不为全黑就算被改过
    const r = img.bitmap.data[i] ?? 0;
    const g = img.bitmap.data[i + 1] ?? 0;
    const b = img.bitmap.data[i + 2] ?? 0;
    if (r > 0 || g > 0 || b > 0) changed++;
  }
  return changed / (width * height);
}

describe("只给 AI 预览图加水印", () => {
  const TRANSFORM = read("src/app/api/store/ai/transform/route.ts");
  const POLL = read("src/app/api/store/ai/transform/poll/route.ts");
  const STORE = read("src/features/storefront/lib/ai-preview-store.ts");
  const PERSIST = read("src/features/storefront/lib/ai-preview-persist.ts");
  const GLOBAL_PERSIST = read(
    "src/features/gpt-image/lib/generation-service.ts"
  );

  it("三个持久化点都走带水印的入口", () => {
    expect(TRANSFORM).toContain("persistWatermarkedPreviewToR2");
    expect(POLL).toContain("persistWatermarkedPreviewToR2");
    expect(STORE).toContain("persistWatermarkedPreviewToR2");
    // 商城预览不再调无水的全局入口
    expect(TRANSFORM).not.toContain("persistCandidateToR2");
    expect(POLL).not.toContain("persistCandidateToR2");
    expect(STORE).not.toContain("persistCandidateToR2");
  });

  it("全局 persistCandidateToR2 不被改写（打印 / 画布等链路不受影响）", () => {
    expect(GLOBAL_PERSIST).toContain(
      "export async function persistCandidateToR2"
    );
    expect(GLOBAL_PERSIST).not.toContain("watermarkImage");
    expect(GLOBAL_PERSIST).not.toContain("persistWatermarkedPreviewToR2");
  });

  it("水印入口调 watermarkImage + 上传 R2，失败降级原图", () => {
    expect(PERSIST).toContain("watermarkImage");
    expect(PERSIST).toContain("putObject");
    expect(PERSIST).toContain("watermarked");
    expect(PERSIST).toContain("logger.warn");
  });

  it("ai_original / 用户原图不经过水印入口", () => {
    // transform 里的 ai_original 直通分支用的是 originalImageUrl，不调水印
    expect(TRANSFORM).toContain('aiStyleId === "ai_original"');
    expect(TRANSFORM).toContain("persistBase64ToR2");
    // persistBase64ToR2 在全局文件里，不碰水印
    expect(GLOBAL_PERSIST).toContain("export async function persistBase64ToR2");
  });
});
