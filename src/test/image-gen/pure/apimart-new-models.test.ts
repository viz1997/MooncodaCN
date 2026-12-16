/**
 * apimart 新模型接线（2026-12-10）
 *
 * 覆盖：
 * - 4 个新模型在 `IMAGE_MODELS` / `IMAGE_MODEL_LIST` 里
 * - 上游 model 名对得上 apimart 文档（gemini-nano-banana-3 / -ext、
 *   gpt-image-2.5-ext、gpt-image-2.6-ext）
 * - nano-banana-3-ext 的 batch 上限是 1（Ext 通道省略 n）
 *
 * 注意：这里**不** import `adapters.ts` —— 它会经 `generation-service`
 * 拉进 `@/db`，单测环境没有 DATABASE_URL。适配器完整性由
 * `IMAGE_ADAPTERS: Record<ImageModelId, ...>` 的类型约束 + tsc 守住。
 */

import { describe, expect, it } from "vitest";

import {
  IMAGE_MODELS,
  IMAGE_MODEL_LIST,
} from "@/features/image-gen/lib/image-models/types";

const NEW_MODELS = [
  "apimart_gpt_image_25_ext",
  "apimart_gpt_image_26_ext",
  "apimart_nano_banana_3",
  "apimart_nano_banana_3_ext",
] as const;

describe("apimart 新模型接线", () => {
  it.each(NEW_MODELS)("%s 在模型表 / 列表里", (id) => {
    expect(IMAGE_MODELS[id]).toBeTruthy();
    expect(IMAGE_MODELS[id].id).toBe(id);
    expect(IMAGE_MODEL_LIST.some((m) => m.id === id)).toBe(true);
  });

  it("上游 model 名跟 apimart 文档一致", () => {
    expect(IMAGE_MODELS.apimart_gpt_image_25_ext.fullName).toBe(
      "Apimart gpt-image-2.5-ext"
    );
    expect(IMAGE_MODELS.apimart_gpt_image_26_ext.fullName).toBe(
      "Apimart gpt-image-2.6-ext"
    );
    expect(IMAGE_MODELS.apimart_nano_banana_3.fullName).toBe(
      "Apimart gemini-nano-banana-3"
    );
    expect(IMAGE_MODELS.apimart_nano_banana_3_ext.fullName).toBe(
      "Apimart gemini-nano-banana-3-ext"
    );
  });

  it("nano-banana-3-ext 一次只出一张（Ext 通道省略 n）", () => {
    expect(
      IMAGE_MODELS.apimart_nano_banana_3_ext.capabilities.maxBatchSize
    ).toBe(1);
  });

  it("全部走 apimart 的同一个生图端点", () => {
    for (const id of NEW_MODELS) {
      expect(IMAGE_MODELS[id].apiEndpoint).toBe(
        "https://api.apimart.ai/v1/images/generations"
      );
      expect(IMAGE_MODELS[id].apiKeyEnv).toBe("APIMART_API_KEY");
      expect(IMAGE_MODELS[id].asyncMode).toBe(true);
    }
  });
});
