/**
 * PUT /api/print-orders/upload-chunk —— NAS 分片上传(2026-12-09)
 *
 * 浏览器把 8MB 一片 PUT 到这里;服务端按 `partNumber` 算偏移,写进临时文件。
 * 全部到齐后 `/api/print-orders/upload-complete` 再转存 NAS。
 *
 * 鉴权:登录 + 会话归属(别人的 uploadId 查出来是 null ⇒ 404)。
 */

import { type NextRequest, NextResponse } from "next/server";

import { getPrintOrderUser } from "@/features/print-quote/lib/auth";
import {
  getNasUploadSession,
  writeNasUploadPart,
} from "@/features/print-quote/lib/nas-upload-store";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getClientIp,
  getRateLimitHeaders,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
/** 一片 8MB,60s 够 */
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const ip = getClientIp(request);
  // 一个 300MB 文件 38 片(8MB/片),并发 3、每片最多重试 3 次 ——
  // 用专门的桶(240/min),不用 upload(30/min)
  const rl = await checkRateLimit(ip, "printUploadChunk");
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

  const url = new URL(request.url);
  const uploadId = url.searchParams.get("uploadId");
  const partNumberRaw = url.searchParams.get("partNumber");
  const partNumber = Number(partNumberRaw);
  if (
    !uploadId ||
    !partNumberRaw ||
    !Number.isInteger(partNumber) ||
    partNumber < 1
  ) {
    return NextResponse.json(
      { success: false, error: "参数不合法", code: "INVALID_INPUT" },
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

  let data: Buffer;
  try {
    data = Buffer.from(await request.arrayBuffer());
  } catch {
    return NextResponse.json(
      { success: false, error: "读取分片失败", code: "INVALID_INPUT" },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  try {
    await writeNasUploadPart(session, partNumber, data);
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "写入分片失败",
        code: "CHUNK_FAILED",
      },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  return NextResponse.json(
    {
      success: true,
      received: session.received.size,
      total: session.parts.length,
    },
    { headers: getRateLimitHeaders(rl) }
  );
}

export const PUT = withApiLogging(handle);
