/**
 * GET /api/account/ai-previews —— 我的 AI 预览记录（2026-12-09）
 *
 * 列表页 `/account/ai-previews` 的**轮询**接口：页面里只要还有 `processing`
 * 的行，就每 8 秒打一次这里，等上游出图。
 *
 * ## 为什么不用 server action
 *
 * 轮询要拿 JSON、要跟页面渲染分开 —— 一个 GET 接口最直接。页面首屏仍然走
 * RSC 直接查库（不经过这里），这里只服务「还在生成中的那几条」。
 *
 * ## 顺手查单
 *
 * `listUserAiPreviews()` 内部会对 `processing` 的行**顺手问一次上游**
 * （按 `updatedAt` 节流 15 秒）—— 用户关窗口时任务还在跑，重新打开列表就
 * 能把它收回来。
 *
 * ## 鉴权
 *
 * 必须有会话。列表只查自己的（查询里带 `user_id`）。
 */

import { NextResponse } from "next/server";

import { listUserAiPreviews } from "@/features/storefront/lib/ai-preview-store";
import { withApiLogging } from "@/lib/api-logger";
import { getServerSession } from "@/lib/auth/server";

export const runtime = "nodejs";
/** 最多 3 次上游查单 + 可能的 R2 落盘 */
export const maxDuration = 60;

async function handle() {
  const session = await getServerSession();
  if (!session?.user) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "请先登录" },
      { status: 401 }
    );
  }

  const previews = await listUserAiPreviews(session.user.id, 30);
  return NextResponse.json({ previews });
}

export const GET = withApiLogging(handle);
