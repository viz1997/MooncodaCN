/**
 * image-gen 任务推进 Cron Job API（2026-12-09）
 *
 * ## 为什么需要它
 *
 * `/image-gen` 的任务是「提交到上游 → 前端轮询推进」两段式：
 * 前端打 `/api/image/task/[id]`，那条路由查上游并把结果落库。
 * **用户关掉页面 / 轮询超时之后，就没有任何人推进了** ——
 * 上游其实已经出图，`image_job` 却永远停在 `processing`。
 *
 * 2026-12-09 线上实测：上游耗时 4 分 51 秒，前端 POLL_TIMEOUT 5 分钟，
 * 正好卡在边界上 → 用户看到「生成超时」，图其实已经好了。
 *
 * 本 job 定期扫描 `processing` + 有 `taskId` 的任务，调
 * `advanceImageGenJob()`（跟前端轮询**同一份逻辑**）落库。
 *
 * ## 鉴权
 *
 * 与 `/api/jobs/credits/expire` / `/api/jobs/orders/advance` 一致：
 * `Authorization: Bearer <CRON_SECRET>`。
 *
 * ## 只扫最近 24 小时
 *
 * 老任务上游早就过期（查询只会报错），没必要每分钟去打一轮。
 */

import { and, asc, eq, gt, isNotNull } from "drizzle-orm";
import { headers } from "next/headers";
import { NextResponse } from "next/server";

import { db } from "@/db";
import { imageJob } from "@/db/schema";
import { advanceImageGenJob } from "@/features/image-gen/lib/generation-service";
import { withApiLogging } from "@/lib/api-logger";
import { logError, logWarn } from "@/lib/logger";

export const runtime = "nodejs";
export const maxDuration = 60;

/** 单次最多推进多少个 —— 一次上游查询 ≤ 8s，30 个够用且不会超时 */
const BATCH_LIMIT = 30;

/** 只推进最近 24 小时内创建的任务 */
const LOOKBACK_MS = 24 * 60 * 60 * 1000;

function validateCronSecret(authHeader: string | null): boolean {
  if (!authHeader) return false;
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    logWarn("CRON_SECRET environment variable is not set");
    return false;
  }
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : authHeader;
  return token === cronSecret;
}

/**
 * POST /api/jobs/image-jobs/advance
 *
 * 推进所有在途 image-gen 任务（processing + 有 taskId）。
 */
export const POST = withApiLogging(async () => {
  const headersList = await headers();
  if (!validateCronSecret(headersList.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const since = new Date(Date.now() - LOOKBACK_MS);
    const rows = await db
      .select({ id: imageJob.id })
      .from(imageJob)
      .where(
        and(
          eq(imageJob.status, "processing"),
          isNotNull(imageJob.taskId),
          gt(imageJob.createdAt, since)
        )
      )
      .orderBy(asc(imageJob.createdAt))
      .limit(BATCH_LIMIT);

    let advanced = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        // 与前端轮询 /api/image/task/[id] 走同一个函数：
        // 查上游 → updateImageJobFromTaskResult → 再读一次
        await advanceImageGenJob(row.id);
        advanced += 1;
      } catch (error) {
        failed += 1;
        // 单条失败不影响其它任务 —— 下一轮接着试
        logError(error, { scope: "cron.image-jobs.advance", jobId: row.id });
      }
    }

    return NextResponse.json({
      success: true,
      scanned: rows.length,
      advanced,
      failed,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logError(error, { scope: "cron.image-jobs.advance" });
    return NextResponse.json(
      { success: false, error: "推进失败" },
      { status: 500 }
    );
  }
});
