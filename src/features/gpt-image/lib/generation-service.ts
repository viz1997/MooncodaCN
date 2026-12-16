/**
 * GPT-Image 效果图生成服务
 *
 * 策略：
 * - 生成路径：**apimart**（2026-12-09 起；更早是 Lingting/wellapi，token 已失效）
 * - 全部走宫格模式：每张原图调 1 次，prompt 追加宫格指令，返回 1 张拼接图
 * - 未配置 APIMART_API_KEY 或上游报错 → 直接抛错，绝不静默 fallback
 *
 * 整条链路 URL-only：原图用 https URL 给 Lingting，效果图也是 https URL 落库。
 *
 * ## submit / poll 两段式（Serverless 适配）
 *
 * Lingting 是异步接口：POST /v1/images/edits 提交后立刻返回 task_id，
 * 真正耗时的是之后的轮询。Serverless（Vercel）在 HTTP 响应后冻结 runtime，
 * 任何 fire-and-forget 的后台轮询都会被静默杀掉（曾导致订单永久卡在
 * GENERATING、上游零调用记录、errorMessage 为 null）。
 *
 * 因此职责拆成两半：
 * - submitGeneration()：服务端在请求周期内同步完成 submit，把 task_id 落库
 * - queryLingtingTask()：由 /api/orders/[token]/poll 驱动，前端轮询时各查一次
 *
 * 这样服务端永远没有长任务，不依赖 Inngest 等外部 worker。
 *
 * "停止生成"改为 DB 驱动（清空 generationTask + 置 FAILED），
 * 不再有进程内 AbortController —— 它在多实例 Serverless 下本就不可靠。
 */

import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { promptOrder } from "@/db/schema";
import { isR2Configured, putObject } from "@/features/image-gen/lib/r2";
import { isApimartConfigured } from "@/features/image-gen/lib/image-models/apimart-config";
import type { ImageSize } from "@/features/image-gen/lib/image-models/types";
import { logger } from "@/lib/logger";

import type { GenerationTask } from "./generation-task";
import { stringifyGenerationTask } from "./generation-task";
import { parseCandidates, parseUploadedImages } from "./order-helpers";

/**
 * 把上游（2026-12-09 起是 **apimart**；更早是 Lingting/wellapi）返回的临时
 * 效果图 URL 下载下来，重新上传到 R2，返回永久 R2 URL。
 *
 * 为什么不直接落库 upstream URL：wellapi.ai 的 URL 有 TTL（典型 1-24h，
 * 部分账户更短），几天后必然过期。R2 是我们自己控制的 bucket，URL
 * 永久有效。
 *
 * 失败抛错，由调用方决定是否计入 failures；不静默 fallback 回 upstream URL
 * —— 否则等于这次修改白做。
 */
export async function persistCandidateToR2(
  upstreamUrl: string,
  orderId: string,
  imageIdx: number
): Promise<string> {
  if (!isR2Configured()) {
    throw new Error("R2 未配置：效果图无法持久化");
  }

  // 1. 下载上游
  //
  // 超时 60s：早期版本用 30s——但 Lingting CDN 偶发慢响应（wellapi.ai 边缘节点
  // 跨大洲回源 + 首次回源 cold cache），30s 在生产环境撞到过，AbortError
  // 冒泡成 failures："第 N 张：The operation was aborted due to timeout"。
  //
  // 旧版会被 /poll maxDuration=30 误诊成"Vercel 砍函数"——其实真因是
  // persistCandidateToR2 内部 download timeout。现在 /poll 调到 90s 后
  // 真实根因暴露，把这里也升到 60s 给 CDN 2x 缓冲。
  //
  // 60s 仍在 /poll maxDuration=90 预算内（60s download + 5s R2 PUT + DB
  // 往返 ~5s = 70s ≤ 90s）；多图走 Promise.all，墙钟 ≈ 单张时长。
  const res = await fetch(upstreamUrl, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(
      `下载 Lingting 效果图失败：HTTP ${res.status} ${res.statusText}`
    );
  }
  const contentType = res.headers.get("content-type") ?? "image/png";
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength === 0) {
    throw new Error("Lingting 返回空 body");
  }

  // 2. 推断扩展名（PNG/JPEG/WebP/GIF 都允许）
  const ext =
    contentType.includes("jpeg") || contentType.includes("jpg")
      ? "jpg"
      : contentType.includes("webp")
        ? "webp"
        : contentType.includes("gif")
          ? "gif"
          : "png";

  // 3. 上传 R2：objectKey 模板带订单 + 图片 idx + 时间戳，避免重复生成覆盖
  const objectKey = `gpt-image/results/${orderId}/${imageIdx}-${Date.now()}-${randomBytes(4).toString("hex")}.${ext}`;
  const persistedUrl = await putObject({
    objectKey,
    body,
    contentType,
  });

  logger.info(
    {
      orderId,
      imageIdx,
      bytes: body.byteLength,
      objectKey,
    },
    "Lingting 效果图已转存 R2"
  );
  return persistedUrl;
}

