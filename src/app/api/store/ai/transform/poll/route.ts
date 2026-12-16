/**
 * POST /api/store/ai/transform/poll —— 轮询 apimart 异步生图任务（2026-12-09）
 *
 * ## 为什么单独一个接口
 *
 * 2026-12-09 起商城的 AI 预览改走 **apimart**（wellapi/lingting 的 key 已失效）。
 * apimart 是异步的：`/api/store/ai/transform` 只回 `taskId`，实测 4~5 分钟出图
 * ⇒ 前端每 3 秒打一次这里，出了图再取 URL。
 *
 * ## 出图后落到 R2
 *
 * apimart 回的 URL 是**临时**的 ⇒ 用 `persistWatermarkedPreviewToR2` 拉回来
 * 加上品牌水印再存 R2，返回的 `previewImageUrl` 是我们自己的长期地址
 * （购物袋 / 订单里也用它）。2026-12-16 起商城 AI 预览图一律带水印。
 *
 * ## 鉴权
 *
 * 必须登录（跟 transform 一致）—— 每次轮询都会打一次上游，匿名不许白嫖。
 */

import { NextResponse } from "next/server";
import { z } from "zod";

import { dispatchQueryImageTask } from "@/features/image-gen/lib/image-models/adapters";
import type { ImageModelId } from "@/features/image-gen/lib/image-models/types";
import { persistWatermarkedPreviewToR2 } from "@/features/storefront/lib/ai-preview-persist";
import {
  completeAiPreviewByTaskId,
  failAiPreviewByTaskId,
} from "@/features/storefront/lib/ai-preview-store";
import { withApiLogging } from "@/lib/api-logger";
import { getServerSession } from "@/lib/auth/server";

export const runtime = "nodejs";
/** 一次上游 GET（≤8s）+ 可能的一次 R2 落盘（≤30s） */
export const maxDuration = 60;

const pollInputSchema = z.object({
  taskId: z.string().min(1).max(200),
  model: z
    .enum(["apimart_gpt_image", "apimart_gpt_image_sunburst"])
    .default("apimart_gpt_image"),
});

async function handle(request: Request) {
  const session = await getServerSession();
  if (!session?.user) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "请先登录" },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "请求体不是合法 JSON" },
      { status: 400 }
    );
  }

  const parsed = pollInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_INPUT",
        message: "taskId 必填，model 必须是 apimart 模型",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { taskId, model } = parsed.data;

  try {
    const result = await dispatchQueryImageTask(model as ImageModelId, taskId);

    if (result.status === "completed") {
      const upstreamUrl = result.images?.[0]?.url;
      if (!upstreamUrl) {
        // 上游说完成却没给地址 —— 重试也没用，记一条失败，别让它永远转圈
        try {
          await failAiPreviewByTaskId(taskId, "上游返回了空 url");
        } catch {
          // 记录更新失败不影响这个响应
        }
        return NextResponse.json(
          { status: "failed", error: "上游返回了空 url" },
          { status: 502 }
        );
      }
      // 临时 URL → R2 长期地址
      const previewImageUrl = await persistWatermarkedPreviewToR2(
        upstreamUrl,
        `transform_${taskId}`,
        0
      );
      // 补落预览记录 —— 用户可能已经关掉窗口，列表页照样能找回来
      try {
        await completeAiPreviewByTaskId(taskId, previewImageUrl);
      } catch (error) {
        console.error("[store/ai/transform/poll] 更新预览记录失败", error);
      }
      return NextResponse.json({ status: "completed", previewImageUrl });
    }

    if (result.status === "failed") {
      // 2026-12-16：上游查询临时失败（超时 / 网络抖动 / 5xx）—— 任务还在上游
      // 跑着，回「还在处理中」让前端下一轮再问；**不**把预览记录标成失败
      // （以前一次抖动就把记录误杀，用户刷新列表看到一条假失败）。
      if (result.retryable) {
        return NextResponse.json({ status: "processing" });
      }
      const message = result.error ?? "AI 生成失败";
      try {
        await failAiPreviewByTaskId(taskId, message);
      } catch {
        // 记录更新失败不影响这个响应
      }
      return NextResponse.json(
        { status: "failed", error: message },
        { status: 502 }
      );
    }

    return NextResponse.json({ status: result.status });
  } catch (error) {
    return NextResponse.json(
      {
        status: "failed",
        error: error instanceof Error ? error.message : "查询上游任务失败",
      },
      { status: 502 }
    );
  }
}

export const POST = withApiLogging(handle);
