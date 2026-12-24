#!/usr/bin/env -S npx tsx

/**
 * 商品矩阵播种（2026-12-21）
 *
 * 一次性写入：
 *  1. 56 个新提示词模板：双人 / 人宠 × 写实 / Q版 × 全身 / 半身 × 7 个非普通主题
 *     （普通主题沿用已有模板；单人 32 套全部沿用已有主题模板）
 *  2. 96 个效果模板：每个矩阵商品 1 个，active，prompt 复制自关联的提示词模板
 *  3. 96 个商品：全身手办 / 半身胸像 × 写实 / Q版 × 主题 8 × 类型 3
 *     全部 status=inactive（下架）、不生成 SKU（不写 product_size / product_variant）
 *
 * 商品码：款式(F|H) + 画风(R|C) + 主题(N|B|J|G|M|Y|X|F) + 类型(S|D|P)
 *   例：FRBD = 全身手办 写实 生日 双人；HCFP = 半身胸像 Q版 搞怪 人宠
 *
 * 幂等：全部 ON CONFLICT DO NOTHING；重跑不会覆盖已写入的值。
 *
 * 用法：
 *   pnpm exec tsx scripts/seed-product-matrix.ts --dry-run   # 只组装校验，不写库
 *   pnpm exec tsx scripts/seed-product-matrix.ts             # 真正写库
 */

import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { Client } from "pg";

import { stripEyePinFromFigurePrompt } from "@/features/image-gen/lib/figure-prompt-cleanup";

dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env.local") }));
dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env") }));

const url = process.env.DATABASE_URL as string;
const DRY_RUN = process.argv.includes("--dry-run");

// ---------------------------------------------------------------------------
// 字典
// ---------------------------------------------------------------------------

const KIND_DEFS = [
  {
    key: "full_figure",
    zh: "全身手办",
    en: "Full Figure",
    code: "F",
    basePriceCents: 19900,
  },
  {
    key: "half_bust",
    zh: "半身胸像",
    en: "Half Bust",
    code: "H",
    basePriceCents: 14900,
  },
] as const;
type KindKey = (typeof KIND_DEFS)[number]["key"];

const ART_DEFS = [
  { key: "realistic", zh: "写实", en: "Realistic", code: "R" },
  { key: "chibi", zh: "Q版", en: "Chibi", code: "C" },
] as const;
type ArtKey = (typeof ART_DEFS)[number]["key"];

const THEME_DEFS = [
  { key: "normal", zh: "常规", en: "Normal", code: "N", nonNormal: false },
  { key: "birthday", zh: "生日", en: "Birthday", code: "B", nonNormal: true },
  { key: "career", zh: "职业", en: "Career", code: "J", nonNormal: true },
  {
    key: "graduation",
    zh: "毕业",
    en: "Graduation",
    code: "G",
    nonNormal: true,
  },
  { key: "wedding", zh: "婚礼", en: "Wedding", code: "M", nonNormal: true },
  { key: "new_year", zh: "新年", en: "New Year", code: "Y", nonNormal: true },
  { key: "christmas", zh: "圣诞", en: "Christmas", code: "X", nonNormal: true },
  { key: "funny", zh: "搞怪", en: "Funny", code: "F", nonNormal: true },
] as const;
type ThemeKey = (typeof THEME_DEFS)[number]["key"];

const COMP_DEFS = [
  { key: "single", zh: "单人", en: "Single", code: "S" },
  { key: "couple", zh: "双人", en: "Couple", code: "D" },
  { key: "human_pet", zh: "人宠", en: "Human & Pet", code: "P" },
] as const;

const OUTFIT_PREFIX: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: "BIRTHDAY OUTFIT:",
  career: "WORKPLACE OUTFIT:",
  graduation: "GRADUATION OUTFIT:",
  wedding: "WEDDING OUTFIT:",
  new_year: "NEW YEAR OUTFIT:",
  christmas: "CHRISTMAS OUTFIT:",
  funny: "QUIRKY OUTFIT:",
};

// ---------------------------------------------------------------------------
// 已有提示词模板 id
// ---------------------------------------------------------------------------

type ThemeMap = Record<ThemeKey, string>;

/** 单人：写实 / Q版 × 全身 / 半身 × 主题 8（全部已有） */
const SINGLE_TEMPLATE_IDS: Record<ArtKey, Record<KindKey, ThemeMap>> = {
  realistic: {
    full_figure: {
      normal: "6b21f2003053ab4876ab9f7a",
      birthday: "6b21f6303053ab4876ab9f7e",
      career: "6b21f6183053ab4876ab9f7c",
      graduation: "6b21f6eb3053ab4876ab9f88",
      wedding: "6b21f69d3053ab4876ab9f84",
      new_year: "6b21f6b33053ab4876ab9f86",
      christmas: "6b21f6643053ab4876ab9f80",
      funny: "6b21f6863053ab4876ab9f82",
    },
    half_bust: {
      normal: "6b2234793053ab4876ab9f8a",
      birthday: "6b2234cf3053ab4876ab9f8e",
      career: "6b2234a43053ab4876ab9f8c",
      graduation: "6b2238053053ab4876ab9f96",
      wedding: "6b2237de3053ab4876ab9f94",
      new_year: "6b22381f3053ab4876ab9f98",
      christmas: "6b2237893053ab4876ab9f90",
      funny: "6b2237ba3053ab4876ab9f92",
    },
  },
  chibi: {
    full_figure: {
      normal: "6b216b673053ab4876ab9f65",
      birthday: "6b21ec543053ab4876ab9f6d",
      career: "6b21ec373053ab4876ab9f6b",
      graduation: "6b21ef7b3053ab4876ab9f77",
      wedding: "6b21ef3b3053ab4876ab9f73",
      new_year: "6b21ef603053ab4876ab9f75",
      christmas: "6b21ec773053ab4876ab9f6f",
      funny: "6b21ef193053ab4876ab9f71",
    },
    half_bust: {
      normal: "6b22383a3053ab4876ab9f9a",
      birthday: "6b22394d3053ab4876ab9f9e",
      career: "6b2239413053ab4876ab9f9c",
      graduation: "6b2239aa3053ab4876ab9fa8",
      wedding: "6b2239863053ab4876ab9fa4",
      new_year: "6b2239983053ab4876ab9fa6",
      christmas: "6b22395e3053ab4876ab9fa0",
      funny: "6b2239733053ab4876ab9fa2",
    },
  },
};

