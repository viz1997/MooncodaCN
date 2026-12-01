/**
 * image-gen 工作台 + 外部 mp 通用 —— 推进并返回 imageJob 状态
 *
 * POST /api/image-gen/jobs/[jobId]/poll
 *
 * 2026-10-13 v2.1: 加双鉴权 (BA session OR x-api-key),让 mp 跟工作台共用
 * 同一份轮询端点。原本只接 BA session;新流程里 mp 拿到的 taskId 就是
 * imageJob.id(就是 path 里的 jobId),UUID v4 128-bit 熵不可枚举 = 凭证。
 *
 * 鉴权规则(2026-10-13 v2.1,**2026-12-01 改过顺序**):
 *   1) **显式外部凭据优先**(2026-12-01):带了 `mk_pub_…` / `eak_…`
 *      ⇒ 按外部凭据判定,只看匿名 job(见下面 2026-12-01 的说明)
 *   2) 无显式外部凭据 → BA session:session.user.id === job.userId
 *      (工作台原行为,零回归)
 *   3) 都没 → x-api-key 校验:通过后
 *      - job.userId IS NULL → 接受(匿名任务,任一合法 key 可读)
 *      - job.userId IS NOT NULL → 404(不告诉外部 key 此 job 存在)
 *   4) 都没:401
 *
 * 与 gpt-image /api/orders/[token]/poll 同语义:token / uuid 不可枚举即
 * 凭证,挂在 session 下不是必需。
 *
 * 与 /p/[token] /api/orders/[token]/poll 形态对称,方便后人对照。
 * Vercel 函数预算:HTTP 路由 maxDuration 显式可控。
 *
 * maxDuration: 60s
 *   推进本身只是 1 次上游 GET(≤8s)+ 1 次 DB 写(≤1s),30s 已够。
 *   设 60s 是为了和 /api/orders/[token]/poll 保持同一个安全冗余。
 */

import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";

import { db } from "@/db";
import { imageJob } from "@/db/schema";
import { getClientIp, logImageGen } from "@/features/image-gen";
import { advanceImageGenJob } from "@/features/image-gen/lib/generation-service";
import { toPublicJobView } from "@/features/image-gen/lib/poll-public-view";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getRateLimitHeaders,
} from "@/lib/rate-limit";
import { requireExternalApiKey } from "@/lib/require-external-api-key";

export const runtime = "nodejs";
export const maxDuration = 60;