/**
 * 把 Lingting 返回的 base64 编码效果图直接上传到 R2，返回永久 R2 URL。
 *
 * 为什么有这个 helper：wellapi gpt-image 系列同步调用固定返 b64_json（与
 * OpenAI 一致，response_format 参数对 gpt-image 系列无效），不走 URL。
 * 这条路径不需要再走"下载 URL → 上传 R2"两步，省一道网络往返。
 *
 * 失败抛错。b64 输入合法性由调用方保证；非合法 base64 会在这里 decode 阶段
 * 抛错被调用方 catch。
 */
export async function persistBase64ToR2(
  b64: string,
  contentType: string,
  orderId: string,
  imageIdx: number
): Promise<string> {
  if (!isR2Configured()) {
    throw new Error("R2 未配置：效果图无法持久化");
  }

  const cleanB64 = b64.replace(/\s+/g, "");
  const body = new Uint8Array(Buffer.from(cleanB64, "base64"));
  if (body.byteLength === 0) {
    throw new Error("Lingting 返回空 b64 body");
  }

  const ext =
    contentType.includes("jpeg") || contentType.includes("jpg")
      ? "jpg"
      : contentType.includes("webp")
        ? "webp"
        : contentType.includes("gif")
          ? "gif"
          : "png";

  const objectKey = `gpt-image/results/${orderId}/${imageIdx}-${Date.now()}-${randomBytes(4).toString("hex")}.${ext}`;
  const persistedUrl = await putObject({
    objectKey,
    body,
    contentType,
  });

  logger.info(
    {
      orderId,
      imageIdx,
      bytes: body.byteLength,
      objectKey,
      source: "b64",
    },
    "Lingting 效果图（b64）已转存 R2"
  );
  return persistedUrl;
}

/**
 * 检查 Lingting API 是否已配置
 */
export function isLingtingConfigured(): boolean {
  // 2026-12-09：上游已换成 apimart（wellapi token 失效）。函数名保留是为了
  // 不动调用方（`/upload`、画布那一支）；语义 = 「上游生图已配置」。
  return isApimartConfigured();
}

/** submit 阶段结果：上游可能同步返回 1..N 张 url，也可能返回 task_id 待轮询
 *
 * urls 元素永远指 R2 永久 URL（b64_json 路径已在内部走 persistBase64ToR2）。
 * 调用方拿到的 urls 即为可直接落库的成品。
 */
export type SubmitResult =
  | { kind: "url"; urls: string[] }
  | { kind: "task"; taskId: string };

/** poll 阶段结果 */
export type QueryResult =
  | { state: "pending" }
  | { state: "done"; urls: string[] }
  | { state: "failed"; error: string };


/**
 * 提交一批原图的生成任务（不轮询）。
 *
 * ## 2026-12-09：上游从 Lingting(wellapi) 换成 **apimart**
 *
 * wellapi token 失效（`/v1/models` → 401 Invalid token），工作室拍板先用 apimart。
 * 契约不变（`{ kind: "url" } | { kind: "task" }`）⇒ `/upload`、`/regenerate`、
 * 画布三条调用链都不用改。apimart 是异步任务：submit 回 `task_…`，出图由
 * `queryLingtingTask`（名字保留）轮询。
 *
 * 适配器用**动态 import** 加载 —— `adapters.ts` 反向 import 了本文件的
 * submit/query，静态 import 会形成模块环。
 *
 * 失败直接抛错，由调用方决定如何落库。
 */
