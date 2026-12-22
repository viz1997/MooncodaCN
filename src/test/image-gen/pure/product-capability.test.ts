/**
 * /api/image-gen/products 装配层 —— 纯函数单元测试
 *
 * 2026-10-18 v1.6.0:覆盖 product-capability.ts 的核心装配逻辑,不走 DB。
 * 测试目标:
 * 1) parseProductTypeCodes —— 校验入参 + 大写归一化 + 未知 code 抛错
 * 2) resolveLocale —— query > Accept-Language > 默认 zh
 * 3) assembleProductCapabilities —— 字典 + 变体表 + 模板 join 装配正确
 *    a) filterCodes 只返指定产品
 *    b) keyScope 白名单按 maskId 过滤
 *    c) M 产品的 accessories 含 glass_cover + 3 个变体
 *    d) R 产品的 accessories 含 braided_rope + 8 个变体
 *    e) 老配件(leather/metal/stand)的 variants = []
 *    f) visualStyles 按 id 去重聚合
 *    g) allowedCapabilities 覆盖合并(任一 false 即 false)
 *    h) allowedAccessories JSON 字符串数组正确解析
 *    i) 空 effects 返 []
 *    j) productEffect.productTypeCode 为空/null 自动跳过
 *
 * 鉴权(401/429)和 Cache-Control 头已由 requireExternalApiKey 和
 * rate-limit helper 各自覆盖(external-api-key-service.test.ts /
 * poll-public-view.test.ts 的同模式),route 层在 src/app/api/image-gen/
 * products/route.ts 内调用,本测聚焦装配逻辑。
 */

import { describe, expect, it, vi } from "vitest";

// 单元测试不走 DB,但 product-capability.ts 顶层 import 了 @/db,会触发
// DATABASE_URL 校验。给个空 stub 绕过,本测只调纯函数(getActiveVariantsByProduct
// / getActiveProductEffectsWithTemplates 不会被调到,即便被调也只是返回 undefined
// 链式方法,装配阶段不用 db)。
vi.mock("@/db", () => ({ db: {} }));

import type {
  AccessoryVariantDef,
  ProductVariantSummary,
} from "@/db/image-gen-types";
import type {
  ProductRow,
  productAccessoryVariant,
  productEffect,
  promptTemplate,
} from "@/db/schema";
import {
  type AccessoryCode,
  PRODUCT_META,
} from "@/features/gpt-image/lib/product-catalog";
import {
  buildCatalogDictionaryFromCodeConstants,
  type CatalogAccessoryDef,
  type CatalogAccessoryOptionDef,
  type CatalogDictionary,
  type CatalogSizeDef,
} from "@/features/image-gen/lib/catalog-dictionary";
import {
  _internals,
  assembleProductCapabilities,
  parseProductTypeCodes,
  resolveLocale,
} from "@/features/image-gen/lib/product-capability";

// ----------------------------------------------------------------------
// Fixture helpers —— 最小可用的 mock 行(只填装配路径读到的字段)
// ----------------------------------------------------------------------

type EffectRow = typeof productEffect.$inferSelect;
type TemplateRow = typeof promptTemplate.$inferSelect;
type VariantRow = typeof productAccessoryVariant.$inferSelect;

