/**
 * Mock 产品目录(对齐 atelier store 契约的简化版)
 *
 * 从 PRODUCT_TYPES 字典(R/A/P/RM/LB/M)+ WJP_SERIES 3 系列生成 20 个
 * 静态产品(4 keychain + 12 figure + 4 magnet)。
 *
 * 商品目录的真理源在本仓库(architecture-sellbase-integration.md §二:
 * 商品资料 / SKU / 基础价归本仓库,Sellbase 那边只是同步过去的镜像)。
 * 所以这个文件不会作废,/api/store/products 也不会转发出去。
 *
 * 数据来源:
 *  - PRODUCT_TYPES: src/features/gpt-image/lib/product-catalog.ts
 *  - WJP_SERIES: src/features/marketing/components/storefront/wjp-store-data.ts
 */

import { PRODUCT_ACCESSORY_VARIANTS } from "@/features/gpt-image/lib/product-accessory-variants";
import {
  ACCESSORY_META,
  type AccessoryCode,
  BASE_PRICE_CENTS,
  getProductType,
  PRODUCT_TYPES,
} from "@/features/gpt-image/lib/product-catalog";
import {
  DEFAULT_TEMPLATE_STYLES,
  findStyleInList,
} from "@/features/image-gen/lib/ai-styles";
import {
  WJP_SERIES,
  type WjpSeries,
} from "@/features/marketing/components/storefront/wjp-store-data";

import type {
  AccessoryGroup,
  AccessoryVariant,
  AiStyle,
  Material,
  ProductTypeCode,
  Size,
  StorefrontProduct,
} from "../types";

/* -------------------------------------------------------------------------- */
/*  全局字典                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 2026-10-16 v1.5.0:AI 视觉字典的设计改为「每个 promptTemplate 自带
 * styles 数组」(语义对齐「替换关键提示词」)。原 AiStyle 真理源
 * DEFAULT_TEMPLATE_STYLES 现在落在 src/features/image-gen/lib/ai-styles.ts
 * 当默认种子使用。
 *
 * 这里 re-export 保持 storefront mock 流的所有调用(`AI_STYLES` 全局数组、
 * `findAiStyle` 查询函数)不断。注意:storefront mock 出的 aiStyles 用
 * 的是同一份 5 项种子,但概念上 storefront 这边是「mock commerce
 * product 的可叠加 AI 风格」,与 image-gen 那边的「生图替换关键提示词」
 * 不是一回事 —— storefront 这条链路的 AI 风格挂在商品 / 购物车行的
 * metadata 上,与 image-gen 那套模板是两码事,保持分开维护。
 */
const AI_STYLES: AiStyle[] = DEFAULT_TEMPLATE_STYLES.map((s) => ({
  id: s.id,
  name: s.name,
  nameEn: s.nameEn,
  prompt: s.prompt,
  surchargeCents: s.surchargeCents,
  outputSize: s.outputSize,
  swatch: s.swatch,
  estimatedLatencySec: s.estimatedLatencySec,
}));
export { AI_STYLES };
export type { AiStyle };

/**
 * 材质字典(按 productTypeCode 过滤)
 */
const MATERIALS_BY_TYPE: Record<ProductTypeCode, Material[]> = {
  R: [
    {
      id: "mat_resin",
      name: "树脂",
      nameEn: "Resin",
      surchargeCents: 0,
      appliesTo: ["R"],
    },
    {
      id: "mat_metal",
      name: "金属",
      nameEn: "Metal",
      surchargeCents: 800,
      appliesTo: ["R"],
    },
  ],
  A: [
    {
      id: "mat_resin",
      name: "树脂",
      nameEn: "Resin",
      surchargeCents: 0,
      appliesTo: ["A"],
    },
  ],
  P: [
    {
      id: "mat_resin",
      name: "树脂",
      nameEn: "Resin",
      surchargeCents: 0,
      appliesTo: ["P"],
    },
  ],
  RM: [
    {
      id: "mat_resin",
      name: "树脂",
      nameEn: "Resin",
      surchargeCents: 0,
      appliesTo: ["RM"],
    },
  ],
  LB: [
    {
      id: "mat_leather",
      name: "真皮",
      nameEn: "Leather",
      surchargeCents: 600,
      appliesTo: ["LB"],
    },
    {
      id: "mat_synthetic",
      name: "合成皮",
      nameEn: "Synthetic",
      surchargeCents: 0,
      appliesTo: ["LB"],
    },
  ],
  M: [
    {
      id: "mat_resin_premium",
      name: "高级树脂",
      nameEn: "Premium Resin",
      surchargeCents: 0,
      appliesTo: ["M"],
    },
  ],
  H: [
    {
      id: "mat_resin_premium",
      name: "高级树脂",
      nameEn: "Premium Resin",
      surchargeCents: 0,
      appliesTo: ["H"],
    },
  ],
  K: [
    {
      id: "mat_resin_premium",
      name: "高级树脂",
      nameEn: "Premium Resin",
      surchargeCents: 0,
      appliesTo: ["K"],
    },
  ],
};