/** 双人 / 人宠：普通主题基模板（非普通主题不在这里，按需生成新模板） */
const BASE_TEMPLATE_IDS: Record<
  "couple" | "human_pet",
  Record<ArtKey, Record<KindKey, string>>
> = {
  couple: {
    realistic: {
      full_figure: "6b2343e93053ab4876aba00c",
      half_bust: "6b2343ff3053ab4876aba00e",
    },
    chibi: {
      full_figure: "6b2343103053ab4876aba006",
      half_bust: "6b2343d23053ab4876aba00a",
    },
  },
  human_pet: {
    realistic: {
      full_figure: "6b2245423053ab4876ab9fee",
      half_bust: "6b2241a93053ab4876ab9fea",
    },
    chibi: {
      full_figure: "6b22455e3053ab4876ab9ff0",
      half_bust: "6b2241c13053ab4876ab9fec",
    },
  },
};

/** 双人新模板起名用（不沿用「中国朝代服饰」） */
const COUPLE_TEMPLATE_TITLE: Record<ArtKey, Record<KindKey, string>> = {
  realistic: {
    full_figure: "双人 · 写实大头全身",
    half_bust: "双人 · 写实大头半身",
  },
  chibi: { full_figure: "双人 · Q版全身", half_bust: "双人 · Q版半身" },
};

/** 人宠新模板起名用 */
const PET_TEMPLATE_TITLE: Record<ArtKey, Record<KindKey, string>> = {
  realistic: {
    full_figure: "人宠组合 · 全身写实",
    half_bust: "人宠组合 · 半身写实",
  },
  chibi: { full_figure: "人宠组合 · 全身Q版", half_bust: "人宠组合 · 半身Q版" },
};

const PET_TEMPLATE_DESC: Record<ArtKey, Record<KindKey, string>> = {
  realistic: { full_figure: "全身写实", half_bust: "半身写实" },
  chibi: { full_figure: "全身Q版", half_bust: "半身Q版" },
};

// ---------------------------------------------------------------------------
// 主题装扮段落：双人（全身 / 半身）
// ---------------------------------------------------------------------------

