import { describe, expect, it } from "vitest";

/**
 * 手办「类型是商品内的选择项」的测试（2026-12-22）
 *
 * 需求：
 * > 「手办里面增加类型（单人、双人、一人一宠）给用户选择，类型不再作为单独产品」
 *
 * ⇒ 商城里手办是 **3 个商品**（全身 / 半身 / 钥匙扣），
 * **类型是商品内的一个选择项**，前端按类型把风格分组。
 *
 * 纯函数：不碰 DB、不碰网络。
 */

import {
  buildFigureStyles,
  FIGURE_ARTS,
  FIGURE_KINDS,
  FIGURE_THEMES,
  FIGURE_TYPES,
  figureAxisOptions,
  figureMaskId,
  figureMatrixCode,
  figureStyleId,
  figureTypeOptions,
  filterStylesByType,
  findFigureStyleByAxes,
  parseFigureStyleAxes,
} from "@/features/storefront/lib/figure-matrix";
import { MOCK_PRODUCTS } from "@/features/storefront/lib/mock-catalog";
import { calculatePricing } from "@/features/storefront/lib/pricing";
import type { CustomizationSpec } from "@/features/storefront/types";

describe("figure-matrix —— 四个维度", () => {
  it("款式 3 个（全身 / 半身 / 钥匙扣手办）", () => {
    expect(FIGURE_KINDS.map((k) => k.code)).toEqual(["F", "H", "K"]);
  });

  it("画风 2 个（写实 / Q版）× 主题 9 个（含中国古装）", () => {
    expect(FIGURE_ARTS.map((a) => a.code)).toEqual(["R", "C"]);
    expect(FIGURE_THEMES.length).toBe(9);
    expect(FIGURE_THEMES.map((t) => t.zh)).toContain("中国古装");
    expect(FIGURE_THEMES.find((t) => t.key === "chinese_ancient")).toEqual({
      key: "chinese_ancient",
      code: "A",
      zh: "中国古装",
      en: "Ancient Chinese",
    });
  });

  it("类型 4 个，用户点名的三个排前面，宠物排最后", () => {
    expect(FIGURE_TYPES.map((t) => t.key)).toEqual([
      "single",
      "couple",
      "human_pet",
      "pet_only",
    ]);
    expect(FIGURE_TYPES.slice(0, 3).map((t) => t.zh)).toEqual([
      "单人",
      "双人",
      "一人一宠",
    ]);
  });

  it("4 位矩阵码 = 款式 + 画风 + 主题 + 类型", () => {
    expect(
      figureMatrixCode("full_figure", "realistic", "normal", "single")
    ).toBe("FRNS");
    expect(figureMatrixCode("half_bust", "chibi", "birthday", "couple")).toBe(
      "HCBD"
    );
    expect(
      figureMatrixCode("keychain_figure", "realistic", "funny", "human_pet")
    ).toBe("KRFP");
    expect(
      figureMatrixCode("full_figure", "realistic", "chinese_ancient", "single")
    ).toBe("FRAS");
  });

  it("效果模板 id / 风格 id 纯代码推导（mock 与 DB 完全一致）", () => {
    expect(figureMaskId("FRNS")).toBe("MASK_MX_FRNS");
    expect(figureStyleId("FRNS")).toBe("sty_mx_FRNS");
  });
});

describe("figure-matrix —— 每个款式 72 个风格", () => {
  it("4 类型 × 2 画风 × 9 主题 = 72", () => {
    for (const kind of FIGURE_KINDS) {
      const styles = buildFigureStyles(kind.key);
      expect(styles.length).toBe(72);
      expect(new Set(styles.map((s) => s.id)).size).toBe(72);
      expect(new Set(styles.map((s) => s.maskId)).size).toBe(72);
    }
  });

  it("每个风格都带类型归属，且每个类型 18 个", () => {
    const styles = buildFigureStyles("full_figure");
    for (const type of FIGURE_TYPES) {
      const inType = styles.filter((s) => s.figureType === type.key);
      expect(inType.length).toBe(18);
    }
  });

  it("三个款式的风格 id 互不重叠（216 个全局唯一）", () => {
    const all = FIGURE_KINDS.flatMap((k) =>
      buildFigureStyles(k.key).map((s) => s.id)
    );
    expect(all.length).toBe(216);
    expect(new Set(all).size).toBe(216);
  });
});

