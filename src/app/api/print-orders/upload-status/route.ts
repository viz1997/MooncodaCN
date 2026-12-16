/**
 * GET /api/print-orders/upload-status —— 查询 NAS 转存进度(2026-12-09)
 *
 * 分片全部传完后,`upload-complete` 立刻返回 `transferring`,真正的 NAS 写入
 * 在后台跑(170MB 可能几分钟,不能让 HTTP 请求挂着)。客户端轮询这里:
 *
 * - `transferring` —— 还在写 NAS
 * - `done` —— 完成,`publicUrl` 可以拿去建单
 * - `failed` —— 失败,`error` 是原因(可重试)
 */

import { type NextRequest, NextResponse } from "next/server";

import { getPrintOrderUser } from "@/features/print-quote/lib/auth";
import { getNasUploadSession } from "@/features/print-quote/lib/nas-upload-store";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getClientIp,
  getRateLimitHeaders,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 15;

async function handle(request: NextRequest) {
  const ip = getClientIp(request);
  const rl = await checkRateLimit(ip, "polling");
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

  const uploadId = new URL(request.url).searchParams.get("uploadId");
  if (!uploadId) {
    return NextResponse.json(
      { success: false, error: "缺少 uploadId", code: "INVALID_INPUT" },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  const session = getNasUploadSession(uploadId, user.id);
  if (!session) {
    return NextResponse.json(
      { success: false, error: "上传会话不存在", code: "SESSION_NOT_FOUND" },
      { status: 404, headers: getRateLimitHeaders(rl) }
    );
  }

  return NextResponse.json(
    {
      success: true,
      status: session.status,
      publicUrl: session.publicUrl,
      objectKey: session.objectKey,
      size: session.size,
      error: session.error,
    },
    { headers: getRateLimitHeaders(rl) }
  );
}

export const GET = withApiLogging(handle);