const COUPLE_FULL_OUTFIT: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: `BIRTHDAY OUTFIT: Dress both figures in festive party outfits appropriate to each person's gender — for women a party dress with a neat neckline or a festive sweater with simple pattern blocks, for men a festive sweater with simple pattern blocks or a collared party shirt with simple trousers, plus party shoes; each figure has a thick matte ribbon rosette on the chest and a party hat merged with the hairstyle. The rosettes, hats and pattern blocks are thick, attached and load-bearing, merged into the body; no balloons, no floating ribbons, no added props, no metal hardware.`,
  career: `WORKPLACE OUTFIT: Dress both figures in smart business outfits appropriate to each person's gender — for women a tailored blazer with a knee-length skirt or trousers, a neat blouse and professional shoes; for men a suit jacket, dress shirt, tie, trousers and dress shoes. The lapels, shirt collars and ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  graduation: `GRADUATION OUTFIT: Dress both figures in academic graduation gowns with V-neck openings, academic stoles or hoods in matte colors, graduation caps with thickened tassels attached to the caps and shoulders, and simple dress shoes. The stoles, hoods, caps and tassels are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  wedding: `WEDDING OUTFIT: Dress both figures in formal wedding attire appropriate to each person's gender — for women a floor-length wedding dress with a clean bodice and a thickened veil edge attached to the head; for men a tuxedo with lapels, dress shirt, bow tie, trousers and dress shoes; lace and bead details simplified into matte relief or color blocks. All trims, veil edges and bow ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  new_year: `NEW YEAR OUTFIT: Dress both figures in festive holiday attire appropriate to each person's gender — a festive sweater with a patterned jacquard collar and chest band, or a stand-collar Chinese-style top with frog buttons rendered as thick matte sculpted relief, paired with simple trousers or a skirt and festive shoes. Pattern blocks and frog buttons are simplified and thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  christmas: `CHRISTMAS OUTFIT: Dress both figures in festive Christmas attire appropriate to each person's gender — a red or green holiday sweater with simplified jacquard pattern blocks, or a Santa-style coat with thick white fur trim at the collar and cuffs, plus simple trousers or a skirt and festive shoes; each figure wears a thick Santa hat merged with the hairstyle and a thick matte scarf around the neck. Fur trim, scarves, hats and pattern blocks are thick, attached and load-bearing, merged into the body; no floating pom-poms, no thin ribbons, no added props, no metal hardware.`,
  funny: `QUIRKY OUTFIT: Dress both figures in playful mismatched casual outfits — oversized hoodies or loud patterned shirts with exaggerated collars, thick novelty scarves, funny thick-brimmed hats merged with the hairstyles, chunky oversized round glasses (thick frames), big bow ties, or thick fake mustaches attached and not floating, simple trousers and funny shoes. All elements are thick, attached and load-bearing, merged into the body; no thin dangling pieces, no added props, no metal hardware.`,
};

const COUPLE_HALF_OUTFIT: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: `BIRTHDAY OUTFIT: Dress both busts in festive party attire appropriate to each person's gender — for women a party dress with a neat neckline or a festive sweater with simple pattern blocks, for men a festive sweater with simple pattern blocks or a collared party shirt; each figure has a thick matte ribbon rosette on the chest and a party hat merged with the hairstyle. The rosettes, hats and pattern blocks are thick, attached and load-bearing, merged into the body; no balloons, no floating ribbons, no added props, no metal hardware.`,
  career: `WORKPLACE OUTFIT: Dress both busts in smart business attire appropriate to each person's gender — for women a tailored blazer with a neat blouse; for men a suit jacket, dress shirt and tie. The lapels, shirt collars and ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  graduation: `GRADUATION OUTFIT: Dress both busts in academic graduation gowns with V-neck openings, academic stoles or hoods in matte colors, and graduation caps with thickened tassels attached to the caps and shoulders. The stoles, hoods, caps and tassels are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  wedding: `WEDDING OUTFIT: Dress both busts in formal wedding attire appropriate to each person's gender — for women a wedding dress bodice with a clean neckline and a thickened veil edge attached to the head; for men a tuxedo jacket with lapels, dress shirt and bow tie; lace and bead details simplified into matte relief or color blocks. All trims, veil edges and bow ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  new_year: `NEW YEAR OUTFIT: Dress both busts in festive holiday attire appropriate to each person's gender — a festive sweater with a patterned jacquard collar and chest band, or a stand-collar Chinese-style top with frog buttons rendered as thick matte sculpted relief. Pattern blocks and frog buttons are simplified and thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  christmas: `CHRISTMAS OUTFIT: Dress both busts in festive Christmas attire appropriate to each person's gender — a red or green holiday sweater with simplified jacquard pattern blocks, or a Santa-style coat with thick white fur trim at the collar and cuffs; each figure wears a thick Santa hat merged with the hairstyle and a thick matte scarf around the neck. Fur trim, scarves, hats and pattern blocks are thick, attached and load-bearing, merged into the body; no floating pom-poms, no thin ribbons, no added props, no metal hardware.`,
  funny: `QUIRKY OUTFIT: Dress both busts in playful mismatched casual outfits — oversized hoodies or loud patterned shirts with exaggerated collars, thick novelty scarves, funny thick-brimmed hats merged with the hairstyles, chunky oversized round glasses (thick frames), big bow ties, or thick fake mustaches attached and not floating. All elements are thick, attached and load-bearing, merged into the body; no thin dangling pieces, no added props, no metal hardware.`,
};

// ---------------------------------------------------------------------------
// 主题装扮段落：人宠（全身 / 半身）
// ---------------------------------------------------------------------------

const PET_FULL_OUTFIT: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: `BIRTHDAY OUTFIT: Dress the person in a festive party outfit appropriate to the person's gender — a party dress with a neat neckline or a festive sweater with simple pattern blocks, plus party shoes, a thick matte ribbon rosette on the chest and a party hat merged with the hairstyle. The rosette, hat and pattern blocks are thick, attached and load-bearing, merged into the body; no balloons, no floating ribbons, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  career: `WORKPLACE OUTFIT: Dress the person in a smart business outfit appropriate to the person's gender — for women a tailored blazer with a knee-length skirt or trousers, a neat blouse and professional shoes; for men a suit jacket, dress shirt, tie, trousers and dress shoes. The lapels, shirt collar and tie are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  graduation: `GRADUATION OUTFIT: Dress the person in an academic graduation gown with a V-neck opening, an academic stole or hood in matte color, a graduation cap with a thickened tassel attached to the cap and shoulder, and simple dress shoes. The stole, hood, cap and tassel are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  wedding: `WEDDING OUTFIT: Dress the person in formal wedding attire appropriate to the person's gender — for women a floor-length wedding dress with a clean bodice and a thickened veil edge attached to the head; for men a tuxedo with lapels, dress shirt, bow tie, trousers and dress shoes; lace and bead details simplified into matte relief or color blocks. All trims, veil edges and bow ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  new_year: `NEW YEAR OUTFIT: Dress the person in festive holiday attire appropriate to the person's gender — a festive sweater with a patterned jacquard collar and chest band, or a stand-collar Chinese-style top with frog buttons rendered as thick matte sculpted relief, paired with simple trousers or a skirt and festive shoes. Pattern blocks and frog buttons are simplified and thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  christmas: `CHRISTMAS OUTFIT: Dress the person in festive Christmas attire appropriate to the person's gender — a red or green holiday sweater with simplified jacquard pattern blocks, or a Santa-style coat with thick white fur trim at the collar and cuffs, a thick Santa hat merged with the hairstyle, a thick matte scarf around the neck, simple trousers or a skirt and festive shoes. Fur trim, scarf, hat and pattern blocks are thick, attached and load-bearing, merged into the body; no floating pom-poms, no thin ribbons, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  funny: `QUIRKY OUTFIT: Dress the person in a playful mismatched casual outfit — an oversized hoodie or loud patterned shirt with exaggerated collar, thick novelty scarf, funny thick-brimmed hat merged with the hairstyle, chunky oversized round glasses (thick frames), a big bow tie, or a thick fake mustache attached and not floating, simple trousers and funny shoes. All elements are thick, attached and load-bearing, merged into the body; no thin dangling pieces, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
};

const PET_HALF_OUTFIT: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: `BIRTHDAY OUTFIT: Dress the person in a festive party outfit appropriate to the person's gender — a party dress with a neat neckline or a festive sweater with simple pattern blocks, with a thick matte ribbon rosette on the chest and a party hat merged with the hairstyle. The rosette, hat and pattern blocks are thick, attached and load-bearing, merged into the body; no balloons, no floating ribbons, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  career: `WORKPLACE OUTFIT: Dress the person in a smart business outfit appropriate to the person's gender — for women a tailored blazer with a neat blouse; for men a suit jacket, dress shirt and tie. The lapels, shirt collar and tie are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  graduation: `GRADUATION OUTFIT: Dress the person in an academic graduation gown with a V-neck opening, an academic stole or hood in matte color, and a graduation cap with a thickened tassel attached to the cap and shoulder. The stole, hood, cap and tassel are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  wedding: `WEDDING OUTFIT: Dress the person in formal wedding attire appropriate to the person's gender — for women a wedding dress bodice with a clean neckline and a thickened veil edge attached to the head; for men a tuxedo jacket with lapels, dress shirt and bow tie; lace and bead details simplified into matte relief or color blocks. All trims, veil edges and bow ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  new_year: `NEW YEAR OUTFIT: Dress the person in festive holiday attire appropriate to the person's gender — a festive sweater with a patterned jacquard collar and chest band, or a stand-collar Chinese-style top with frog buttons rendered as thick matte sculpted relief. Pattern blocks and frog buttons are simplified and thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  christmas: `CHRISTMAS OUTFIT: Dress the person in festive Christmas attire appropriate to the person's gender — a red or green holiday sweater with simplified jacquard pattern blocks, or a Santa-style coat with thick white fur trim at the collar and cuffs, a thick Santa hat merged with the hairstyle and a thick matte scarf around the neck. Fur trim, scarf, hat and pattern blocks are thick, attached and load-bearing, merged into the body; no floating pom-poms, no thin ribbons, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  funny: `QUIRKY OUTFIT: Dress the person in a playful mismatched casual outfit — an oversized hoodie or loud patterned shirt with exaggerated collar, thick novelty scarf, funny thick-brimmed hat merged with the hairstyle, chunky oversized round glasses (thick frames), a big bow tie, or a thick fake mustache attached and not floating. All elements are thick, attached and load-bearing, merged into the body; no thin dangling pieces, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
};