function makeEffect(overrides: Partial<EffectRow> = {}): EffectRow {
  return {
    id: "eff_x",
    name: "Default",
    category: "默认",
    description: "",
    previewUrl: "https://example.com/preview.png",
    prompt: "test prompt",
    variables: [],
    model: "qwen",
    config: { style: "custom" },
    scene: "generate_2d",
    promptTemplateId: null,
    versions: [],
    price: 0,
    status: "active",
    usageCount: 0,
    successRate: 0,
    avgDuration: 0,
    author: "admin",
    productLineIds: [],
    productTypeCode: "R",
    allowedSizes: null,
    allowedAccessories: null,
    allowedCapabilities: null,
    allowedColors: null,
    styleKind: "",
    artStyle: "",
    theme: "normal",
    composition: "single",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeTemplate(overrides: Partial<TemplateRow> = {}): TemplateRow {
  return {
    id: "tpl_x",
    name: "Tpl",
    description: "",
    prompt: "p",
    variables: [],
    model: "qwen",
    price: 0,
    size: "1024x1024",
    candidateCount: 4,
    coverUrl: null,
    referenceImageUrl: null,
    isActive: true,
    outputMode: "grid",
    productTypeCode: "R",
    allowedSizes: null,
    allowedAccessories: null,
    styles: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeVariant(overrides: Partial<VariantRow> = {}): VariantRow {
  return {
    id: "var_x",
    productTypeCode: "R",
    accessoryCode: "braided_rope",
    variantCode: "rope_red",
    name: "正红",
    nameEn: "Red",
    swatch: "#C0392B",
    priceDeltaCents: 200,
    sortOrder: 0,
    // 2026-11-14:适用尺寸(DB 里存 JSON 数组字符串);空数组 = 通用
    appliesToSizesCm: "[]",
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeVariantMap(
  rows: VariantRow[]
): Map<string, Map<AccessoryCode, AccessoryVariantDef[]>> {
  const out = new Map<string, Map<AccessoryCode, AccessoryVariantDef[]>>();
  for (const r of rows) {
    let inner = out.get(r.productTypeCode);
    if (!inner) {
      inner = new Map();
      out.set(r.productTypeCode, inner);
    }
    let arr = inner.get(r.accessoryCode as AccessoryCode);
    if (!arr) {
      arr = [];
      inner.set(r.accessoryCode as AccessoryCode, arr);
    }
    arr.push({
      code: r.variantCode,
      name: { zh: r.name, en: r.nameEn },
      swatch: r.swatch ?? null,
      priceDeltaCents: r.priceDeltaCents,
    });
  }
  // 与 product-capability.ts:getActiveVariantsByProduct 一致:按 code 升序
  for (const inner of out.values()) {
    for (const arr of inner.values()) {
      arr.sort((a, b) => a.code.localeCompare(b.code));
    }
  }
  return out;
}

/** 全套 R 钥匙扣编织绳变体(8 色)+ M 玻璃罩 3 尺寸 + 老配件空 */
function makeRopeVariants(): VariantRow[] {
  const colors: Array<[string, string, string, string]> = [
    ["rope_red", "正红", "Red", "#C0392B"],
    ["rope_black", "墨黑", "Black", "#1A1A1A"],
    ["rope_blue", "宝蓝", "Blue", "#1F3A93"],
    ["rope_green", "墨绿", "Green", "#1E8449"],
    ["rope_yellow", "明黄", "Yellow", "#F1C40F"],
    ["rope_purple", "紫罗兰", "Purple", "#7D3C98"],
    ["rope_white", "米白", "White", "#F8F8F8"],
    ["rope_brown", "咖啡", "Brown", "#6E4B2A"],
  ];
  return colors.map(([code, zh, en, hex], i) =>
    makeVariant({
      id: `v_rope_${code}`,
      productTypeCode: "R",
      accessoryCode: "braided_rope",
      variantCode: code,
      name: zh,
      nameEn: en,
      swatch: hex,
      priceDeltaCents: 200,
      sortOrder: i,
    })
  );
}

function makeGlassVariants(): VariantRow[] {
  return [
    makeVariant({
      id: "v_glass_4",
      productTypeCode: "M",
      accessoryCode: "glass_cover",
      variantCode: "glass_4",
      name: "4cm 罩",
      nameEn: "4cm Cover",
      swatch: null,
      priceDeltaCents: 0,
      sortOrder: 0,
    }),
    makeVariant({
      id: "v_glass_6",
      productTypeCode: "M",
      accessoryCode: "glass_cover",
      variantCode: "glass_6",
      name: "6cm 罩",
      nameEn: "6cm Cover",
      swatch: null,
      priceDeltaCents: 500,
      sortOrder: 1,
    }),
    makeVariant({
      id: "v_glass_8",
      productTypeCode: "M",
      accessoryCode: "glass_cover",
      variantCode: "glass_8",
      name: "8cm 罩",
      nameEn: "8cm Cover",
      swatch: null,
      priceDeltaCents: 1000,
      sortOrder: 2,
    }),
  ];
}

function makeLeatherVariants(): VariantRow[] {
  // 5 色(种子脚本设定);覆盖「老配件走表」分支
  return ["brown", "black", "red", "white", "natural"].map((code, i) =>
    makeVariant({
      id: `v_leather_${code}`,
      productTypeCode: "R",
      accessoryCode: "leather",
      variantCode: `leather_${code}`,
      name: code,
      nameEn: code,
      swatch: "#000000",
      sortOrder: i,
    })
  );
}

// ----------------------------------------------------------------------
// parseProductTypeCodes
// ----------------------------------------------------------------------

describe("parseProductTypeCodes", () => {
  it("空 / null → null(返全部)", () => {
    expect(parseProductTypeCodes(null)).toBeNull();
    expect(parseProductTypeCodes("")).toBeNull();
    expect(parseProductTypeCodes("   ")).toBeNull();
  });

  it("合法 code 列表 → 大写归一化 + 去空", () => {
    expect(parseProductTypeCodes("R,M,P")).toEqual(["R", "M", "P"]);
    expect(parseProductTypeCodes(" r , m ")).toEqual(["R", "M"]);
  });

  it("未知 code → 抛错(防止拼错静默走全集)", () => {
    expect(() => parseProductTypeCodes("R,XX")).toThrow(/未知的产品码/);
    expect(() => parseProductTypeCodes("YYY")).toThrow(/未知的产品码/);
  });

  it("全部 6 种合法产品码可解析", () => {
    expect(parseProductTypeCodes("R,A,P,RM,LB,M")).toEqual([
      "R",
      "A",
      "P",
      "RM",
      "LB",
      "M",
    ]);
  });
});

// ----------------------------------------------------------------------
// resolveLocale
// ----------------------------------------------------------------------

describe("resolveLocale", () => {
  function makeRequest(acceptLang: string | null): Request {
    return new Request("https://example.com", {
      headers: acceptLang ? { "accept-language": acceptLang } : {},
    });
  }

  it("query 参数优先", () => {
    const req = makeRequest("en-US,en;q=0.9");
    expect(resolveLocale(req, "zh")).toBe("zh");
    expect(resolveLocale(req, "en")).toBe("en");
  });

  it("query 无值时按 Accept-Language 推断", () => {
    expect(resolveLocale(makeRequest("en-US,en;q=0.9"), null)).toBe("en");
    expect(resolveLocale(makeRequest("zh-CN,zh;q=0.9"), null)).toBe("zh");
    expect(resolveLocale(makeRequest("en-GB"), null)).toBe("en");
  });

  it("Accept-Language 缺失/无法识别 → 默认 zh", () => {
    expect(resolveLocale(makeRequest(null), null)).toBe("zh");
    expect(resolveLocale(makeRequest("fr-FR"), null)).toBe("zh");
  });
});

// ----------------------------------------------------------------------
// assembleProductCapabilities —— 核心装配
// ----------------------------------------------------------------------

describe("assembleProductCapabilities", () => {
  // 用 R 钥匙扣 + M 3D 手办两个活跃 effect + 一条「无 productTypeCode」
  // 的脏数据,验证装配正确性。
  const tplR = makeTemplate({
    id: "tpl_R",
    productTypeCode: "R",
    outputMode: "separate",
    candidateCount: 2,
    styles: [
      {
        id: "ai_qversion",
        name: "Q 版",
        nameEn: "Q-Version",
        prompt: "q-style",
        surchargeCents: 0,
        outputSize: "1024x1024",
        swatch: "#FFB6C1",
        estimatedLatencySec: 20,
      },
      {
        id: "ai_realistic",
        name: "写实",
        nameEn: "Realistic",
        prompt: "realistic",
        surchargeCents: 2500,
        outputSize: "1536x1024",
        swatch: "#7A5C3A",
        estimatedLatencySec: 35,
      },
    ],
  });
  const tplM = makeTemplate({
    id: "tpl_M",
    productTypeCode: "M",
    outputMode: "grid",
    candidateCount: 4,
    styles: [
      {
        id: "ai_qversion",
        name: "Q 版",
        nameEn: "Q-Version",
        prompt: "q-style",
        surchargeCents: 0,
        outputSize: "1024x1024",
        swatch: "#FFB6C1",
        estimatedLatencySec: 20,
      },
      {
        id: "ai_anime",
        name: "动漫",
        nameEn: "Anime",
        prompt: "anime",
        surchargeCents: 0,
        outputSize: "1024x1024",
        swatch: "#9B59B6",
        estimatedLatencySec: 25,
      },
    ],
  });

  const effR = makeEffect({
    id: "eff_R_1",
    name: "复古钥匙扣",
    previewUrl: "https://example.com/r.png",
    price: 50,
    productTypeCode: "R",
    promptTemplateId: "tpl_R",
    allowedAccessories: JSON.stringify(["leather", "braided_rope"]),
  });
  const effM = makeEffect({
    id: "eff_M_1",
    name: "Q 版手办",
    previewUrl: "https://example.com/m.png",
    price: 200,
    productTypeCode: "M",
    promptTemplateId: "tpl_M",
    allowedAccessories: JSON.stringify(["stand", "glass_cover"]),
  });
  // 脏数据:productTypeCode=null → 跳过
  const effOrphan = makeEffect({
    id: "eff_orphan",
    name: "未关联",
    productTypeCode: null,
  });

  const effects = [
    { effect: effR, template: tplR },
    { effect: effM, template: tplM },
    { effect: effOrphan, template: null },
  ];

  const variants = [
    ...makeRopeVariants(), // 8 个 R+braided_rope
    ...makeGlassVariants(), // 3 个 M+glass_cover
    ...makeLeatherVariants(), // 5 个 R+leather(老配件也走表)
  ];
  const variantsByProduct = makeVariantMap(variants);

  it("按 productTypeCode 字母序输出", () => {
    const products = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    // R 在 M 前(字母序)
    expect(products.map((p) => p.productTypeCode)).toEqual(["M", "R"]);
  });

  it("filterCodes 仅返指定产品", () => {
    const onlyM = assembleProductCapabilities(
      effects,
      variantsByProduct,
      ["M"],
      null
    );
    expect(onlyM).toHaveLength(1);
    expect(onlyM[0]?.productTypeCode).toBe("M");

    const onlyR = assembleProductCapabilities(
      effects,
      variantsByProduct,
      ["R"],
      null
    );
    expect(onlyR).toHaveLength(1);
    expect(onlyR[0]?.productTypeCode).toBe("R");
  });

  it("keyScope 白名单按 maskId 过滤 → 该 effect 整条不进", () => {
    // 白名单只允许 eff_M_1,eff_R_1 被剔除 → R 整条消失,M 留下
    const filtered = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      ["eff_M_1"]
    );
    expect(filtered.map((p) => p.productTypeCode)).toEqual(["M"]);
    expect(filtered[0]?.templates[0]?.templateId).toBe("eff_M_1");
  });

  it("空 keyScope 数组 → 视为不过滤(返全量)", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      []
    );
    expect(out).toHaveLength(2);
  });

  it("M 产品的 accessories 含 glass_cover + 3 个变体", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const m = out.find((p) => p.productTypeCode === "M");
    expect(m).toBeDefined();
    const codes = m!.accessories.map((a) => a.code);
    expect(codes).toContain("glass_cover");
    const glass = m!.accessories.find((a) => a.code === "glass_cover")!;
    expect(glass.variants).toHaveLength(3);
    expect(glass.variants.map((v) => v.code)).toEqual([
      "glass_4",
      "glass_6",
      "glass_8",
    ]);
    // swatch 为 null 的变体应保留为 null(尺寸类无颜色 hex)
    expect(glass.variants[0]?.swatch).toBeNull();
  });

  it("R 产品的 accessories 含 braided_rope + 8 个变体", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = out.find((p) => p.productTypeCode === "R")!;
    const rope = r.accessories.find((a) => a.code === "braided_rope")!;
    expect(rope.variants).toHaveLength(8);
    // swatch 不为 null
    expect(rope.variants[0]?.swatch).toMatch(/^#[0-9A-F]{6}$/i);
    // 按 variantCode 字母升序(sortOrder 决定)
    const codes = rope.variants.map((v) => v.code);
    expect(codes).toEqual([...codes].sort());
  });

  it("老配件走变体表时(R + leather)有变体,字典里挂的 metal/stand 走 []", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = out.find((p) => p.productTypeCode === "R")!;
    const leather = r.accessories.find((a) => a.code === "leather")!;
    expect(leather.variants).toHaveLength(5);
    // 字典里挂但表里没的(本 fixture 没造 metal/stand 变体)→ variants = []
    const m = out.find((p) => p.productTypeCode === "M")!;
    const stand = m.accessories.find((a) => a.code === "stand")!;
    expect(stand.variants).toEqual([]);
  });

  it("visualStyles 按 id 去重聚合(多模板共享同一 style 不重复)", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    // M 只有 1 条 effect,聚合 tpl_M.styles 的 2 个 id
    const m = out.find((p) => p.productTypeCode === "M")!;
    const mIds = m.visualStyles.map((s) => s.id).sort();
    expect(mIds).toEqual(["ai_anime", "ai_qversion"]);

    // 模拟 2 条 R effect 共享 ai_qversion,ai_realistic(只挂在 tpl_R)
    const tplR2 = makeTemplate({
      id: "tpl_R2",
      productTypeCode: "R",
      styles: [
        {
          id: "ai_qversion",
          name: "Q 版",
          nameEn: "Q-Version",
          prompt: "q",
          surchargeCents: 0,
          outputSize: "1024x1024",
          swatch: "#FFB6C1",
          estimatedLatencySec: 20,
        },
      ],
    });
    const effR2 = makeEffect({
      id: "eff_R_2",
      productTypeCode: "R",
      promptTemplateId: "tpl_R2",
    });
    const out2 = assembleProductCapabilities(
      [...effects, { effect: effR2, template: tplR2 }],
      variantsByProduct,
      null,
      null
    );
    const r = out2.find((p) => p.productTypeCode === "R")!;
    // ai_qversion 只出现一次(去重)
    const rIds = r.visualStyles.map((s) => s.id);
    expect(new Set(rIds).size).toBe(rIds.length);
    expect(rIds).toContain("ai_qversion");
    expect(rIds).toContain("ai_realistic");
  });

  it("templates[].allowedAccessories 正确解析为字符串数组", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const m = out.find((p) => p.productTypeCode === "M")!;
    expect(m.templates[0]?.allowedAccessories).toEqual([
      "stand",
      "glass_cover",
    ]);
  });

  it("allowedCapabilities 模板级覆盖:任一模板 false 即合并 false", () => {
    // 给 eff_R_1 加一个 false 覆盖
    const effROverride = makeEffect({
      ...effR,
      allowedCapabilities: JSON.stringify({ canLeatherColor: false }),
    });
    const out = assembleProductCapabilities(
      [{ effect: effROverride, template: tplR }],
      variantsByProduct,
      ["R"],
      null
    );
    // catalog 默认 R.canLeatherColor = true,被覆盖为 false
    expect(out[0]?.capabilities.canLeatherColor).toBe(false);
  });

  it("allowedCapabilities 缺字段不覆盖(catalog 默认值保留)", () => {
    // R catalog 默认:canLeatherExposed=true, canLeatherColor=false,
    // canHaveRemarks=false, canPlatform=false
    // 模板级 override 只识别 false 方向(取最严),true 不动。
    const effRObj = makeEffect({
      ...effR,
      // 关键:这个 true 被生产代码忽略(只应用 false 覆盖),
      // 没有 false 项 → 所有字段保留 catalog 默认
      allowedCapabilities: JSON.stringify({ canHaveRemarks: true }),
    });
    const out = assembleProductCapabilities(
      [{ effect: effRObj, template: tplR }],
      variantsByProduct,
      ["R"],
      null
    );
    expect(out[0]?.capabilities.canLeatherExposed).toBe(true);
    expect(out[0]?.capabilities.canLeatherColor).toBe(false);
    // canHaveRemarks 不被 true 覆盖,保留 catalog 默认 false
    expect(out[0]?.capabilities.canHaveRemarks).toBe(false);
  });

  it("sizes 来自 productType.sizes 字典,priceDeltaCents 按 idx×500", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = out.find((p) => p.productTypeCode === "R")!;
    expect(r.sizes.length).toBeGreaterThan(0);
    expect(r.sizes[0]?.priceDeltaCents).toBe(0);
    expect(r.sizes[1]?.priceDeltaCents).toBe(500);
    // 第三个若存在
    if (r.sizes[2]) expect(r.sizes[2].priceDeltaCents).toBe(1000);
  });

  it("空 effects → 返 []", () => {
    expect(
      assembleProductCapabilities([], variantsByProduct, null, null)
    ).toEqual([]);
  });

  it("productTypeCode 为 null/'' 的 effect 自动跳过(脏数据兼容)", () => {
    const effBlank = makeEffect({ id: "eff_blank", productTypeCode: "" });
    const out = assembleProductCapabilities(
      [
        { effect: effR, template: tplR },
        { effect: effBlank, template: null },
        { effect: effOrphan, template: null },
      ],
      variantsByProduct,
      null,
      null
    );
    // 跳过 2 条脏数据,只留 R
    expect(out).toHaveLength(1);
    expect(out[0]?.productTypeCode).toBe("R");
  });

  it("displayName/description 来自 PRODUCT_META,category 字面量映射正确", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = out.find((p) => p.productTypeCode === "R")!;
    expect(r.displayName).toEqual(PRODUCT_META.R?.displayName);
    expect(r.description).toEqual(PRODUCT_META.R?.description);
    expect(r.category).toBe("keychain");
    const m = out.find((p) => p.productTypeCode === "M")!;
    expect(m.category).toBe("figure");
  });

  it("cover 取自 templates[0].previewUrl(无 templates 时空串)", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = out.find((p) => p.productTypeCode === "R")!;
    expect(r.cover).toBe("https://example.com/r.png");
  });

  it("basePriceCents 来自硬编码字典,前端可拼 totalPrice = base + size.delta + variant.delta", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = out.find((p) => p.productTypeCode === "R")!;
    // R 钥匙扣 ¥19
    expect(r.basePriceCents).toBe(1900);
    const m = out.find((p) => p.productTypeCode === "M")!;
    // M 手办 ¥199
    expect(m.basePriceCents).toBe(19900);
  });
});

