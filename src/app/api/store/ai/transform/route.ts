/**
 * POST /api/store/ai/transform —— AI 风格转换(委托 lingting/wellapi)
 *
 * 对齐 atelier `/api/ai/transform`。
 * 输入:base64 data URL + aiStyleId
 * 输出:R2 永久 URL
 *
 * 此 Route 跟 commerce 后端无关:继续委托 lingting/wellapi 就行 ——
 * 图像处理是本仓库自己的事,Sellbase 只做收银台。
 *
 * 实现:
 *  0. 缺会话 → 401(2026-11-02:生图必须登录)
 *  1. base64 data URL → buffer → persistBase64ToR2(原图)
 *  2. aiStyleId === "ai_original" → 直接返回原图 URL(短路)
 *  3. 否则调 submitLingtingTask → 返回 transform 后 R2 URL
 *
 * 参考:
 *  - src/features/gpt-image/lib/generation-service.ts submitLingtingTask
 *  - src/features/image-gen/lib/r2.ts persistBase64ToR2
 *  - [[canvas-image-must-use-wellapi]]
 */

import { randomBytes } from "node:crypto";

import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { promptTemplate } from "@/db/schema";
import { persistBase64ToR2 } from "@/features/gpt-image/lib/generation-service";
import { findEffect } from "@/features/image-gen";
import { findStyleInList } from "@/features/image-gen/lib/ai-styles";
import { dispatchGenerateImage } from "@/features/image-gen/lib/image-models/adapters";
import type { ImageModelId } from "@/features/image-gen/lib/image-models/types";
import { isR2Configured } from "@/features/image-gen/lib/r2";
import { persistWatermarkedPreviewToR2 } from "@/features/storefront/lib/ai-preview-persist";
import { createAiPreview } from "@/features/storefront/lib/ai-preview-store";
import { findAiStyle } from "@/features/storefront/lib/mock-catalog";
import { getStorefrontProduct } from "@/features/storefront/lib/storefront-catalog";
import { PRODUCT_TYPE_CODES } from "@/features/storefront/types";
import { withApiLogging } from "@/lib/api-logger";
import { getServerSession } from "@/lib/auth/server";

export const runtime = "nodejs";
/** 提交 apimart 只是 1 次上游 POST（<10s）；出图靠前端轮询 poll 接口 */
export const maxDuration = 60;

const aiTransformInputSchema = z.object({
  /** base64 data URL:`data:image/png;base64,iVBOR...` */
  imageDataUrl: z.string().regex(/^data:image\/(png|jpeg|jpg|webp);base64,/),
  aiStyleId: z.string().min(1),
  /**
   * 商品 handle（2026-12-09）—— 用来解析**这件商品自定义的风格**
   * （后台自由填写的风格不在全局字典里）。
   */
  productHandle: z.string().max(200).optional(),
  /**
   * 型号 code —— **8 个全都要**(2026-12-22 修)
   *
   * 原来只列了 6 个(R/A/P/RM/LB/M),漏了 2026-12-22 加的两个手办型号:
   *   - `H` = 半身胸像(14900 起)
   *   - `K` = 钥匙扣手办(5900 起)
   *
   * ⇒ 选这两个手办时 zod 校验失败 ⇒ 400 + 那句看不懂的
   * 「imageDataUrl 必须 data URL + aiStyleId + productTypeCode」。
   * **图片其实没问题,是型号 code 没在白名单里。**
   *
   * ⚠️ 别再手写这个列表 —— 从 `PRODUCT_TYPE_CODES` 派生,
   * 以后加型号不会再漏。
   */
  productTypeCode: z.enum(PRODUCT_TYPE_CODES),
  /**
   * 生图定制用的效果模板（`product_effect.id` = maskId）。
   *
   * 有值 ⇒ 按它的**提示词模板**出图（写实 / Q版等风格由模板的 styles 决定）；
   * 空 ⇒ 沿用商品自带的 AI 风格 prompt（旧行为）。
   */
  maskId: z.string().max(200).optional(),
});

