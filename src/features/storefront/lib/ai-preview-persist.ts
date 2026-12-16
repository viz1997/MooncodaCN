/**
 * 商城 AI 预览图落 R2（带水印，2026-12-16）
 *
 * 跟 `persistCandidateToR2` 同签名（上游临时 URL → 下载 → 加水印 → 上传 R2
 * → 返回永久地址），但**只给商城的 AI 预览图用**。全局那份
 * `persistCandidateToR2` 还被打印订单 / 画布等链路共用 —— 那些不是商城
 * 预览图，不该被这次的水印改动波及，所以另起一个入口而不是改全局函数。
 *
 * `ai_original` 直通（不调 AI）和用户上传的原图走 `persistBase64ToR2`，
 * **不经过这里**，因此不带水印。
 */

import { randomBytes } from "node:crypto";

import { isR2Configured, putObject } from "@/features/image-gen/lib/r2";
import { logger } from "@/lib/logger";

import { watermarkImage } from "./image-watermark";

function extensionFor(contentType: string): string {
  if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  return "png";
}

/**
 * 下载上游临时图 → 加品牌水印 → 上传 R2，返回永久 URL。
 *
 * 下载 / R2 失败照常抛错（跟 `persistCandidateToR2` 一个语义，由调用方
 * 决定怎么处理）；水印本身失败则降级为保存原图，不把用户的图弄丢。
 */
export async function persistWatermarkedPreviewToR2(
  upstreamUrl: string,
  orderId: string,
  imageIdx: number
): Promise<string> {
  if (!isR2Configured()) {
    throw new Error("R2 未配置：效果图无法持久化");
  }

  const res = await fetch(upstreamUrl, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(`下载上游效果图失败：HTTP ${res.status} ${res.statusText}`);
  }

  const fetchedContentType = res.headers.get("content-type") ?? "image/png";
  const sourceBody = new Uint8Array(await res.arrayBuffer());
  if (sourceBody.byteLength === 0) {
    throw new Error("上游返回空 body");
  }

  const processed = await watermarkImage(sourceBody, fetchedContentType);
  if (!processed.watermarked) {
    logger.warn(
      {
        orderId,
        imageIdx,
        contentType: fetchedContentType,
      },
      "商城 AI 预览图水印未生效（格式不可解码或水印失败），已按原图保存"
    );
  }

  const contentType = processed.contentType;
  const ext = extensionFor(contentType);
  const objectKey = `gpt-image/results/${orderId}/${imageIdx}-${Date.now()}-${randomBytes(4).toString("hex")}.${ext}`;

  const persistedUrl = await putObject({
    objectKey,
    body: processed.buffer,
    contentType,
  });

  logger.info(
    {
      orderId,
      imageIdx,
      bytes: processed.buffer.byteLength,
      objectKey,
      watermarked: processed.watermarked,
    },
    "商城 AI 预览图已转存 R2"
  );

  return persistedUrl;
}
