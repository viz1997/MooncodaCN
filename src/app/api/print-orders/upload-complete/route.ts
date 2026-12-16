/**
 * POST /api/print-orders/upload-complete —— 完成分片上传(2026-12-09)
 *
 * 客户端把每一片 PUT 完之后调这里:服务端**自己 `ListParts` 收 ETag**,
 * 再 `CompleteMultipartUpload`。
 *
 * ## 为什么不让客户端交 ETag
 *
 * 跨域响应里读 `ETag` 需要桶的 CORS 配 `Access-Control-Expose-Headers: ETag`
 * —— 那个配置我们这边改不了(凭据没有 `GetBucketCors` 权限)。服务端自己
 * `ListParts` 拿到的才是真的,顺带也防客户端伪造。
 *
 * ## 归属
 *
 * `objectKey` 必须是**调用者自己分区**里的键(跟建单校验同一个函数
 * `isOwnModelUrl`)。别人的键一律 403。
 */

import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  abortMultipartUpload,
  completeMultipartUpload,
  getObjectSize,
  getPublicUrl,
  isR2Configured,
  listUploadedParts,
} from "@/features/image-gen/lib/r2";
import { getPrintOrderUser } from "@/features/print-quote/lib/auth";
import { isOwnModelUrl } from "@/features/print-quote/lib/upload-key";
import { PRINT_MODEL_MAX_BYTES } from "@/features/print-quote/lib/upload-limits";
import { isNasStorageConfigured } from "@/features/print-quote/lib/nas-storage";
import {
  getNasUploadSession,
  isNasUploadComplete,
  transferNasUpload,
} from "@/features/print-quote/lib/nas-upload-store";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getClientIp,
  getRateLimitHeaders,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
/** ListParts + Complete + Head,30s 够 */
export const maxDuration = 60;

const bodySchema = z.object({
  objectKey: z.string().min(1).max(512),
  uploadId: z.string().min(1).max(1024),
  /** `nas` = 服务端临时文件转 NAS；默认 `r2` */
  storage: z.enum(["r2", "nas"]).optional(),
});

async function handle(request: NextRequest) {
  const ip = getClientIp(request);
  const rl = await checkRateLimit(ip, "upload");
  if (!rl.success) {
    return createRateLimitResponse(rl);
  }

  const user = await getPrintOrderUser();
  if (!user) {
    return NextResponse.json(
      { success: false, error: "请先登录", code: "UNAUTHORIZED" },
      { status: 401, headers: getRateLimitHeaders(rl) }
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

  const { objectKey, uploadId, storage = "r2" } = parsed.data;

  /* ---------------------------- NAS 模式 ---------------------------- */
  if (storage === "nas") {
    if (!isNasStorageConfigured()) {
      return NextResponse.json(
        { success: false, error: "NAS 未配置", code: "NAS_NOT_CONFIGURED" },
        { status: 503, headers: getRateLimitHeaders(rl) }
      );
    }
    const session = getNasUploadSession(uploadId, user.id);
    if (!session || session.objectKey !== objectKey) {
      return NextResponse.json(
        { success: false, error: "上传会话不存在", code: "SESSION_NOT_FOUND" },
        { status: 404, headers: getRateLimitHeaders(rl) }
      );
    }
    if (!isNasUploadComplete(session)) {
      return NextResponse.json(
        {
          success: false,
          error: "还有分片没传完",
          code: "NOTHING_UPLOADED",
          received: session.received.size,
          total: session.parts.length,
        },
        { status: 400, headers: getRateLimitHeaders(rl) }
      );
    }
    // 后台转存 NAS —— 170MB 可能几分钟,不能让 HTTP 请求挂着
    void transferNasUpload(session);
    return NextResponse.json(
      {
        success: true,
        status: "transferring",
        storage: "nas",
        uploadId: session.id,
      },
      { headers: getRateLimitHeaders(rl) }
    );
  }

  /* ---------------------------- R2 模式 ----------------------------- */
  if (!isR2Configured()) {
    return NextResponse.json(
      { success: false, error: "R2 未配置", code: "R2_NOT_CONFIGURED" },
      { status: 503, headers: getRateLimitHeaders(rl) }
    );
  }

  // 归属校验 —— 别人的键一律拒(跟建单同一条规则)
  if (!isOwnModelUrl(getPublicUrl(objectKey), objectKey, user.id)) {
    return NextResponse.json(
      { success: false, error: "这个文件不属于你", code: "FORBIDDEN" },
      { status: 403, headers: getRateLimitHeaders(rl) }
    );
  }

  try {
    const parts = await listUploadedParts({ objectKey, uploadId });
    if (parts.length === 0) {
      await abortMultipartUpload({ objectKey, uploadId }).catch(() => {});
      return NextResponse.json(
        { success: false, error: "一片都没传", code: "NOTHING_UPLOADED" },
        { status: 400, headers: getRateLimitHeaders(rl) }
      );
    }

    const totalBytes = parts.reduce((sum, part) => sum + part.size, 0);
    if (totalBytes > PRINT_MODEL_MAX_BYTES) {
      await abortMultipartUpload({ objectKey, uploadId }).catch(() => {});
      return NextResponse.json(
        { success: false, error: "文件超过上限", code: "TOO_LARGE" },
        { status: 400, headers: getRateLimitHeaders(rl) }
      );
    }

    await completeMultipartUpload({ objectKey, uploadId, parts });
    const size = await getObjectSize(objectKey);

    return NextResponse.json(
      {
        success: true,
        publicUrl: getPublicUrl(objectKey),
        objectKey,
        size,
      },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (err) {
    // 完成失败 —— 把任务收掉(分片留着会一直计费)
    await abortMultipartUpload({ objectKey, uploadId }).catch(() => {});
    const message = err instanceof Error ? err.message : "未知错误";
    return NextResponse.json(
      {
        success: false,
        error: `完成分片上传失败: ${message}`,
        code: "COMPLETE_FAILED",
      },
      { status: 502, headers: getRateLimitHeaders(rl) }
    );
  }
}

export const POST = withApiLogging(handle);
