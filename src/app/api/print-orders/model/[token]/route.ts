/**
 * GET /api/print-orders/model/[token] —— 模型下载(NAS 代理,2026-12-09)
 *
 * NAS 上的模型**不直接暴露**给顾客/工作室 —— 走本站代理:
 *
 * - token = HMAC(对象键),由服务端在转存成功后生成
 * - 拿到链接的人才能下载(跟 R2 公开链接同一个信任模型:链接本身就是凭据)
 * - 服务端用 WebDAV 凭据从 NAS 读,再流式返回给浏览器
 *
 * 链接长期有效(工作室可能过几天才下载),token 里没有过期时间。
 */

import { type NextRequest, NextResponse } from "next/server";

import {
  fetchNasObject,
  isNasStorageConfigured,
  verifyNasModelToken,
} from "@/features/print-quote/lib/nas-storage";
import { withApiLogging } from "@/lib/api-logger";

export const runtime = "nodejs";
/** 从 NAS 拉大文件再转发 —— 给足 5 分钟 */
export const maxDuration = 300;

async function handle(
  _request: NextRequest,
  ctx: { params: Promise<{ token: string }> }
) {
  if (!isNasStorageConfigured()) {
    return NextResponse.json(
      { success: false, error: "NAS 未配置", code: "NAS_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  const { token } = await ctx.params;
  const objectKey = verifyNasModelToken(decodeURIComponent(token));
  // 只接受我们自己的对象键形状 —— token 被伪造 / 篡改时这里返回 null
  if (!objectKey || !objectKey.startsWith("print-orders/")) {
    return NextResponse.json(
      { success: false, error: "链接无效", code: "INVALID_TOKEN" },
      { status: 404 }
    );
  }

  const upstream = await fetchNasObject(objectKey);
  if (!upstream) {
    return NextResponse.json(
      { success: false, error: "文件不存在", code: "NOT_FOUND" },
      { status: 404 }
    );
  }

  const fileName = objectKey.split("/").pop() ?? "model";
  const headers = new Headers();
  headers.set(
    "Content-Type",
    upstream.headers.get("content-type") ?? "application/octet-stream"
  );
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);
  headers.set(
    "Content-Disposition",
    `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );
  headers.set("Cache-Control", "private, max-age=0, no-store");

  return new Response(upstream.body, { headers });
}

export const GET = withApiLogging(handle);