// ---------------------------------------------------------------------------
// 提示词拼装
// ---------------------------------------------------------------------------

function replaceOnce(
  text: string,
  pattern: RegExp,
  replacement: string,
  label: string
): string {
  let count = 0;
  const out = text.replace(pattern, () => {
    count += 1;
    return replacement;
  });
  if (count !== 1) {
    throw new Error(`${label}: 预期匹配 1 次，实际 ${count} 次`);
  }
  return out;
}

function assertNoDynasty(text: string, label: string) {
  for (const banned of [
    "Chinese Dynasty",
    "中国朝代服饰",
    "Chinese dynasty",
    "dynasty costume",
    "Hanfu",
    "Tang-style round-collar robe",
  ]) {
    if (text.includes(banned)) {
      throw new Error(`${label}: 仍包含朝代服饰字样「${banned}」`);
    }
  }
}

const COUPLE_TITLE_PREFIX: Record<ArtKey, Record<KindKey, string>> = {
  realistic: {
    full_figure: "Custom Full-Body Figure · Two-Person Big-Head Realistic",
    half_bust:
      "Custom Bust & Half-Body 半身胸像 · Two-Person Big-Head Realistic",
  },
  chibi: {
    full_figure: "Custom Full-Body Figure · Two-Person Chibi",
    half_bust: "Custom Bust & Half-Body 半身胸像 · Two-Person Chibi",
  },
};

const COUPLE_ZH_TITLE: Record<ArtKey, Record<KindKey, string>> = {
  realistic: {
    full_figure: "双人写实大头全身",
    half_bust: "双人写实大头半身",
  },
  chibi: {
    full_figure: "双人Q版全身",
    half_bust: "双人Q版半身",
  },
};

function buildCouplePrompt(args: {
  basePrompt: string;
  art: ArtKey;
  kind: KindKey;
  theme: (typeof THEME_DEFS)[number];
}): string {
  const { basePrompt, art, kind, theme } = args;
  const label = `双人/${art}/${kind}/${theme.key}`;
  if (theme.key === "normal")
    throw new Error(`${label}: 普通主题不应生成新模板`);

  // 基模板现在已去掉 TOP METAL EYE PIN 段落 —— 支持过滤后继续拼
  const paras = basePrompt
    .split(/\n\n+/)
    .filter((p) => !/^\s*TOP METAL EYE PIN:/i.test(p));
  if (paras.length < 4) {
    throw new Error(`${label}: 基模板段落数不足，实际 ${paras.length}`);
  }

  // 标题行
  const [firstLine, ...restLines] = paras[0].split("\n");
  if (!firstLine.includes("Chinese Dynasty")) {
    throw new Error(`${label}: 基模板标题行缺 Chinese Dynasty: ${firstLine}`);
  }
  const newTitle = `${COUPLE_TITLE_PREFIX[art][kind]} · ${theme.en} Edition ${COUPLE_ZH_TITLE[art][kind]} · ${theme.zh}款`;
  let intro = restLines.join("\n");

  // 替换「中国朝代服饰」保留句
  const expression = art === "realistic" ? ", natural expression" : "";
  const newClause =
    theme.key === "funny"
      ? `Strictly preserve each person's recognizable facial likeness and exact hairstyle, but allow a playful exaggerated expression — wide eyes, raised brows, a crooked grin or a surprised open mouth — while keeping each person clearly the same person; dress each person in the themed outfit described below.`
      : `Strictly preserve each person's recognizable facial likeness${expression} and exact hairstyle; dress each person in the themed outfit described below.`;
  intro = replaceOnce(
    intro,
    /Strictly preserve each person's recognizable facial likeness, (?:natural expression, )?exact hairstyle, and the Chinese dynasty costume appropriate to each person's gender:[\s\S]*?Tang-style round-collar robe\)\.(?: Preserve the exact shoes\.)?/,
    newClause,
    `${label} intro`
  );

  // 主题装扮段落：全身写实/Q版共用；半身写实/Q版共用
  const outfit =
    kind === "full_figure"
      ? COUPLE_FULL_OUTFIT[theme.key]
      : COUPLE_HALF_OUTFIT[theme.key];

  const newFirst = `${newTitle}\n${intro}`;
  const prompt = stripEyePinFromFigurePrompt(
    [newFirst, outfit, ...paras.slice(1)].join("\n\n")
  );

  assertNoDynasty(prompt, label);
  if (!prompt.includes(OUTFIT_PREFIX[theme.key])) {
    throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
  }
  if (
    prompt.includes(
      "no added costume, no added props, no added accessories, no occasion styling"
    )
  ) {
    throw new Error(
      `${label}: 仍包含「no added costume / no occasion styling」`
    );
  }
  return prompt;
}

