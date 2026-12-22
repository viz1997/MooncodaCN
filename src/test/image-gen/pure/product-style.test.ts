/**
 * 商品款式 / 画风 / 主题 / 构图 + 关联效果模板（2026-12-21）
 *
 * 覆盖三块纯逻辑：
 *
 * 1. `product-style.ts` —— code → 中文标签，以及列表卡片上的「风格摘要」
 * 2. `product-form.ts` —— 表单值 ↔ action 入参（基础价换算、效果模板 id 空串转 null）
 * 3. `productFormSchema` —— admin action 的 zod 校验（非法取值要挡住）
 */

import { describe, expect, it } from "vitest";
import type { AdminProduct } from "@/features/image-gen/lib/db-products";
import {
  formValuesToInput,
  type ProductFormValues,
  productFormSchema,
  productToFormValues,
} from "@/features/image-gen/lib/product-form";
import {
  DEFAULT_PRODUCT_COMPOSITION,
  DEFAULT_PRODUCT_THEME,
  PRODUCT_ART_STYLE_OPTIONS,
  PRODUCT_COMPOSITION_OPTIONS,
  PRODUCT_STYLE_KIND_OPTIONS,
  PRODUCT_THEME_OPTIONS,
  productArtStyleLabel,
  productCompositionLabel,
  productStyleKindLabel,
  productStyleSummary,
  productThemeLabel,
} from "@/features/image-gen/lib/product-style";