/**
 * 尺寸加价字典(超过基准尺寸按 cm 加价)
 * 基准:每个型号最小尺寸。超过 1cm +¥5
 */
function buildSizesForType(code: ProductTypeCode): Size[] {
  const type = getProductType(code);
  if (!type) return [];
  return type.sizes.map((sizeStr, idx) => {
    const cm = Number(sizeStr);
    const surchargeCents = idx * 500; // 每个型号的最小尺寸 +0,往后每档 +¥5
    return {
      id: `size_${code}_${cm}`,
      cm,
      surchargeCents,
      appliesTo: [code],
    };
  });
}

const SIZES_BY_TYPE: Record<ProductTypeCode, Size[]> = {
  R: buildSizesForType("R"),
  A: buildSizesForType("A"),
  P: buildSizesForType("P"),
  RM: buildSizesForType("RM"),
  LB: buildSizesForType("LB"),
  M: buildSizesForType("M"),
  H: buildSizesForType("H"),
  K: buildSizesForType("K"),
};

/**
 * 配件分组构建 —— 取「型号声明的配件」∩「有变体数据的配件」。
 *
 * 型号声明在 PRODUCT_TYPES[code].accessories,变体数据(带加价)在
 * PRODUCT_ACCESSORY_VARIANTS。两者交集才有得选:
 *  - M 手办   → 底座(3 款)+ 玻璃罩(3 款)
 *  - R 钥匙扣 → 皮套(5 色)+ 编织绳(8 色)
 *  - A / P / RM / LB → 声明了配件但没有变体数据(支架 / 磁铁 / 皮套·金属),
 *    不渲染空分组 —— 宁可少一个选择器,也不要一个点了没反应的框。
 *
 * 玻璃罩的变体带 appliesToSizesCm(4cm 罩配 4cm 主体),前端按当前尺寸过滤。
 */
function buildAccessoryGroups(code: ProductTypeCode): AccessoryGroup[] {
  const type = getProductType(code);
  if (!type) return [];
  const groups: AccessoryGroup[] = [];
  for (const accCode of type.accessories) {
    const variants = PRODUCT_ACCESSORY_VARIANTS.filter(
      (v) => v.productTypeCode === code && v.accessoryCode === accCode
    )
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((v) => ({
        id: `acc_${v.variantCode}`,
        code: v.variantCode,
        name: v.name,
        nameEn: v.nameEn,
        swatch: v.swatch,
        surchargeCents: v.priceDeltaCents,
        appliesToSizesCm: v.appliesToSizesCm,
      }));
    if (variants.length === 0) continue;
    const meta = ACCESSORY_META[accCode];
    groups.push({
      code: accCode,
      name: meta?.name.zh ?? accCode,
      nameEn: meta?.name.en ?? accCode,
      variants,
    });
  }
  return groups;
}

/* -------------------------------------------------------------------------- */
/*  12 个 mock products(对齐 atelier 4+4+4)                                 */
/* -------------------------------------------------------------------------- */

// 产品基价(分)字典 —— 真理源在 product-catalog.ts 的 BASE_PRICE_CENTS,
// 这里直接 import 用(本仓库是定价真理源,Sellbase 目录里的价只是同步
// 过去的参考值,不会回流)。

