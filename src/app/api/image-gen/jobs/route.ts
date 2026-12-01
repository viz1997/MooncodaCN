/**
 * GET /api/image-gen/jobs —— 外部生图的「历史记录」
 *
 * ## 为什么需要这条接口
 *
 * 免登录页 `/ext/<代理商id>` 生成的任务是**匿名 job**(`userId = null`),
 * 而 `photo` 表是 NOT NULL 外键、只装「有归属用户」的结果 ⇒ 外部生图的每一次
 * 生成都进不了 `photo`。唯一的列表接口 `/api/image-gen/photos/list` 又是
 * **登录态 + photo 驱动**的 ⇒ 免登录访客一条历史都看不到。
 *
 * 但 `image_job.resultUrls` 本身就存着结果 URL ⇒ **历史可以从 job 表出来**。
 * 归属靠 `image_job.external_key_id`(2026-12-01 新增)—— 两种外部凭据
 * (`mk_pub_…` 明文 key / `eak_…` 代理商 id)共用同一个 keyId ⇒ 同一个代理商
 * 用链接和用 API Key 生成的,历史在**同一个地方**。
 *
 * ## 鉴权
 *
 * 只认**显式外部凭据**(`x-api-key: <代理商 id>` / `mk_pub_…`)。没有凭据、
 * 或者凭据校验不过 ⇒ 401 —— 历史是代理商维度的,不跟浏览器 session 走。
 *
 * ⚠️ 历史是**按代理商居中的**(同一个链接的所有访客共享这一份)。链接本身
 * 就是凭据,这是这一页的既有口径;不是按浏览器隔离的。
 *
 * ## 只返回「结果」
 *
 * 只查 `status = completed` 的任务(失败 / 进行中的没有图可看),按创建时间倒序。
 * 响应字段只给展示需要的几项 —— 不返回 userId / prompt / taskId 等内部字段。
 *
 * ## 查询参数
 *
 *   - `limit`：1-50，默认 24
 *   - `offset`：>= 0，默认 0
 *
 * maxDuration = 30s：单次 DB 查询。
 */

import { and, desc, eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";

import { db } from "@/db";
import { imageJob } from "@/db/schema";
import { getClientIp } from "@/features/image-gen";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getRateLimitHeaders,
} from "@/lib/rate-limit";
import {
  requireExternalApiKey,
  resolveExternalCredentialKeyId,
} from "@/lib/require-external-api-key";

export const runtime = "nodejs";
export const maxDuration = 30;

/** `resultUrls` 在 DB 里是 json<string[]>，兜一层防脏数据 */
function normalizeResultUrls(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((u): u is string => typeof u === "string" && !!u);
}

async function getHandler(req: NextRequest) {
  // 与 submit / poll 共用同一个「ai」限流桶
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(ip ?? "unknown", "ai");
  if (!rl.success) {
    return createRateLimitResponse(rl);
  }

  // 显式外部凭据优先 —— 免登录页的访客可能带着工作室的登录 cookie,
  // 不能让 session 改变「以哪个代理商身份看历史」这件事。
  const { verify, errorResponse } = await requireExternalApiKey(req, ip, rl);
  if (errorResponse) return errorResponse;

  // 生产路径 verify 已经严格校验过；dev 模式(EXTERNAL_API_KEY_REQUIRED=0)
  // 下 verify 为 null，再按显式凭据解析一次 —— 归属是事实，不是放行开关。
  const keyId = verify?.ok
    ? verify.keyId
    : await resolveExternalCredentialKeyId(req);
  if (!keyId) {
    return NextResponse.json(
      { success: false, error: "需要代理商凭据", code: "AUTH_REQUIRED" },
      { status: 401, headers: getRateLimitHeaders(rl) }
    );
  }

  // query 参数解析
  const { searchParams } = new URL(req.url);
  const limitParam = Number(searchParams.get("limit") ?? "24");
  const offsetParam = Number(searchParams.get("offset") ?? "0");
  const limit = Math.max(
    1,
    Math.min(50, Number.isFinite(limitParam) ? Math.floor(limitParam) : 24)
  );
  const offset = Math.max(
    0,
    Number.isFinite(offsetParam) ? Math.floor(offsetParam) : 0
  );

  try {
    const rows = await db
      .select({
        id: imageJob.id,
        status: imageJob.status,
        resultUrls: imageJob.resultUrls,
        maskId: imageJob.maskId,
        model: imageJob.model,
        createdAt: imageJob.createdAt,
      })
      .from(imageJob)
      .where(
        and(eq(imageJob.externalKeyId, keyId), eq(imageJob.status, "completed"))
      )
      .orderBy(desc(imageJob.createdAt))
      .limit(limit)
      .offset(offset);

    const jobs = rows.map((row) => ({
      id: row.id,
      status: row.status,
      resultUrls: normalizeResultUrls(row.resultUrls),
      maskId: row.maskId,
      model: row.model,
      createdAt: row.createdAt,
    }));

    return NextResponse.json(
      { success: true, data: { jobs } },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "获取历史记录失败",
      },
      { status: 500 }
    );
  }
}

export const GET = withApiLogging(getHandler);