// ----------------------------------------------------------------------
// _internals(sanitizeStyles / parseJsonStringArray / parseAllowedCapabilities)
// ----------------------------------------------------------------------

describe("product-capability _internals", () => {
  const { sanitizeStyles, parseJsonStringArray, parseAllowedCapabilities } =
    _internals;

  it("sanitizeStyles 过滤非数组 + 无 id 项", () => {
    expect(sanitizeStyles(null)).toEqual([]);
    expect(sanitizeStyles("not array")).toEqual([]);
    // 无 id 字段(null / 字符串)被过滤;有 id 的项保留
    expect(
      sanitizeStyles([{ id: "a", name: "n", nameEn: "ne" }, null, "x", {}])
    ).toEqual([{ id: "a", name: "n", nameEn: "ne" }]);
  });

  it("parseJsonStringArray 解析 + 类型过滤", () => {
    expect(parseJsonStringArray(null)).toEqual([]);
    expect(parseJsonStringArray("not json")).toEqual([]);
    expect(parseJsonStringArray("[]")).toEqual([]);
    expect(parseJsonStringArray(JSON.stringify(["a", 1, "b", null]))).toEqual([
      "a",
      "b",
    ]);
  });

  it("parseAllowedCapabilities 仅识别 4 个 LB 关心 flag", () => {
    expect(parseAllowedCapabilities(null)).toEqual({});
    expect(parseAllowedCapabilities("garbage")).toEqual({});
    expect(
      parseAllowedCapabilities(
        JSON.stringify({ canLeatherColor: true, canPvcProtection: false })
      )
    ).toEqual({ canLeatherColor: true, canPvcProtection: false });
    // 未知 flag 忽略
    expect(
      parseAllowedCapabilities(JSON.stringify({ canBraidedRopeColor: true }))
    ).toEqual({});
  });
});

