/**
 * 手办「款式 × 画风 × 主题 × 类型」矩阵 —— 纯常量 + 纯函数(零 DB 依赖)
 *
 * ## 这份文件是什么
 *
 * 2026-12-22 之前,商城把手办拆成了 **12 个独立商品**(3 款式 × 4 类型),
 * 每个商品 16 个风格。用户要的是反过来的形态:
 *
 * > 「手办里面增加类型(单人、双人、一人一宠)给用户选择,类型不再作为单独产品」
 *
 * ⇒ 现在是 **3 个商品**(全身手办 / 半身胸像 / 钥匙扣手办),
 * **类型是商品内的一个选择项**。
 *
 * ## 一致性口径
 *
 * - **款式 / 画风 / 主题 / 类型** 的编码跟 DB 里 `product_effect` 的
 *   `style_kind` / `art_style` / `theme` / `composition` 四列**同源**
 *   (`scripts/seed-product-matrix-v2.ts` 是写入方)。
 * - **效果模板 id** = `MASK_MX_<4位码>`(款式+画风+主题+类型)。
 *   DB 里 192 个 `MASK_MX_*` 全部 active —— 这份文件**只重新分组**,不新建效果。
 * - **风格 id** = `sty_mx_<4位码>` —— 纯代码推导,不需要 crypto,
 *   mock(离线)和 DB(线上)拿到的是**同一个 id** ⇒ 结算按 `aiStyleId` 找风格
 *   在两种模式下都对得上。
 *
 * ## 为什么样式名要带类型
 *
 * 一个商品现在有 4 类型 × 16 风格 = 64 个风格。风格名带类型前缀,
 * 用户在「类型」切换后看到的名字是自解释的(「双人 · 写实 · 生日」)。
 *
 * ## 这份文件**不 import** `@/db` / node 内置模块
 *
 * `mock-catalog.ts` ⇒ `pricing.ts` ⇒ 客户端组件都会碰到它 ⇒ 必须是纯 TS。
 */

/* -------------------------------------------------------------------------- */
/*  四维定义                                                                    */
/* -------------------------------------------------------------------------- */

/** 款式 —— 商品的粒度(3 个商品) */
export const FIGURE_KINDS = [
  { key: "full_figure", code: "F", zh: "全身手办", en: "Full Figure" },
  { key: "half_bust", code: "H", zh: "半身胸像", en: "Half Bust" },
  {
    key: "keychain_figure",
    code: "K",
    zh: "钥匙扣手办",
    en: "Keychain Figure",
  },
] as const;
export type FigureKindKey = (typeof FIGURE_KINDS)[number]["key"];
export type FigureKindDef = (typeof FIGURE_KINDS)[number];

/** 画风 —— 写实 / Q版 */
export const FIGURE_ARTS = [
  { key: "realistic", code: "R", zh: "写实", en: "Realistic" },
  { key: "chibi", code: "C", zh: "Q版", en: "Chibi" },
] as const;
export type FigureArtKey = (typeof FIGURE_ARTS)[number]["key"];
export type FigureArtDef = (typeof FIGURE_ARTS)[number];

/** 主题（款式） —— 9 个大主题 */
export const FIGURE_THEMES = [
  { key: "normal", code: "N", zh: "常规", en: "Normal" },
  { key: "birthday", code: "B", zh: "生日", en: "Birthday" },
  { key: "career", code: "J", zh: "职业", en: "Career" },
  { key: "graduation", code: "G", zh: "毕业", en: "Graduation" },
  { key: "wedding", code: "M", zh: "婚礼", en: "Wedding" },
  { key: "new_year", code: "Y", zh: "新年", en: "New Year" },
  { key: "christmas", code: "X", zh: "圣诞", en: "Christmas" },
  { key: "funny", code: "F", zh: "搞怪", en: "Funny" },
  {
    key: "chinese_ancient",
    code: "A",
    zh: "中国古装",
    en: "Ancient Chinese",
  },
] as const;
export type FigureThemeKey = (typeof FIGURE_THEMES)[number]["key"];
export type FigureThemeDef = (typeof FIGURE_THEMES)[number];

/**
 * 类型 —— **商品内的一个选择项**(2026-12-22)
 *
 * 用户点名的是「单人 / 双人 / 一人一宠」三款;之前线上还有一款「宠物」
 * (只有宠物、没有人物)—— 那条能力已经有全套提示词模板和效果模板,
 * 悄悄删掉等于把已经做好的东西扔了 ⇒ **保留**,排在最后。
 *
 * `key` 跟 DB `product_effect.composition` 同值(`single` / `couple` /
 * `human_pet` / `pet_only`)。
 */