function buildPetPrompt(args: {
  basePrompt: string;
  art: ArtKey;
  kind: KindKey;
  theme: (typeof THEME_DEFS)[number];
}): string {
  const { basePrompt, art, kind, theme } = args;
  const label = `人宠/${art}/${kind}/${theme.key}`;
  if (theme.key === "normal")
    throw new Error(`${label}: 普通主题不应生成新模板`);

  const outfit =
    kind === "full_figure"
      ? PET_FULL_OUTFIT[theme.key]
      : PET_HALF_OUTFIT[theme.key];

  let prompt: string;
  if (art === "chibi") {
    // Q版人宠是一整段，装扮说明内嵌到衣着指引那句里
    let text = basePrompt;
    if (theme.key === "funny") {
      text = replaceOnce(
        text,
        /while keeping the person's recognizable expression, hairstyle, and key characteristics\./,
        `while keeping the person's recognizable hairstyle and key characteristics, but allowing a playful exaggerated expression — wide eyes, raised brows, a crooked grin or a surprised open mouth — while still clearly the same person.`,
        `${label} funny 表情`
      );
    }
    text = replaceOnce(
      text,
      /Use the reference photo as the absolute guide for clothing colors, patterns, posture, and the pet's look\./,
      `Use the reference photo as the absolute guide for posture and the pet's look. ${outfit}`,
      `${label} 衣着句`
    );
    prompt = text;
  } else {
    // 写实人宠：多段，在开场段后插入主题装扮段
    const paras = basePrompt
      .split(/\n\n+/)
      .filter((p) => !/^\s*TOP METAL EYE PIN:/i.test(p));
    if (paras.length < 4) {
      throw new Error(`${label}: 写实基模板段落数不足，实际 ${paras.length}`);
    }
    const [firstLine, ...restLines] = paras[0].split("\n");
    if (!firstLine.includes("Person with Pet 人宠组合款")) {
      throw new Error(`${label}: 基模板标题行不符合预期: ${firstLine}`);
    }
    const newTitle = `${firstLine} · ${theme.en} Edition ${theme.zh}款`;
    let intro = restLines.join("\n");
    if (theme.key === "funny") {
      intro = replaceOnce(
        intro,
        /Strictly preserve the person's recognizable facial likeness, natural expression and exact hairstyle, and the pet's exact species/,
        `Strictly preserve the person's recognizable facial likeness and exact hairstyle, but allow a playful exaggerated expression — wide eyes, raised brows, a crooked grin or a surprised open mouth — while keeping them clearly the same person, and preserve the pet's exact species`,
        `${label} funny 表情`
      );
    }
    prompt = [`${newTitle}\n${intro}`, outfit, ...paras.slice(1)].join("\n\n");
  }

  prompt = stripEyePinFromFigurePrompt(prompt);
  assertNoDynasty(prompt, label);
  if (!prompt.includes(OUTFIT_PREFIX[theme.key])) {
    throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
  }
  return prompt;
}

// ---------------------------------------------------------------------------
// 组装全量计划
// ---------------------------------------------------------------------------

interface BaseTemplateRow {
  id: string;
  name: string;
  description: string;
  prompt: string;
  size: string;
  candidate_count: number;
  cover_url: string | null;
  is_active: boolean;
  variables: unknown;
  model: string | null;
  price: number;
  output_mode: string;
  product_type_code: string | null;
  allowed_sizes: string | null;
  allowed_accessories: string | null;
  styles: unknown;
  reference_image_url: string | null;
}

interface NewTemplatePlan {
  id: string;
  name: string;
  description: string;
  prompt: string;
  base: BaseTemplateRow;
}

interface EffectPlan {
  id: string;
  name: string;
  category: string;
  description: string;
  preview_url: string;
  prompt: string;
  variables: string[];
  model: string;
  config: { style: string };
  scene: string;
  versions: unknown[];
  price: number;
  status: string;
  usage_count: number;
  success_rate: number;
  avg_duration: number;
  author: string;
  product_line_ids: unknown[];
  product_type_code: string;
  prompt_template_id: string;
  allowed_sizes: null;
  allowed_accessories: null;
  allowed_capabilities: null;
  allowed_colors: null;
  /** 2026-12-21：四维风格（与对应商品一致） */
  style_kind: string;
  art_style: string;
  theme: string;
  composition: string;
}

interface ProductPlan {
  code: string;
  name: string;
  name_en: string;
  category: string;
  description: string;
  cover_url: string;
  base_price_cents: number;
  lead_time_days: number;
  accent: string;
  status: string;
  sort_order: number;
  style_kind: string;
  art_style: string;
  theme: string;
  composition: string;
  effect_template_id: string;
}