describe("figure-matrix —— 类型分组", () => {
  it("figureTypeOptions 从风格列表推可选项（按固定顺序）", () => {
    const options = figureTypeOptions(buildFigureStyles("full_figure"));
    expect(options.map((o) => o.key)).toEqual([
      "single",
      "couple",
      "human_pet",
      "pet_only",
    ]);
    expect(options[0]?.name).toBe("单人");
  });

  it("filterStylesByType 按类型过滤", () => {
    const styles = buildFigureStyles("full_figure");
    const couple = filterStylesByType(styles, "couple");
    expect(couple.length).toBe(18);
    expect(couple.every((s) => s.figureType === "couple")).toBe(true);
  });

  it("没有类型归属的风格（老数据）不会被过滤掉", () => {
    const styles = [
      { id: "a", figureType: "single" },
      { id: "b", figureType: null },
    ];
    const filtered = filterStylesByType(styles, "single");
    expect(filtered.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("风格全都没有类型归属 ⇒ 原样返回（老数据不丢风格）", () => {
    const styles = [
      { id: "a", figureType: null },
      { id: "b", figureType: null },
    ];
    expect(filterStylesByType(styles, "single").length).toBe(2);
  });
});

describe("商城目录 —— 手办是 3 个商品，类型在商品内", () => {
  const figures = MOCK_PRODUCTS.filter((p) => p.handle.startsWith("figure-"));

  it("手办只有 3 个（不再是 12 个「款式 × 类型」）", () => {
    expect(figures.map((p) => p.handle)).toEqual([
      "figure-full",
      "figure-bust",
      "figure-keychain",
    ]);
  });

  it("旧的 12 个 handle 全部不存在了", () => {
    const handles = new Set(MOCK_PRODUCTS.map((p) => p.handle));
    for (const old of [
      "figure-full-single",
      "figure-full-couple",
      "figure-full-human-pet",
      "figure-full-pet",
      "figure-bust-single",
      "figure-bust-couple",
      "figure-bust-human-pet",
      "figure-bust-pet",
      "figure-keychain-single",
      "figure-keychain-couple",
      "figure-keychain-human-pet",
      "figure-keychain-pet",
    ]) {
      expect(handles.has(old)).toBe(false);
    }
  });

  it("每个手办商品都带 4 个类型选择项 + 72 个风格", () => {
    for (const product of figures) {
      expect(product.figureTypes?.map((t) => t.key)).toEqual([
        "single",
        "couple",
        "human_pet",
        "pet_only",
      ]);
      expect(product.aiStyles.length).toBe(72);
    }
  });

  it("非手办商品（钥匙扣 / 冰箱贴）没有类型选择项", () => {
    for (const product of MOCK_PRODUCTS) {
      if (product.handle.startsWith("figure-")) continue;
      expect(product.figureTypes).toBeUndefined();
    }
  });

  it("商城在售商品数 = 11（4 钥匙扣 + 3 手办 + 4 冰箱贴）", () => {
    expect(MOCK_PRODUCTS.length).toBe(11);
  });
});

describe("结算 —— 手办风格按 aiStyleId 认得出来", () => {
  const found = MOCK_PRODUCTS.find((p) => p.handle === "figure-full");
  if (!found) throw new Error("figure-full 不在目录里");
  const product = found;

  function specFor(aiStyleId: string): CustomizationSpec {
    return {
      productId: product.id,
      productHandle: product.handle,
      productTypeCode: product.productTypeCode,
      materialId: product.materials[0]?.id ?? "",
      sizeId: product.sizes[0]?.id ?? "",
      aiStyleId,
      engravingText: "",
      rushOrder: false,
      accessoryVariantIds: [],
      quantity: 1,
      previewImageUrl: "",
      originalImageUrl: "",
    };
  }

  it("每个类型的风格都能算价（不再报「未知 AI 风格」）", () => {
    for (const type of FIGURE_TYPES) {
      const style = product.aiStyles.find((s) => s.figureType === type.key);
      if (!style) throw new Error(`没有 ${type.key} 的风格`);
      const pricing = calculatePricing(specFor(style.id));
      expect(pricing.unitPriceCents).toBeGreaterThan(0);
      expect(pricing.totalPriceCents).toBe(
        pricing.discountedUnitPriceCents * 1
      );
    }
  });

  it("半身胸像(H)与钥匙扣手办(K)也能算价", () => {
    for (const handle of ["figure-bust", "figure-keychain"]) {
      const p = MOCK_PRODUCTS.find((x) => x.handle === handle);
      if (!p) throw new Error(`${handle} 不在目录里`);
      const style = p.aiStyles[0];
      if (!style) throw new Error(`${handle} 没有风格`);
      const pricing = calculatePricing({
        productId: p.id,
        productHandle: p.handle,
        productTypeCode: p.productTypeCode,
        materialId: p.materials[0]?.id ?? "",
        sizeId: p.sizes[0]?.id ?? "",
        aiStyleId: style.id,
        engravingText: "",
        rushOrder: false,
        accessoryVariantIds: [],
        quantity: 1,
        previewImageUrl: "",
        originalImageUrl: "",
      });
      expect(pricing.unitPriceCents).toBeGreaterThan(0);
    }
  });
});

/**
 * 商品内的 AI 风格区拆成「风格 / 款式」两层（2026-12-22）
 *
 * 需求：
 * > 「继续拆分风格和款式，不需要写 ai 风格」
 *
 * ⇒ 商品里不再是 64 个卡片平铺，而是：
 *   **风格**（写实 / Q版）× **款式**（生日 / 职业 / …）
 *   再叠上商品内的**类型**（单人 / 双人 / …）
 * 三层定位到唯一的效果模板 ⇒ **不新写任何提示词 / 效果模板**。
 */
describe("figure-matrix —— 风格 / 款式 两层", () => {
  const full = MOCK_PRODUCTS.find((p) => p.handle === "figure-full");
  if (!full) throw new Error("figure-full 不在目录里");

  it("风格 id 能解出画风 / 主题 / 类型三层", () => {
    expect(parseFigureStyleAxes("sty_mx_FRNS")).toEqual({
      art: "realistic",
      theme: "normal",
      type: "single",
    });
    expect(parseFigureStyleAxes("sty_mx_HCBD")).toEqual({
      art: "chibi",
      theme: "birthday",
      type: "couple",
    });
    expect(parseFigureStyleAxes("sty_mx_KRAS")).toEqual({
      art: "realistic",
      theme: "chinese_ancient",
      type: "single",
    });
  });

  it("解不出来的 id（老的字典风格）返回 null，不会炸", () => {
    expect(parseFigureStyleAxes("ai_original")).toBeNull();
    expect(parseFigureStyleAxes("ai_qversion")).toBeNull();
    expect(parseFigureStyleAxes("")).toBeNull();
  });

  it("两层可选项 = 2 种风格 × 9 款款式", () => {
    const axes = figureAxisOptions(full.aiStyles);
    expect(axes.arts.map((a) => a.key)).toEqual(["realistic", "chibi"]);
    expect(axes.arts.map((a) => a.name)).toEqual(["写实", "Q版"]);
    expect(axes.themes.length).toBe(9);
    expect(axes.themes.map((t) => t.name)).toContain("生日");
    expect(axes.themes.map((t) => t.name)).toContain("中国古装");
  });

  it("按类型过滤后，两层选项仍然是全的（矩阵是完整的）", () => {
    for (const type of FIGURE_TYPES) {
      const axes = figureAxisOptions(full.aiStyles, type.key);
      expect(axes.arts.length).toBe(2);
      expect(axes.themes.length).toBe(9);
    }
  });

  it("类型 × 风格 × 款式 ⇒ 唯一那一个风格（maskId 跟着走）", () => {
    for (const type of FIGURE_TYPES) {
      for (const art of FIGURE_ARTS) {
        for (const theme of FIGURE_THEMES) {
          const style = findFigureStyleByAxes(full.aiStyles, {
            type: type.key,
            art: art.key,
            theme: theme.key,
          });
          expect(style).not.toBeNull();
          expect(style?.figureType).toBe(type.key);
          expect(style?.maskId).toBe(
            figureMaskId(
              figureMatrixCode("full_figure", art.key, theme.key, type.key)
            )
          );
        }
      }
    }
  });

  it("两层合起来刚好覆盖 72 个风格，一个不多一个不少", () => {
    const seen = new Set<string>();
    for (const type of FIGURE_TYPES) {
      for (const art of FIGURE_ARTS) {
        for (const theme of FIGURE_THEMES) {
          const style = findFigureStyleByAxes(full.aiStyles, {
            type: type.key,
            art: art.key,
            theme: theme.key,
          });
          if (style) seen.add(style.id);
        }
      }
    }
    expect(seen.size).toBe(72);
  });

  it("没有风格 / 款式两层的商品（钥匙扣 / 冰箱贴）不受影响", () => {
    for (const product of MOCK_PRODUCTS) {
      if (product.handle.startsWith("figure-")) continue;
      const axes = figureAxisOptions(product.aiStyles);
      expect(axes.arts.length).toBe(0);
      expect(axes.themes.length).toBe(0);
    }
  });
});
