"use client";

/**
 * 模型文件上传 —— 打包成 ZIP / 二进制 PLY 直传 R2
 *
 * ## 为什么单独一个文件
 *
 * 两条路都要用它:
 *
 * - 打印前工作台 `/tools/workbench`:点「提交打印订单」时上传(2026-11-06 起)
 * - 商城购物车里的打印服务行:落购物车时上传(界面上没有入口,但 API 那条路
 *   还在)
 *
 * ## 两种打包
 *
 * - **OBJ / ZIP**:按用户调过的尺寸重写 OBJ,再打 zip(带 MTL / 纹理)
 * - **PLY 懒加载**(2026-12-09):直接编码成**二进制 PLY**(缩放,不旋转)。
 *   模型加载时故意没生成 OBJ 文本 —— 这里也不拼,避免 454MB 字符串。
 *
 * ## 打包时按用户调过的尺寸重新缩放
 *
 * 否则工作室拿到的文件尺寸和报价单上的对不上。**不旋转**:报价单上的尺寸是
 * 未旋转的包围盒,旋转后包围盒会变,两边对不上;摆盘角度是给工作室的参考,
 * 不是硬约束。
 */

import type { PricingModelPayload } from "@/features/pricing/components/pricing-calculator-types";
import { buildBinaryPlyBlob } from "@/features/pricing/lib/ply-exporter";
import {
  RequestError,
  toRequestError,
} from "@/features/shared/lib/request-error";
import {
  PRINT_ASSET_CONTENT_TYPES,
  PRINT_MODEL_CONTENT_TYPE,
} from "@/features/print-quote/lib/upload-limits";

import { prepareModelPackage } from "@/features/pricing/lib/obj-exporter";
import {
  createPrintModelAssets,
  type PrintModelAssets,
} from "@/features/print-quote/lib/upload-materials";

export type { PrintModelAssets } from "@/features/print-quote/lib/upload-materials";

export type UploadStorage = "r2" | "nas";

/** 上传结果 */
export type UploadedModelFile = {
  /** 永久 URL(工作室按它取件;NAS 模式是本站代理地址) */
  url: string;
  /** 对象键 —— 归属校验按它算 */
  objectKey: string;
  /** 字节数 */
  size: number;
  /** 文件名(打包出来的 zip / ply 名) */
  fileName: string;
  /** 文件最终落在哪:r2 / nas(建单时要带上) */
  storage: UploadStorage;
};

/** 上传进度(已传字节 / 总字节) */
export type UploadProgress = (uploadedBytes: number, totalBytes: number) => void;

type SingleUploadInit = {
  mode: "single";
  storage: "r2";
  uploadUrl: string;
  publicUrl: string;
  objectKey: string;
  headers: Record<string, string>;
};

type MultipartUploadInit = {
  mode: "multipart";
  storage: UploadStorage;
  objectKey: string;
  publicUrl?: string | null;
  uploadId: string;
  partSize: number;
  partCount: number;
  parts: {
    partNumber: number;
    start: number;
    size: number;
    url: string;
  }[];
};

type UploadPlan = SingleUploadInit | MultipartUploadInit;

/**
 * 把模型打包成 ZIP / 二进制 PLY 上传
 *
 * - 小文件 / R2:单次 PUT
 * - 大文件 / NAS:分片上传(8MB/片,断了只重传一片)
 *
 * **走哪条路由服务端决定**(配了 NAS_WEBDAV_URL 就是 NAS)—— 客户端只按
 * 返回的 `mode` / `storage` 执行。
 */