export const FIGURE_TYPES = [
  { key: "single", code: "S", zh: "单人", en: "Single" },
  { key: "couple", code: "D", zh: "双人", en: "Couple" },
  { key: "human_pet", code: "P", zh: "一人一宠", en: "Person & Pet" },
  { key: "pet_only", code: "T", zh: "宠物", en: "Pet Only" },
] as const;
export type FigureTypeKey = (typeof FIGURE_TYPES)[number]["key"];
export type FigureTypeDef = (typeof FIGURE_TYPES)[number];

/** 一个类型选项 —— 前端选择器直接渲染它 */
export interface FigureTypeOption {
  /** 类型 key(`single` / `couple` / `human_pet` / `pet_only`) */
  readonly key: FigureTypeKey;
  /** 中文名 */
  readonly name: string;
  /** 英文名 */
  readonly nameEn: string;
}

/* -------------------------------------------------------------------------- */
/*  查表                                                                        */
/* -------------------------------------------------------------------------- */

/** 按 key 找款式 */
export function findFigureKind(key: string): FigureKindDef | null {
  return FIGURE_KINDS.find((k) => k.key === key) ?? null;
}

/** 按 key 找类型 */
export function findFigureType(key: string): FigureTypeDef | null {
  return FIGURE_TYPES.find((t) => t.key === key) ?? null;
}

/** 按 key 找画风 */
export function findFigureArt(key: string): FigureArtDef | null {
  return FIGURE_ARTS.find((a) => a.key === key) ?? null;
}

/** 按 key 找主题 */
export function findFigureTheme(key: string): FigureThemeDef | null {
  return FIGURE_THEMES.find((t) => t.key === key) ?? null;
}

/* -------------------------------------------------------------------------- */
/*  风格生成                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 一个风格条目 —— 跟 `AiStyle` 同形(多了 `figureType`)
 *
 * `figureType` 是**类型归属** —— 前端按它把 64 个风格切成 4 组。
 */
export interface FigureStyleEntry {
  readonly id: string;
  readonly name: string;
  readonly nameEn: string;
  readonly surchargeCents: number;
  readonly maskId: string;
  /** 类型 key —— 这个风格属于哪个类型 */
  readonly figureType: FigureTypeKey;
}

/** 4 位矩阵码(款式+画风+主题+类型) */
export function figureMatrixCode(
  kind: FigureKindKey,
  art: FigureArtKey,
  theme: FigureThemeKey,
  type: FigureTypeKey
): string {
  const k = findFigureKind(kind);
  const a = findFigureArt(art);
  const t = findFigureTheme(theme);
  const p = findFigureType(type);
  if (!k || !a || !t || !p) {
    throw new Error(`未知的手办矩阵维度: ${kind}/${art}/${theme}/${type}`);
  }
  return `${k.code}${a.code}${t.code}${p.code}`;
}

/** 效果模板 id —— `MASK_MX_<4位码>` */
export function figureMaskId(code: string): string {
  return `MASK_MX_${code}`;
}

/** 风格 id —— `sty_mx_<4位码>` */
export function figureStyleId(code: string): string {
  return `sty_mx_${code}`;
}

/**
 * 一个款式的**全部风格** —— 4 类型 × 2 画风 × 9 主题 = 72 个
 *
 * 顺序:类型 → 主题 → 画风 ⇒ 同一类型的主题挨在一起,
 * 切换类型时列表整体替换,不会「跳来跳去」。
 */