function buildPlans(templateRows: BaseTemplateRow[]) {
  const byId = new Map(templateRows.map((r) => [r.id, r]));
  const mustGet = (id: string): BaseTemplateRow => {
    const row = byId.get(id);
    if (!row) throw new Error(`缺少已有提示词模板 ${id}`);
    return row;
  };

  // 先确认所有会用到的已有模板都在
  for (const art of Object.keys(SINGLE_TEMPLATE_IDS) as ArtKey[]) {
    for (const kind of Object.keys(SINGLE_TEMPLATE_IDS[art]) as KindKey[]) {
      for (const theme of THEME_DEFS) {
        mustGet(SINGLE_TEMPLATE_IDS[art][kind][theme.key]);
      }
    }
  }
  for (const comp of ["couple", "human_pet"] as const) {
    for (const art of Object.keys(BASE_TEMPLATE_IDS[comp]) as ArtKey[]) {
      for (const kind of Object.keys(
        BASE_TEMPLATE_IDS[comp][art]
      ) as KindKey[]) {
        mustGet(BASE_TEMPLATE_IDS[comp][art][kind]);
      }
    }
  }

  const newTemplates: NewTemplatePlan[] = [];
  const effects: EffectPlan[] = [];
  const products: ProductPlan[] = [];

  let sortOrder = 100;
  for (const kind of KIND_DEFS) {
    for (const art of ART_DEFS) {
      for (const theme of THEME_DEFS) {
        for (const comp of COMP_DEFS) {
          const code = `${kind.code}${art.code}${theme.code}${comp.code}`;
          const labelZh = `${kind.zh} · ${art.zh} · ${theme.zh} · ${comp.zh}`;
          const labelEn = `${kind.en} · ${art.en} · ${theme.en} · ${comp.en}`;
          const effectId = `MASK_MX_${code}`;

          let templateId: string;
          if (comp.key === "single") {
            templateId = SINGLE_TEMPLATE_IDS[art.key][kind.key][theme.key];
          } else if (theme.key === "normal") {
            templateId = BASE_TEMPLATE_IDS[comp.key][art.key][kind.key];
          } else {
            templateId = `tpl_mx_${code.toLowerCase()}`;
            const compKey = comp.key as "couple" | "human_pet";
            const baseId = BASE_TEMPLATE_IDS[compKey][art.key][kind.key];
            const base = mustGet(baseId);
            const prompt =
              compKey === "couple"
                ? buildCouplePrompt({
                    basePrompt: base.prompt,
                    art: art.key,
                    kind: kind.key,
                    theme,
                  })
                : buildPetPrompt({
                    basePrompt: base.prompt,
                    art: art.key,
                    kind: kind.key,
                    theme,
                  });
            const titleBase =
              compKey === "couple"
                ? COUPLE_TEMPLATE_TITLE[art.key][kind.key]
                : PET_TEMPLATE_TITLE[art.key][kind.key];
            const descBase =
              compKey === "couple"
                ? COUPLE_TEMPLATE_TITLE[art.key][kind.key]
                : PET_TEMPLATE_DESC[art.key][kind.key];
            newTemplates.push({
              id: templateId,
              name: `${titleBase} · ${theme.zh}款`,
              description: `${descBase} · ${theme.zh}款`,
              prompt,
              base,
            });
          }

          const linked = byId.get(templateId);
          const prompt =
            linked?.prompt ??
            newTemplates.find((t) => t.id === templateId)?.prompt;
          if (!prompt)
            throw new Error(
              `商品 ${code} 找不到提示词模板 ${templateId} 的 prompt`
            );

          effects.push({
            id: effectId,
            name: labelZh,
            category: "figure",
            description: `款式：${kind.zh} · 画风：${art.zh} · 主题：${theme.zh} · 类型：${comp.zh}（关联提示词模板 ${templateId}）`,
            preview_url: "",
            prompt,
            variables: [],
            model: "apimart_gpt_image_sunburst",
            config: { style: "custom" },
            scene: "generate_2d",
            versions: [],
            price: 0,
            status: "active",
            usage_count: 0,
            success_rate: 0,
            avg_duration: 0,
            author: "admin",
            product_line_ids: [],
            product_type_code: code,
            prompt_template_id: templateId,
            allowed_sizes: null,
            allowed_accessories: null,
            allowed_capabilities: null,
            allowed_colors: null,
            style_kind: kind.key,
            art_style: art.key,
            theme: theme.key,
            composition: comp.key,
          });

          products.push({
            code,
            name: labelZh,
            name_en: labelEn,
            category: "figure",
            description: `款式：${kind.zh} · 画风：${art.zh} · 主题：${theme.zh} · 类型：${comp.zh}`,
            cover_url: "",
            base_price_cents: kind.basePriceCents,
            lead_time_days: 7,
            accent: "",
            status: "inactive",
            sort_order: sortOrder,
            style_kind: kind.key,
            art_style: art.key,
            theme: theme.key,
            composition: comp.key,
            effect_template_id: effectId,
          });
          sortOrder += 1;
        }
      }
    }
  }

  // ---- 自身一致性校验 ----
  if (products.length !== 96)
    throw new Error(`商品数应为 96，实际 ${products.length}`);
  if (effects.length !== 96)
    throw new Error(`效果模板数应为 96，实际 ${effects.length}`);
  if (newTemplates.length !== 56)
    throw new Error(`新提示词模板数应为 56，实际 ${newTemplates.length}`);
  if (new Set(products.map((p) => p.code)).size !== 96)
    throw new Error("商品码有重复");
  if (new Set(effects.map((e) => e.id)).size !== 96)
    throw new Error("效果模板 id 有重复");
  if (new Set(newTemplates.map((t) => t.id)).size !== 56)
    throw new Error("新提示词模板 id 有重复");
  for (const p of products) {
    if (!/^[A-Z][A-Z0-9]*$/.test(p.code))
      throw new Error(`商品码不合规: ${p.code}`);
    if (p.code.length !== 4) throw new Error(`商品码不是 4 位: ${p.code}`);
  }
  const newTemplateIds = new Set(newTemplates.map((t) => t.id));
  const existingIds = new Set(templateRows.map((r) => r.id));
  for (const id of newTemplateIds) {
    // tpl_mx_* 是本脚本上次跑留下的（幂等重跑）——允许；是否一致交由 verify 校验
    if (existingIds.has(id) && !id.startsWith("tpl_mx_")) {
      throw new Error(`新模板 id 与已有模板冲突: ${id}`);
    }
  }
  // 已存在的 tpl_mx_* 行必须是本脚本生成的同一套模板（name/prompt 一致），
  // 防止与别人手工建的同名 id 撞车后静默跳过。
  for (const t of newTemplates) {
    const existing = byId.get(t.id);
    if (!existing) continue;
    if (existing.prompt !== t.prompt || existing.name !== t.name) {
      throw new Error(`已有模板 ${t.id} 内容与本次生成不一致，拒绝覆盖`);
    }
  }
  // 每个商品关联的效果模板 prompt 应与对应提示词模板 prompt 一致
  const templatePromptById = new Map<string, string>();
  for (const r of templateRows) templatePromptById.set(r.id, r.prompt);
  for (const t of newTemplates) templatePromptById.set(t.id, t.prompt);
  for (const e of effects) {
    if (templatePromptById.get(e.prompt_template_id) !== e.prompt) {
      throw new Error(
        `效果模板 ${e.id} 的 prompt 与模板 ${e.prompt_template_id} 不一致`
      );
    }
  }

  return { newTemplates, effects, products };
}

// ---------------------------------------------------------------------------
// 写库
// ---------------------------------------------------------------------------

async function insertTemplate(c: Client, t: NewTemplatePlan) {
  const b = t.base;
  await c.query(
    `INSERT INTO prompt_template
       (id, name, description, prompt, size, candidate_count, cover_url, is_active,
        variables, model, price, output_mode, product_type_code, allowed_sizes,
        allowed_accessories, styles, reference_image_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::json,$10,$11,$12,$13,$14,$15,$16::json,$17)
     ON CONFLICT (id) DO NOTHING`,
    [
      t.id,
      t.name,
      t.description,
      t.prompt,
      b.size,
      b.candidate_count,
      b.cover_url,
      b.is_active,
      JSON.stringify(b.variables ?? []),
      b.model,
      b.price,
      b.output_mode,
      null,
      null,
      null,
      JSON.stringify(b.styles ?? []),
      null,
    ]
  );
}