interface MockProductSeed {
  handle: string;
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  description: string;
  thumbnail: string;
  images: string[];
  productTypeCode: ProductTypeCode;
  seriesHandle: string;
  accent: string;
  tags: string[];
  rating: number;
  ratingCount: number;
  badge?: string;
  leadTimeDays: number;
  /**
   * 默认选中尺寸(cm)—— 商品文案里的「标准款」。
   *
   * 规格屏以前默认选 sizes[0](最小档),与文案说的标准款对不上;
   * 这里显式声明每件商品的标准款,让默认选中跟文案一致。
   */
  defaultSizeCm: number;
  cover: string;
}

const SEEDS: MockProductSeed[] = [
  // ── Keychain 系列(R + A,4 个)──────────────────────────────────────
  {
    handle: "keychain-pet-portrait",
    title: "萌宠肖像钥匙扣",
    titleEn: "Pet Portrait Keychain",
    subtitle: "把爱宠挂在书包上",
    subtitleEn: "Clip your pet onto their bag",
    description:
      "WJP 全彩树脂钥匙扣,激光切割按照片轮廓,4cm 标准款,支持皮套/金属配件,适合日常随身携带。",
    thumbnail:
      "https://images.unsplash.com/photo-1624222247344-550fb60583dc?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1624222247344-550fb60583dc?auto=format&fit=crop&w=1200&q=80",
      "https://images.unsplash.com/photo-1552053831-71594a27632d?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "R",
    seriesHandle: "keychain",
    accent: "#B07A5B",
    tags: ["宠物", "钥匙扣", "礼物"],
    rating: 4.9,
    ratingCount: 1280,
    badge: "Best Seller",
    leadTimeDays: 5,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1552053831-71594a27632d?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "keychain-couple",
    title: "情侣合影钥匙扣",
    titleEn: "Couple Portrait Keychain",
    subtitle: "两个人的日常",
    subtitleEn: "The everyday of two",
    description:
      "WJP 全彩树脂钥匙扣,4cm 紧凑款,适合情侣互换佩戴,激光切割双面印图,金属配件质感。",
    thumbnail:
      "https://images.unsplash.com/photo-1518621736915-f3b1c41bfd00?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1518621736915-f3b1c41bfd00?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "R",
    seriesHandle: "keychain",
    accent: "#B07A5B",
    tags: ["情侣", "钥匙扣"],
    rating: 4.8,
    ratingCount: 956,
    leadTimeDays: 5,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1518621736915-f3b1c41bfd00?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "keychain-baby-shape",
    title: "宝宝异形钥匙扣",
    titleEn: "Baby Silhouette Keychain",
    subtitle: "按轮廓剪切,独一无二",
    subtitleEn: "Cut to the outline, one of a kind",
    description: "异性款钥匙扣,按宝宝/宠物照片轮廓激光切割,支架配件,适合送礼。",
    thumbnail:
      "https://images.unsplash.com/photo-1519689680058-324335c77eba?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1519689680058-324335c77eba?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "A",
    seriesHandle: "keychain",
    accent: "#B07A5B",
    tags: ["宝宝", "异形", "钥匙扣"],
    rating: 4.9,
    ratingCount: 612,
    badge: "New",
    leadTimeDays: 5,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1519689680058-324335c77eba?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "keychain-travel",
    title: "旅行纪念钥匙扣",
    titleEn: "Travel Memory Keychain",
    subtitle: "把旅行记忆随身带",
    subtitleEn: "Keep a trip on hand",
    description: "风景照钥匙扣,4cm 紧凑款,皮套配件,适合旅行纪念。",
    thumbnail:
      "https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "A",
    seriesHandle: "keychain",
    accent: "#B07A5B",
    tags: ["旅行", "钥匙扣"],
    rating: 4.7,
    ratingCount: 423,
    leadTimeDays: 5,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=600&q=80",
  },

  // ── Figure 系列(M / H / K,12 个 = 款式 3 × 类型 4)──────────────
  // 2026-12-22：手办类按「款式 × 类型」拆成独立商品卡：
  //   款式 = 全身手办(M) / 半身胸像(H) / 钥匙扣手办(K)
  //   类型 = 单人 / 双人 / 人宠 / 宠物
  // 每个商品页的 16 个风格（写实/Q版 × 8 主题）由 storefront_design.styles 配置。
  {
    handle: "figure-full-single",
    title: "全身手办 · 单人",
    titleEn: "Full-Body Figure · Single",
    subtitle: "一个人的专属 3D 手办",
    subtitleEn: "A one-of-a-kind figure for one",
    description:
      "WJP 全彩树脂 3D 打印全身手办，单人写实 / Q版 × 8 大主题（普通 / 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞 / 搞怪），16 种风格可选，8cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "M",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "单人", "全身", "礼物"],
    rating: 4.95,
    ratingCount: 743,
    badge: "Best Seller",
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-full-couple",
    title: "全身手办 · 双人",
    titleEn: "Full-Body Figure · Couple",
    subtitle: "两个人的纪念摆件",
    subtitleEn: "A keepsake for two",
    description:
      "WJP 全彩树脂 3D 打印全身双人手办，写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款，底座配件。",
    thumbnail:
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "M",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "双人", "情侣", "全身"],
    rating: 4.9,
    ratingCount: 512,
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-full-human-pet",
    title: "全身手办 · 人宠",
    titleEn: "Full-Body Figure · Person & Pet",
    subtitle: "你与爱宠的同框手办",
    subtitleEn: "You and your pet, sculpted together",
    description:
      "WJP 全彩树脂 3D 打印全身人宠手办，把你和一只爱宠做成一件相连的雕塑，写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "M",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "人宠", "宠物", "全身"],
    rating: 4.9,
    ratingCount: 389,
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-full-pet",
    title: "全身手办 · 宠物",
    titleEn: "Full-Body Figure · Pet",
    subtitle: "只属于爱宠的定制手办",
    subtitleEn: "A custom figure of your pet alone",
    description:
      "WJP 全彩树脂 3D 打印全身宠物手办，只保留一只爱宠的完整造型，写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "M",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "宠物", "全身"],
    rating: 4.85,
    ratingCount: 267,
    badge: "New",
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-bust-single",
    title: "半身胸像 · 单人",
    titleEn: "Half-Bust Figure · Single",
    subtitle: "桌面上的半身胸像",
    subtitleEn: "A half-bust for your shelf",
    description:
      "WJP 全彩树脂 3D 打印半身胸像，单人写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款，底座 / 玻璃罩配件可选。",
    thumbnail:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "H",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "半身胸像", "单人"],
    rating: 4.9,
    ratingCount: 421,
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-bust-couple",
    title: "半身胸像 · 双人",
    titleEn: "Half-Bust Figure · Couple",
    subtitle: "两个人的半身合影",
    subtitleEn: "Two busts, one keepsake",
    description:
      "WJP 全彩树脂 3D 打印双人半身胸像，两人融合成一件雕塑，写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "H",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "半身胸像", "双人", "情侣"],
    rating: 4.85,
    ratingCount: 305,
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-bust-human-pet",
    title: "半身胸像 · 人宠",
    titleEn: "Half-Bust Figure · Person & Pet",
    subtitle: "把爱宠抱在怀里的胸像",
    subtitleEn: "You and your pet, chest-up",
    description:
      "WJP 全彩树脂 3D 打印人宠半身胸像，人物与一只爱宠相连的胸像造型，写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "H",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "半身胸像", "人宠", "宠物"],
    rating: 4.88,
    ratingCount: 214,
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-bust-pet",
    title: "半身胸像 · 宠物",
    titleEn: "Half-Bust Figure · Pet",
    subtitle: "爱宠的半身雕像",
    subtitleEn: "A chest-up bust of your pet",
    description:
      "WJP 全彩树脂 3D 打印宠物半身胸像，只雕刻一只爱宠的胸像造型，写实 / Q版 × 8 大主题，16 种风格可选，8cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "H",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "半身胸像", "宠物"],
    rating: 4.82,
    ratingCount: 176,
    leadTimeDays: 10,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-keychain-single",
    title: "钥匙扣手办 · 单人",
    titleEn: "Keychain Figure · Single",
    subtitle: "把小手办挂在身边",
    subtitleEn: "A mini figure you can carry",
    description:
      "WJP 全彩树脂 3D 打印迷你手办钥匙扣，单人写实 / Q版 × 8 大主题，16 种风格可选，4cm 标准款，顶部金属钥匙环。",
    thumbnail:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "K",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "钥匙扣手办", "单人", "随身"],
    rating: 4.9,
    ratingCount: 198,
    badge: "New",
    leadTimeDays: 10,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-keychain-couple",
    title: "钥匙扣手办 · 双人",
    titleEn: "Keychain Figure · Couple",
    subtitle: "两个人的迷你挂件",
    subtitleEn: "A mini keepsake for two",
    description:
      "WJP 全彩树脂 3D 打印迷你双人手办钥匙扣，写实 / Q版 × 8 大主题，16 种风格可选，4cm 标准款，顶部金属钥匙环。",
    thumbnail:
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "K",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "钥匙扣手办", "双人", "情侣"],
    rating: 4.86,
    ratingCount: 152,
    leadTimeDays: 10,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1525338078858-d762b5e32f2c?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-keychain-human-pet",
    title: "钥匙扣手办 · 人宠",
    titleEn: "Keychain Figure · Person & Pet",
    subtitle: "把和爱宠的合影挂在包上",
    subtitleEn: "You and your pet, on the go",
    description:
      "WJP 全彩树脂 3D 打印迷你人宠手办钥匙扣，人物与一只爱宠相连造型，写实 / Q版 × 8 大主题，16 种风格可选，4cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "K",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "钥匙扣手办", "人宠", "宠物"],
    rating: 4.84,
    ratingCount: 121,
    leadTimeDays: 10,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "figure-keychain-pet",
    title: "钥匙扣手办 · 宠物",
    titleEn: "Keychain Figure · Pet",
    subtitle: "爱宠的迷你随身挂件",
    subtitleEn: "Your pet, as a pocket charm",
    description:
      "WJP 全彩树脂 3D 打印迷你宠物手办钥匙扣，只保留一只爱宠的完整造型，写实 / Q版 × 8 大主题，16 种风格可选，4cm 标准款。",
    thumbnail:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "K",
    seriesHandle: "figure",
    accent: "#7A5A8C",
    tags: ["手办", "钥匙扣手办", "宠物"],
    rating: 4.8,
    ratingCount: 98,
    leadTimeDays: 10,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1543465077-d45d34b88a5?auto=format&fit=crop&w=600&q=80",
  },

  // ── Magnet 系列(P + RM + LB,4 个)──────────────────────────────
  {
    handle: "magnet-pet-fridge",
    title: "萌宠冰箱贴",
    titleEn: "Pet Fridge Magnet",
    subtitle: "每天都能看到",
    subtitleEn: "Every single morning",
    description: "WJP 全彩树脂冰箱贴 4cm,适合合影/宠物照/孩子画作,磁铁配件。",
    // 主图原本用的 photo-1611923134239-b9be5816e23d 已 404(2026-10-21 核查),
    // 改用本商品自己那张已验证的宠物图。同上,不另造 ID。
    thumbnail:
      "https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "P",
    seriesHandle: "magnet",
    accent: "#8FA873",
    tags: ["宠物", "冰箱贴"],
    rating: 4.8,
    ratingCount: 832,
    badge: "Best Seller",
    leadTimeDays: 4,
    defaultSizeCm: 4,
    cover:
      "https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "magnet-couple-fridge",
    title: "情侣合影冰箱贴",
    titleEn: "Couple Fridge Magnet",
    subtitle: "记录每个纪念日",
    subtitleEn: "Mark every anniversary",
    description: "WJP 全彩树脂冰箱贴 6cm,适合情侣/夫妻合影,磁铁配件。",
    thumbnail:
      "https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "P",
    seriesHandle: "magnet",
    accent: "#8FA873",
    tags: ["情侣", "冰箱贴"],
    rating: 4.75,
    ratingCount: 421,
    leadTimeDays: 4,
    defaultSizeCm: 6,
    cover:
      "https://images.unsplash.com/photo-1516589178581-6cd7833ae3b2?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "magnet-frame-6",
    title: "相框摆件",
    titleEn: "Photo Frame Magnet",
    subtitle: "桌面纪念摆件",
    subtitleEn: "A keepsake on the desk",
    description: "WJP 全彩树脂相框 8cm,无配件,适合桌面摆放,刻字祝福。",
    thumbnail:
      "https://images.unsplash.com/photo-1503454537195-1dcabb73ffb9?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1503454537195-1dcabb73ffb9?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "RM",
    seriesHandle: "magnet",
    accent: "#8FA873",
    tags: ["相框", "摆件"],
    rating: 4.7,
    ratingCount: 234,
    leadTimeDays: 6,
    defaultSizeCm: 8,
    cover:
      "https://images.unsplash.com/photo-1503454537195-1dcabb73ffb9?auto=format&fit=crop&w=600&q=80",
  },
  {
    handle: "magnet-leather-badge",
    title: "真皮徽章",
    titleEn: "Leather Badge Magnet",
    subtitle: "皮具工艺纪念",
    subtitleEn: "Leather, hand-finished",
    description:
      "WJP 真皮徽章 6cm,皮套/金属配件,可刻字,适合企业 logo / 团队纪念。",
    thumbnail:
      "https://images.unsplash.com/photo-1606760227091-3dd870d97f1d?auto=format&fit=crop&w=800&q=80",
    images: [
      "https://images.unsplash.com/photo-1606760227091-3dd870d97f1d?auto=format&fit=crop&w=1200&q=80",
    ],
    productTypeCode: "LB",
    seriesHandle: "magnet",
    accent: "#8FA873",
    tags: ["皮革", "徽章", "企业"],
    rating: 4.85,
    ratingCount: 187,
    badge: "Limited",
    leadTimeDays: 7,
    defaultSizeCm: 6,
    cover:
      "https://images.unsplash.com/photo-1606760227091-3dd870d97f1d?auto=format&fit=crop&w=600&q=80",
  },
];

