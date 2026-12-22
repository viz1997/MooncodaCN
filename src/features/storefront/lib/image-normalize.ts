"use client";

/**
 * 上传图片归一化 —— 保证送进 `/api/store/ai/transform` 的 data URL
 * 一定是服务端认得的 png / jpeg / webp。
 *
 * ## 为什么需要（2026-12-22）
 *
 * 服务端 schema 的正则只收 `data:image/(png|jpeg|jpg|webp);base64,`，
 * 但客户端只判断 `file.type.startsWith("image/")` ——
 * **HEIC（iPhone 原生）、GIF、AVIF、BMP 都能过客户端这道门**，
 * 然后在服务端被正则拒掉，回一句看不懂的
 * 「imageDataUrl 必须 data URL + aiStyleId + productTypeCode」。
 * 用户看到的是「AI 转换失败」，实际上照片一点问题都没有。
 *
 * ## 做法
 *
 * 1. 已经在白名单里的格式（jpeg / png / webp）→ 原样放行，零开销。
 * 2. 其它格式 → 用 canvas 解码后重新编码成 JPEG。
 *    - HEIC 这类浏览器根本解不开的格式 → 抛错，调用方给一句人话提示
 *      （"请另存为 JPG / PNG 再上传"），而不是让用户对着 400 发呆。
 * 3. 顺便按长边 2560 缩一下，避免超大图把 base64 撑爆。
 *
 * 纯前端，不依赖 node 内置模块（浏览器端可跑）。
 */

/** 服务端 `imageDataUrl` 正则认得的 MIME 白名单 */
export const ACCEPTED_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/** 归一化后的长边上限（与 `image-client-resize` 一致） */
const MAX_LONG_EDGE = 2560;

export class ImageNormalizeError extends Error {
  /** 用户该看到的话（中文） */
  readonly userMessage: string;
  constructor(message: string, userMessage: string) {
    super(message);
    this.name = "ImageNormalizeError";
    this.userMessage = userMessage;
  }
}

function isAccepted(mime: string): boolean {
  return (ACCEPTED_IMAGE_MIMES as readonly string[]).includes(mime);
}

function loadImage(objectUrl: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = "async";
  img.src = objectUrl;
  if (typeof img.decode === "function") {
    return img.decode().then(
      () => img,
      () =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          img.onload = () => resolve(img);
          img.onerror = () =>
            reject(
              new ImageNormalizeError(
                "IMAGE_DECODE_FAILED",
                "这张图片浏览器读不出来（多半是 iPhone 的 HEIC 原图），请另存为 JPG 或 PNG 再上传"
              )
            );
        })
    );
  }
  return new Promise<HTMLImageElement>((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new ImageNormalizeError(
          "IMAGE_DECODE_FAILED",
          "这张图片浏览器读不出来（多半是 iPhone 的 HEIC 原图），请另存为 JPG 或 PNG 再上传"
        )
      );
  });
}

function encodeJpeg(
  img: HTMLImageElement,
  width: number,
  height: number
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new ImageNormalizeError(
      "CANVAS_UNAVAILABLE",
      "当前浏览器不支持图片处理，请换一张 JPG / PNG 图片"
    );
  }
  // PNG 透明底转 JPEG 必须先铺白，否则透明区变黑
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(
            new ImageNormalizeError(
              "ENCODE_FAILED",
              "图片转换失败了，请换一张 JPG / PNG 图片"
            )
          );
          return;
        }
        resolve(blob);
      },
      "image/jpeg",
      0.92
    );
  });
}

/**
 * 把任意浏览器能解码的图片转成「服务端一定认得」的 File。
 *
 * 白名单内的格式原样返回（`resized: false`）。
 * 其它格式 → canvas 重新编码为 JPEG（`resized: true`）。
 * 解不开（HEIC 等）→ throw `ImageNormalizeError`，`userMessage` 是给用户看的中文。
 */
export async function normalizeUploadImage(file: File): Promise<{
  file: File;
  resized: boolean;
}> {
  if (isAccepted(file.type)) {
    return { file, resized: false };
  }

  const objectUrl = URL.createObjectURL(file);
  let img: HTMLImageElement;
  try {
    img = await loadImage(objectUrl);
  } catch (err) {
    if (err instanceof ImageNormalizeError) throw err;
    throw new ImageNormalizeError(
      "IMAGE_DECODE_FAILED",
      "这张图片浏览器读不出来，请另存为 JPG 或 PNG 再上传"
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;
  if (!srcW || !srcH) {
    throw new ImageNormalizeError(
      "IMAGE_DECODE_FAILED",
      "这张图片浏览器读不出来，请另存为 JPG 或 PNG 再上传"
    );
  }

  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const blob = await encodeJpeg(img, width, height);

  const baseName = file.name.replace(/\.[^.]+$/, "") || "upload";
  return {
    file: new File([blob], `${baseName}.jpg`, { type: "image/jpeg" }),
    resized: true,
  };
}