async function insertEffect(c: Client, e: EffectPlan) {
  await c.query(
    `INSERT INTO product_effect
       (id, name, category, description, preview_url, prompt, variables, model,
        config, scene, versions, price, status, usage_count, success_rate,
        avg_duration, author, product_line_ids, product_type_code,
        prompt_template_id, allowed_sizes, allowed_accessories,
        allowed_capabilities, allowed_colors, style_kind, art_style, theme, composition)
     VALUES ($1,$2,$3,$4,$5,$6,$7::json,$8,$9::json,$10::prompt_scene,$11::json,$12,$13::product_effect_status,
             $14,$15,$16,$17,$18::json,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
     ON CONFLICT (id) DO NOTHING`,
    [
      e.id,
      e.name,
      e.category,
      e.description,
      e.preview_url,
      e.prompt,
      JSON.stringify(e.variables),
      e.model,
      JSON.stringify(e.config),
      e.scene,
      JSON.stringify(e.versions),
      e.price,
      e.status,
      e.usage_count,
      e.success_rate,
      e.avg_duration,
      e.author,
      JSON.stringify(e.product_line_ids),
      e.product_type_code,
      e.prompt_template_id,
      e.allowed_sizes,
      e.allowed_accessories,
      e.allowed_capabilities,
      e.allowed_colors,
      e.style_kind,
      e.art_style,
      e.theme,
      e.composition,
    ]
  );
}

async function insertProduct(c: Client, p: ProductPlan) {
  await c.query(
    `INSERT INTO product
       (code, name, name_en, category, description, cover_url, base_price_cents,
        lead_time_days, accent, status, sort_order, style_kind, art_style, theme,
        composition, effect_template_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (code) DO NOTHING`,
    [
      p.code,
      p.name,
      p.name_en,
      p.category,
      p.description,
      p.cover_url,
      p.base_price_cents,
      p.lead_time_days,
      p.accent,
      p.status,
      p.sort_order,
      p.style_kind,
      p.art_style,
      p.theme,
      p.composition,
      p.effect_template_id,
    ]
  );
}