/* -------------------------------------------------------------------------- */
/*  派生                                                                    */
/* -------------------------------------------------------------------------- */

function findSeries(handle: string): WjpSeries | undefined {
  return WJP_SERIES.find((s) => s.handle === handle);
}

function buildTypeLabel(code: ProductTypeCode, lang: "zh" | "en"): string {
  const type = PRODUCT_TYPES.find((t) => t.code === code);
  if (!type) return code;
  return lang === "zh" ? type.name : code;
}

function buildMockProducts(): StorefrontProduct[] {
  return SEEDS.map((seed) => {
    const series = findSeries(seed.seriesHandle);
    const basePriceCents = BASE_PRICE_CENTS[seed.productTypeCode] ?? 0;
    return {
      id: `prod_${seed.handle}`,
      handle: seed.handle,
      title: seed.title,
      titleEn: seed.titleEn,
      subtitle: seed.subtitle,
      subtitleEn: seed.subtitleEn,
      description: seed.description,
      thumbnail: seed.thumbnail,
      images: seed.images,
      originalPhoto: seed.cover,
      finishedPhoto: seed.thumbnail,
      productTypeCode: seed.productTypeCode,
      seriesId: series?.id ?? "",
      seriesName: series?.name ?? "",
      seriesNameEn: series?.nameEn ?? "",
      accent: seed.accent,
      tags: seed.tags,
      rating: seed.rating,
      ratingCount: seed.ratingCount,
      badge: seed.badge,
      basePriceCents,
      leadTimeDays: seed.leadTimeDays,
      canEngrave:
        getProductType(seed.productTypeCode)?.capabilities.canEngrave ?? false,
      defaultSizeCm: seed.defaultSizeCm,
      materials: MATERIALS_BY_TYPE[seed.productTypeCode],
      sizes: SIZES_BY_TYPE[seed.productTypeCode],
      accessoryGroups: buildAccessoryGroups(seed.productTypeCode),
      aiStyles: AI_STYLES,
      typeLabel: buildTypeLabel(seed.productTypeCode, "zh"),
      typeLabelEn: buildTypeLabel(seed.productTypeCode, "en"),
    };
  });
}

