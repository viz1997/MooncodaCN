import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { describe, expect, it } from "vitest";

/**
 * 预签名上传不能带「空 body 的 CRC32」（2026-12-09 线上故障）
 *
 * `@aws-sdk/client-s3` ≥ 3.729 默认给 PutObject 注入 CRC32 校验和；预签名时
 * 没有 body，于是把**空串的校验和**（`x-amz-checksum-crc32=AAAAAA==`）签进
 * URL。客户端 PUT 真文件时 R2 校验对不上，直接断连接 —— 浏览器只看到
 * `net::ERR_CONNECTION_CLOSED` / `TypeError: Failed to fetch`。
 *
 * `getR2Client()` 里关掉默认注入（`requestChecksumCalculation:
 * "WHEN_REQUIRED"`）之后，URL 里这两个参数必须消失。
 */
describe("R2 预签名上传的校验和", () => {
  it("URL 里没有 x-amz-checksum-crc32 / x-amz-sdk-checksum-algorithm", async () => {
    process.env.R2_ACCOUNT_ID = "test-account";
    process.env.R2_ACCESS_KEY_ID = "test-key";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret";

    const { getR2Client } = await import("@/features/image-gen/lib/r2");
    const url = await getSignedUrl(
      getR2Client(),
      new PutObjectCommand({
        Bucket: "test-bucket",
        Key: "print-orders/x/2026-12-09/model.zip",
        ContentType: "application/octet-stream",
        ContentLength: 1234,
      }),
      { expiresIn: 600 }
    );

    const parsed = new URL(url);
    expect(parsed.searchParams.get("x-amz-checksum-crc32")).toBeNull();
    expect(parsed.searchParams.get("x-amz-sdk-checksum-algorithm")).toBeNull();
    // Content-Length 仍然签进 URL（声明多少就必须传多少）
    expect(parsed.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length"
    );
  });

  it("另外两处预签名客户端也关掉了默认校验和", () => {
    const root = resolve(process.cwd());
    for (const file of [
      "src/features/storage/providers/s3.ts",
      "src/app/api/upload/presigned/route.ts",
    ]) {
      const code = readFileSync(resolve(root, file), "utf8");
      expect(code).toContain('requestChecksumCalculation: "WHEN_REQUIRED"');
      expect(code).toContain('responseChecksumValidation: "WHEN_REQUIRED"');
    }
  });
});
