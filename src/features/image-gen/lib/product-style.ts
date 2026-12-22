/**
 * 商品的「款式 / 画风 / 主题 / 构图类型」字典（2026-12-21）
 *
 * ## 为什么放在单独一个文件
 *
 * 这四组取值同时被三个地方消费：
 *
 * 1. `src/db/schema.ts`（product 表的列默认值）
 * 2. `src/features/image-gen/admin/actions.ts`（zod 校验）
 * 3. `src/features/image-gen/admin/components/product-form-dialog.tsx`（下拉选项）
 *
 * 放在一处 ⇒ 三边不会漂移（少一个 case 就静默存进去一个非法值）。
 *
 * ## 先定「值」，再配「标签」
 *
 * 值（英文 code）先定义成字面量元组 —— zod 的 `z.enum()` 直接吃它，
 * 类型也自动收窄。标签（中文）单独挂上去 —— 运营改的是中文展示，
 * 但改中文展示名不该动 DB 数据。
 */

/** 款式 code：全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣 / 钥匙扣手办 */
export const PRODUCT_STYLE_KIND_VALUES = [
  "full_figure",
  "half_bust",
  "full_keychain",
  "half_keychain",
  "keychain_figure",
] as const;

/** 画风 code：写实 / Q版 */
export const PRODUCT_ART_STYLE_VALUES = ["realistic", "chibi"] as const;

/** 主题 code：常规（默认）/ 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪 / 中国古装 */
export const PRODUCT_THEME_VALUES = [
  "normal",
  "birthday",
  "career",
  "graduation",
  "wedding",
  "new_year",
  "christmas",
  "funny",
  "chinese_ancient",
] as const;

/** 构图 code：单人（默认）/ 双人 / 人宠 / 宠物 */
export const PRODUCT_COMPOSITION_VALUES = [
  "single",
  "couple",
  "human_pet",
  "pet_only",
] as const;

export type ProductStyleKind = (typeof PRODUCT_STYLE_KIND_VALUES)[number];
export type ProductArtStyle = (typeof PRODUCT_ART_STYLE_VALUES)[number];
export type ProductTheme = (typeof PRODUCT_THEME_VALUES)[number];
export type ProductComposition = (typeof PRODUCT_COMPOSITION_VALUES)[number];

/** 下拉选项的形状（antd Select 的 options 用） */
export interface ProductStyleOption {
  value: string;
  label: string;
}

/** 款式下拉选项 */
export const PRODUCT_STYLE_KIND_OPTIONS: ProductStyleOption[] = [
  { value: "full_figure", label: "全身手办" },
  { value: "half_bust", label: "半身胸像" },
  { value: "full_keychain", label: "全身钥匙扣" },
  { value: "half_keychain", label: "半身钥匙扣" },
  { value: "keychain_figure", label: "钥匙扣手办" },
];

/** 画风下拉选项 */
export const PRODUCT_ART_STYLE_OPTIONS: ProductStyleOption[] = [
  { value: "realistic", label: "写实" },
  { value: "chibi", label: "Q版" },
];

/** 主题下拉选项 */
export const PRODUCT_THEME_OPTIONS: ProductStyleOption[] = [
  { value: "normal", label: "常规" },
  { value: "birthday", label: "生日" },
  { value: "career", label: "职业" },
  { value: "graduation", label: "毕业" },
  { value: "wedding", label: "婚礼" },
  { value: "new_year", label: "新年" },
  { value: "christmas", label: "圣诞节" },
  { value: "funny", label: "搞怪" },
  { value: "chinese_ancient", label: "中国古装" },
];

/** 构图下拉选项 */
export const PRODUCT_COMPOSITION_OPTIONS: ProductStyleOption[] = [
  { value: "single", label: "单人" },
  { value: "couple", label: "双人" },
  { value: "human_pet", label: "人宠" },
  { value: "pet_only", label: "宠物" },
];

/** 款式默认值 —— 空串 =「未设置」 */
export const DEFAULT_PRODUCT_STYLE_KIND = "";
/** 画风默认值 —— 空串 =「未设置」 */
export const DEFAULT_PRODUCT_ART_STYLE = "";
/** 主题默认值 —— 常规 */
export const DEFAULT_PRODUCT_THEME = "normal";
/** 构图默认值 —— 单人 */
export const DEFAULT_PRODUCT_COMPOSITION = "single";

function labelOf(
  options: ProductStyleOption[],
  value: string | null | undefined
): string | undefined {
  if (!value) return undefined;
  return options.find((o) => o.value === value)?.label;
}

