import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  isAllowedPrintModelExtension,
  MULTIPART_PART_SIZE_BYTES,
  MULTIPART_THRESHOLD_BYTES,
  planMultipartParts,
  shouldUseMultipart,
} from "@/features/print-quote/lib/upload-limits";

/**
 * 大模型分片上传（2026-12-09）
 *
 * 线上现象：170MB 的模型一次 PUT → `net::ERR_CONNECTION_CLOSED`。
 * 原因：Cloudflare 对**单次请求**有 100MB 上传上限，而且单连接跑几分钟
 * 中途抖一下就全废。
 *
 * 这条链路：
 *   建任务 → 每片 8MB 预签名 → 客户端并发 PUT（失败重试）→ 服务端 ListParts
 *   收 ETag → Complete → 上传失败时 Abort 清分片。
 *
 * 服务端**不依赖浏览器读 ETag**（跨域读 ETag 需要桶配 Expose-Headers，
 * 我们改不了）—— 自己 ListParts。
 */

const ROOT = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("planMultipartParts", () => {
  it("空 / 非法大小 ⇒ 空计划", () => {
    expect(planMultipartParts(0)).toEqual([]);
    expect(planMultipartParts(-1)).toEqual([]);
    expect(planMultipartParts(Number.NaN)).toEqual([]);
    expect(planMultipartParts(10, 0)).toEqual([]);
  });

  it("小于一片 / 正好一片 / 多一字节", () => {
    expect(planMultipartParts(1)).toEqual([
      { partNumber: 1, start: 0, size: 1 },
    ]);

    const exact = planMultipartParts(MULTIPART_PART_SIZE_BYTES);
    expect(exact).toHaveLength(1);
    expect(exact[0]).toEqual({
      partNumber: 1,
      start: 0,
      size: MULTIPART_PART_SIZE_BYTES,
    });

    const over = planMultipartParts(MULTIPART_PART_SIZE_BYTES + 1);
    expect(over).toHaveLength(2);
    expect(over[0]?.size).toBe(MULTIPART_PART_SIZE_BYTES);
    expect(over[1]).toEqual({
      partNumber: 2,
      start: MULTIPART_PART_SIZE_BYTES,
      size: 1,
    });
  });

  it("170MB ⇒ 22 片，加起来正好是原大小，起始位置连续", () => {
    const total = 170 * 1024 * 1024;
    const parts = planMultipartParts(total);
    expect(parts).toHaveLength(Math.ceil(total / MULTIPART_PART_SIZE_BYTES));
    expect(parts.reduce((sum, p) => sum + p.size, 0)).toBe(total);
    for (let i = 0; i < parts.length; i++) {
      expect(parts[i]?.partNumber).toBe(i + 1);
      expect(parts[i]?.start).toBe(i * MULTIPART_PART_SIZE_BYTES);
      if (i > 0) {
        const prev = parts[i - 1]!;
        expect(parts[i]?.start).toBe(prev.start + prev.size);
      }
    }
    // 最后一片是零头
    expect(parts.at(-1)?.size).toBeLessThanOrEqual(MULTIPART_PART_SIZE_BYTES);
  });

  it("门限：80MB 以内走单次 PUT，超过走分片", () => {
    expect(shouldUseMultipart(MULTIPART_THRESHOLD_BYTES)).toBe(false);
    expect(shouldUseMultipart(MULTIPART_THRESHOLD_BYTES + 1)).toBe(true);
    expect(shouldUseMultipart(170 * 1024 * 1024)).toBe(true);
  });

  it("扩展名白名单", () => {
    expect(isAllowedPrintModelExtension("ply")).toBe(true);
    expect(isAllowedPrintModelExtension("zip")).toBe(true);
    expect(isAllowedPrintModelExtension("exe")).toBe(false);
  });
});

describe("分片上传接线", () => {
  const UPLOAD_URL = read("src/app/api/print-orders/upload-url/route.ts");
  const COMPLETE = read("src/app/api/print-orders/upload-complete/route.ts");
  const ABORT = read("src/app/api/print-orders/upload-abort/route.ts");
  const CLIENT = read("src/features/print-quote/lib/upload-model.ts");
  const R2 = read("src/features/image-gen/lib/r2.ts");
  const DIALOG = read(
    "src/features/print-quote/components/print-service-quote-dialog.tsx"
  );
  const FORM = read(
    "src/features/print-quote/components/print-service-order-form.tsx"
  );

  it("R2 客户端有建任务 / 签分片 / 列分片 / 完成 / 放弃", () => {
    for (const cmd of [
      "CreateMultipartUploadCommand",
      "UploadPartCommand",
      "ListPartsCommand",
      "CompleteMultipartUploadCommand",
      "AbortMultipartUploadCommand",
    ]) {
      expect(R2).toContain(cmd);
    }
  });

  it("upload-url 支持 multipart 模式", () => {
    expect(UPLOAD_URL).toContain("multipart");
    expect(UPLOAD_URL).toContain("createMultipartUpload");
    expect(UPLOAD_URL).toContain("presignUploadPart");
    expect(UPLOAD_URL).toContain("planMultipartParts");
    expect(UPLOAD_URL).toContain('mode: "multipart"');
    // 签分片失败要收掉任务
    expect(UPLOAD_URL).toContain("abortMultipartUpload");
  });

  it("complete 用 ListParts 自己收 ETag，并校验归属", () => {
    expect(COMPLETE).toContain("listUploadedParts");
    expect(COMPLETE).toContain("completeMultipartUpload");
    expect(COMPLETE).toContain("isOwnModelUrl");
    expect(COMPLETE).toContain("abortMultipartUpload");
    // 服务端不采信客户端交的 ETag
    expect(COMPLETE).not.toContain("req.body.parts");
  });

  it("abort 路由存在且幂等", () => {
    expect(ABORT).toContain("abortMultipartUpload");
    expect(ABORT).toContain("isOwnModelUrl");
    // 清理失败也返回成功
    expect(ABORT).toContain(".catch(() => {})");
  });

  it("客户端大文件走分片、失败会 abort、有进度", () => {
    // 2026-12-10 起走哪条路由**服务端**决定(配了 NAS 就是 NAS 分片),
    // 客户端按返回的 `plan.mode === "multipart"` 执行,不再自己判门限。
    expect(CLIENT).toContain("requestUploadPlan");
    expect(CLIENT).toContain('plan.mode === "multipart"');
    expect(CLIENT).toContain("uploadMultipart");
    expect(CLIENT).toContain("upload-complete");
    expect(CLIENT).toContain("upload-abort");
    expect(CLIENT).toContain("putPartWithRetry");
    expect(CLIENT).toContain("onProgress");
    // 并发上传
    expect(CLIENT).toMatch(/Math\.min\(3, queue\.length\)/);
  });

  it("提交按钮显示上传百分比", () => {
    expect(DIALOG).toContain("uploadPercent");
    expect(FORM).toContain("uploadPercent");
    expect(FORM).toContain("uploadPercent}%");
  });
});
