/**
 * 商城 AI 预览记录 —— 服务端读写（2026-12-09）
 *
 * ## 为什么要有这一层
 *
 * 商城定制页生成的 AI 预览原来只存在浏览器内存里：用户生成完**不小心关掉
 * 窗口**，那张图就找不回来了（R2 上还在，但没有记录指向它）。
 *
 * 现在每次生成都落一条 `ai_preview`，列表页 `/account/ai-previews` 读它。
 *
 * ## 关窗口时任务还在跑怎么办
 *
 * apimart 是**异步**的（实测 4~5 分钟出图）。`listUserAiPreviews()` 会对
 * `processing` 的行**顺手查一次上游**：
 *   - 出图了 ⇒ 拉回 R2 + 落库，用户打开列表就能看到
 *   - 上游说失败 ⇒ 标 failed
 *
 * 查单按 `updatedAt` **节流 15 秒**（列表页会轮询这个接口，每一轮都打上游
 * 会把额度打光）。查单失败**不抛错** —— 列表照常显示「生成中」。
 *
 * ## 只读自己的
 *
 * 所有查询都带 `user_id`，别人的记录查出来是 null（跟订单同一口径）。
 */

import { randomBytes } from "node:crypto";

import { and, desc, eq, lt } from "drizzle-orm";

import { db } from "@/db";
import {
  type AiPreviewRow,
  type AiPreviewStatus,
  aiPreview,
} from "@/db/schema";
import { dispatchQueryImageTask } from "@/features/image-gen/lib/image-models/adapters";
import type { ImageModelId } from "@/features/image-gen/lib/image-models/types";

import { persistWatermarkedPreviewToR2 } from "./ai-preview-persist";