/** 款式 code → 中文（未知值返回 undefined，别把脏数据显示成空标签） */
export function productStyleKindLabel(
  value: string | null | undefined
): string | undefined {
  return labelOf(PRODUCT_STYLE_KIND_OPTIONS, value);
}

/** 画风 code → 中文 */
export function productArtStyleLabel(
  value: string | null | undefined
): string | undefined {
  return labelOf(PRODUCT_ART_STYLE_OPTIONS, value);
}

/** 主题 code → 中文 */
export function productThemeLabel(
  value: string | null | undefined
): string | undefined {
  return labelOf(PRODUCT_THEME_OPTIONS, value);
}

/** 构图 code → 中文 */
export function productCompositionLabel(
  value: string | null | undefined
): string | undefined {
  return labelOf(PRODUCT_COMPOSITION_OPTIONS, value);
}

/**
 * 商品的「风格摘要」—— 列表卡片上的一行小字
 *
 * 没配的维度直接跳过（不显示「未设置」四个字，噪音大）。
 * 主题/构图的默认值（常规 / 单人）也不占位。
 * 一个都没配 → 返回空串，调用方据此不渲染这一行。
 */
export function productStyleSummary(product: {
  styleKind?: string | null | undefined;
  artStyle?: string | null | undefined;
  theme?: string | null | undefined;
  composition?: string | null | undefined;
}): string {
  const parts: string[] = [];
  const kind = productStyleKindLabel(product.styleKind);
  if (kind) parts.push(kind);
  const art = productArtStyleLabel(product.artStyle);
  if (art) parts.push(art);
  const theme = productThemeLabel(product.theme);
  if (theme && theme !== "常规") parts.push(theme);
  const composition = productCompositionLabel(product.composition);
  if (composition && composition !== "单人") parts.push(composition);
  return parts.join(" · ");
}

/** 列表卡片上的一个风格标签 */
export interface ProductStyleTag {
  /** 字段名（styleKind / artStyle / theme / composition） */
  key: "styleKind" | "artStyle" | "theme" | "composition";
  /** 维度名（款式 / 画风 / 主题 / 类型） */
  label: string;
  /** 维度值的中文（全身手办 / 写实 / 生日 / 双人 …） */
  value: string;
  /**
   * 是不是默认值（主题=常规 / 类型=单人）
   *
   * 默认值照样显示 —— 但用弱一点的颜色，别跟运营特意配的值混在一起。
   */
  isDefault: boolean;
}

/**
 * 商品的四个风格维度 → 列表卡片上的标签
 *
 * ## 为什么跟 `productStyleSummary` 并存
 *
 * - `productStyleSummary`：**一行摘要**（给窄的地方用）
 * - `productStyleTags`：**逐个维度带名字的标签**（给宽的地方用）
 *
 * 两者都不显示「未设置」—— 没配就是没配，写出来只是噪音。
 * 但主题/类型的默认值要显示（常规 / 单人），否则运营会以为这俩没得选。
 */

/** 主题默认值的**中文**标签（用于判断「是不是默认值」） */
const DEFAULT_PRODUCT_THEME_LABEL = "常规";
/** 类型默认值的**中文**标签 */
const DEFAULT_PRODUCT_COMPOSITION_LABEL = "单人";

export function productStyleTags(product: {
  styleKind?: string | null | undefined;
  artStyle?: string | null | undefined;
  theme?: string | null | undefined;
  composition?: string | null | undefined;
}): ProductStyleTag[] {
  const tags: ProductStyleTag[] = [];

  const kind = productStyleKindLabel(product.styleKind);
  if (kind) {
    tags.push({
      key: "styleKind",
      label: "款式",
      value: kind,
      isDefault: false,
    });
  }

  const art = productArtStyleLabel(product.artStyle);
  if (art) {
    tags.push({ key: "artStyle", label: "画风", value: art, isDefault: false });
  }

  const theme = productThemeLabel(product.theme);
  if (theme) {
    tags.push({
      key: "theme",
      label: "主题",
      value: theme,
      isDefault: theme === DEFAULT_PRODUCT_THEME_LABEL,
    });
  }

  const composition = productCompositionLabel(product.composition);
  if (composition) {
    tags.push({
      key: "composition",
      label: "类型",
      value: composition,
      isDefault: composition === DEFAULT_PRODUCT_COMPOSITION_LABEL,
    });
  }

  return tags;
}