/**
 * Mock 产品目录(20 个,server-side 只读)
 */
export const MOCK_PRODUCTS = buildMockProducts();

/* -------------------------------------------------------------------------- */
/*  查询函数                                                                 */
/* -------------------------------------------------------------------------- */

export function findProductByHandle(handle: string): StorefrontProduct | null {
  return MOCK_PRODUCTS.find((p) => p.handle === handle) ?? null;
}

export function findProductById(id: string): StorefrontProduct | null {
  return MOCK_PRODUCTS.find((p) => p.id === id) ?? null;
}

export function findAiStyle(aiStyleId: string): AiStyle | null {
  // 2026-10-16 v1.5.0:字典源已迁到 image-gen/lib/ai-styles.ts 的
  // DEFAULT_TEMPLATE_STYLES,通过 findStyleInList 查找(返回
  // TemplateStyle | undefined)。这里 wrap 一层 undefined → null 保持
  // storefront 旧消费方(`/api/store/ai/transform`、`pricing.ts`、
  // `customization-spec.ts` 等)签名兼容。这层 wrap 保留,别再动。
  const found = findStyleInList(DEFAULT_TEMPLATE_STYLES, aiStyleId);
  if (!found) return null;
  return {
    id: found.id,
    name: found.name,
    nameEn: found.nameEn,
    prompt: found.prompt,
    surchargeCents: found.surchargeCents,
    outputSize: found.outputSize,
    swatch: found.swatch,
    estimatedLatencySec: found.estimatedLatencySec,
  };
}