/** 列表页 / 工作台用的可序列化形状（Date → ISO 字符串） */
export interface AiPreviewView {
  id: string;
  status: AiPreviewStatus;
  productHandle: string | null;
  productTitle: string | null;
  styleId: string | null;
  styleName: string | null;
  originalImageUrl: string;
  previewImageUrl: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 查单节流 —— 同一行 15 秒内只打一次上游 */
const RECONCILE_THROTTLE_MS = 15_000;
/** 一次列表请求最多顺手查几条 —— 别把上游额度打光 */
const RECONCILE_MAX_ROWS = 3;

function newPreviewId(): string {
  return `ap_${randomBytes(8).toString("hex")}`;
}

function toView(row: AiPreviewRow): AiPreviewView {
  return {
    id: row.id,
    status: row.status,
    productHandle: row.productHandle,
    productTitle: row.productTitle,
    styleId: row.styleId,
    styleName: row.styleName,
    originalImageUrl: row.originalImageUrl,
    previewImageUrl: row.previewImageUrl,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface CreateAiPreviewInput {
  userId: string;
  status: AiPreviewStatus;
  productHandle?: string | null;
  productTitle?: string | null;
  styleId?: string | null;
  styleName?: string | null;
  originalImageUrl: string;
  previewImageUrl?: string | null;
  taskId?: string | null;
  model?: string | null;
}

/**
 * 写一条生成记录，返回 id。
 *
 * **调用方不要让它把生成流程弄挂** —— 上游已经出图了，记一条账失败只是
 * 列表少一条，不该把用户的图弄丢。各调用点都包 try/catch。
 */
export async function createAiPreview(
  input: CreateAiPreviewInput
): Promise<string> {
  const id = newPreviewId();
  await db.insert(aiPreview).values({
    id,
    userId: input.userId,
    status: input.status,
    productHandle: input.productHandle ?? null,
    productTitle: input.productTitle ?? null,
    styleId: input.styleId ?? null,
    styleName: input.styleName ?? null,
    originalImageUrl: input.originalImageUrl,
    previewImageUrl: input.previewImageUrl ?? null,
    taskId: input.taskId ?? null,
    model: input.model ?? null,
  });
  return id;
}

/** 上游出图了 —— 按 task_id 补上效果图 */
export async function completeAiPreviewByTaskId(
  taskId: string,
  previewImageUrl: string
): Promise<void> {
  await db
    .update(aiPreview)
    .set({
      status: "completed",
      previewImageUrl,
      error: null,
      updatedAt: new Date(),
    })
    .where(eq(aiPreview.taskId, taskId));
}

/** 上游说失败了 —— 按 task_id 标 failed */
export async function failAiPreviewByTaskId(
  taskId: string,
  error: string
): Promise<void> {
  await db
    .update(aiPreview)
    .set({
      status: "failed",
      error: error.slice(0, 500),
      updatedAt: new Date(),
    })
    .where(eq(aiPreview.taskId, taskId));
}

/**
 * 顺手查单：把用户还在 `processing` 的任务问一遍上游。
 *
 * 查到了就落库（效果图拉回 R2）；上游说失败就标 failed；查不到 / 报错
 * **保持原样**（下次轮询再试）。
 */
async function reconcileProcessingPreviews(userId: string): Promise<void> {
  const cutoff = new Date(Date.now() - RECONCILE_THROTTLE_MS);

  const rows = await db
    .select()
    .from(aiPreview)
    .where(
      and(
        eq(aiPreview.userId, userId),
        eq(aiPreview.status, "processing"),
        lt(aiPreview.updatedAt, cutoff)
      )
    )
    .orderBy(desc(aiPreview.createdAt))
    .limit(RECONCILE_MAX_ROWS);

  for (const row of rows) {
    // 先记一次「查过了」—— 上游慢的时候下一轮轮询不会马上又打一次
    try {
      await db
        .update(aiPreview)
        .set({ updatedAt: new Date() })
        .where(eq(aiPreview.id, row.id));
    } catch {
      // 节流标记写失败不影响查单本身
    }

    if (!row.taskId || !row.model) continue;

    try {
      const result = await dispatchQueryImageTask(
        row.model as ImageModelId,
        row.taskId
      );

      if (result.status === "completed") {
        const upstreamUrl = result.images?.[0]?.url;
        if (!upstreamUrl) continue;
        const previewImageUrl = await persistWatermarkedPreviewToR2(
          upstreamUrl,
          `preview_${row.id}`,
          0
        );
        await completeAiPreviewByTaskId(row.taskId, previewImageUrl);
      } else if (result.status === "failed") {
        await failAiPreviewByTaskId(row.taskId, result.error ?? "AI 生成失败");
      }
      // pending / processing ⇒ 什么都不做，等下一轮
    } catch {
      // 上游炸了 / R2 写失败 —— 保持 processing，下一轮再试
    }
  }
}

/** 用户最近的生成记录（新的在前）—— 顺手把还在跑的任务查一遍 */
export async function listUserAiPreviews(
  userId: string,
  limit = 30
): Promise<AiPreviewView[]> {
  await reconcileProcessingPreviews(userId).catch(() => undefined);

  try {
    const rows = await db
      .select()
      .from(aiPreview)
      .where(eq(aiPreview.userId, userId))
      .orderBy(desc(aiPreview.createdAt))
      .limit(Math.max(1, Math.min(limit, 100)));

    return rows.map(toView);
  } catch (error) {
    // 迁移脚本还没跑 / 库暂时连不上 —— 页面照常渲染空状态，不要整页 500
    console.error("[storefront] 读取 AI 预览记录失败", error);
    return [];
  }
}

/** 单条 —— 归属校验在 WHERE 里（别人的查出来是 null） */
export async function getUserAiPreview(
  userId: string,
  id: string
): Promise<AiPreviewView | null> {
  try {
    const row = await db.query.aiPreview.findFirst({
      where: and(eq(aiPreview.id, id), eq(aiPreview.userId, userId)),
    });
    return row ? toView(row) : null;
  } catch (error) {
    console.error("[storefront] 读取 AI 预览记录失败", error);
    return null;
  }
}