function makeAdminProduct(overrides: Partial<AdminProduct> = {}): AdminProduct {
  return {
    code: "A",
    name: "全身手办",
    nameEn: "Figure",
    category: "figure",
    description: "",
    coverUrl: "",
    basePriceCents: 19900,
    leadTimeDays: 7,
    accent: "",
    status: "active",
    sortOrder: 0,
    styleKind: "full_figure",
    artStyle: "realistic",
    theme: "normal",
    composition: "single",
    effectTemplateId: null,
    accessoryVariantCount: 0,
    activeSkuCount: 0,
    totalSkuCount: 0,
    priceRangeCents: null,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

describe("product-style —— 字典与标签", () => {
  it("款式有五个：全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣 / 钥匙扣手办", () => {
    expect(PRODUCT_STYLE_KIND_OPTIONS.map((o) => o.label)).toEqual([
      "全身手办",
      "半身胸像",
      "全身钥匙扣",
      "半身钥匙扣",
      "钥匙扣手办",
    ]);
  });

  it("画风有写实 / Q版", () => {
    expect(PRODUCT_ART_STYLE_OPTIONS.map((o) => o.label)).toEqual([
      "写实",
      "Q版",
    ]);
  });

  it("主题含常规（默认）/ 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪 / 中国古装", () => {
    expect(PRODUCT_THEME_OPTIONS.map((o) => o.label)).toEqual([
      "常规",
      "生日",
      "职业",
      "毕业",
      "婚礼",
      "新年",
      "圣诞节",
      "搞怪",
      "中国古装",
    ]);
    expect(DEFAULT_PRODUCT_THEME).toBe("normal");
  });

  it("类型含单人（默认）/ 双人 / 人宠 / 宠物", () => {
    expect(PRODUCT_COMPOSITION_OPTIONS.map((o) => o.label)).toEqual([
      "单人",
      "双人",
      "人宠",
      "宠物",
    ]);
    expect(DEFAULT_PRODUCT_COMPOSITION).toBe("single");
  });

  it("code → 中文标签", () => {
    expect(productStyleKindLabel("half_bust")).toBe("半身胸像");
    expect(productArtStyleLabel("chibi")).toBe("Q版");
    expect(productThemeLabel("christmas")).toBe("圣诞节");
    expect(productThemeLabel("chinese_ancient")).toBe("中国古装");
    expect(productCompositionLabel("human_pet")).toBe("人宠");
  });

  it("未知 code / 空值不返回标签（不显示成空白行）", () => {
    expect(productStyleKindLabel("not_exist")).toBeUndefined();
    expect(productStyleKindLabel("")).toBeUndefined();
    expect(productStyleKindLabel(null)).toBeUndefined();
  });
});

describe("productStyleSummary —— 列表卡片上的一行小字", () => {
  it("没配的维度跳过，默认的主题/类型不占位", () => {
    expect(
      productStyleSummary({
        styleKind: "full_figure",
        artStyle: "chibi",
        theme: "normal",
        composition: "single",
      })
    ).toBe("全身手办 · Q版");
  });

  it("非默认的主题 / 类型要显示", () => {
    expect(
      productStyleSummary({
        styleKind: "half_keychain",
        artStyle: "realistic",
        theme: "birthday",
        composition: "couple",
      })
    ).toBe("半身钥匙扣 · 写实 · 生日 · 双人");
  });

  it("一个都没配 → 空串（调用方据此不渲染这一行）", () => {
    expect(
      productStyleSummary({
        styleKind: "",
        artStyle: "",
        theme: "normal",
        composition: "single",
      })
    ).toBe("");
  });
});

describe("productFormSchema —— admin action 的 zod 校验", () => {
  const minimal = {
    code: "A",
    name: "全身手办",
    // coverUrl 必填（空串 = 不设封面）
    coverUrl: "",
  };

  it("缺省时四个维度取默认值（主题=常规 / 类型=单人 / 款式与画风=未设置）", () => {
    const parsed = productFormSchema.parse(minimal);
    expect(parsed.styleKind).toBe("");
    expect(parsed.artStyle).toBe("");
    expect(parsed.theme).toBe("normal");
    expect(parsed.composition).toBe("single");
    expect(parsed.effectTemplateId).toBeNull();
  });

  it("合法的款式 / 画风 / 主题 / 类型都放过", () => {
    const parsed = productFormSchema.parse({
      ...minimal,
      styleKind: "half_bust",
      artStyle: "chibi",
      theme: "wedding",
      composition: "human_pet",
    });
    expect(parsed.styleKind).toBe("half_bust");
    expect(parsed.artStyle).toBe("chibi");
    expect(parsed.theme).toBe("wedding");
    expect(parsed.composition).toBe("human_pet");
  });

  it("非法的款式 / 画风 / 主题 / 类型要挡住", () => {
    expect(
      productFormSchema.safeParse({ ...minimal, styleKind: "big_head" }).success
    ).toBe(false);
    expect(
      productFormSchema.safeParse({ ...minimal, artStyle: "anime" }).success
    ).toBe(false);
    expect(
      productFormSchema.safeParse({ ...minimal, theme: "halloween" }).success
    ).toBe(false);
    expect(
      productFormSchema.safeParse({ ...minimal, composition: "trio" }).success
    ).toBe(false);
  });

  it("空的款式 / 画风合法（= 未设置）", () => {
    const parsed = productFormSchema.parse({
      ...minimal,
      styleKind: "",
      artStyle: "",
    });
    expect(parsed.styleKind).toBe("");
    expect(parsed.artStyle).toBe("");
  });

  it("效果模板 id 允许空串 / null / 非空串", () => {
    expect(
      productFormSchema.safeParse({ ...minimal, effectTemplateId: "" }).success
    ).toBe(true);
    expect(
      productFormSchema.safeParse({ ...minimal, effectTemplateId: null })
        .success
    ).toBe(true);
    expect(
      productFormSchema.safeParse({ ...minimal, effectTemplateId: "mask_1" })
        .success
    ).toBe(true);
  });
});

describe("product-form —— 表单值 ↔ action 入参", () => {
  const baseValues: ProductFormValues = {
    code: "A",
    name: "全身手办",
    nameEn: "Figure",
    category: "figure",
    description: "",
    coverUrl: "",
    basePriceYuan: 199,
    leadTimeDays: 7,
    accent: "",
    status: "active",
    sortOrder: 0,
    styleKind: "full_figure",
    artStyle: "chibi",
    theme: "birthday",
    composition: "couple",
    effectTemplateId: "mask_001",
  };

  it("回填：DB 行 → 表单值（基础价分 → 元）", () => {
    const values = productToFormValues(
      makeAdminProduct({ basePriceCents: 19900 })
    );
    expect(values.basePriceYuan).toBe(199);
    expect(values.styleKind).toBe("full_figure");
    expect(values.artStyle).toBe("realistic");
    expect(values.theme).toBe("normal");
    expect(values.composition).toBe("single");
    expect(values.effectTemplateId).toBe("");
  });

  it("提交：基础价元 → 分（浮点不出错）", () => {
    const input = formValuesToInput({ ...baseValues, basePriceYuan: 19.99 });
    expect(input.basePriceCents).toBe(1999);
  });

  it("提交：空的关联效果模板 → null（DB 存 null，不存空串）", () => {
    const input = formValuesToInput({ ...baseValues, effectTemplateId: "" });
    expect(input.effectTemplateId).toBeNull();
  });

  it("提交：四个款式维度原样带过去", () => {
    const input = formValuesToInput(baseValues);
    expect(input.styleKind).toBe("full_figure");
    expect(input.artStyle).toBe("chibi");
    expect(input.theme).toBe("birthday");
    expect(input.composition).toBe("couple");
    expect(input.effectTemplateId).toBe("mask_001");
  });

  it("往返：表单值 → 入参 → 表单值（除了单位换算都还原）", () => {
    const input = formValuesToInput(baseValues);
    const back = productToFormValues(
      makeAdminProduct({
        ...input,
        basePriceCents: input.basePriceCents,
        effectTemplateId: input.effectTemplateId,
      })
    );
    expect(back.styleKind).toBe(baseValues.styleKind);
    expect(back.artStyle).toBe(baseValues.artStyle);
    expect(back.theme).toBe(baseValues.theme);
    expect(back.composition).toBe(baseValues.composition);
    expect(back.effectTemplateId).toBe(baseValues.effectTemplateId);
    expect(back.basePriceYuan).toBe(baseValues.basePriceYuan);
  });
});