// ----------------------------------------------------------------------
// 2026-10-21：商品目录 DB 化（product / product_variant）
//
// 覆盖 assembleProductCapabilities 新增的两个可选尾参：
//  - productRows 覆盖 displayName / basePriceCents / cover，status=inactive
//    把整个产品从响应里剔掉
//  - skuRowsByProduct 挂载 variants[]
// 以及「没有 DB 行时行为与改造前逐字一致」这条最关键的回归保证。
// ----------------------------------------------------------------------

describe("assembleProductCapabilities —— 商品目录 DB 化(2026-10-21)", () => {
  function makeProductRow(overrides: Partial<ProductRow> = {}): ProductRow {
    return {
      code: "R",
      name: "钥匙扣",
      nameEn: "Keychain",
      category: "keychain",
      description: "admin 改过的描述",
      coverUrl: "",
      basePriceCents: 2100,
      leadTimeDays: 7,
      accent: "",
      // 2026-12-21：款式 / 画风 / 主题 / 构图 / 关联效果模板
      styleKind: "",
      artStyle: "",
      theme: "normal",
      composition: "single",
      effectTemplateId: null,
      status: "active",
      sortOrder: 10,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  }

  function makeSku(
    overrides: Partial<ProductVariantSummary> = {}
  ): ProductVariantSummary {
    return {
      sku: "R-6-LEATHER-BROWN",
      sizeCode: "6",
      accessoryCode: "leather",
      variantCode: "leather_brown",
      priceCents: 5700,
      isActive: true,
      ...overrides,
    };
  }

  const effect = makeEffect({ productTypeCode: "R" });

  it("无 DB 行时逐字退回旧行为(字典名 + BASE_PRICE_CENTS + 空 variants)", () => {
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.displayName).toEqual(PRODUCT_META.R?.displayName);
    expect(out[0]?.description).toEqual(PRODUCT_META.R?.description);
    expect(out[0]?.basePriceCents).toBe(1900); // BASE_PRICE_CENTS.R
    expect(out[0]?.variants).toEqual([]);
  });

  it("传空 Map(表已 push 但没 seed)同样退回旧行为", () => {
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null,
      new Map(),
      new Map()
    );
    expect(out[0]?.basePriceCents).toBe(1900);
    expect(out[0]?.variants).toEqual([]);
  });

  it("DB 行覆盖 displayName / description / basePriceCents", () => {
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow()]])
    );
    expect(out[0]?.displayName).toEqual({ zh: "钥匙扣", en: "Keychain" });
    expect(out[0]?.description.zh).toBe("admin 改过的描述");
    expect(out[0]?.basePriceCents).toBe(2100);
  });

  it("nameEn 为空时回退字典英文名(小程序 en 端不显示空)", () => {
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow({ nameEn: "" })]])
    );
    expect(out[0]?.displayName.en).toBe(PRODUCT_META.R?.displayName.en);
  });

  it("DB 的 coverUrl 优先于模板封面;留空则沿用模板封面", () => {
    const tpl = makeTemplate({ coverUrl: "https://cdn/tpl.png" });
    const withCover = assembleProductCapabilities(
      [{ effect, template: tpl }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow({ coverUrl: "https://cdn/admin.png" })]])
    );
    expect(withCover[0]?.cover).toBe("https://cdn/admin.png");

    const withoutCover = assembleProductCapabilities(
      [{ effect, template: tpl }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow({ coverUrl: "" })]])
    );
    // ProductTemplateSummary.cover 来自 effect.previewUrl，不是 tpl.coverUrl
    expect(withoutCover[0]?.cover).toBe(effect.previewUrl);
  });

  it("status=inactive 的商品整条不进响应", () => {
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow({ status: "inactive" })]])
    );
    expect(out).toEqual([]);
  });

  it("variants[] 挂载对应 productCode 的 SKU 行", () => {
    const skus = [
      makeSku(),
      makeSku({
        sku: "R-6-METAL",
        accessoryCode: "metal",
        variantCode: "N-A",
        priceCents: 4900,
      }),
    ];
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow()]]),
      new Map([["R", skus]])
    );
    expect(out[0]?.variants).toEqual(skus);
    // 老字段不受影响
    expect(out[0]?.basePriceCents).toBe(2100);
    expect(out[0]?.sizes[0]?.priceDeltaCents).toBe(0);
  });

  it("只有别的商品有 SKU 时,当前商品 variants 为空数组", () => {
    const out = assembleProductCapabilities(
      [{ effect, template: makeTemplate() }],
      new Map(),
      null,
      null,
      new Map([["R", makeProductRow()]]),
      // SKU 挂在 M 下,R 不该捡到
      new Map([["M", [makeSku({ sku: "M-8-STAND" })]]])
    );
    expect(out[0]?.variants).toEqual([]);
  });
});