async function postHandler(
  _req: NextRequest,
  ctx: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await ctx.params;
  if (!jobId) {
    return NextResponse.json(
      { success: false, error: "jobId 必填" },
      { status: 400 }
    );
  }

  // 限流:与 image-gen/submit 共享 ai 桶(防止恶意拿 key 狂轮询)
  const ip = getClientIp(_req.headers);
  const rl = await checkRateLimit(ip ?? "unknown", "ai");
  if (!rl.success) {
    return createRateLimitResponse(rl);
  }

  // ----------------------------------------------------------------------
  // 双鉴权 —— 先读 job(两路都要),再按 session / x-api-key 分支判断
  // ----------------------------------------------------------------------
  const found = await db.query.imageJob.findFirst({
    where: eq(imageJob.id, jobId),
    columns: { id: true, userId: true },
  });
  if (!found) {
    // 404 兜底:jobId 真的不存在。两条路都走这条(不区分内外)。
    return NextResponse.json(
      { success: false, error: "任务不存在" },
      { status: 404 }
    );
  }

  // 2026-12-01：鉴权顺序改成「**显式外部凭据优先于 session**」。
  //
  // 先问 requireExternalApiKey：它要么认出 `mk_pub_…` / `eak_…`（凭据优先），
  // 要么在**没带外部凭据**时才落到 BA session 那条。
  //
  // 为什么不能 session 优先：免登录页 `/ext/<代理商id>` 的访客可能恰好带着
  // 工作室的登录 cookie。session 优先 ⇒ ① 他会拿到「owner 投影」（多吐内部
  // 字段）② 他能读别人（工作室账号名下）的 job —— 但这跟「他是谁」无关，
  // 他是**以某个代理商身份**来的。
  //
  // 零回归：
  //   - 工作台 / /image-gen demo 页**不带头** ⇒ credentialKind=null ⇒
  //     仍走 session 分支（owner）；
  //   - 小程序带 `mk_pub_…`（本来就没有 session）⇒ 外部分支，跟改动前一致。
  const { verify, errorResponse, credentialKind, sessionUserId } =
    await requireExternalApiKey(_req, ip, rl);
  if (errorResponse) return errorResponse;

  // 2026-10-14:标记走的是哪条鉴权路径,决定 response shape —— owner 拿全行,
  // external 拿 toPublicJobView 投影(避免泄露上游 fingerprint + 内部字段)。
  let authMode: "owner" | "external" = "external";
  if (credentialKind) {
    // 路径 1:显式外部凭据 —— mp / 外部集成方 / 免登录页的代理商
    // requireExternalApiKey 已经校验过(不通过时它自己返 errorResponse),
    // 这里 verify 必定 ok;dev 关校验时 credentialKind 恒为 null,进不到这支。
    if (!verify?.ok) {
      return NextResponse.json(
        { success: false, error: "需要登录或 API Key" },
        { status: 401, headers: getRateLimitHeaders(rl) }
      );
    }
    // key 合法:仅在 job 是匿名(userId IS NULL)时放行
    if (found.userId !== null) {
      // 不告诉外部 key 此 job 存在(避免泄露 mp 之外的工作台 jobId)
      // 也不告诉其归谁所有 —— 统一 404
      logImageGen({
        event: "query",
        outcome: "failed",
        source: "public",
        model: "unknown",
        errorCode: "POLL_FORBIDDEN",
        errorMessage: `外部 API key ${verify.name} 尝试轮询有主 jobId=${jobId}`,
        ip,
      });
      return NextResponse.json(
        { success: false, error: "任务不存在" },
        { status: 404, headers: getRateLimitHeaders(rl) }
      );
    }
    // authMode 保持默认 "external"
  } else if (sessionUserId) {
    // 路径 2: BA session —— 工作台登录用户(原行为,零回归)
    if (found.userId !== sessionUserId) {
      // 不告诉前端"存在但无权",统一 404 防枚举(原逻辑保留)
      return NextResponse.json(
        { success: false, error: "任务不存在" },
        { status: 404 }
      );
    }
    authMode = "owner";
    // session owner 校验通过,落到下面统一推进逻辑
  } else {
    // 路径 3: 没 session、也没显式凭据 —— dev 关校验时 verify=null ⇒ 401
    if (!verify?.ok) {
      return NextResponse.json(
        { success: false, error: "需要登录或 API Key" },
        { status: 401, headers: getRateLimitHeaders(rl) }
      );
    }
    // key 合法但**不是**显式凭据的那一支(理论上不可达:认得的前缀都会被
    // classifyExternalCredential 认走)—— 同样只放行匿名 job
    if (found.userId !== null) {
      logImageGen({
        event: "query",
        outcome: "failed",
        source: "public",
        model: "unknown",
        errorCode: "POLL_FORBIDDEN",
        errorMessage: `外部 API key ${verify.name} 尝试轮询有主 jobId=${jobId}`,
        ip,
      });
      return NextResponse.json(
        { success: false, error: "任务不存在" },
        { status: 404, headers: getRateLimitHeaders(rl) }
      );
    }
  }

  try {
    // 推进(幂等:无 taskId / 终态时不动)
    const job = await advanceImageGenJob(jobId);
    // 2026-10-14:owner 路径返全行(零回归);external 路径用投影避免泄露
    // 上游 fingerprint(例 apimart request_id)+ 内部 model/prompt/cost。
    const jobView = authMode === "owner" ? job : toPublicJobView(job);

    return NextResponse.json(
      {
        success: true,
        data: {
          job: jobView,
        },
      },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (err) {
    console.error("[image-gen /poll] 推进失败", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "推进失败",
      },
      { status: 500 }
    );
  }
}

export const POST = withApiLogging(postHandler);