async function handle(request: Request) {
  // 2026-11-02:生图要登录。transform 是一次真实的上游 AI 调用(真花钱),
  // 匿名访客不许白嫖。**放在所有业务校验之前** —— 未登录的人连「你的 R2 配没配」
  // 都不该知道。客户端有前置拦截(use-require-sign-in),这里是权威闸门。
  const session = await getServerSession();
  if (!session?.user) {
    return NextResponse.json(
      {
        error: "UNAUTHORIZED",
        message: "请先登录后再生成图片",
      },
      { status: 401 }
    );
  }

  if (!isR2Configured()) {
    return NextResponse.json(
      {
        error: "R2_NOT_CONFIGURED",
        message: "R2 未配置,无法持久化 AI transform 输出",
      },
      { status: 503 }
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

  const parsed = aiTransformInputSchema.safeParse(body);
  if (!parsed.success) {
    // 2026-12-22：原来只回一句「imageDataUrl 必须 data URL + aiStyleId +
    // productTypeCode」，三个字段混在一起，用户完全看不出是哪一项坏了
    // （历史上最常见的是 productTypeCode 不在白名单，图片本身没问题）。
    // 现在把具体字段名 + 原因写进 message。
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return NextResponse.json(
      {
        error: "INVALID_INPUT",
        message: `参数校验失败 — ${details}`,
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { imageDataUrl, aiStyleId, maskId, productHandle } = parsed.data;

  /**
   * 风格解析（2026-12-09）：全局字典 → 这件商品自己的 `styles`。
   * 后台可以自由填写风格名，所以不能只认字典。
   *
   * 商品只查一次 —— 后面写预览记录时要用它的标题当**快照**
   * （后台改名不影响历史记录）。
   */
  const product = productHandle
    ? await getStorefrontProduct(productHandle)
    : null;
  // `const`（不是 let）—— 后面闭包（recordPreview）里也要用，const 才保得住
  // 类型收窄
  const aiStyle =
    findAiStyle(aiStyleId) ??
    product?.aiStyles.find((style) => style.id === aiStyleId) ??
    null;
  if (!aiStyle) {
    return NextResponse.json(
      { error: "UNKNOWN_AI_STYLE", message: `AI 风格 ${aiStyleId} 不存在` },
      { status: 400 }
    );
  }

  /**
   * 提示词：**有 maskId 就按效果模板的提示词模板出图**（2026-12-08）。
   *
   * 跟 `/api/image-gen/submit` 同一套口径：
   * 1. `findEffect(maskId)` → `productEffect.promptTemplateId`
   * 2. 读 `promptTemplate.prompt` 当主体
   * 3. `aiStyleId` 在模板 `styles` 里 → 替换 `{{style}}`（没有占位符则 prepend）
   *
   * 没有 maskId / 模板没配 ⇒ 退回 `aiStyle.prompt`（旧行为，零回归）。
   */
  let prompt = aiStyle.prompt;
  if (maskId) {
    const mask = await findEffect(maskId);
    if (mask && mask.status === "active" && mask.promptTemplateId) {
      const tmpl = await db.query.promptTemplate.findFirst({
        where: eq(promptTemplate.id, mask.promptTemplateId),
      });
      const basePrompt = tmpl?.prompt?.trim() ?? "";
      if (basePrompt) {
        const stylePrompt =
          aiStyleId === "ai_original"
            ? ""
            : (findStyleInList(tmpl?.styles ?? [], aiStyleId)?.prompt?.trim() ??
              "");
        let resolved = basePrompt;
        if (stylePrompt && /\{\{style\}\}/.test(resolved)) {
          resolved = resolved.replace(/\{\{style\}\}/g, stylePrompt);
        } else if (stylePrompt) {
          resolved = `${stylePrompt}\n\n${resolved}`;
        }
        prompt = resolved;
      }
    }
  }

  const start = Date.now();

  // 1. base64 → R2(原图持久化)
  const match = imageDataUrl.match(/^data:(image\/[a-z]+);base64,(.+)$/);
  if (!match || !match[1] || !match[2]) {
    return NextResponse.json(
      { error: "INVALID_DATA_URL", message: "imageDataUrl 格式错误" },
      { status: 400 }
    );
  }
  const contentType = match[1];
  const b64 = match[2];

  const orderId = `store_${randomBytes(8).toString("hex")}`;
  const originalImageUrl = await persistBase64ToR2(
    b64,
    contentType,
    orderId,
    0
  );

  /**
   * 写一条预览记录（2026-12-09）—— 用户关掉窗口之后还能在
   * `/account/ai-previews` 里找回来。
   *
   * **失败不打断生成**：上游已经出图了，记一条账失败只是列表少一条，
   * 不该把用户的这次生成弄丢。
   */
  const recordPreview = async (input: {
    status: "processing" | "completed";
    previewImageUrl?: string | null;
    taskId?: string | null;
    model?: string | null;
  }): Promise<string | null> => {
    try {
      return await createAiPreview({
        userId: session.user.id,
        status: input.status,
        productHandle: productHandle ?? null,
        productTitle: product?.title ?? null,
        styleId: aiStyle.id,
        styleName: aiStyle.name,
        originalImageUrl,
        previewImageUrl: input.previewImageUrl ?? null,
        taskId: input.taskId ?? null,
        model: input.model ?? null,
      });
    } catch (error) {
      console.error("[store/ai/transform] 写预览记录失败", error);
      return null;
    }
  };

  // 2. ai_original 短路:不调 AI,直接返回原图
  if (aiStyleId === "ai_original") {
    const previewId = await recordPreview({
      status: "completed",
      previewImageUrl: originalImageUrl,
    });
    return NextResponse.json({
      previewImageUrl: originalImageUrl,
      originalImageUrl,
      aiStyleId,
      previewId,
      estimatedLatencyMs: Date.now() - start,
    });
  }

  // 3. 提交到 apimart（2026-12-09：弃用 wellapi/lingting）
  //
  // apimart 是**异步**的：POST 只回 task_id，实测 4~5 分钟出图 ⇒ 这里只负责
  // 提交并回 taskId，客户端拿它轮询 `/api/store/ai/transform/poll`。
  const model: ImageModelId = "apimart_gpt_image";
  try {
    const submitted = await dispatchGenerateImage({
      model,
      mode: "image_to_image",
      prompt,
      imageUrls: [originalImageUrl],
      size: aiStyle.outputSize,
      batchSize: 1,
      ...(maskId ? { maskId } : {}),
    });

    // 兜底：万一上游同步回图（apimart 通常不会走到）
    if (submitted.status === "completed" && submitted.images?.length) {
      const upstreamUrl = submitted.images[0]?.url;
      if (!upstreamUrl) {
        return NextResponse.json(
          { error: "NO_URL_RETURNED", message: "apimart 返回了空 url" },
          { status: 502 }
        );
      }
      const previewImageUrl = await persistWatermarkedPreviewToR2(
        upstreamUrl,
        orderId,
        0
      );
      const previewId = await recordPreview({
        status: "completed",
        previewImageUrl,
      });
      return NextResponse.json({
        status: "completed",
        previewImageUrl,
        originalImageUrl,
        aiStyleId,
        previewId,
        estimatedLatencyMs: Date.now() - start,
      });
    }

    if (!submitted.taskId) {
      return NextResponse.json(
        {
          error: "APIMART_SUBMIT_FAILED",
          message: submitted.error ?? "apimart 没有返回 taskId",
        },
        { status: 502 }
      );
    }

    const previewId = await recordPreview({
      status: "processing",
      taskId: submitted.taskId,
      model,
    });

    return NextResponse.json({
      status: "processing",
      taskId: submitted.taskId,
      model,
      originalImageUrl,
      aiStyleId,
      previewId,
      estimatedLatencyMs: Date.now() - start,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "AI_TRANSFORM_FAILED",
        message: error instanceof Error ? error.message : "AI 生成失败",
      },
      { status: 502 }
    );
  }
}

export const POST = withApiLogging(handle);
