/**
 * POST /api/print-orders/upload-url —— 打印订单模型文件的 R2 预签名上传 URL
 *
 * 语义跟 `/api/public/upload-url` 一样:先签 URL,客户端把文件 raw binary
 * PUT 到 R2,服务端不碰字节。
 *
 * ## 两种模式
 *
 * - `multipart: false`(默认)—— 单次 PUT,≤ 80MB 的小文件
 * - `multipart: true` —— **分片上传**(2026-12-09):大模型每片 8MB,断了只
 *   重传一片。原因:Cloudflare 对单次请求有 100MB 上传限制,170MB 的模型一次
 *   PUT 会 `net::ERR_CONNECTION_CLOSED`
 *
 * ## 为什么不走 BFF 上传
 *
 * Vercel serverless function 的请求体上限是 4.5MB。3D 模型(尤其是带
 * 全彩纹理的 zip)轻松超过这个数,走 `/api/public/upload` 那条 multer 通道
 * 必然 413。所以必须直传。
 *
 * ## 白名单
 *
 * 只接受 3D 模型格式,别的一律不签 —— 否则这个端点就变成「任意文件
 * 托管」,R2 公网桶可不是什么好地方。
 *
 * Content-Type 统一用 `application/octet-stream`:它参与 R2 签名,客户端
 * 必须原样带回,固定成一个值最省事(不同浏览器对 .obj 给什么 mime 并不
 * 一致)。
 *
 * 2026-11-01:要登录,并且签出来的对象键**按用户分区**
 * (`print-orders/<用户作用域>/…`)—— 下单时只能引用自己分区里的文件。
 */

import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  abortMultipartUpload,
  createMultipartUpload,
  getPublicUrl,
  isR2Configured,
  presignUpload,
  presignUploadPart,
} from "@/features/image-gen/lib/r2";
import { getPrintOrderUser } from "@/features/print-quote/lib/auth";
import { buildPrintOrderObjectKey } from "@/features/print-quote/lib/upload-key";
import {
  isAllowedPrintModelExtension,
  MULTIPART_PARTS_EXPIRES_SECONDS,
  MULTIPART_PART_SIZE_BYTES,
  planMultipartParts,
  PRINT_MODEL_ALLOWED_EXTENSIONS,
  PRINT_MODEL_CONTENT_TYPE,
  PRINT_MODEL_MAX_BYTES,
  isAllowedPrintAssetContentType,
  shouldUseMultipart,
} from "@/features/print-quote/lib/upload-limits";
import { isNasStorageConfigured } from "@/features/print-quote/lib/nas-storage";
import { createNasUploadSession } from "@/features/print-quote/lib/nas-upload-store";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getClientIp,
  getRateLimitHeaders,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
/** 建任务 + 签分片(最多几十片) —— 30s 留足 */
export const maxDuration = 30;

/** 单次 PUT 的签名有效期(秒) —— 10 分钟 */
const EXPIRES_IN = 600;

const bodySchema = z.object({
  /** 文件名(只取扩展名用) */
  fileName: z.string().min(1).max(255),
  /** 文件字节数 */
  size: z.number().int().positive().max(PRINT_MODEL_MAX_BYTES),
  /**
   * 大文件走**分片上传**(2026-12-09)
   *
   * 不传 = 单次 PUT(≤ 80MB 的小文件走这条)。
   */
  multipart: z.boolean().optional(),
  /** ODM 物料包成员的内容类型，用于 PUT 签名；非物料包沿用统一二进制类型。 */
  contentType: z.string().max(100).optional(),
});

