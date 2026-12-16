/**
 * 商城 AI 预览图水印（2026-12-16）
 *
 * 目的：生成的 AI 效果图是我们的产出的预览件，需要带品牌水印，防止被
 * 直接拿去别处滥用 / 冒充原图。
 *
 * ## 口径
 *
 * - **只给 AI 生成的效果图加水印** —— 用户上传的原始图、`ai_original`
 *   直通（不改图）都不碰。
 * - 水印是**重复平铺的半透明白字 + 深色投影**（`Mooncoda | aimake3d.com`），
 *   铺满整张图而不是只放角落 —— 只放角落可以被一裁了之，平铺裁不干净。
 * - **尽量保留原格式**：JPEG → JPEG，其余可解码格式 → PNG。jimp 默认
 *   解码器不含 WebP；碰到解不了的格式**原样返回**（`watermarked: false`），
 *   绝不因为加水印失败而把用户的图弄丢。
 * - 字体是仓库里自带的 bitmap 字体（`public/watermark/open-sans-*.fnt`），
 *   不用系统字体、不用联网。bitmap 字体只有 ASCII 字形，所以水印文案是
 *   英文 + 域名，别改成中文。
 */

import { join } from "node:path";

import imageType from "image-type";
import { Jimp, JimpMime, loadFont, measureText } from "jimp";

/** 水印文案（bitmap 字体只认 ASCII） */
export const WATERMARK_TEXT = "Mooncoda | aimake3d.com";

/** 白色主体 / 深色投影的透明度 */
const TEXT_OPACITY = 0.45;
const SHADOW_OPACITY = 0.35;
/** 投影相对文字的偏移（像素） */
const SHADOW_OFFSET = 2;

type FontVariant = "32" | "64";

const FONT_FILES: Record<FontVariant, string> = {
  "32": "open-sans-32-white.fnt",
  "64": "open-sans-64-white.fnt",
};

type LoadedFont = Awaited<ReturnType<typeof loadFont>>;

const fontCache = new Map<string, LoadedFont>();

function defaultFontDir(): string {
  return join(process.cwd(), "public", "watermark");
}

async function loadWatermarkFont(
  variant: FontVariant,
  fontDir: string
): Promise<LoadedFont> {
  const cacheKey = `${fontDir}:${variant}`;
  const cached = fontCache.get(cacheKey);
  if (cached) return cached;
  const font = await loadFont(join(fontDir, FONT_FILES[variant]));
  fontCache.set(cacheKey, font);
  return font;
}

export interface WatermarkOptions {
  /** 水印文案（默认 WATERMARK_TEXT） */
  text?: string;
  /** 字体目录（默认 `process.cwd()/public/watermark`） */
  fontDir?: string;
}

export interface WatermarkedImage {
  buffer: Buffer;
  contentType: string;
  /** 是否真的画上了水印；false 表示原样返回（格式解不了 / 非法图片） */
  watermarked: boolean;
}

/** 生成一张单行文字贴图（白字或纯黑投影），并按 opacity 缩放 alpha */
function buildTextSprite(
  font: LoadedFont,
  text: string,
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
  opacity: number
) {
  const sprite = new Jimp({ width, height, color: 0x00000000 });
  sprite.print({ font, x: 0, y: 0, text });
  const data = sprite.bitmap.data;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    if (alpha === 0) continue;
    data[i] = color.r;
    data[i + 1] = color.g;
    data[i + 2] = color.b;
    data[i + 3] = Math.round(alpha * opacity);
  }
  return sprite;
}

/**
 * 给一张图片加水印，返回处理后的字节。
 *
 * 失败时**不抛错** —— 原样返回输入字节并标 `watermarked: false`，由调用方
 * 决定是否记日志（生成的图不能因为水印库 / 字体出问题而丢掉）。
 */
export async function watermarkImage(
  input: Uint8Array | Buffer,
  contentType: string,
  options: WatermarkOptions = {}
): Promise<WatermarkedImage> {
  const originalBuffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const originalContentType = contentType || "image/png";

  const unchanged: WatermarkedImage = {
    buffer: originalBuffer,
    contentType: originalContentType,
    watermarked: false,
  };

  if (originalBuffer.byteLength === 0) return unchanged;

  // magic-byte 嗅探真实格式（上游 Content-Type 不可信）
  let detectedMime: string | null = null;
  try {
    const detected = await imageType(originalBuffer);
    detectedMime = detected?.mime ?? null;
  } catch {
    detectedMime = null;
  }

  // jimp 默认解码器不含 WebP / SVG —— 不硬转，原样返回
  if (
    detectedMime === "image/webp" ||
    detectedMime === "image/svg+xml" ||
    detectedMime === null
  ) {
    return unchanged;
  }

  let image: Awaited<ReturnType<typeof Jimp.read>>;
  try {
    image = await Jimp.read(originalBuffer);
  } catch {
    return unchanged;
  }

  const width = image.bitmap.width;
  const height = image.bitmap.height;
  if (width <= 0 || height <= 0) return unchanged;

  try {
    const variant: FontVariant = width >= 1400 ? "64" : "32";
    const fontDir = options.fontDir ?? defaultFontDir();
    const font = await loadWatermarkFont(variant, fontDir);
    const text = options.text ?? WATERMARK_TEXT;

    const textWidth = Math.max(1, measureText(font, text));
    const lineHeight = Math.max(1, font.common.lineHeight);
    const spriteWidth = textWidth;
    const spriteHeight = lineHeight;

    const white = buildTextSprite(
      font,
      text,
      spriteWidth,
      spriteHeight,
      { r: 255, g: 255, b: 255 },
      TEXT_OPACITY
    );
    const shadow = buildTextSprite(
      font,
      text,
      spriteWidth,
      spriteHeight,
      { r: 0, g: 0, b: 0 },
      SHADOW_OPACITY
    );

    const overlay = new Jimp({
      width,
      height,
      color: 0x00000000,
    });

    // 平铺排布：横向 / 纵向留出间距，奇数行错开半格（砖墙式），铺满整张图。
    const gapX = Math.round(spriteHeight * 2.4);
    const stepX = spriteWidth + gapX;
    const stepY = Math.round(spriteHeight * 4.2);
    const startY = Math.round(spriteHeight * 0.4);

    let row = 0;
    for (let y = startY; y < height; y += stepY) {
      const offsetX = row % 2 === 0 ? -Math.round(spriteWidth / 3) : 0;
      for (let x = offsetX; x < width; x += stepX) {
        overlay.composite(shadow, x + SHADOW_OFFSET, y + SHADOW_OFFSET);
        overlay.composite(white, x, y);
      }
      row++;
    }

    image.composite(overlay, 0, 0);

    const isJpeg = detectedMime === "image/jpeg";
    const outputBuffer = isJpeg
      ? await image.getBuffer(JimpMime.jpeg, { quality: 90 })
      : await image.getBuffer(JimpMime.png);

    return {
      buffer: Buffer.from(outputBuffer),
      contentType: isJpeg ? "image/jpeg" : "image/png",
      watermarked: true,
    };
  } catch {
    return unchanged;
  }
}