/**
 * 按 id 找材质。
 *
 * ⚠️ 材质 id 不是全局唯一的 —— "mat_resin" 同时挂在 R / A / P / RM 四个
 * 型号上(树脂是这几个型号的默认材质)。所以必须按 productTypeCode 限定
 * 查找范围:不限定的话,A / P / RM 的商品会拿到 R 那份
 * (appliesTo: ["R"]),定价直接抛「材质 树脂 不适用于产品型号 A」——
 * 12 件 mock 商品里有 5 件(A×2 / P×2 / RM×1)根本走不到结算。
 *
 * 限定范围内找不到就退回全局查:这样「拿错型号的材质」这种请求还能给出
 * 准确报错(「材质 金属 不适用于产品型号 A」)而不是干巴巴一句「未知材质」。
 */
export function findMaterial(
  materialId: string,
  productTypeCode?: ProductTypeCode
): Material | null {
  if (productTypeCode) {
    const scoped = MATERIALS_BY_TYPE[productTypeCode].find(
      (mat) => mat.id === materialId
    );
    if (scoped) return scoped;
  }
  for (const list of Object.values(MATERIALS_BY_TYPE)) {
    const m = list.find((mat) => mat.id === materialId);
    if (m) return m;
  }
  return null;
}

export function findSize(sizeId: string): Size | null {
  for (const list of Object.values(SIZES_BY_TYPE)) {
    const s = list.find((sz) => sz.id === sizeId);
    if (s) return s;
  }
  return null;
}