/* ========================================================================== */
/*  尺寸 / 配件字典(2026-11-14)                                                 */
/* ========================================================================== */

/**
 * 尺寸 / 配件清单搬进 DB 之后,`assembleProductCapabilities` 多了一个
 * **末尾可选**的 `dictionary` 入参。
 *
 * 三条口径:
 *
 * 1. **不传字典 → 老口径一个字节都不变**(单测直接调本函数时不传)
 * 2. **传了字典 → 尺寸清单 + 加价、配件清单 + 名字 / 分类都从字典来**
 * 3. **发出去的字段一个都不多、一个都没少** —— 小程序读的就是这个接口的
 *    响应形状,**一个字段都不能动**(工作室说了「不要管小程序」)
 */
describe("assembleProductCapabilities —— 尺寸 / 配件字典(2026-11-14)", () => {
  const tplR = makeTemplate({ id: "tpl_R", productTypeCode: "R" });
  const effR = makeEffect({
    id: "eff_R_1",
    productTypeCode: "R",
    promptTemplateId: "tpl_R",
  });
  const effects = [{ effect: effR, template: tplR }];
  const variantsByProduct = makeVariantMap([
    ...makeRopeVariants(),
    ...makeLeatherVariants(),
  ]);

  /** 兜底字典 + 局部改动 —— 模拟「后台改了字典」 */
  function dictionaryWith(patch: {
    sizesByType?: Record<string, readonly CatalogSizeDef[]>;
    accessories?: Record<string, CatalogAccessoryDef>;
    accessoryOptionsByType?: Record<
      string,
      readonly CatalogAccessoryOptionDef[]
    >;
  }): CatalogDictionary {
    const base = buildCatalogDictionaryFromCodeConstants();
    return {
      ...base,
      sizesByType: new Map([
        ...base.sizesByType,
        ...Object.entries(patch.sizesByType ?? {}),
      ]),
      accessories: new Map([
        ...base.accessories,
        ...Object.entries(patch.accessories ?? {}),
      ]),
      accessoryOptionsByType: new Map([
        ...base.accessoryOptionsByType,
        ...Object.entries(patch.accessoryOptionsByType ?? {}),
      ]),
    };
  }

  function rProduct(out: ReturnType<typeof assembleProductCapabilities>) {
    const r = out.find((p) => p.productTypeCode === "R");
    expect(r, "R 应该在响应里").toBeTruthy();
    return r!;
  }

  it("① 传字典 → 尺寸加价来自字典(**不是** `idx × 500`)", () => {
    const dict = dictionaryWith({
      sizesByType: {
        R: [
          { code: "4", priceDeltaCents: 0, sortOrder: 10 },
          { code: "6", priceDeltaCents: 1234, sortOrder: 20 },
        ],
      },
    });

    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null,
      null,
      null,
      dict
    );
    const r = rProduct(out);

    expect(r.sizes.map((s) => s.code)).toEqual(["4", "6"]);
    expect(r.sizes[0]?.priceDeltaCents).toBe(0);
    // 字典里写的是 1234 —— 老口径这里会是 500
    expect(r.sizes[1]?.priceDeltaCents).toBe(1234);
  });

  it("② 不传字典 → 退回 `idx × 500`(老口径一个字节都不变)", () => {
    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const r = rProduct(out);

    expect(r.sizes.map((s) => s.code)).toEqual(["4", "6"]);
    expect(r.sizes.map((s) => s.priceDeltaCents)).toEqual([0, 500]);
  });

  it("③ 字典里新加的尺寸 → 清单多一档(后台新加的尺寸照常生效)", () => {
    const dict = dictionaryWith({
      sizesByType: {
        R: [
          { code: "4", priceDeltaCents: 0, sortOrder: 10 },
          { code: "6", priceDeltaCents: 500, sortOrder: 20 },
          { code: "8", priceDeltaCents: 999, sortOrder: 30 },
        ],
      },
    });

    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null,
      null,
      null,
      dict
    );
    const r = rProduct(out);

    expect(r.sizes.map((s) => s.code)).toEqual(["4", "6", "8"]);
    expect(r.sizes[2]?.priceDeltaCents).toBe(999);
  });

  it("④ 配件的名字 / 分类来自字典(DB 优先于代码常量)", () => {
    const dict = dictionaryWith({
      accessories: {
        leather: {
          code: "leather",
          name: "真皮(后台改的)",
          nameEn: "Real Leather",
          category: "material",
          sortOrder: 10,
        },
      },
    });

    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null,
      null,
      null,
      dict
    );
    const r = rProduct(out);
    const leather = r.accessories.find((a) => a.code === "leather");

    expect(leather?.name.zh).toBe("真皮(后台改的)");
    expect(leather?.name.en).toBe("Real Leather");
    expect(leather?.category).toBe("material");
  });

  it("⑤ 字典里新加的配件 → 出现在 accessories 里(没有变体就是空数组)", () => {
    const dict = dictionaryWith({
      accessories: {
        new_thing: {
          code: "new_thing",
          name: "新配件",
          nameEn: "New Thing",
          category: "decor",
          sortOrder: 99,
        },
      },
      accessoryOptionsByType: {
        R: [
          { accessoryCode: "leather", sortOrder: 10 },
          { accessoryCode: "metal", sortOrder: 20 },
          { accessoryCode: "braided_rope", sortOrder: 30 },
          { accessoryCode: "new_thing", sortOrder: 40 },
        ],
      },
    });

    const out = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null,
      null,
      null,
      dict
    );
    const r = rProduct(out);
    const added = r.accessories.find((a) => a.code === "new_thing");

    expect(added).toBeTruthy();
    expect(added?.name.zh).toBe("新配件");
    expect(added?.variants).toEqual([]);
  });

  it("⑥ 发出去的字段一个都没多、一个都没少(小程序契约)", () => {
    const withoutDict = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const withDict = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null,
      null,
      null,
      buildCatalogDictionaryFromCodeConstants()
    );

    const a = withoutDict[0]!;
    const b = withDict[0]!;

    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
    expect(Object.keys(b.sizes[0]!).sort()).toEqual(
      Object.keys(a.sizes[0]!).sort()
    );
    expect(Object.keys(b.accessories[0]!).sort()).toEqual(
      Object.keys(a.accessories[0]!).sort()
    );
    // 外层多一个字段都不行(那是接口形状变了)
    expect(Object.keys(b).length).toBe(Object.keys(a).length);
  });

  it("⑦ 兜底字典走字典那条路 → 输出跟老口径**逐字节相同**", () => {
    const withoutDict = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null
    );
    const withFallback = assembleProductCapabilities(
      effects,
      variantsByProduct,
      null,
      null,
      null,
      null,
      buildCatalogDictionaryFromCodeConstants()
    );

    // 「DB 还没播种」的那一刻,线上看到的必须跟今天一模一样
    expect(withFallback).toEqual(withoutDict);
  });
});