export function buildFigureStyles(kind: FigureKindKey): FigureStyleEntry[] {
  const out: FigureStyleEntry[] = [];
  for (const type of FIGURE_TYPES) {
    for (const theme of FIGURE_THEMES) {
      for (const art of FIGURE_ARTS) {
        const code = figureMatrixCode(kind, art.key, theme.key, type.key);
        out.push({
          id: figureStyleId(code),
          name: `${type.zh} · ${art.zh} · ${theme.zh}`,
          nameEn: `${type.en} · ${art.en} · ${theme.en}`,
          surchargeCents: 0,
          maskId: figureMaskId(code),
          figureType: type.key,
        });
      }
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  「风格 / 款式」两层(2026-12-22)                                            */
/* -------------------------------------------------------------------------- */

/**
 * 商品内 AI 风格区的两层拆分
 *
 * 之前一个商品的 AI 风格区是一坨 64 个卡片(类型 × 画风 × 主题 全平铺),
 * 用户要在里面「找」自己要的组合 ⇒ 改成两层选择器:
 *
 * - **风格** = 画风(写实 / Q版) —— 2 个
 * - **款式** = 主题(常规 / 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞 / 搞怪 / 中国古装) —— 9 个
 *
 * 加上商品内的**类型**(单人 / 双人 / 一人一宠 / 宠物)三层一起定位到唯一的
 * 效果模板(`MASK_MX_<4位码>`) ⇒ **不需要新写任何 AI 风格/提示词**,
 * 192 套现成模板原样复用,只是把它们摆成两层选择器。
 *
 * 风格 id 形如 `sty_mx_FRNS` ⇒ 三个轴都能从 id 里解出来,
 * 所以**不用往 DB jsonb 里再加字段**。
 */
export interface FigureStyleAxes {
  /** 风格(画风) */
  art: FigureArtKey;
  /** 款式(主题) */
  theme: FigureThemeKey;
  /** 类型 */
  type: FigureTypeKey;
}

/** 风格 id 的形状 —— `sty_mx_` + 4 位矩阵码(款式+画风+主题+类型) */
const FIGURE_STYLE_ID_REGEX = /^sty_mx_([FHK])([RC])([NBJGMYXFA])([SDPT])$/;

/**
 * 从风格 id 里解出它的三层归属 —— 解不出(老 id / 自定义 id)返回 `null`
 */
export function parseFigureStyleAxes(styleId: string): FigureStyleAxes | null {
  const match = FIGURE_STYLE_ID_REGEX.exec((styleId ?? "").trim());
  if (!match) return null;
  const art = FIGURE_ARTS.find((a) => a.code === match[2]);
  const theme = FIGURE_THEMES.find((t) => t.code === match[3]);
  const type = FIGURE_TYPES.find((t) => t.code === match[4]);
  if (!art || !theme || !type) return null;
  return { art: art.key, theme: theme.key, type: type.key };
}

/** 一个选择项(风格 / 款式)—— 前端 chip 直接渲染 */
export interface FigureAxisOption {
  readonly key: string;
  readonly name: string;
  readonly nameEn: string;
}

/**
 * 从风格清单里推出「风格」和「款式」两层可选项
 *
 * `type` 传了就只算该类型下的选项(切类型 ⇒ 换一组)。
 * 解不出轴的老风格会被忽略(两层选择器里不显示)。
 */
export function figureAxisOptions(
  styles: readonly {
    readonly id: string;
    readonly figureType?: string | null;
  }[],
  type?: string | null
): { arts: FigureAxisOption[]; themes: FigureAxisOption[] } {
  const arts = new Set<string>();
  const themes = new Set<string>();
  for (const style of styles) {
    if (type && style.figureType && style.figureType !== type) continue;
    const axes = parseFigureStyleAxes(style.id);
    if (!axes) continue;
    arts.add(axes.art);
    themes.add(axes.theme);
  }
  return {
    arts: FIGURE_ARTS.filter((a) => arts.has(a.key)).map((a) => ({
      key: a.key,
      name: a.zh,
      nameEn: a.en,
    })),
    themes: FIGURE_THEMES.filter((t) => themes.has(t.key)).map((t) => ({
      key: t.key,
      name: t.zh,
      nameEn: t.en,
    })),
  };
}

/**
 * 按「类型 + 风格 + 款式」找唯一那一个风格
 *
 * 找不到精确匹配 ⇒ 退回该类型下的第一个 ⇒ 再退回整个列表第一个。
 */
export function findFigureStyleByAxes<
  T extends { readonly id: string; readonly figureType?: string | null },
>(
  styles: readonly T[],
  axes: {
    type?: string | null;
    art?: string | null;
    theme?: string | null;
  }
): T | null {
  const pool = axes.type
    ? styles.filter((style) => style.figureType === axes.type)
    : [...styles];
  const matched = pool.filter((style) => {
    const parsed = parseFigureStyleAxes(style.id);
    if (!parsed) return false;
    if (axes.art && parsed.art !== axes.art) return false;
    if (axes.theme && parsed.theme !== axes.theme) return false;
    return true;
  });
  return matched[0] ?? pool[0] ?? styles[0] ?? null;
}

/**
 * 从风格列表里推出**可选项**(去重 + 按固定顺序)
 *
 * 通用实现 —— 不管风格来自 mock 还是 DB,同一套逻辑。
 */
export function figureTypeOptions(
  styles: readonly { readonly figureType?: string | null }[]
): FigureTypeOption[] {
  const present = new Set(
    styles
      .map((style) => style.figureType)
      .filter((value): value is string => Boolean(value))
  );
  return FIGURE_TYPES.filter((type) => present.has(type.key)).map((type) => ({
    key: type.key,
    name: type.zh,
    nameEn: type.en,
  }));
}

/**
 * 按类型过滤风格 —— 类型没配 / 风格没有类型归属时**原样返回**
 *
 * (老数据没有 `figureType` ⇒ 不该把风格全滤没了。)
 */
export function filterStylesByType<
  T extends { readonly figureType?: string | null },
>(styles: readonly T[], type: string | null): T[] {
  if (!type) return [...styles];
  const typed = styles.filter((style) => Boolean(style.figureType));
  if (typed.length === 0) return [...styles];
  return styles.filter(
    (style) => !style.figureType || style.figureType === type
  );
}