export async function uploadModelFile(
  payload: PricingModelPayload,
  onProgress?: UploadProgress,
  assets?: PrintModelAssets
): Promise<UploadedModelFile> {
  const { model, scales } = payload;

  if (assets && assets.cacheKey) return assets.publish(onProgress);

  /*
   * PLY 懒加载（2026-12-09）：模型加载时**没有**生成 OBJ 文本 —— 这里按
   * 用户调过的尺寸直接编码成**二进制 PLY**（不再拼 454MB 字符串）。
   * 工作室那边 PLY 是标准格式，Blender 直接打开。
   */
  let blob: Blob;
  let fileName: string;
  if (model.sourceMesh) {
    blob = buildBinaryPlyBlob(model.sourceMesh, { scales });
    fileName = `${model.name || "model"}.ply`;
  } else {
    const pkg = prepareModelPackage(
      model.objText,
      model.mtlText,
      model.textureBlobs,
      model.objFileName,
      model.mtlFileName
    );
    fileName = `${model.name || "model"}.odm`;
    const assets = await createPrintModelAssets(
      Object.entries(pkg.entries).map(([name, data]) => ({ name, blob: data })),
      fileName,
      {
        uploadBlob: async (data, name, onProgress) => {
          const ext = name.split(".").pop()?.toLowerCase() ?? "";
          const contentType = Object.hasOwn(PRINT_ASSET_CONTENT_TYPES, ext)
            ? PRINT_ASSET_CONTENT_TYPES[ext]
            : PRINT_MODEL_CONTENT_TYPE;
          const plan = await requestUploadPlan(name, data.size, contentType);
          if (plan.mode === "multipart") return uploadMultipart(data, name, normalizeMultipartPlan(plan), onProgress);
          await putBlob(data, normalizeSinglePlan(plan), onProgress);
          return { url: plan.publicUrl ?? "", objectKey: plan.objectKey, size: data.size, fileName: name, storage: plan.storage };
        },
      }
    );
    return assets.publish(onProgress);
  }

  const plan = await requestUploadPlan(fileName, blob.size);
  if (plan.mode === "multipart") {
    return uploadMultipart(blob, fileName, normalizeMultipartPlan(plan), onProgress);
  }

  await putBlob(blob, normalizeSinglePlan(plan), onProgress);
  return {
    url: plan.publicUrl ?? "",
    objectKey: plan.objectKey,
    size: blob.size,
    fileName,
    storage: plan.storage,
  };
}

async function putBlob(blob: Blob, plan: SingleUploadInit, onProgress?: UploadProgress): Promise<void> {
  const res = await fetch(plan.uploadUrl, {
    method: "PUT",
    headers: plan.headers,
    body: blob,
  });
  if (!res.ok) {
    // 直传失败 —— 绝大多数是 CORS(桶没给站点开 PUT)或签名过期
    throw new RequestError(`R2 PUT failed: ${res.status}`, res.status);
  }
  onProgress?.(blob.size, blob.size);
}

async function requestUploadPlan(
  fileName: string,
  size: number,
  contentType?: string
): Promise<UploadPlan> {
  const res = await fetch("/api/print-orders/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName, size, ...(contentType ? { contentType } : {}) }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // 带 code 的错误 —— 界面据此显示「R2 未配置」还是「请先登录」
    throw toRequestError(body, res.status);
  }
  const plan = body as UploadPlan;
  if (plan.mode === "single" && plan.uploadUrl) return plan;
  if (
    plan.mode === "multipart" &&
    plan.uploadId &&
    Array.isArray(plan.parts) &&
    plan.parts.length > 0
  ) {
    return plan;
  }
  throw new RequestError("服务端没有返回上传计划", 500);
}

/** 每片使用服务端本次签发的存储类型、会话与 URL，不串用前一个文件的会话。 */
function normalizeMultipartPlan(plan: MultipartUploadInit): MultipartUploadInit {
  if (
    plan.storage !== "r2" && plan.storage !== "nas"
    || !plan.uploadId
    || !Array.isArray(plan.parts)
    || plan.parts.length === 0
    || plan.parts.some((part) => !part.url || part.partNumber < 1 || part.start < 0 || part.size < 1)
    || plan.partSize < 1
  ) {
    throw new RequestError("服务端返回的上传分片不完整", 500);
  }
  if (plan.storage === "r2" && !plan.publicUrl) {
    throw new RequestError("服务端未返回上传文件的公开地址", 500);
  }
  return {
    mode: "multipart",
    storage: plan.storage,
    objectKey: plan.objectKey,
    publicUrl: plan.publicUrl ?? null,
    uploadId: plan.uploadId,
    parts: plan.parts.map((part) => ({
      partNumber: part.partNumber,
      start: part.start,
      size: part.size,
      url: part.url,
    })),
    partSize: plan.partSize,
    partCount: plan.parts.length,
  };
}