export async function submitLingtingTask(
  orderId: string,
  imageUrls: string[],
  prompt: string,
  size: string,
  imageIdx: number,
  n: number = 1
): Promise<SubmitResult> {
  if (!isApimartConfigured()) {
    throw new Error("APIMART_API_KEY 未配置");
  }
  if (imageUrls.length === 0) {
    throw new Error("submitLingtingTask 需要至少 1 张参考图");
  }

  const { dispatchGenerateImage } = await import(
    "@/features/image-gen/lib/image-models/adapters"
  );

  const submitted = await dispatchGenerateImage({
    model: "apimart_gpt_image",
    mode: "image_to_image",
    prompt,
    imageUrls,
    size: toApimartSize(size),
    batchSize: Math.min(Math.max(n, 1), 4),
  });

  // 同步回图（apimart 一般不会走到）→ 落 R2 后按老契约返回 url
  if (submitted.status === "completed" && submitted.images?.length) {
    const urls = await persistApimartImages(
      submitted.images,
      orderId,
      imageIdx
    );
    if (urls.length > 0) return { kind: "url", urls };
  }

  if (submitted.taskId) {
    return { kind: "task", taskId: submitted.taskId };
  }

  throw new Error(
    `apimart 提交失败：${submitted.error ?? "无 task_id / url 返回"}`
  );
}

/**
 * 查询一次任务状态（单次 GET，不阻塞）。
 *
 * 2026-12-09：`task_…` 形态 = apimart 任务；老的 Lingting task id（token 已失效）
 * 直接判失败，让订单尽早结束，不再挂到 deadline。
 *
 * 网络抖动 / 上游 5xx 一律返回 pending —— 让前端下一轮再试。
 */
export async function queryLingtingTask(
  orderId: string,
  taskId: string,
  imageIdx: number
): Promise<QueryResult> {
  if (!taskId.startsWith("task_")) {
    return {
      state: "failed",
      error: "旧的 Lingting 任务已不可用（上游 token 失效），请重新生成",
    };
  }

  try {
    const { dispatchQueryImageTask } = await import(
      "@/features/image-gen/lib/image-models/adapters"
    );
    const result = await dispatchQueryImageTask("apimart_gpt_image", taskId);

    if (result.status === "failed") {
      return {
        state: "failed",
        error: `apimart 生成失败：${result.error ?? "未知错误"}`,
      };
    }

    if (result.status === "completed") {
      const urls = await persistApimartImages(
        result.images ?? [],
        orderId,
        imageIdx
      );
      if (urls.length > 0) {
        return { state: "done", urls };
      }
    }

    return { state: "pending" };
  } catch {
    // 单次查询失败不让 /poll 整条挂掉 —— 下一轮再试
    return { state: "pending" };
  }
}

/** apimart 的 `size` 只认 WxH / ratio；非法值退回 1024x1024 */
function toApimartSize(size: string): ImageSize {
  return (/^\d{2,4}x\d{2,4}$/.test(size) ? size : "1024x1024") as ImageSize;
}

/** apimart 返回的临时 URL → R2 长期地址（逐张，失败只 warn） */
async function persistApimartImages(
  images: ReadonlyArray<{ url?: string | undefined }>,
  orderId: string,
  imageIdx: number
): Promise<string[]> {
  const urls: string[] = [];
  for (let i = 0; i < images.length; i++) {
    const upstreamUrl = images[i]?.url;
    if (!upstreamUrl) continue;
    try {
      urls.push(await persistCandidateToR2(upstreamUrl, orderId, imageIdx + i));
    } catch (err) {
      logger.warn({ err, orderId }, "apimart 结果落 R2 失败（跳过这一张）");
    }
  }
  return urls;
}

/**
 * 给宫格模式在 prompt 末尾追加"输出形式"指令，避免模型只生成 1 张普通图。
 * 返回 (cols, rows) 和 prompt 后缀。
 */
function buildGridLayout(candidateCount: number): {
  cols: number;
  rows: number;
  suffix: string;
} {
  const size = "1024x1024"; // 实际尺寸由模板 size 决定；此处给模型参考
  if (candidateCount === 1) {
    return {
      cols: 1,
      rows: 1,
      suffix: "", // 1 个效果直接整张图，不需要拼接指令
    };
  }
  if (candidateCount === 2) {
    return {
      cols: 2,
      rows: 1,
      suffix: `\n\n请将 2 种不同效果以 1x2 横向宫格的形式呈现在同一张图片中（左右各一格），每格清晰可辨、无重叠。`,
    };
  }
  if (candidateCount === 4) {
    return {
      cols: 2,
      rows: 2,
      suffix: `\n\n请将 4 种不同效果以 2x2 宫格的形式呈现在同一张 ${size} 图片中，每格清晰可辨、无重叠。`,
    };
  }
  // 9
  return {
    cols: 3,
    rows: 3,
    suffix: `\n\n请将 9 种不同效果以 3x3 宫格的形式呈现在同一张 ${size} 图片中，每格清晰可辨、无重叠。`,
  };
}