/**
 * 按配件变体 id 找变体(定价 / 校验用)。
 *
 * id 形如 "acc_stand_wooden",与 buildAccessoryGroups 生成的 id 同源 ——
 * 变体 code 在字典里全局唯一,所以直接查表,不用遍历每个商品。
 */
export function findAccessoryVariant(
  variantId: string
): AccessoryVariant | null {
  const v = PRODUCT_ACCESSORY_VARIANTS.find(
    (x) => `acc_${x.variantCode}` === variantId
  );
  if (!v) return null;
  return {
    id: `acc_${v.variantCode}`,
    code: v.variantCode,
    name: v.name,
    nameEn: v.nameEn,
    swatch: v.swatch,
    surchargeCents: v.priceDeltaCents,
    appliesToSizesCm: v.appliesToSizesCm,
  };
}

/**
 * 按系列 handle 过滤(用于 /api/store/products?series=keychain)
 */
export function filterBySeries(
  products: StorefrontProduct[],
  seriesHandle: string
): StorefrontProduct[] {
  return products.filter((p) => {
    const series = WJP_SERIES.find((s) => s.id === p.seriesId);
    return series?.handle === seriesHandle;
  });
}

/**
 * 按 productTypeCode 过滤(用于 /api/store/products?type=R)
 */