function normalizeSinglePlan(plan: SingleUploadInit): SingleUploadInit {
  if (!plan.uploadUrl || !plan.publicUrl || !plan.headers) {
    throw new RequestError("服务端未返回单次上传签名", 500);
  }
  return plan;
}

/** 传一片;失败重试 3 次(每片 8MB,重传代价很小) */
async function putPartWithRetry(url: string, chunk: Blob): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": PRINT_MODEL_CONTENT_TYPE },
        body: chunk,
      });
      if (res.ok) return;
      if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) {
        throw new RequestError(`分片上传失败: HTTP ${res.status}`, res.status);
      }
      lastError = new RequestError(
        `分片上传失败: HTTP ${res.status}`,
        res.status
      );
    } catch (err) {
      lastError = err;
    }
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new RequestError("分片上传失败", 500);
}

/**
 * 等 NAS 后台转存完成
 *
 * `upload-complete` 只回 `transferring` —— 170MB 写 NAS 可能要几分钟,
 * 不能让 HTTP 请求挂着。每 2 秒问一次,最多 30 分钟。
 */
async function waitForNasTransfer(
  uploadId: string
): Promise<{ publicUrl: string; size: number | null }> {
  const deadline = Date.now() + 30 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const res = await fetch(
      `/api/print-orders/upload-status?uploadId=${encodeURIComponent(uploadId)}`
    );
    const body = await res.json().catch(() => null);
    if (!res.ok) throw toRequestError(body, res.status);
    const data = (body ?? {}) as {
      status?: string;
      publicUrl?: string | null;
      size?: number | null;
      error?: string | null;
    };
    if (data.status === "done" && data.publicUrl) {
      return { publicUrl: data.publicUrl, size: data.size ?? null };
    }
    if (data.status === "failed") {
      throw new RequestError(data.error ?? "转存 NAS 失败", 502);
    }
  }
  throw new RequestError("转存 NAS 超时,请稍后重试", 504);
}

async function uploadMultipart(
  blob: Blob,
  fileName: string,
  init: MultipartUploadInit,
  onProgress?: UploadProgress
): Promise<UploadedModelFile> {
  const queue = init.parts.slice();
  let uploadedBytes = 0;

  try {
    const workerCount = Math.min(3, queue.length);
    const workers = Array.from({ length: workerCount }, async () => {
      for (;;) {
        const part = queue.shift();
        if (!part) return;
        const chunk = blob.slice(part.start, part.start + part.size);
        await putPartWithRetry(part.url, chunk);
        uploadedBytes += part.size;
        onProgress?.(Math.min(uploadedBytes, blob.size), blob.size);
      }
    });
    await Promise.all(workers);

    const res = await fetch("/api/print-orders/upload-complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storage: init.storage,
        objectKey: init.objectKey,
        uploadId: init.uploadId,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw toRequestError(body, res.status);
    const done = (body ?? {}) as {
      status?: string;
      publicUrl?: string | null;
      objectKey?: string;
      size?: number | null;
    };

    // NAS:complete 只回 transferring,要等后台转存完
    if (init.storage === "nas" || done.status === "transferring") {
      const transferred = await waitForNasTransfer(init.uploadId);
      return {
        url: transferred.publicUrl,
        objectKey: init.objectKey,
        size: transferred.size ?? blob.size,
        fileName,
        storage: "nas",
      };
    }

    return {
      url: done.publicUrl ?? init.publicUrl ?? "",
      objectKey: done.objectKey ?? init.objectKey,
      size: done.size ?? blob.size,
      fileName,
      storage: init.storage,
    };
  } catch (err) {
    // 上传中途失败 —— 把会话收掉,别留临时文件 / 分片
    await fetch("/api/print-orders/upload-abort", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storage: init.storage,
        objectKey: init.objectKey,
        uploadId: init.uploadId,
      }),
    }).catch(() => {});
    throw err;
  }
}
