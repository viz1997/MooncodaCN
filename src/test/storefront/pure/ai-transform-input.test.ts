import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * 「AI 转换失败：imageDataUrl 必须 data URL + aiStyleId + productTypeCode」—— 2026-12-22
 *
 * 这句 400 其实是**三件事混在一句话里**，历史上至少踩过两个坑：
 *
 * 1. `productTypeCode` 不在白名单（原来只列 6 个，漏了 H / K 两个手办型号）
 *    ⇒ 选半身胸像 / 钥匙扣手办必 400，**跟图片一点关系都没有**。
 * 2. `imageDataUrl` 的格式不认（客户端放行 HEIC / GIF / AVIF，
 *    服务端正则只收 png/jpeg/jpg/webp）⇒ 400，报的还是同一句，
 *    用户以为照片坏了，其实换个格式就好。
 *
 * 这个文件守住两条：
 *
 * - **型号白名单从 `PRODUCT_TYPE_CODES` 派生**，8 个 code 全过，
 *   而且以后加型号不会再漏（不许再手写列表）。
 * - **客户端上传前先归一化格式**，服务端报错时必须点名具体字段。
 *
 * 纯函数 / 文件扫描：不碰 DB、不碰网络。
 */

import { PRODUCT_TYPE_CODES } from "@/features/storefront/types";

const ROOT = resolve(process.cwd());

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), "utf8");
}

const TRANSFORM_ROUTE = read("src/app/api/store/ai/transform/route.ts");
const PRICING_ROUTE = read("src/app/api/store/pricing/calculate/route.ts");
const WORKSHOP = read("src/features/storefront/components/custom-workshop.tsx");

describe("AI transform 入参 —— 型号白名单", () => {
  it("两个 store 接口都从 PRODUCT_TYPE_CODES 派生，不手写列表", () => {
    expect(TRANSFORM_ROUTE).toContain(
      "productTypeCode: z.enum(PRODUCT_TYPE_CODES)"
    );
    expect(PRICING_ROUTE).toContain(
      "productTypeCode: z.enum(PRODUCT_TYPE_CODES)"
    );
  });

  it("8 个型号 code 全都要在白名单里（含两个手办 H / K）", () => {
    expect([...PRODUCT_TYPE_CODES]).toEqual([
      "R",
      "A",
      "P",
      "RM",
      "LB",
      "M",
      "H",
      "K",
    ]);
  });

  it("每个 code 都能通过 transform 的入参校验", () => {
    const schema = z.object({
      imageDataUrl: z
        .string()
        .regex(/^data:image\/(png|jpeg|jpg|webp);base64,/),
      aiStyleId: z.string().min(1),
      productTypeCode: z.enum(PRODUCT_TYPE_CODES),
    });
    for (const code of PRODUCT_TYPE_CODES) {
      const res = schema.safeParse({
        imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
        aiStyleId: `sty_mx_${code}RNS`,
        productTypeCode: code,
      });
      expect(res.success, `productTypeCode=${code} 应该通过校验`).toBe(true);
    }
  });

  it("非法 code 要被拒（不能放行未知型号）", () => {
    const schema = z.object({ productTypeCode: z.enum(PRODUCT_TYPE_CODES) });
    expect(schema.safeParse({ productTypeCode: "ZZ" }).success).toBe(false);
    expect(schema.safeParse({ productTypeCode: "M" }).success).toBe(true);
  });
});

describe("AI transform 入参 —— 报错要指名道姓", () => {
  it("400 的 message 里必须带上具体字段和原因", () => {
    // 旧写法是一句「imageDataUrl 必须 data URL + aiStyleId + productTypeCode」
    // ⇒ 用户看不出哪一项坏了。现在必须列出 issues。
    expect(TRANSFORM_ROUTE).toContain("参数校验失败");
    expect(TRANSFORM_ROUTE).toContain("parsed.error.issues");
  });
});

describe("上传图片格式归一化（HEIC / GIF / AVIF 不再被服务端拒）", () => {
  const NORMALIZE_PATH = "src/features/storefront/lib/image-normalize.ts";

  it("归一化模块存在", () => {
    expect(existsSync(resolve(ROOT, NORMALIZE_PATH))).toBe(true);
  });

  it("工坊上传前必须先归一化（不能直接把 HEIC 送服务端）", () => {
    expect(WORKSHOP).toContain("normalizeUploadImage");
    // readAsDataURL 之前要有归一化这一步
    const idxNormalize = WORKSHOP.indexOf("await normalizeUploadImage(file)");
    const idxRead = WORKSHOP.indexOf("reader.readAsDataURL(normalized)");
    expect(idxNormalize).toBeGreaterThan(-1);
    expect(idxRead).toBeGreaterThan(idxNormalize);
  });

  it("归一化失败要给用户看得懂的中文提示", () => {
    const normalize = read(NORMALIZE_PATH);
    expect(normalize).toContain("ImageNormalizeError");
    expect(normalize).toContain("userMessage");
    expect(normalize).toContain("另存为 JPG 或 PNG");
  });

  it("服务端接受的 MIME 格式与客户端归一化后的输出一致（jpeg）", () => {
    const normalize = read(NORMALIZE_PATH);
    // 服务端正则：png|jpeg|jpg|webp
    expect(TRANSFORM_ROUTE).toContain(
      "z.string().regex(/^data:image\\/(png|jpeg|jpg|webp);base64,/)"
    );
    // 客户端兜底编码成 image/jpeg —— 在服务端白名单里
    expect(normalize).toContain('"image/jpeg"');
    expect(normalize).toMatch(/"image\/jpeg",\s*0\.92/);
  });
});