export function filterByTypeCode(
  products: StorefrontProduct[],
  code: ProductTypeCode | AccessoryCode
): StorefrontProduct[] {
  return products.filter((p) => p.productTypeCode === code);
}

/**
 * 找相关产品(同系列,排除自己,取前 4 个)
 *
 * ⚠️ **`candidates` 是可选的**(2026-11-14)—— 调用方可以传一份**已经过滤掉
 * 下架商品**的候选集。默认还是整份静态目录。
 *
 * 为什么需要它 —— 「相关推荐」是从候选集里切前 N 个的。候选集不先过滤下架,
 * 切片就会把下架的商品塞进推荐位(点进去是个 404 页)。
 */
export function findRelatedProducts(
  handle: string,
  limit = 4,
  candidates: readonly StorefrontProduct[] = MOCK_PRODUCTS
): StorefrontProduct[] {
  const product = findProductByHandle(handle);
  if (!product) return [];
  return candidates
    .filter((p) => p.seriesId === product.seriesId && p.handle !== handle)
    .slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/*  2026-10-18 v1.6.0:配件变体字典                                            */
/* -------------------------------------------------------------------------- */
// 与 /api/image-gen/products 路由 + productAccessoryVariant DB 行对齐的
// mock 数据,供 storefront UI（如未来想展示「编织绳 8 色」「玻璃罩 3 尺寸」）
// 直接消费。真数据从 /api/image-gen/products 拉,这里只是 mock 兜底。
//
// 不并入 MATERIALS_BY_TYPE —— 那是「材质」单选项（一件钥匙扣只能选皮或
// 金属），新加的「变体」是多选项（一件钥匙扣选 braided_rope 后还要再选
// 8 个颜色）。语义不同,分开维护。

/** R 钥匙扣 + 编织绳 8 色 mock(与 DB seed 一致) */
export const BRAIDED_ROPE_COLORS: Array<{
  code: string;
  name: { zh: string; en: string };
  swatch: string;
}> = [
  { code: "rope_red", name: { zh: "正红", en: "Red" }, swatch: "#C0392B" },
  { code: "rope_black", name: { zh: "墨黑", en: "Black" }, swatch: "#1A1A1A" },
  {
    code: "rope_blue",
    name: { zh: "宝蓝", en: "Royal Blue" },
    swatch: "#1F4E79",
  },
  {
    code: "rope_green",
    name: { zh: "森林绿", en: "Forest Green" },
    swatch: "#2E5E3A",
  },
  {
    code: "rope_yellow",
    name: { zh: "明黄", en: "Yellow" },
    swatch: "#E8C547",
  },
  {
    code: "rope_purple",
    name: { zh: "丁香紫", en: "Lilac" },
    swatch: "#8B5A9F",
  },
  {
    code: "rope_white",
    name: { zh: "米白", en: "Off-White" },
    swatch: "#F5F0E8",
  },
  {
    code: "rope_brown",
    name: { zh: "焦糖棕", en: "Caramel" },
    swatch: "#A0734A",
  },
];

/** M 手办 + 底座 3 种材质 mock(与 DB seed 一致) */
export const STAND_TYPES: Array<{
  code: string;
  name: { zh: string; en: string };
}> = [
  { code: "stand_magnetic", name: { zh: "磁性底座", en: "Magnetic" } },
  { code: "stand_wooden", name: { zh: "木质底座", en: "Wooden" } },
  { code: "stand_clear", name: { zh: "透明亚克力底座", en: "Clear Acrylic" } },
];

/** M 手办 + 玻璃罩 3 种尺寸 mock(与 DB seed 一致) */
export const GLASS_COVER_SIZES: Array<{
  code: string;
  name: { zh: string; en: string };
}> = [
  { code: "glass_4", name: { zh: "4cm 玻璃罩", en: "4cm Glass Cover" } },
  { code: "glass_6", name: { zh: "6cm 玻璃罩", en: "6cm Glass Cover" } },
  { code: "glass_8", name: { zh: "8cm 玻璃罩", en: "8cm Glass Cover" } },
];