async function verify(c: Client, plans: ReturnType<typeof buildPlans>) {
  const { newTemplates, effects, products } = plans;
  const errors: string[] = [];

  // 提示词模板
  const tplIds = newTemplates.map((t) => t.id);
  const tplRes = await c.query(
    `SELECT id, name, description, prompt FROM prompt_template WHERE id = ANY($1);`,
    [tplIds]
  );
  const tplById = new Map(tplRes.rows.map((r) => [r.id as string, r]));
  for (const t of newTemplates) {
    const row = tplById.get(t.id);
    if (!row) {
      errors.push(`模板缺失 ${t.id}`);
      continue;
    }
    if (row.prompt !== t.prompt) errors.push(`模板 prompt 不一致 ${t.id}`);
    if (row.name !== t.name) errors.push(`模板 name 不一致 ${t.id}`);
    if (row.description !== t.description)
      errors.push(`模板 description 不一致 ${t.id}`);
  }

  // 效果模板
  const effIds = effects.map((e) => e.id);
  const effRes = await c.query(
    `SELECT id, name, category, description, prompt, model, config, scene, status,
            price, product_type_code, prompt_template_id, preview_url,
            allowed_sizes, allowed_accessories, allowed_capabilities, allowed_colors,
            product_line_ids, variables, versions,
            style_kind, art_style, theme, composition
       FROM product_effect WHERE id = ANY($1);`,
    [effIds]
  );
  const effById = new Map(effRes.rows.map((r) => [r.id as string, r]));
  for (const e of effects) {
    const row = effById.get(e.id);
    if (!row) {
      errors.push(`效果模板缺失 ${e.id}`);
      continue;
    }
    if (row.name !== e.name) errors.push(`效果名称不一致 ${e.id}`);
    if (row.prompt !== e.prompt) errors.push(`效果 prompt 不一致 ${e.id}`);
    if (row.product_type_code !== e.product_type_code)
      errors.push(`效果 product_type_code 不一致 ${e.id}`);
    if (row.prompt_template_id !== e.prompt_template_id)
      errors.push(`效果 prompt_template_id 不一致 ${e.id}`);
    if (row.status !== "active")
      errors.push(`效果 status 不是 active ${e.id}: ${row.status}`);
    if (row.scene !== "generate_2d")
      errors.push(`效果 scene 不是 generate_2d ${e.id}: ${row.scene}`);
    if (row.model !== "apimart_gpt_image_sunburst")
      errors.push(`效果 model 不一致 ${e.id}: ${row.model}`);
    if (row.price !== 0) errors.push(`效果 price 不是 0 ${e.id}`);
    if (row.preview_url !== "")
      errors.push(`效果 preview_url 不是空串 ${e.id}`);
    if (row.category !== "figure") errors.push(`效果 category 不一致 ${e.id}`);
    for (const col of [
      "allowed_sizes",
      "allowed_accessories",
      "allowed_capabilities",
      "allowed_colors",
    ]) {
      if (row[col] !== null) errors.push(`效果 ${col} 应为 null ${e.id}`);
    }
    if (JSON.stringify(row.config) !== JSON.stringify(e.config))
      errors.push(`效果 config 不一致 ${e.id}`);
    if (JSON.stringify(row.product_line_ids) !== "[]")
      errors.push(`效果 product_line_ids 非空 ${e.id}`);
    if (JSON.stringify(row.variables) !== "[]")
      errors.push(`效果 variables 非空 ${e.id}`);
    if (JSON.stringify(row.versions) !== "[]")
      errors.push(`效果 versions 非空 ${e.id}`);
    for (const key of [
      "style_kind",
      "art_style",
      "theme",
      "composition",
    ] as const) {
      if (row[key] !== e[key])
        errors.push(
          `效果 ${e.id}.${key} 不一致: ${String(row[key])} != ${String(e[key])}`
        );
    }
  }

  // 商品
  const codes = products.map((p) => p.code);
  const prodRes = await c.query(
    `SELECT code, name, name_en, category, description, cover_url, base_price_cents,
            lead_time_days, accent, status, sort_order, style_kind, art_style, theme,
            composition, effect_template_id
       FROM product WHERE code = ANY($1);`,
    [codes]
  );
  const prodByCode = new Map(prodRes.rows.map((r) => [r.code as string, r]));
  for (const p of products) {
    const row = prodByCode.get(p.code);
    if (!row) {
      errors.push(`商品缺失 ${p.code}`);
      continue;
    }
    for (const key of [
      "name",
      "name_en",
      "category",
      "description",
      "cover_url",
      "base_price_cents",
      "lead_time_days",
      "accent",
      "status",
      "sort_order",
      "style_kind",
      "art_style",
      "theme",
      "composition",
      "effect_template_id",
    ] as const) {
      if (row[key] !== p[key])
        errors.push(
          `商品 ${p.code}.${key} 不一致: ${String(row[key])} != ${String(p[key])}`
        );
    }
  }

  // 不生成 SKU
  const sizeRes = await c.query(
    `SELECT count(*)::int AS c FROM product_size WHERE product_type_code = ANY($1);`,
    [codes]
  );
  const variantRes = await c.query(
    `SELECT count(*)::int AS c FROM product_variant WHERE product_code = ANY($1);`,
    [codes]
  );
  if (sizeRes.rows[0].c !== 0)
    errors.push(`product_size 出现 ${sizeRes.rows[0].c} 行（应为 0）`);
  if (variantRes.rows[0].c !== 0)
    errors.push(`product_variant 出现 ${variantRes.rows[0].c} 行（应为 0）`);

  return errors;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const c = new Client({
    connectionString: url,
    ssl: url.includes("sslmode") ? undefined : { rejectUnauthorized: false },
  });
  await c.connect();

  try {
    const tplRows = await c.query(`SELECT * FROM prompt_template;`);
    const plans = buildPlans(tplRows.rows as BaseTemplateRow[]);
    const { newTemplates, effects, products } = plans;

    console.log(
      `${DRY_RUN ? "[干跑] " : ""}计划：新提示词模板 ${newTemplates.length}，效果模板 ${effects.length}，商品 ${products.length}`
    );

    // 预览：每种类型抽 1 个模板（生日款）
    const byName = new Map(newTemplates.map((t) => [t.name, t]));
    const sampleNames = [
      "双人 · 写实大头全身 · 生日款",
      "双人 · 写实大头半身 · 生日款",
      "双人 · Q版全身 · 生日款",
      "双人 · Q版半身 · 生日款",
      "人宠组合 · 全身写实 · 生日款",
      "人宠组合 · 半身写实 · 生日款",
      "人宠组合 · 全身Q版 · 生日款",
      "人宠组合 · 半身Q版 · 生日款",
    ];
    for (const name of sampleNames) {
      const t = byName.get(name);
      if (!t) throw new Error(`预览模板缺失: ${name}`);
      console.log(`\n===== ${t.name} (${t.id}) len=${t.prompt.length} =====`);
      console.log(t.prompt);
    }

    if (DRY_RUN) {
      console.log("\n[干跑] 未写库。");
      return;
    }

    await c.query("BEGIN");
    try {
      for (const t of newTemplates) await insertTemplate(c, t);
      for (const e of effects) await insertEffect(c, e);
      for (const p of products) await insertProduct(c, p);
      // 幂等回填：已存在的效果模板从关联商品补齐四维风格（含老效果模板）
      await c.query(
        `UPDATE product_effect e
            SET style_kind = p.style_kind,
                art_style = p.art_style,
                theme = p.theme,
                composition = p.composition,
                updated_at = now()
           FROM product p
          WHERE p.effect_template_id = e.id
            AND (e.style_kind IS DISTINCT FROM p.style_kind
              OR e.art_style IS DISTINCT FROM p.art_style
              OR e.theme IS DISTINCT FROM p.theme
              OR e.composition IS DISTINCT FROM p.composition)`
      );
      const errors = await verify(c, plans);
      if (errors.length > 0) {
        console.error("校验失败（将回滚）：");
        for (const err of errors.slice(0, 30)) console.error(`  - ${err}`);
        throw new Error(`校验失败 ${errors.length} 项`);
      }
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    }

    // 提交后复查 + 汇总
    const errors = await verify(c, plans);
    if (errors.length > 0)
      throw new Error(`提交后校验失败: ${errors.slice(0, 5).join("; ")}`);
    const counts = await c.query(
      `SELECT
         (SELECT count(*)::int FROM product WHERE code = ANY($1)) AS products,
         (SELECT count(*)::int FROM product WHERE code = ANY($1) AND status = 'inactive') AS products_inactive,
         (SELECT count(*)::int FROM product_effect WHERE id = ANY($2)) AS effects,
         (SELECT count(*)::int FROM prompt_template WHERE id = ANY($3)) AS templates;`,
      [
        products.map((p) => p.code),
        effects.map((e) => e.id),
        newTemplates.map((t) => t.id),
      ]
    );
    console.log("\n提交成功：", JSON.stringify(counts.rows[0]));
    const sample = await c.query(
      `SELECT p.code, p.name, p.status, p.base_price_cents, p.style_kind, p.art_style, p.theme,
              p.composition, p.effect_template_id, e.name AS effect_name, e.status AS effect_status,
              e.prompt_template_id, t.name AS template_name
         FROM product p
         LEFT JOIN product_effect e ON e.id = p.effect_template_id
         LEFT JOIN prompt_template t ON t.id = e.prompt_template_id
        WHERE p.code = ANY($1)
        ORDER BY p.sort_order
        LIMIT 8;`,
      [products.map((p) => p.code)]
    );
    for (const r of sample.rows) {
      console.log(
        `  ${r.code} | ${r.name} | ${r.status} | ${r.base_price_cents} | ${r.style_kind}/${r.art_style}/${r.theme}/${r.composition} | ${r.effect_name} (${r.effect_status}) | ${r.prompt_template_id} (${r.template_name})`
      );
    }
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