/**
 * 把 candidates 的 [0, upTo) 区间稀疏槽补齐为 []，避免 JSON.stringify
 * 把空洞序列化成 null（上一轮中途失败会留下空洞）。
 */
function fillSparseSlots(nested: string[][], upTo: number): string[][] {
  for (let i = 0; i < upTo; i++) {
    if (!Array.isArray(nested[i])) nested[i] = [];
  }
  return nested;
}

/**
 * 提交 [fromIdx, total) 区间内每张原图的生成任务。
 *
 * **只做 submit，不轮询** —— 轮询由前端调 /api/orders/[token]/poll 驱动。
 * 调用方（upload / regenerate 路由）应 await 本函数，它在请求周期内完成。
 *
 * 落库结果：
 * - 有任务待轮询 → generationTask 写入 task 列表，status = GENERATING
 * - 上游同步返回了全部 url → 直接 CANDIDATES_READY
 * - 全部 submit 失败 → FAILED + errorMessage（用户能立刻看到真实原因）
 */
export async function submitGeneration(
  orderId: string,
  fromIdx: number,
  total: number,
  candidateCount: number
): Promise<void> {
  const order = await db.query.promptOrder.findFirst({
    where: eq(promptOrder.id, orderId),
    with: { template: true },
  });
  if (!order) {
    logger.warn({ orderId }, "订单不存在，跳过生成");
    return;
  }

  const uploaded = parseUploadedImages(order.uploadedImages);
  // 2026-09-01：按模板 outputMode 分支
  //  - "grid"（默认）：n=1 + prompt 末尾追加宫格指令，让 Lingting 一次返 1 张拼接图
  //  - "separate"：n=candidateCount + 不追加指令，让 Lingting 一次返 N 张独立候选
  // 老模板 DB 默认 'grid'，行为不变。
  const outputMode =
    (order.template.outputMode as "grid" | "separate") ?? "grid";
  let effectivePrompt: string;
  let n: number;
  if (outputMode === "separate") {
    effectivePrompt = order.template.prompt;
    n = candidateCount;
  } else {
    const layout = buildGridLayout(candidateCount);
    effectivePrompt = order.template.prompt + layout.suffix;
    n = 1;
  }
  const size = order.template.size;

  // 2026-09-02：拍平 batch 边界。
  // 旧版按 uploadedImages 下标 fan-out：imagesPerUpload=3 时 N 张图跑 N 次
  // 生图，扣 N 次额度。真实语义是 wellapi `image[]` 多图参考 —— 多张图是
  // 同一组输入，合一次生图任务。
  //
  // 新版：
  // - 按 imagesPerUpload 等分 uploadedImages 得到 batches[]（每批 imagesPerUpload 张）
  // - fromIdx / total 是【张数】索引 → 转成【批次】下标
  // - 每批调一次 submitLingtingTask(imageUrls: 本批全部 URL)
  // - 重试 2 次 × 2s（per-batch），失败计入整批失败
  //
  // FAILED 重传场景不严格整除也按 Math.floor 切，最后一批残缺也参与一次生图。
  const perBatch = Math.max(1, order.imagesPerUpload);
  const batchCount = Math.ceil(uploaded.length / perBatch);
  // fromIdx / total 是上传张数索引；转成批次：[0, fromBatch) 跳过
  const fromBatch = Math.floor(fromIdx / perBatch);
  // total 是 merged 后总张数；转成批次下标 [fromBatch, toBatch)
  const toBatch = Math.min(batchCount, Math.ceil(total / perBatch));

  // per-batch retry：Lingting 偶发 cold start 120s 撞线，整批等 2s 再试一次。
  // **不重试成功的批** —— 成功的批次不重复提交，省 Lingting 配额
  // （wellapi.ai 不支持幂等键，重复提交会被扣两次）。
  const MAX_SUBMIT_ATTEMPTS = 2;
  const SUBMIT_RETRY_DELAY_MS = 2_000;

  const settled = await Promise.all(
    Array.from({ length: toBatch - fromBatch }, (_, localIdx) => {
      const batchIdx = fromBatch + localIdx;
      return (async () => {
        const start = batchIdx * perBatch;
        const end = Math.min(uploaded.length, start + perBatch);
        const imageUrls = uploaded.slice(start, end);
        if (imageUrls.length === 0) {
          // 边界：merged 长度变化后某批可能为空（理论不应发生，防御）
          return {
            batchIdx,
            error: `第 ${batchIdx + 1} 批：本批无参考图`,
          };
        }
        let lastError: string | null = null;
        for (let attempt = 1; attempt <= MAX_SUBMIT_ATTEMPTS; attempt++) {
          try {
            const result = await submitLingtingTask(
              orderId,
              imageUrls,
              effectivePrompt,
              size,
              batchIdx,
              n
            );
            if (attempt > 1) {
              logger.info(
                { orderId, batchIdx, attempt },
                "提交生图任务重试成功"
              );
            }
            return { batchIdx, result };
          } catch (err) {
            lastError = err instanceof Error ? err.message : "未知错误";
            logger.warn(
              {
                err,
                orderId,
                batchIdx,
                attempt,
                maxAttempts: MAX_SUBMIT_ATTEMPTS,
              },
              "提交生图任务失败"
            );
            if (attempt < MAX_SUBMIT_ATTEMPTS) {
              await new Promise((r) => setTimeout(r, SUBMIT_RETRY_DELAY_MS));
            }
          }
        }
        return {
          batchIdx,
          error: `第 ${batchIdx + 1} 批：${lastError ?? "未知错误"}`,
        };
      })();
    })
  );

  // 汇总：同步拿到 url 的直接落 candidates，拿到 taskId 的进待轮询列表
  const nested = fillSparseSlots(parseCandidates(order.candidates), batchCount);
  const tasks: GenerationTask[] = [];
  const failures: string[] = [];
  const now = Date.now();
  let readyCount = 0;

  for (const item of settled) {
    if ("error" in item && item.error) {
      failures.push(item.error);
      continue;
    }
    const result = item.result;
    if (!result) continue;
    if (result.kind === "url") {
      // submitLingtingTask 已经把每张图（url 或 b64）都落 R2 了，urls
      // 元素直接是永久 URL，可直接放 candidates。多图（wellapi 偶尔
      // 返多张）会按顺序落入同一个 batchIdx 的槽位。
      nested[item.batchIdx] = result.urls;
      readyCount += result.urls.length;
    } else {
      tasks.push({
        imageIdx: item.batchIdx,
        taskId: result.taskId,
        submittedAt: now,
      });
    }
  }

  // 仍有待轮询任务 → 保持 GENERATING，交给 /poll 推进
  if (tasks.length > 0) {
    await db
      .update(promptOrder)
      .set({
        candidates: JSON.stringify(nested),
        generationTask: stringifyGenerationTask({ tasks, total: batchCount }),
        status: "GENERATING",
        templateId: order.templateId,
        errorMessage: failures.length > 0 ? failures.join("；") : null,
        updatedAt: new Date(),
      })
      .where(eq(promptOrder.id, orderId));
    logger.info(
      { orderId, taskCount: tasks.length, fromIdx, total, batchCount },
      "生图任务已提交，等待前端轮询推进"
    );
    return;
  }

  // 无待轮询任务：本轮当场出结果
  const successCount = nested.filter(
    (g) => Array.isArray(g) && g.length > 0
  ).length;

  if (successCount === 0) {
    await db
      .update(promptOrder)
      .set({
        status: "FAILED",
        generationTask: null,
        errorMessage: failures.join("；") || "生图任务提交失败",
        updatedAt: new Date(),
      })
      .where(eq(promptOrder.id, orderId));
    logger.error({ orderId, failures }, "生图任务全部提交失败");
    return;
  }

  await db
    .update(promptOrder)
    .set({
      candidates: JSON.stringify(nested),
      status: "CANDIDATES_READY",
      generationTask: null,
      generatedAt: new Date(),
      templateId: order.templateId,
      errorMessage:
        failures.length > 0 ? `部分失败：${failures.join("；")}` : null,
      updatedAt: new Date(),
    })
    .where(eq(promptOrder.id, orderId));
  logger.info({ orderId, readyCount }, "生图任务同步完成");
}

/**
 * 生成新的访问 token（32 字符 hex）
 */
export function generateOrderToken(): string {
  return randomBytes(16).toString("hex");
}