async function handle(request: NextRequest) {
  const ip = getClientIp(request);

  const rl = await checkRateLimit(ip, "upload");
  if (!rl.success) {
    return createRateLimitResponse(rl);
  }

  // 打印服务要登录 —— 签 URL 等于给桶发一张写权限的通行证,不能匿名发
  const user = await getPrintOrderUser();
  if (!user) {
    return NextResponse.json(
      { success: false, error: "请先登录", code: "UNAUTHORIZED" },
      { status: 401, headers: getRateLimitHeaders(rl) }
    );
  }

  if (!isR2Configured() && !isNasStorageConfigured()) {
    return NextResponse.json(
      {
        success: false,
        error: "文件存储未配置",
        code: "R2_NOT_CONFIGURED",
      },
      { status: 503, headers: getRateLimitHeaders(rl) }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "请求体非法", code: "BAD_BODY" },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "参数不合法",
        code: "INVALID_INPUT",
        issues: parsed.error.issues,
      },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  // 扩展名白名单 —— 取最后一段,兼容 "model.tar.gz" 这种双扩展名
  if (/[\\/]/.test(parsed.data.fileName)) {
    return NextResponse.json({ success: false, error: "文件名无效", code: "INVALID_INPUT" }, { status: 400 });
  }
  const rawExt = parsed.data.fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!isAllowedPrintModelExtension(rawExt)) {
    return NextResponse.json(
      {
        success: false,
        error: `格式不支持,仅 ${PRINT_MODEL_ALLOWED_EXTENSIONS.join(" / ")}`,
        code: "INVALID_TYPE",
      },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  // 对象键按用户分区 —— 下单时只能引用自己目录下的文件
  const objectKey = buildPrintOrderObjectKey(user.id, rawExt);
  if (!isAllowedPrintAssetContentType(rawExt, parsed.data.contentType)) {
    return NextResponse.json({ success: false, error: "资源类型无效", code: "INVALID_TYPE" }, { status: 400 });
  }
  const contentType = parsed.data.contentType ?? PRINT_MODEL_CONTENT_TYPE;

  try {
    /*
     * NAS 模式(2026-12-09):配了 NAS_WEBDAV_URL 就走这条路。
     *
     * 浏览器分片 PUT 到**本站** `/api/print-orders/upload-chunk`,服务端先落
     * 临时文件;全部到齐后由后台转存 NAS。NAS 凭据只在服务器上。
     */
    if (isNasStorageConfigured()) {
      const session = await createNasUploadSession({
        userId: user.id,
        objectKey,
        size: parsed.data.size,
        contentType,
        ...(shouldUseMultipart(parsed.data.size)
          ? { partSize: MULTIPART_PART_SIZE_BYTES }
          : {}),
      });
      const parts = session.parts.map((part) => ({
        mode: "multipart" as const,
        storage: "nas" as const,
        objectKey,
        uploadId: session.id,
        partNumber: part.partNumber,
        start: part.start,
        size: part.size,
        url: `/api/print-orders/upload-chunk?uploadId=${encodeURIComponent(
          session.id
        )}&partNumber=${part.partNumber}`,
      }));
      return NextResponse.json(
        {
          success: true,
          mode: "multipart",
          storage: "nas",
          objectKey,
          uploadId: session.id,
          partSize: session.partSize,
          partCount: parts.length,
          parts,
          maxBytes: PRINT_MODEL_MAX_BYTES,
          expiresIn: MULTIPART_PARTS_EXPIRES_SECONDS,
        },
        { headers: getRateLimitHeaders(rl) }
      );
    }

    // 服务端自己决定要不要分片(客户端不再自己算门限)
    const useMultipart =
      parsed.data.multipart ?? shouldUseMultipart(parsed.data.size);

    if (useMultipart) {
      /*
       * 分片上传(2026-12-09):大模型走这条路。
       *
       * 建任务 + 把每一片的 PUT URL 一次签好(8MB/片,十几到几十片),
       * 客户端并发上传;完成时服务端自己 ListParts 收 ETag(浏览器跨域读
       * 不到 ETag,除非桶配了 Expose-Headers —— 不等那个配置)。
       */
      const plan = planMultipartParts(parsed.data.size);
      if (plan.length === 0 || plan.length > 10_000) {
        return NextResponse.json(
          {
            success: false,
            error: "文件大小不合法",
            code: "INVALID_INPUT",
          },
          { status: 400, headers: getRateLimitHeaders(rl) }
        );
      }

      const { uploadId } = await createMultipartUpload({
        objectKey,
        contentType,
      });

      try {
        const parts = await Promise.all(
          plan.map(async (part) => ({
            mode: "multipart" as const,
            storage: "r2" as const,
            objectKey,
            publicUrl: getPublicUrl(objectKey),
            uploadId,
            partNumber: part.partNumber,
            start: part.start,
            size: part.size,
            url: await presignUploadPart({
              objectKey,
              uploadId,
              partNumber: part.partNumber,
              contentLength: part.size,
              expiresIn: MULTIPART_PARTS_EXPIRES_SECONDS,
            }),
          }))
        );

        return NextResponse.json(
          {
            success: true,
            mode: "multipart",
            storage: "r2",
            objectKey,
            publicUrl: getPublicUrl(objectKey),
            uploadId,
            partSize: MULTIPART_PART_SIZE_BYTES,
            partCount: parts.length,
            parts,
            maxBytes: PRINT_MODEL_MAX_BYTES,
            expiresIn: MULTIPART_PARTS_EXPIRES_SECONDS,
          },
          { headers: getRateLimitHeaders(rl) }
        );
      } catch (err) {
        // 签分片失败 —— 把刚建的任务收掉,别留分片垃圾
        await abortMultipartUpload({ objectKey, uploadId }).catch(() => {});
        throw err;
      }
    }

    // 单文件与分片都按本次声明的资源类型签名。
    const presigned = await presignUpload({
      objectKey,
      contentType,
      expiresIn: EXPIRES_IN,
      // 把声明的字节数签进签名里 —— 客户端必须原样带回 Content-Length,
      // 否则 R2 拒收。这样「声明 1KB、实际传 1GB」这条路就堵死了
      contentLength: parsed.data.size,
    });
    return NextResponse.json(
      {
        success: true,
        mode: "single",
        storage: "r2",
        uploadUrl: presigned.uploadUrl,
        publicUrl: presigned.publicUrl,
        objectKey: presigned.objectKey,
        headers: presigned.headers,
        maxBytes: PRINT_MODEL_MAX_BYTES,
        expiresIn: EXPIRES_IN,
      },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "未知错误";
    return NextResponse.json(
      {
        success: false,
        error: `签名失败: ${msg}`,
        code: "PRESIGN_FAILED",
      },
      { status: 500, headers: getRateLimitHeaders(rl) }
    );
  }
}

export const POST = withApiLogging(handle);
