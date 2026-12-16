/**
 * POST /api/print-orders/upload-abort —— 放弃分片上传(2026-12-09)
 *
 * 客户端上传中途失败 / 用户取消时调这里,把已经传上去的分片清掉 ——
 * 不然 R2 会一直为这些分片计费。
 *
 * **幂等**:任务已经完成 / 不存在,也返回成功(清理是尽力而为)。
 */

import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  abortMultipartUpload,
  getPublicUrl,
  isR2Configured,
} from "@/features/image-gen/lib/r2";
import { getPrintOrderUser } from "@/features/print-quote/lib/auth";
import { isOwnModelUrl } from "@/features/print-quote/lib/upload-key";
import {
  abortNasUploadSession,
  getNasUploadSession,
} from "@/features/print-quote/lib/nas-upload-store";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getClientIp,
  getRateLimitHeaders,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 30;

const bodySchema = z.object({
  objectKey: z.string().min(1).max(512),
  uploadId: z.string().min(1).max(1024),
  /** `nas` = 删服务端临时会话；默认 `r2` */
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
      { success: false, error: "参数不合法", code: "INVALID_INPUT" },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  const { objectKey, uploadId, storage = "r2" } = parsed.data;

  if (storage === "nas") {
    const session = getNasUploadSession(uploadId, user.id);
    if (session) await abortNasUploadSession(session);
    return NextResponse.json(
      { success: true },
      { headers: getRateLimitHeaders(rl) }
    );
  }

  if (!isR2Configured()) {
    return NextResponse.json(
      { success: false, error: "R2 未配置", code: "R2_NOT_CONFIGURED" },
      { status: 503, headers: getRateLimitHeaders(rl) }
    );
  }

  if (!isOwnModelUrl(getPublicUrl(objectKey), objectKey, user.id)) {
    return NextResponse.json(
      { success: false, error: "这个文件不属于你", code: "FORBIDDEN" },
      { status: 403, headers: getRateLimitHeaders(rl) }
    );
  }

  // 尽力而为 —— 任务已经不存在(R2 404)也算清理成功
  await abortMultipartUpload({ objectKey, uploadId }).catch(() => {});

  return NextResponse.json(
    { success: true },
    { headers: getRateLimitHeaders(rl) }
  );
}

export const POST = withApiLogging(handle);
