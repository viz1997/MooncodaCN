#!/usr/bin/env -S npx tsx

/**
 * 手办矩阵第二轮播种（2026-12-22）
 *
 * 在 `scripts/seed-product-matrix.ts` 已写入的 96 个矩阵商品之外，补齐：
 *  1. 32 个「宠物款」提示词模板：全身手办 / 半身胸像 × 写实 / Q版 × 8 主题 × 宠物
 *  2. 64 个「钥匙扣手办」提示词模板：钥匙扣手办 × 写实 / Q版 × 8 主题 × 单人 / 双人 / 人宠 / 宠物
 *  3. 96 个效果模板（MASK_MX_<4位码>，active）
 *  4. 96 个矩阵商品行（4 位码，inactive，不生成 SKU）
 *  5. 12 个商城手办商品（storefront_design）的 16 个风格清单：
 *     - figure-full-single / couple / human-pet / pet
 *     - figure-bust-single / couple / human-pet / pet
 *     - figure-keychain-single / couple / human-pet / pet
 *
 * 商品码：款式(F|H|K) + 画风(R|C) + 主题(N|B|J|G|M|Y|X|F) + 类型(S|D|P|T)
 *   例：FRNT = 全身手办 写实 普通 宠物；KCBJ = 钥匙扣手办 Q版 生日 职业？不，K C B S = 钥匙扣 Q版 生日 单人
 *
 * 幂等：模板 / 效果 / 矩阵商品 ON CONFLICT DO NOTHING + verify；
 *       12 个 storefront_design 行按 handle upsert（styles 确定性生成）。
 *
 * 用法：
 *   pnpm exec tsx scripts/seed-product-matrix-v2.ts --dry-run
 *   pnpm exec tsx scripts/seed-product-matrix-v2.ts
 */

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { Client } from "pg";

import { PRODUCT_ACCESSORY_VARIANTS } from "@/features/gpt-image/lib/product-accessory-variants";
import {
  BASE_PRICE_CENTS,
  PRODUCT_META,
  PRODUCT_TYPES,
} from "@/features/gpt-image/lib/product-catalog";
import { buildCatalogDictionaryFromCodeConstants } from "@/features/image-gen/lib/catalog-dictionary";
import { buildAllVariantSeeds } from "@/features/image-gen/lib/product-variant-sku";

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
  {
    key: "keychain_figure",
    zh: "钥匙扣手办",
    en: "Keychain Figure",
    code: "K",
    basePriceCents: 5900,
  },
] as const;
type KindKey = (typeof KIND_DEFS)[number]["key"];

const ART_DEFS = [
  { key: "realistic", zh: "写实", en: "Realistic", code: "R" },
  { key: "chibi", zh: "Q版", en: "Chibi", code: "C" },
] as const;
type ArtKey = (typeof ART_DEFS)[number]["key"];

const THEME_DEFS = [
  { key: "normal", zh: "常规", en: "Normal", code: "N" },
  { key: "birthday", zh: "生日", en: "Birthday", code: "B" },
  { key: "career", zh: "职业", en: "Career", code: "J" },
  { key: "graduation", zh: "毕业", en: "Graduation", code: "G" },
  { key: "wedding", zh: "婚礼", en: "Wedding", code: "M" },
  { key: "new_year", zh: "新年", en: "New Year", code: "Y" },
  { key: "christmas", zh: "圣诞", en: "Christmas", code: "X" },
  { key: "funny", zh: "搞怪", en: "Funny", code: "F" },
] as const;
type ThemeKey = (typeof THEME_DEFS)[number]["key"];
type ThemeDef = (typeof THEME_DEFS)[number];

const COMP_DEFS = [
  { key: "single", zh: "单人", en: "Single", code: "S" },
  { key: "couple", zh: "双人", en: "Couple", code: "D" },
  { key: "human_pet", zh: "人宠", en: "Human & Pet", code: "P" },
  { key: "pet_only", zh: "宠物", en: "Pet Only", code: "T" },
] as const;
type CompKey = (typeof COMP_DEFS)[number]["key"];
type CompDef = (typeof COMP_DEFS)[number];

const OUTFIT_PREFIX: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: "BIRTHDAY OUTFIT:",
  career: "WORKPLACE OUTFIT:",
  graduation: "GRADUATION OUTFIT:",
  wedding: "WEDDING OUTFIT:",
  new_year: "NEW YEAR OUTFIT:",
  christmas: "CHRISTMAS OUTFIT:",
  funny: "QUIRKY OUTFIT:",
};

const BASE_TEMPLATE_ID = "6b21f2003053ab4876ab9f7a";

// ---------------------------------------------------------------------------
// 主题装扮段落：单人（全身）
// ---------------------------------------------------------------------------

const SINGLE_OUTFIT: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: `BIRTHDAY OUTFIT: Dress the figure in a festive party outfit appropriate to the subject's gender — a party dress with a neat neckline or a festive sweater with simple pattern blocks, plus party shoes, a thick matte ribbon rosette on the chest and a party hat merged with the hairstyle. The rosette, hat and pattern blocks are thick, attached and load-bearing, merged into the body; no balloons, no floating ribbons, no added props, no metal hardware.`,
  career: `WORKPLACE OUTFIT: Dress the figure in a smart business outfit appropriate to the subject's gender — for women a tailored blazer with skirt or trousers, a neat blouse and professional shoes; for men a suit jacket, dress shirt, tie, trousers and dress shoes. The lapels, shirt collar and tie are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  graduation: `GRADUATION OUTFIT: Dress the figure in an academic graduation gown with a V-neck opening, an academic stole or hood in matte color, a graduation cap with a thickened tassel attached to the cap and shoulder, and simple dress shoes. The stole, hood, cap and tassel are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  wedding: `WEDDING OUTFIT: Dress the figure in formal wedding attire appropriate to the subject's gender — for women a floor-length wedding dress with a clean bodice and a thickened veil edge attached to the head; for men a tuxedo with lapels, dress shirt, bow tie, trousers and dress shoes; lace and bead details simplified into matte relief or color blocks. All trims, veil edges and bow ties are thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  new_year: `NEW YEAR OUTFIT: Dress the figure in festive holiday attire appropriate to the subject's gender — a festive sweater with a patterned jacquard collar and chest band, or a stand-collar Chinese-style top with frog buttons rendered as thick matte sculpted relief, paired with simple trousers or a skirt and festive shoes. Pattern blocks and frog buttons are simplified and thick, attached and load-bearing, merged into the body; no added props, no added accessories, no metal hardware.`,
  christmas: `CHRISTMAS OUTFIT: Dress the figure in festive Christmas attire appropriate to the subject's gender — a red or green holiday sweater with simplified jacquard pattern blocks, or a Santa-style coat with thick white fur trim at the collar and cuffs, a thick Santa hat merged with the hairstyle, a thick matte scarf around the neck, simple trousers or a skirt and festive shoes. Fur trim, scarf, hat and pattern blocks are thick, attached and load-bearing, merged into the body; no floating pom-poms, no thin ribbons, no added props, no metal hardware.`,
  funny: `QUIRKY OUTFIT: Dress the figure in a playful mismatched casual outfit — an oversized hoodie or loud patterned shirt with exaggerated collar, thick novelty scarf, funny thick-brimmed hat merged with the hairstyle, chunky oversized round glasses (thick frames), a big bow tie, or a thick fake mustache attached and not floating, simple trousers and funny shoes. All elements are thick, attached and load-bearing, merged into the body; no thin dangling pieces, no added props, no metal hardware.`,
};

// ---------------------------------------------------------------------------
// 主题装扮段落：双人（全身）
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

// ---------------------------------------------------------------------------
// 主题装扮段落：人宠（全身；宠物保持自然毛发）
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

// ---------------------------------------------------------------------------
// 主题装扮段落：纯宠物（毛发保留，只加厚实配件）
// ---------------------------------------------------------------------------

const PET_ONLY_OUTFIT: Record<Exclude<ThemeKey, "normal">, string> = {
  birthday: `BIRTHDAY OUTFIT: Fit the pet with a thick sculpted party hat with a rounded pom-pom merged between the ears, firmly attached to the head, and a thick matte bandana or party collar around the neck with a rounded rosette at the chest. The hat, pom-pom, bandana and rosette are thick, attached and load-bearing, merged into the body; no balloons, no floating ribbons, no thin strings, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
  career: `WORKPLACE OUTFIT: Fit the pet with a thick sculpted necktie attached at the chest, chunky round glasses with thick matte frames pushed up onto the forehead, and a small thick rounded-square ID badge attached flat against the chest fur. The tie, glasses and badge are thick, attached and load-bearing, merged into the body; no thin lanyards, no dangling strings, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
  graduation: `GRADUATION OUTFIT: Fit the pet with a thick graduation cap (mortarboard) perched firmly between the ears with a thickened tassel attached from the cap to the neck, and a thick matte stole or collar band around the neck with clean color blocks. The cap, tassel and stole are thick, attached and load-bearing, merged into the body; no thin cords, no floating pieces, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
  wedding: `WEDDING OUTFIT: Fit the pet with a thick sculpted bow tie at the neck, a small thickened veil attached to the head between the ears, and a thick matte floral collar band with rounded sculpted blossoms around the neck. The bow tie, veil edge and blossoms are thick, attached and load-bearing, merged into the body; no thin lace strands, no floating petals, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
  new_year: `NEW YEAR OUTFIT: Fit the pet with a thick festive red collar or scarf around the neck featuring a simplified jacquard pattern band and a thick frog-button knot at the chest, plus a thick matte warm-yellow painted medallion attached to the front of the collar. The collar, knots and medallion are thick, attached and load-bearing, merged into the body; no thin tassels, no floating pieces, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
  christmas: `CHRISTMAS OUTFIT: Fit the pet with a thick Santa hat with a rounded pom-pom merged between the ears, a thick matte scarf around the neck with simplified stripe blocks, and a thick holly-leaf decoration with rounded berries attached at the collar. The hat, pom-pom, scarf and holly are thick, attached and load-bearing, merged into the body; no thin ribbons, no floating pieces, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
  funny: `QUIRKY OUTFIT: Fit the pet with a funny thick-brimmed mini hat merged between the ears, chunky oversized round glasses with thick matte frames resting on the muzzle, and a big thick bow tie at the neck. The hat, glasses and bow tie are thick, attached and load-bearing, merged into the body; no thin dangling pieces, no floating accessories, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
};

// ---------------------------------------------------------------------------
// 校验小工具
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// 宠物款提示词（全身 / 半身 × 写实 / Q版 × 8 主题）
// ---------------------------------------------------------------------------

function buildPetOnlyPrompt(args: {
  kind: (typeof KIND_DEFS)[number];
  art: (typeof ART_DEFS)[number];
  theme: ThemeDef;
}): string {
  const { kind, art, theme } = args;
  const isFull = kind.key === "full_figure";
  const isReal = art.key === "realistic";
  const label = `宠物款/${art.key}/${kind.key}/${theme.key}`;
  const outfit =
    theme.key === "normal"
      ? "COAT: No added costume, no added props, no added accessories, no occasion styling — keep the pet's natural coat, markings and face exactly as in the reference photo."
      : PET_ONLY_OUTFIT[theme.key];

  const themeTitle =
    theme.key === "normal" ? "常规款" : `${theme.en} Edition ${theme.zh}款`;

  if (isReal && isFull) {
    const prompt = `Custom Full-Body Pet Figure 全身宠物手办 · Realistic 写实 · ${themeTitle}
A 4K studio product shot of a single high-end designer vinyl art toy figurine of ONE pet (complete full-body animal) based on the reference image. One pet only, solitary subject. If the reference image contains multiple animals or people, extract ONLY the most prominent pet and ignore the rest. Single front view, full body visible from head to paws, pure white background, 1:1 square composition. Strictly preserve the pet's exact species, breed, recognizable facial features, natural expression, exact fur or feather colors, markings, body proportions, ears, muzzle, paws and tail from that single extracted pet. The figurine stands directly on the pure white floor with its paws touching the floor — no display base, no stand, no pedestal.

${outfit}

Pose: single front view facing the camera, head upright and level with no tilt, full body visible, no side profile, no back view, no turned-away pose, no head turn, no head tilt, no occlusion of the face or chest; normalize the pose to front view while keeping the original species, coat markings and tail.

PET PROPORTIONS: Realistic collectible animal figurine with compact, sturdy four-legged anatomy matching the reference pet's breed and proportions. The head, muzzle, ears, legs, paws and tail are solid and clearly readable; no anthropomorphic human body, no human hands, no extra clothing beyond the theme accessories described above.

FUR SCULPTURE: The pet's fur or feathers are sculpted as broad rounded layered masses with carved directional grooves, clearly defined coat markings and feather layers for mold making. No individual hair strands, no wispy fibers, no thin dangling tufts, no floating pieces; all forms stay thick, connected and solid for resin 3D printing.

MATERIAL AND FINISH: Premium rotocast vinyl / painted resin collectible. Smooth semi-matte vinyl toy finish, soft rubbery texture, completely non-reflective, zero glare, no glossy highlights, no shiny reflections. Naturally saturated and accurate coat colors, vivid but soft; all ornaments and trims are matte painted vinyl or matte resin. No metal, no metallic paint, no gold or silver foil, no chrome, no mirror finish. Soft diffused studio lighting, even illumination, minimal harsh shadows. Production-ready for vinyl toy mold making and resin 3D printing, solid simplified sculptural details, masterpiece. One pet only, no duplicate animals, no other characters, no companions.
No：person, human, people, hands, two pets, two animals, multiple pets, extra animal, duplicate, twins, crowd, background objects, multiple views, cutout, collage, bust, chest-up crop, half-body, legs cut off, stand, pedestal, display base, thin floating elements, detached small parts, thin limbs, thin dangling fur, floating tail, side profile, back view, turned-away pose, head tilt, tilted head, metal, metallic paint, gold foil, silver foil, chrome, mirror finish, added props, extra accessories.`;
    assertNoDynasty(prompt, label);
    if (theme.key !== "normal" && !prompt.includes(OUTFIT_PREFIX[theme.key])) {
      throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
    }
    return prompt;
  }

  if (!isReal && isFull) {
    const prompt = `1:1 square 4K studio product render of a cute chibi-style resin collectible figurine of ONE pet (full body, approx. 4–8 cm collectible scale), based on the uploaded reference image. One pet only, solitary subject. If the reference image contains multiple animals or people, extract ONLY the most prominent pet and ignore the rest. Shown in single front view on a pure white background, full body visible from head to paws. Strictly preserve the pet's exact species, breed, recognizable facial features, fur or feather colors, markings, ear shape, tail and key characteristics from that single extracted pet, simplified into cute chibi proportions. The figurine stands directly on the pure white floor with its paws touching the floor — no display base, no stand, no pedestal.

${outfit}

CHIBI PROPORTIONS: The pet has a large expressive rounded head with a head-to-body ratio of about 1:2, a small compact rounded body, short stubby legs or wings, compact rounded paws and a short simplified tail. Facial features are simplified into cute chibi proportions while keeping the pet's recognizable expression, ear shape, muzzle, fur colors and markings. All shapes are soft, rounded and simplified for mold making.

FUR AND FORMS: The pet's fur or feathers are simplified into broad rounded sculpted masses with distinct color blocks for coat markings, smooth rounded contours and shallow carved grooves, no individual hair strands, no wispy fibers, no thin dangling tufts, no floating pieces. Any theme accessories are thick, attached and load-bearing, merged into the body.

MATERIAL AND FINISH: Semi-matte painted resin or ceramic-like finish, smooth surface, subtle soft highlights, no grain, no gloss, no transparency. Soft studio lighting, minimal harsh shadows, clean product-shot lighting. Production-ready for resin 3D printing, solid simplified sculptural details, masterpiece. One pet only, no duplicate animals, no other characters, no companions.
No：person, human, people, hands, two pets, two animals, multiple pets, extra animal, duplicate, twins, crowd, background objects, multiple views, cutout, collage, bust, chest-up crop, half-body, legs cut off, stand, pedestal, display base, thin floating elements, detached small parts, thin limbs, thin dangling fur, floating tail, side profile, back view, turned-away pose, head tilt, tilted head, metal, metallic paint, gold foil, silver foil, chrome, mirror finish, added props, extra accessories.`;
    assertNoDynasty(prompt, label);
    if (theme.key !== "normal" && !prompt.includes(OUTFIT_PREFIX[theme.key])) {
      throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
    }
    return prompt;
  }

  if (isReal && !isFull) {
    const prompt = `Custom Pet Bust & Half-Body 宠物胸像 · Realistic 写实 · ${themeTitle}
A 4K studio product shot of a single high-end designer vinyl art toy bust of ONE pet (chest-up half-body animal) based on the reference image. One pet only, solitary subject. If the reference image contains multiple animals or people, extract ONLY the most prominent pet and ignore the rest. Single front view, cropped at the chest / upper torso, pure white background, 1:1 square composition. Strictly preserve the pet's exact species, breed, recognizable facial features, natural expression, exact fur or feather colors, markings, ear shape, muzzle, neck and chest from that single extracted pet.

${outfit}

BUST COMPOSITION: The figure is cut off at the chest / upper torso — no legs, no paws, no lower body, no full-body view. The bust ends with a clean flat cut base or clean bottom edge, no stand, no pedestal. The head, ears, neck and chest are solid and clearly readable; no anthropomorphic human body.

Pose: single front view facing the camera, head upright and level with no tilt, chest fully visible, no side profile, no back view, no turned-away pose, no head turn, no head tilt, no occlusion of the face or chest; normalize the pose to front view while keeping the original ear shape and coat markings.

PET PROPORTIONS: Realistic collectible animal bust with compact, sturdy anatomy matching the reference pet's breed and proportions; the head is the dominant feature with solid muzzle, ears and chest forms, no human shoulders or hands.

FUR SCULPTURE: The pet's fur or feathers are sculpted as broad rounded layered masses with carved directional grooves, clearly defined coat markings and feather layers for mold making. No individual hair strands, no wispy fibers, no thin dangling tufts, no floating pieces; all forms stay thick, connected and solid for resin 3D printing.

MATERIAL AND FINISH: Premium rotocast vinyl / painted resin collectible. Smooth semi-matte vinyl toy finish, soft rubbery texture, completely non-reflective, zero glare, no glossy highlights, no shiny reflections. Naturally saturated and accurate coat colors, vivid but soft; all ornaments and trims are matte painted vinyl or matte resin. No metal, no metallic paint, no gold or silver foil, no chrome, no mirror finish. Soft diffused studio lighting, even illumination, minimal harsh shadows. Production-ready for vinyl toy mold making and resin 3D printing, solid simplified sculptural details, masterpiece. One pet only, no duplicate animals, no other characters, no companions.
No：full body, legs, paws, feet, standing figure, person, human, people, hands, two pets, two animals, multiple pets, extra animal, duplicate, twins, crowd, background objects, multiple views, cutout, collage, stand, pedestal, display base, thin floating elements, detached small parts, thin limbs, thin dangling fur, side profile, back view, turned-away pose, head tilt, tilted head, metal, metallic paint, gold foil, silver foil, chrome, mirror finish, added props, extra accessories.`;
    assertNoDynasty(prompt, label);
    if (theme.key !== "normal" && !prompt.includes(OUTFIT_PREFIX[theme.key])) {
      throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
    }
    return prompt;
  }

  const prompt = `1:1 square 4K studio product render of a cute chibi-style resin collectible pet bust (chest-up half-body animal figurine) based on the uploaded reference image. One pet only, solitary subject. If the reference image contains multiple animals or people, extract ONLY the most prominent pet and ignore the rest. Shown in single front view on a pure white background, cropped at the chest / upper torso. Strictly preserve the pet's exact species, breed, recognizable facial features, fur or feather colors, markings, ear shape and key characteristics from that single extracted pet, simplified into cute chibi proportions. The bust ends with a clean flat cut base or clean bottom edge, no stand, no pedestal.

${outfit}

CHIBI PROPORTIONS: The pet has a large expressive rounded head with a head-to-body ratio of about 1:2, a small compact rounded chest and short simplified neck. Facial features are simplified into cute chibi proportions while keeping the pet's recognizable expression, ear shape, muzzle, fur colors and markings. All shapes are soft, rounded and simplified for mold making.

FUR AND FORMS: The pet's fur or feathers are simplified into broad rounded sculpted masses with distinct color blocks for coat markings, smooth rounded contours and shallow carved grooves, no individual hair strands, no wispy fibers, no thin dangling tufts, no floating pieces. Any theme accessories are thick, attached and load-bearing, merged into the body.

MATERIAL AND FINISH: Semi-matte painted resin or ceramic-like finish, smooth surface, subtle soft highlights, no grain, no gloss, no transparency. Soft studio lighting, minimal harsh shadows, clean product-shot lighting. Production-ready for resin 3D printing, solid simplified sculptural details, masterpiece. One pet only, no duplicate animals, no other characters, no companions.
No：full body, legs, paws, feet, standing figure, person, human, people, hands, two pets, two animals, multiple pets, extra animal, duplicate, twins, crowd, background objects, multiple views, cutout, collage, stand, pedestal, display base, thin floating elements, detached small parts, thin limbs, thin dangling fur, side profile, back view, turned-away pose, head tilt, tilted head, metal, metallic paint, gold foil, silver foil, chrome, mirror finish, added props, extra accessories.`;
  assertNoDynasty(prompt, label);
  if (theme.key !== "normal" && !prompt.includes(OUTFIT_PREFIX[theme.key])) {
    throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
  }
  return prompt;
}

// ---------------------------------------------------------------------------
// 钥匙扣手办提示词（K × 写实 / Q版 × 8 主题 × 单人 / 双人 / 人宠 / 宠物）
// ---------------------------------------------------------------------------

const COMP_TITLE: Record<CompKey, { en: string; zh: string }> = {
  single: { en: "Single", zh: "单人" },
  couple: { en: "Two-Person", zh: "双人" },
  human_pet: { en: "Person with Pet", zh: "人宠" },
  pet_only: { en: "Pet Only", zh: "宠物" },
};

function keychainOutfit(comp: CompKey, theme: ThemeDef): string {
  if (comp === "pet_only") {
    return theme.key === "normal"
      ? "COAT: No added costume, no added props, no added accessories, no occasion styling — keep the pet's natural coat, markings and face exactly as in the reference photo."
      : PET_ONLY_OUTFIT[theme.key];
  }
  if (comp === "human_pet") {
    return theme.key === "normal"
      ? "CLOTHING: Dress the person in the exact clothing visible in the reference image — no added costume, no added props, no added accessories, no occasion styling. The pet keeps its natural fur or feathers and wears no clothing or accessories."
      : PET_FULL_OUTFIT[theme.key];
  }
  if (comp === "couple") {
    return theme.key === "normal"
      ? "CLOTHING: Dress both figures in the exact clothing visible in the reference image — no added costume, no added props, no added accessories, no occasion styling."
      : COUPLE_FULL_OUTFIT[theme.key];
  }
  return theme.key === "normal"
    ? "CLOTHING: Dress the figure in the exact clothing visible in the reference image — no added costume, no added props, no added accessories, no occasion styling."
    : SINGLE_OUTFIT[theme.key];
}

function buildKeychainPrompt(args: {
  art: (typeof ART_DEFS)[number];
  theme: ThemeDef;
  comp: CompDef;
}): string {
  const { art, theme, comp } = args;
  const isReal = art.key === "realistic";
  const label = `钥匙扣手办/${art.key}/${comp.key}/${theme.key}`;
  const themeTitle =
    theme.key === "normal" ? "常规款" : `${theme.en} Edition ${theme.zh}款`;
  const title = `Custom Keychain Figure 钥匙扣手办 · ${COMP_TITLE[comp.key].en} ${isReal ? "Big-Head Realistic" : "Chibi"} ${COMP_TITLE[comp.key].zh}${isReal ? "写实大头" : "Q版"} · ${themeTitle}`;

  const ringPosition =
    comp.key === "couple"
      ? "between the two heads"
      : comp.key === "pet_only"
        ? "of the pet's head"
        : "of the head";

  let intro: string;
  if (comp.key === "single") {
    intro = isReal
      ? `A 4K studio product shot of a single mini high-end designer vinyl art toy keychain figurine of ONE person (full-body mini figure, approx. 4–6 cm charm scale) based on the reference image. One character only, solitary subject. If the reference image contains multiple people, extract ONLY one prominent person and ignore the rest. Single front view, full body visible from head to feet, pure white background, 1:1 square composition. Strictly preserve the recognizable facial likeness, natural expression and exact hairstyle from that single extracted person. The figurine stands directly on the pure white floor with the shoe soles touching the floor — no display base, no stand, no pedestal.`
      : `1:1 square 4K studio product render of a (single character:1.5), a cute chibi-style resin collectible keychain figurine of ONE person (full-body mini charm, approx. 4–6 cm) based on the uploaded reference image. If there are multiple people in the reference image, extract ONLY one prominent person and ignore the rest. Shown in single front view on a pure white background, full body visible from head to feet. The person has a large expressive head with a head-to-body ratio of about 1:2, a small rounded body, short simplified limbs, and compact hands and feet. Facial features are simplified into cute chibi proportions while keeping the person's recognizable expression, hairstyle, and key characteristics. Keep the reference photo as the guide for posture. The figurine stands directly on the pure white floor with the shoes touching the floor — no display base, no stand, no pedestal.`;
  } else if (comp.key === "couple") {
    intro = isReal
      ? `A 4K studio product shot of a single mini high-end designer vinyl art toy keychain figurine diorama of TWO big-head realistic full-body figures fused into ONE connected charm, based on the reference image. Exactly two people, a pair, positioned close together and physically touching, following the original pose in the reference image. If the reference image contains more than two people, extract ONLY the two most prominent people and ignore the rest. Single front view, full body visible from head to feet, pure white background, 1:1 square composition. Strictly preserve each person's recognizable facial likeness, natural expression and exact hairstyle. Both figures stand directly on the pure white floor with shoe soles touching the floor; no display base, no stand, no pedestal.`
      : `1:1 square 4K studio product render of a (two people:1.5), a cute chibi-style resin collectible keychain figurine diorama of TWO chibi-proportioned full-body people fused into ONE connected charm, based on the uploaded reference image. Exactly two people, a pair, positioned close together and physically touching, following the original pose in the reference photo. If there are more than two people in the reference image, extract ONLY the two most prominent people and ignore the rest. Shown in single front view on a pure white background, full body visible from head to feet. Each person has a large expressive head with a head-to-body ratio of about 1:2, a small rounded body, short simplified limbs, and compact hands and feet. Facial features are simplified into cute chibi proportions while keeping each person's recognizable expression, hairstyle, and key characteristics. Use the reference photo as the guide for posture. The pair stands directly on the pure white floor with the shoes touching the floor — no display base, no stand, no pedestal.`;
  } else if (comp.key === "human_pet") {
    intro = isReal
      ? `A 4K studio product shot of a single mini high-end designer vinyl art toy keychain figurine group (full-body person with one pet) based on the reference image. One person and one pet only, fused into one connected mini sculpt. If the reference image contains multiple people or animals, extract ONLY the most prominent person and one pet and ignore the rest. Single front view, full body visible from head to feet, pure white background, 1:1 square composition. Strictly preserve the person's recognizable facial likeness, natural expression and exact hairstyle, and the pet's exact species, fur or feather colors, markings and face from the reference image. The figurine group stands directly on the pure white floor with the shoe soles touching the floor, no display base, no stand, no pedestal.`
      : `1:1 square 4K studio product render of a (one person and one pet:1.5), a cute chibi-style resin collectible keychain figurine group of a person and one pet fused into one connected mini sculpt, based on the uploaded reference image. If there are multiple people or animals in the reference image, extract ONLY the most prominent person and one pet and ignore the rest. Shown in single front view on a pure white background, full body visible. The person has a large expressive head with a head-to-body ratio of about 1:2, a small rounded body, short simplified limbs, and compact hands and feet. Facial features are simplified into cute chibi proportions while keeping the person's recognizable expression, hairstyle, and key characteristics. The pet is chibi-proportioned too — large rounded head, small rounded body, short legs or wings, compact paws and a short simplified tail — with simplified cute features while keeping its species, fur or feather colors and markings. Use the reference photo as the guide for posture and the pet's look. The pet is held in the person's arms against the chest or perched on the shoulder, its body sculpted as one continuous solid mass merging into the person's arm and torso — no gap, no floating tail, no thin limbs. Any items held must be sculpted as one continuous solid piece connected to the body. The figurine group stands directly on the pure white floor with the shoes touching the floor — no display base, no stand, no pedestal.`;
  } else {
    intro = isReal
      ? `A 4K studio product shot of a single mini high-end designer vinyl art toy keychain figurine of ONE pet (full-body mini animal charm, approx. 4–6 cm) based on the reference image. One pet only, solitary subject. If the reference image contains multiple animals or people, extract ONLY the most prominent pet and ignore the rest. Single front view, full body visible from head to paws, pure white background, 1:1 square composition. Strictly preserve the pet's exact species, breed, recognizable facial features, natural expression, exact fur or feather colors, markings, body proportions, ears, muzzle, paws and tail from that single extracted pet. The figurine stands directly on the pure white floor with its paws touching the floor — no display base, no stand, no pedestal.`
      : `1:1 square 4K studio product render of a cute chibi-style resin collectible keychain figurine of ONE pet (full-body mini animal charm, approx. 4–6 cm), based on the uploaded reference image. One pet only, solitary subject. If the reference image contains multiple animals or people, extract ONLY the most prominent pet and ignore the rest. Shown in single front view on a pure white background, full body visible from head to paws. The pet has a large expressive rounded head with a head-to-body ratio of about 1:2, a small compact rounded body, short stubby legs or wings, compact rounded paws and a short simplified tail. Facial features and markings are simplified into cute chibi proportions while keeping the pet's recognizable expression, ear shape, muzzle, fur colors and markings. Use the reference photo as the guide for posture and coat markings. The figurine stands directly on the pure white floor with its paws touching the floor — no display base, no stand, no pedestal.`;
  }

  const outfit = keychainOutfit(comp.key, theme);

  let pose: string;
  if (comp.key === "single") {
    pose = `Pose: single front view facing the camera, head upright and level with no tilt, full body visible, no side profile, no back view, no turned-away pose, no head turn, no head tilt, no occlusion of the face; normalize the pose to front view while keeping the original hairstyle and shoes.`;
  } else if (comp.key === "couple") {
    pose = `Pose: single front view facing the camera, both heads upright and level with no tilt, both figures fully visible and touching, no side profile, no back view, no turned-away pose, no head turn, no head tilt, no gap between the figures; normalize the pair to front view while keeping the original hairstyles and shoes.`;
  } else if (comp.key === "human_pet") {
    pose = `Pose: single front view facing the camera, head upright and level with no tilt, full body visible, no side profile, no back view, no turned-away pose, no head turn, no head tilt, no occlusion of the person's face or the pet; normalize the pose to front view while keeping the original hairstyle and shoes.`;
  } else {
    pose = `Pose: single front view facing the camera, head upright and level with no tilt, full body visible, no side profile, no back view, no turned-away pose, no head turn, no head tilt, no occlusion of the face or chest; normalize the pose to front view while keeping the original species, coat markings and tail.`;
  }

  let proportions: string;
  if (comp.key === "pet_only") {
    proportions = isReal
      ? `PET PROPORTIONS: Realistic collectible animal figurine with compact, sturdy four-legged proportions matching the reference pet's breed and anatomy; a slightly enlarged head is the dominant feature for keychain readability. The head, muzzle, ears, legs, paws and tail are solid and thick; no anthropomorphic human body, no human hands.`
      : `CHIBI PROPORTIONS: The pet has a large expressive rounded head with a head-to-body ratio of about 1:2, a small compact rounded body, short stubby legs or wings, compact rounded paws and a short simplified tail. Facial features are simplified into cute chibi proportions while keeping the pet's recognizable expression, ear shape, muzzle, fur colors and markings. All shapes are soft, rounded and simplified for mold making.`;
  } else if (comp.key === "single") {
    proportions = isReal
      ? `BIG-HEAD REALISTIC PROPORTIONS: Oversized head is the dominant design feature — about 1.3–1.5x normal head size, roughly 2.0–2.3 head heights tall, the head is about 44–50% of the total height; compact sturdy mini body with realistic adult human anatomy. The face retains hyper-realistic adult features, no chibi eyes or nose; thickened neck for structural support.`
      : `CHIBI PROPORTIONS: The figure has a large expressive head with a head-to-body ratio of about 1:2, a small rounded body, short simplified limbs, and compact hands and feet. Facial features are simplified into cute chibi proportions while keeping the person's recognizable expression, hairstyle, and key characteristics. All shapes are soft, rounded and simplified for mold making.`;
  } else if (comp.key === "couple") {
    proportions = isReal
      ? `BIG-HEAD REALISTIC PROPORTIONS: Each figure's head is enlarged beyond realistic adult proportions — about 1.3–1.5x normal head size, roughly 2.0–2.3 head heights tall, the head is about 44–50% of the total height; compact sturdy mini bodies with realistic adult human anatomy. The faces retain hyper-realistic adult features, no chibi eyes or nose; thickened necks for structural support.`
      : `CHIBI PROPORTIONS: Each figure has a large expressive head with a head-to-body ratio of about 1:2, a small rounded body, short simplified limbs, and compact hands and feet. Facial features are simplified into cute chibi proportions while keeping each person's recognizable expression, hairstyle, and key characteristics. All shapes are soft, rounded and simplified for mold making.`;
  } else {
    proportions = isReal
      ? `BIG-HEAD REALISTIC PROPORTIONS: The person's head is enlarged beyond realistic adult proportions — about 1.3–1.5x normal head size, roughly 2.0–2.3 head heights tall, the head is about 44–50% of the total height; compact sturdy mini body with realistic adult human anatomy. The face retains hyper-realistic adult features, no chibi eyes or nose; thickened neck for structural support. The pet is compact and sturdy with rounded simplified forms matching its species.`
      : `CHIBI PROPORTIONS: The person has a large expressive head with a head-to-body ratio of about 1:2, a small rounded body, short simplified limbs, and compact hands and feet. Facial features are simplified into cute chibi proportions while keeping the person's recognizable expression, hairstyle, and key characteristics. The pet is chibi-proportioned too — large rounded head, small rounded body, short legs or wings, compact paws and a short simplified tail. All shapes are soft, rounded and simplified for mold making.`;
  }

  let fused: string | null = null;
  if (comp.key === "couple") {
    fused = `PAIR FUSED COMPOSITION: The two mini figures form one continuous, merged keychain charm — shoulders, arms or torsos overlap and connect according to the reference pose, with no gap between them. Heads stay upright and level, both facing the camera, no head tilt. All costume trims, ribbons and hair ornaments are thick, attached and load-bearing, merging into the main body so nothing is thin, fragile or floating. The fused pair must read as one durable solid charm.`;
  } else if (comp.key === "human_pet") {
    fused = `FUSED COMPOSITION: The pet is held in the person's arms against the chest or perched on the shoulder, its body sculpted as one continuous solid mass merging into the person's arm and torso — no gap, no floating tail, no thin limbs. The pet's paws or wings and tail are thick and attached; the person's arm wraps around the pet as a thick sculpted band. All fur or feather masses are broad and rounded, no individual hair strands, no thin dangling parts, no added props, no metal hardware other than the single top keyring.`;
  }

  const hardware = `TOP METAL KEYRING: Add ONE small silver-tone metal split keyring loop attached through a thick molded loop at the top center ${ringPosition}, firmly embedded in the solid resin and load-bearing so the charm could hang securely. The keyring loop is the ONLY metal element in the piece; small, thick, rounded, closed, fully connected, no sharp points, no loose parts, no dangling chains, no charms. No eye pins or extra rings on the sides or base. All other ornaments, hairpins and trims remain matte painted vinyl or matte resin.`;

  let hairOrFur: string;
  if (comp.key === "pet_only") {
    hairOrFur = isReal
      ? `FUR SCULPTURE: The pet's fur or feathers are sculpted as broad rounded layered masses with carved directional grooves, clearly defined coat markings and feather layers for mold making. No individual hair strands, no wispy fibers, no thin dangling tufts, no floating pieces; all forms stay thick, connected and solid for resin 3D printing.`
      : `FUR AND FORMS: The pet's fur or feathers are simplified into broad rounded sculpted masses with distinct color blocks for coat markings, smooth rounded contours and shallow carved grooves, no individual hair strands, no wispy fibers, no thin dangling tufts, no floating pieces.`;
  } else {
    const personSubject =
      comp.key === "single"
        ? "The hair is"
        : comp.key === "couple"
          ? "Each person's hair is"
          : "The person's hair is";
    hairOrFur = `ART-TOY HAIRSTYLE: ${personSubject} sculpted as clearly separated, flowing hair groups — distinct locks and strands grouped into layered sections with visible parting lines and stepped overlaps, giving a natural sense of volume and direction. Each lock has a smooth rounded cross-section and tapers toward its tip, with soft grooves between locks to read as individual hair masses rather than one solid block. Strands are thick and stylized (no ultra-fine fibers), and all locks connect at the scalp and merge cleanly into the shoulders and back, with no floating pieces and no hollow gaps, so the sculpt stays solid and printable. No single wispy strands, no fiber texture, no clumped single mass.${
      comp.key === "human_pet"
        ? " The pet's fur or feathers are sculpted as broad rounded masses, no individual hair or feather strands, no thin dangling parts."
        : ""
    }`;
  }

  const subjectOnly =
    comp.key === "single"
      ? "Single mini keychain art toy only, no duplicate figures, no other characters, no companions."
      : comp.key === "couple"
        ? "One connected two-person keychain art toy only, no extra figures, no other characters, no companions."
        : comp.key === "human_pet"
          ? "One person and one pet keychain group only, no duplicate figures, no other characters, no companions."
          : "One pet keychain art toy only, no duplicate animals, no other characters, no companions.";

  const material = isReal
    ? `MATERIAL AND FINISH: Made of premium rotocast vinyl material. Smooth semi-matte vinyl toy finish, soft rubbery plastic texture, completely non-reflective, zero glare, no glossy highlights, no shiny mirror reflections. Naturally saturated and accurate colors, vivid but soft. Metal is limited strictly to the single top keyring; all other ornaments, hairpins and trims are matte painted vinyl or matte resin, no gold or silver foil, no chrome, no mirrored finish. Soft diffused studio lighting, even illumination, minimal harsh shadows. Production-ready for vinyl toy mold making and resin 3D printing, solid and simplified sculptural details, masterpiece. ${subjectOnly}`
    : `MATERIAL AND FINISH: Semi-matte painted resin or ceramic-like finish, smooth surface, subtle soft highlights, no grain, no gloss, no transparency, except the single top metal keyring. Soft studio lighting, minimal harsh shadows, clean product-shot lighting. Production-ready for resin 3D printing, solid simplified sculptural details, masterpiece. ${subjectOnly}`;

  const construction =
    comp.key === "pet_only"
      ? `MINI CHARM CONSTRUCTION: All forms are compact, thick and simplified for a durable 4–6 cm keychain charm — no thin legs, tail or ears; tail and paws stay thick and attached, and the piece must read as one solid durable resin charm.`
      : `MINI CHARM CONSTRUCTION: All forms are compact, thick and simplified for a durable 4–6 cm keychain charm — no thin necks, no fragile fingers or dangling costume pieces; hands, accessories and held items stay attached and load-bearing.`;

  const noList =
    comp.key === "single"
      ? `No：bust, chest-up crop, half-body, legs cut off, two people, two figures, two toys, duplicate, twins, extra person, multiple subjects, companion, crowd, background objects, multiple views, cutout, collage, thin floating elements, detached small parts, fragile dangling pieces, unsupported thin ribbons, floating accessories, extra keyrings, side rings, bottom rings, loose chains, dangling charms, sharp pin points, extra metal parts, metallic paint, gold foil, silver foil, chrome, mirror finish, side profile, back view, turned-away pose, head turn, head tilt, tilted head, added props, extra accessories.`
      : comp.key === "couple"
        ? `No：bust, chest-up crop, half-body, legs cut off, three people, three figures, single person, crowd, group, duplicate, twins, extra person, multiple subjects, companion, background objects, multiple views, cutout, collage, two separate figures, two independent figures, gap between figures, thin floating elements, detached small parts, thin ribbons, floating accessories, extra keyrings, side rings, bottom rings, loose chains, dangling charms, sharp pin points, extra metal parts, metallic paint, gold foil, silver foil, chrome, mirror finish, side profile, back view, turned-away pose, head turn, head tilt, added props, extra accessories.`
        : comp.key === "human_pet"
          ? `No：bust, chest-up crop, half-body, legs cut off, two people, two pets, extra animal, multiple pets, duplicate, twins, extra person, multiple subjects, companion, crowd, background objects, multiple views, cutout, collage, thin floating elements, detached small parts, fragile dangling pieces, thin limbs, floating tail, extra keyrings, side rings, bottom rings, loose chains, dangling charms, sharp pin points, extra metal parts, metallic paint, gold foil, silver foil, chrome, mirror finish, side profile, back view, turned-away pose, head turn, head tilt, added props, extra accessories.`
          : `No：person, human, people, hands, bust, chest-up crop, half-body, legs cut off, two pets, two animals, multiple pets, extra animal, duplicate, twins, crowd, background objects, multiple views, cutout, collage, thin floating elements, detached small parts, thin limbs, thin dangling fur, floating tail, extra keyrings, side rings, bottom rings, loose chains, dangling charms, sharp pin points, extra metal parts, metallic paint, gold foil, silver foil, chrome, mirror finish, side profile, back view, turned-away pose, head tilt, tilted head, added props, extra accessories.`;

  const sections = [
    `${title}\n${intro}`,
    outfit,
    pose,
    proportions,
    ...(fused ? [fused] : []),
    hardware,
    construction,
    hairOrFur,
    material,
    noList,
  ];
  const prompt = sections.join("\n\n");
  assertNoDynasty(prompt, label);
  if (theme.key !== "normal" && !prompt.includes(OUTFIT_PREFIX[theme.key])) {
    throw new Error(`${label}: 缺少主题装扮前缀 ${OUTFIT_PREFIX[theme.key]}`);
  }
  if (!prompt.includes("TOP METAL KEYRING")) {
    throw new Error(`${label}: 缺少钥匙扣挂环说明`);
  }
  return prompt;
}

// ---------------------------------------------------------------------------
// 计划组装
// ---------------------------------------------------------------------------

function isNewMatrixItem(kind: KindKey, comp: CompKey): boolean {
  if (kind === "keychain_figure") return true;
  return comp === "pet_only";
}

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
  kindKey: KindKey;
  artKey: ArtKey;
  themeKey: ThemeKey;
  compKey: CompKey;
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

interface StorefrontDesignPlan {
  handle: string;
  title: string;
  kindKey: KindKey;
  compKey: CompKey;
  mask_id: string;
  styles: Array<{
    id: string;
    name: string;
    nameEn: string;
    surchargeCents: number;
    maskId: string;
  }>;
}

export interface MatrixCode {
  kind: (typeof KIND_DEFS)[number];
  art: (typeof ART_DEFS)[number];
  theme: ThemeDef;
  comp: CompDef;
  code: string;
  effectId: string;
}

function matrixCode(
  kind: (typeof KIND_DEFS)[number],
  art: (typeof ART_DEFS)[number],
  theme: ThemeDef,
  comp: CompDef
): MatrixCode {
  const code = `${kind.code}${art.code}${theme.code}${comp.code}`;
  return { kind, art, theme, comp, code, effectId: `MASK_MX_${code}` };
}

function styleIdFor(maskId: string): string {
  return `sty_${createHash("sha1").update(maskId).digest("hex").slice(0, 10)}`;
}

/** 12 个商城手办商品 handle → 款式 × 类型 */
const STOREFRONT_HANDLES: Record<
  string,
  { kind: KindKey; comp: CompKey; title: string }
> = {
  "figure-full-single": {
    kind: "full_figure",
    comp: "single",
    title: "全身手办 · 单人",
  },
  "figure-full-couple": {
    kind: "full_figure",
    comp: "couple",
    title: "全身手办 · 双人",
  },
  "figure-full-human-pet": {
    kind: "full_figure",
    comp: "human_pet",
    title: "全身手办 · 人宠",
  },
  "figure-full-pet": {
    kind: "full_figure",
    comp: "pet_only",
    title: "全身手办 · 宠物",
  },
  "figure-bust-single": {
    kind: "half_bust",
    comp: "single",
    title: "半身胸像 · 单人",
  },
  "figure-bust-couple": {
    kind: "half_bust",
    comp: "couple",
    title: "半身胸像 · 双人",
  },
  "figure-bust-human-pet": {
    kind: "half_bust",
    comp: "human_pet",
    title: "半身胸像 · 人宠",
  },
  "figure-bust-pet": {
    kind: "half_bust",
    comp: "pet_only",
    title: "半身胸像 · 宠物",
  },
  "figure-keychain-single": {
    kind: "keychain_figure",
    comp: "single",
    title: "钥匙扣手办 · 单人",
  },
  "figure-keychain-couple": {
    kind: "keychain_figure",
    comp: "couple",
    title: "钥匙扣手办 · 双人",
  },
  "figure-keychain-human-pet": {
    kind: "keychain_figure",
    comp: "human_pet",
    title: "钥匙扣手办 · 人宠",
  },
  "figure-keychain-pet": {
    kind: "keychain_figure",
    comp: "pet_only",
    title: "钥匙扣手办 · 宠物",
  },
};

function buildPlans(templateRows: BaseTemplateRow[]) {
  const byId = new Map(templateRows.map((r) => [r.id, r]));
  const baseTemplate = byId.get(BASE_TEMPLATE_ID);
  if (!baseTemplate) throw new Error(`缺少基础提示词模板 ${BASE_TEMPLATE_ID}`);

  const newTemplates: NewTemplatePlan[] = [];
  const effects: EffectPlan[] = [];
  const products: ProductPlan[] = [];
  const allMatrixByKey = new Map<string, MatrixCode>();

  // 先登记全部 192 个矩阵码（含第一轮已写入的 96 个），供 storefront_design 引用
  for (const kind of KIND_DEFS) {
    for (const art of ART_DEFS) {
      for (const theme of THEME_DEFS) {
        for (const comp of COMP_DEFS) {
          const mc = matrixCode(kind, art, theme, comp);
          allMatrixByKey.set(
            `${kind.key}/${art.key}/${theme.key}/${comp.key}`,
            mc
          );
        }
      }
    }
  }

  let sortOrder = 196;
  for (const kind of KIND_DEFS) {
    for (const art of ART_DEFS) {
      for (const theme of THEME_DEFS) {
        for (const comp of COMP_DEFS) {
          if (!isNewMatrixItem(kind.key, comp.key)) continue;
          const mc = matrixCode(kind, art, theme, comp);
          const labelZh = `${kind.zh} · ${art.zh} · ${theme.zh} · ${comp.zh}`;
          const labelEn = `${kind.en} · ${art.en} · ${theme.en} · ${comp.en}`;
          const templateId = `tpl_mx_${mc.code.toLowerCase()}`;
          const prompt =
            kind.key === "keychain_figure"
              ? buildKeychainPrompt({ art, theme, comp })
              : buildPetOnlyPrompt({ kind, art, theme });

          const name =
            kind.key === "keychain_figure"
              ? `钥匙扣手办 · ${art.zh} · ${theme.zh} · ${comp.zh}`
              : `宠物手办 · ${kind.zh.replace("手办", "").replace("胸像", "胸像")}${art.zh} · ${theme.zh}款`;
          const description =
            kind.key === "keychain_figure"
              ? `钥匙扣手办 · ${art.zh} · ${theme.zh} · ${comp.zh}（${kind.zh} · ${art.zh} · ${theme.zh} · ${comp.zh}）`
              : `${kind.zh} · ${art.zh} · ${theme.zh} · 宠物（单面视图宠物手办）`;

          newTemplates.push({
            id: templateId,
            name,
            description,
            prompt,
            kindKey: kind.key,
            artKey: art.key,
            themeKey: theme.key,
            compKey: comp.key,
          });

          effects.push({
            id: mc.effectId,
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
            product_type_code: mc.code,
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
            code: mc.code,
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
            effect_template_id: mc.effectId,
          });
          sortOrder += 1;
        }
      }
    }
  }

  // ---- storefront_design 计划：每个商品 16 风格（主题优先，同主题写实→Q版）----
  const designPlans: StorefrontDesignPlan[] = [];
  for (const [handle, def] of Object.entries(STOREFRONT_HANDLES)) {
    const kind = KIND_DEFS.find((k) => k.key === def.kind);
    const comp = COMP_DEFS.find((c) => c.key === def.comp);
    if (!kind || !comp) throw new Error(`handle ${handle} 款式/类型找不到`);
    const styles: StorefrontDesignPlan["styles"] = [];
    for (const theme of THEME_DEFS) {
      for (const art of ART_DEFS) {
        const mc = allMatrixByKey.get(
          `${kind.key}/${art.key}/${theme.key}/${comp.key}`
        );
        if (!mc)
          throw new Error(
            `缺少矩阵码 ${kind.key}/${art.key}/${theme.key}/${comp.key}`
          );
        styles.push({
          id: styleIdFor(mc.effectId),
          name: `${art.zh} · ${theme.zh}`,
          nameEn: `${art.en} · ${theme.en}`,
          surchargeCents: 0,
          maskId: mc.effectId,
        });
      }
    }
    const normalReal = allMatrixByKey.get(
      `${kind.key}/realistic/normal/${comp.key}`
    );
    if (!normalReal) throw new Error(`缺少默认效果 ${handle}`);
    designPlans.push({
      handle,
      title: def.title,
      kindKey: def.kind,
      compKey: def.comp,
      mask_id: normalReal.effectId,
      styles,
    });
  }

  // ---- 自身一致性校验 ----
  if (newTemplates.length !== 96)
    throw new Error(`新提示词模板数应为 96，实际 ${newTemplates.length}`);
  if (effects.length !== 96)
    throw new Error(`新效果模板数应为 96，实际 ${effects.length}`);
  if (products.length !== 96)
    throw new Error(`新商品数应为 96，实际 ${products.length}`);
  if (designPlans.length !== 12)
    throw new Error(`商城设计行应为 12，实际 ${designPlans.length}`);
  if (new Set(products.map((p) => p.code)).size !== 96)
    throw new Error("商品码有重复");
  if (new Set(effects.map((e) => e.id)).size !== 96)
    throw new Error("效果 id 有重复");
  if (new Set(newTemplates.map((t) => t.id)).size !== 96)
    throw new Error("模板 id 有重复");
  if (
    new Set(products.map((p) => p.code)).size !==
    new Set(effects.map((e) => e.product_type_code)).size
  ) {
    throw new Error("商品码与效果 product_type_code 不一致");
  }
  for (const d of designPlans) {
    if (d.styles.length !== 16)
      throw new Error(`${d.handle}: 风格数应为 16，实际 ${d.styles.length}`);
    if (new Set(d.styles.map((s) => s.id)).size !== 16)
      throw new Error(`${d.handle}: 风格 id 重复`);
    if (new Set(d.styles.map((s) => s.maskId)).size !== 16)
      throw new Error(`${d.handle}: 风格 maskId 重复`);
  }
  const allDesignStyleIds = new Set(
    designPlans.flatMap((d) => d.styles.map((s) => s.id))
  );
  if (allDesignStyleIds.size !== 192)
    throw new Error(`风格 id 全局应有 192 个，实际 ${allDesignStyleIds.size}`);

  const existingIds = new Set(templateRows.map((r) => r.id));
  for (const t of newTemplates) {
    if (existingIds.has(t.id) && !t.id.startsWith("tpl_mx_")) {
      throw new Error(`新模板 id 与已有模板冲突: ${t.id}`);
    }
    const existing = byId.get(t.id);
    if (
      existing &&
      (existing.prompt !== t.prompt || existing.name !== t.name)
    ) {
      throw new Error(`已有模板 ${t.id} 内容与本次生成不一致，拒绝覆盖`);
    }
  }
  const promptById = new Map<string, string>();
  for (const r of templateRows) promptById.set(r.id, r.prompt);
  for (const t of newTemplates) promptById.set(t.id, t.prompt);
  for (const e of effects) {
    if (promptById.get(e.prompt_template_id) !== e.prompt) {
      throw new Error(
        `效果模板 ${e.id} 的 prompt 与模板 ${e.prompt_template_id} 不一致`
      );
    }
  }

  return { baseTemplate, newTemplates, effects, products, designPlans };
}

// ---------------------------------------------------------------------------
// 基础型号字典行 / SKU（H 半身胸像、K 钥匙扣手办）
// ---------------------------------------------------------------------------

const NEW_BASE_TYPE_CODES = ["H", "K"] as const;

function isNewBaseType(code: string): boolean {
  return (NEW_BASE_TYPE_CODES as readonly string[]).includes(code);
}

interface BaseCatalogPlans {
  productRows: Array<{
    code: string;
    name: string;
    nameEn: string;
    category: string;
    description: string;
    coverUrl: string;
    basePriceCents: number;
    leadTimeDays: number;
    accent: string;
    status: string;
    sortOrder: number;
  }>;
  sizeRows: Array<{
    id: string;
    productTypeCode: string;
    sizeCode: string;
    priceDeltaCents: number;
    sortOrder: number;
    isActive: boolean;
  }>;
  optionRows: Array<{
    id: string;
    productTypeCode: string;
    accessoryCode: string;
    sortOrder: number;
    isActive: boolean;
  }>;
  variantRows: Array<{
    id: string;
    productTypeCode: string;
    accessoryCode: string;
    variantCode: string;
    name: string;
    nameEn: string;
    swatch: string | null;
    priceDeltaCents: number;
    appliesToSizesCm: string;
    sortOrder: number;
    isActive: boolean;
  }>;
  skuRows: Array<{
    id: string;
    productCode: string;
    sku: string;
    sizeCode: string;
    accessoryCode: string;
    variantCode: string;
    priceCents: number;
    sortOrder: number;
  }>;
}

/**
 * H / K 的基础资料 / 尺寸 / 配件 / SKU —— 与代码常量（兜底字典）逐字段一致。
 * 只插 H/K，不碰其它型号的行。
 */
function buildBaseCatalogPlans(): BaseCatalogPlans {
  const types = PRODUCT_TYPES.filter((t) => isNewBaseType(t.code));
  if (types.length !== NEW_BASE_TYPE_CODES.length) {
    throw new Error("PRODUCT_TYPES 缺少 H/K 型号");
  }

  // 既有基础型号排序：A=20 / P=30 / RM=40 / LB=50 / M=60 ⇒ H=70 / K=80
  const START_SORT_ORDER = 60;
  const productRows = types.map((type, idx) => {
    const meta = PRODUCT_META[type.code];
    if (!meta) throw new Error(`PRODUCT_META 缺少 ${type.code}`);
    return {
      code: type.code,
      name: meta.displayName.zh,
      nameEn: meta.displayName.en,
      category: meta.category,
      description: meta.description.zh,
      coverUrl: "",
      basePriceCents: BASE_PRICE_CENTS[type.code] ?? 0,
      leadTimeDays: 7,
      accent: "",
      status: "active",
      sortOrder: START_SORT_ORDER + (idx + 1) * 10,
    };
  });

  // 尺寸加价 = idx * 500（与 catalog-dictionary 的兜底口径一致）
  const SIZE_STEP_CENTS = 500;
  const sizeRows = types.flatMap((type) =>
    type.sizes.map((sizeCode, idx) => ({
      id: `ps_${type.code}_${sizeCode}`,
      productTypeCode: type.code,
      sizeCode,
      priceDeltaCents: idx * SIZE_STEP_CENTS,
      sortOrder: (idx + 1) * 10,
      isActive: true,
    }))
  );

  const optionRows = types.flatMap((type) =>
    type.accessories.map((accessoryCode, idx) => ({
      id: `pao_${type.code}_${accessoryCode}`,
      productTypeCode: type.code,
      accessoryCode: String(accessoryCode),
      sortOrder: (idx + 1) * 10,
      isActive: true,
    }))
  );

  const baseVariants = PRODUCT_ACCESSORY_VARIANTS.filter((v) =>
    isNewBaseType(v.productTypeCode)
  );
  const variantRows = baseVariants.map((v) => ({
    id: `pav_${v.productTypeCode}_${v.accessoryCode}_${v.variantCode}`,
    productTypeCode: v.productTypeCode,
    accessoryCode: String(v.accessoryCode),
    variantCode: v.variantCode,
    name: v.name,
    nameEn: v.nameEn,
    swatch: v.swatch,
    priceDeltaCents: v.priceDeltaCents,
    appliesToSizesCm: JSON.stringify(v.appliesToSizesCm),
    sortOrder: v.sortOrder,
    isActive: true,
  }));

  const fallbackDictionary = buildCatalogDictionaryFromCodeConstants();
  const basePrices: Record<string, number> = {};
  for (const type of types) {
    basePrices[type.code] = BASE_PRICE_CENTS[type.code] ?? 0;
  }
  const skuSeeds = buildAllVariantSeeds({
    basePrices,
    accessoryVariants: baseVariants.map((v) => ({ ...v })),
    dictionary: fallbackDictionary,
    productCodes: NEW_BASE_TYPE_CODES,
  });
  const skuRows = skuSeeds.map((s) => ({
    id: s.id,
    productCode: s.productCode,
    sku: s.sku,
    sizeCode: s.sizeCode,
    accessoryCode: s.accessoryCode,
    variantCode: s.variantCode,
    priceCents: s.priceCents,
    sortOrder: s.sortOrder,
  }));

  // 自身校验：H = 5 尺寸 × 6 配件变体 = 30 SKU；K = 2 尺寸 × N-A = 2 SKU
  const expectedSkuCount = types.reduce((sum, type) => {
    const variantCount = baseVariants.filter(
      (v) => v.productTypeCode === type.code
    ).length;
    return sum + type.sizes.length * Math.max(variantCount, 1);
  }, 0);
  if (skuRows.length !== expectedSkuCount) {
    throw new Error(
      `H/K SKU 数应为 ${expectedSkuCount}，实际 ${skuRows.length}`
    );
  }
  if (new Set(skuRows.map((s) => s.id)).size !== skuRows.length) {
    throw new Error("H/K SKU id 有重复");
  }
  if (new Set(skuRows.map((s) => s.sku)).size !== skuRows.length) {
    throw new Error("H/K SKU 有重复");
  }

  return { productRows, sizeRows, optionRows, variantRows, skuRows };
}

// ---------------------------------------------------------------------------
// 写库
// ---------------------------------------------------------------------------

async function insertTemplate(
  c: Client,
  t: NewTemplatePlan,
  b: BaseTemplateRow
) {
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

async function upsertDesign(c: Client, d: StorefrontDesignPlan) {
  await c.query(
    `INSERT INTO storefront_design (handle, title, mask_id, styles)
     VALUES ($1,$2,$3,$4::json)
     ON CONFLICT (handle) DO UPDATE
        SET title = EXCLUDED.title,
            mask_id = EXCLUDED.mask_id,
            styles = EXCLUDED.styles,
            updated_at = now()`,
    [d.handle, d.title, d.mask_id, JSON.stringify(d.styles)]
  );
}

async function ensureBaseCatalog(c: Client, base: BaseCatalogPlans) {
  for (const p of base.productRows) {
    await c.query(
      `INSERT INTO product
         (code, name, name_en, category, description, cover_url, base_price_cents,
          lead_time_days, accent, status, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (code) DO NOTHING`,
      [
        p.code,
        p.name,
        p.nameEn,
        p.category,
        p.description,
        p.coverUrl,
        p.basePriceCents,
        p.leadTimeDays,
        p.accent,
        p.status,
        p.sortOrder,
      ]
    );
  }
  for (const s of base.sizeRows) {
    await c.query(
      `INSERT INTO product_size
         (id, product_type_code, size_code, price_delta_cents, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT DO NOTHING`,
      [
        s.id,
        s.productTypeCode,
        s.sizeCode,
        s.priceDeltaCents,
        s.sortOrder,
        s.isActive,
      ]
    );
  }
  for (const o of base.optionRows) {
    await c.query(
      `INSERT INTO product_accessory_option
         (id, product_type_code, accessory_code, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT DO NOTHING`,
      [o.id, o.productTypeCode, o.accessoryCode, o.sortOrder, o.isActive]
    );
  }
  for (const v of base.variantRows) {
    await c.query(
      `INSERT INTO product_accessory_variant
         (id, product_type_code, accessory_code, variant_code, name, name_en,
          swatch, price_delta_cents, applies_to_sizes_cm, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT DO NOTHING`,
      [
        v.id,
        v.productTypeCode,
        v.accessoryCode,
        v.variantCode,
        v.name,
        v.nameEn,
        v.swatch,
        v.priceDeltaCents,
        v.appliesToSizesCm,
        v.sortOrder,
        v.isActive,
      ]
    );
  }
  for (const s of base.skuRows) {
    await c.query(
      `INSERT INTO product_variant
         (id, product_code, sku, size_code, accessory_code, variant_code,
          price_cents, is_active, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8)
       ON CONFLICT DO NOTHING`,
      [
        s.id,
        s.productCode,
        s.sku,
        s.sizeCode,
        s.accessoryCode,
        s.variantCode,
        s.priceCents,
        s.sortOrder,
      ]
    );
  }
}

async function verifyBaseCatalog(c: Client, base: BaseCatalogPlans) {
  const errors: string[] = [];
  const codes = base.productRows.map((p) => p.code);

  const prodRes = await c.query(
    `SELECT code, name, name_en, category, description, cover_url, base_price_cents,
            lead_time_days, accent, status, sort_order
       FROM product WHERE code = ANY($1);`,
    [codes]
  );
  const prodByCode = new Map(prodRes.rows.map((r) => [r.code as string, r]));
  for (const p of base.productRows) {
    const row = prodByCode.get(p.code);
    if (!row) {
      errors.push(`基础商品缺失 ${p.code}`);
      continue;
    }
    const expectedByColumn: Record<string, unknown> = {
      name: p.name,
      name_en: p.nameEn,
      category: p.category,
      description: p.description,
      cover_url: p.coverUrl,
      base_price_cents: p.basePriceCents,
      lead_time_days: p.leadTimeDays,
      accent: p.accent,
      status: p.status,
      sort_order: p.sortOrder,
    };
    for (const [key, expected] of Object.entries(expectedByColumn)) {
      if (row[key] !== expected) {
        errors.push(`基础商品 ${p.code}.${key} 不一致`);
      }
    }
  }

  const sizeRes = await c.query(
    `SELECT id, product_type_code, size_code, price_delta_cents, sort_order, is_active
       FROM product_size WHERE product_type_code = ANY($1);`,
    [codes]
  );
  const sizeById = new Map(sizeRes.rows.map((r) => [r.id as string, r]));
  if (sizeRes.rows.length !== base.sizeRows.length) {
    errors.push(
      `H/K product_size 行数应为 ${base.sizeRows.length}，实际 ${sizeRes.rows.length}`
    );
  }
  for (const s of base.sizeRows) {
    const row = sizeById.get(s.id);
    if (!row) {
      errors.push(`product_size 缺失 ${s.id}`);
      continue;
    }
    if (
      row.product_type_code !== s.productTypeCode ||
      row.size_code !== s.sizeCode ||
      row.price_delta_cents !== s.priceDeltaCents ||
      row.sort_order !== s.sortOrder ||
      row.is_active !== s.isActive
    ) {
      errors.push(`product_size 不一致 ${s.id}`);
    }
  }

  const optionRes = await c.query(
    `SELECT id, product_type_code, accessory_code, sort_order, is_active
       FROM product_accessory_option WHERE product_type_code = ANY($1);`,
    [codes]
  );
  const optionById = new Map(optionRes.rows.map((r) => [r.id as string, r]));
  if (optionRes.rows.length !== base.optionRows.length) {
    errors.push(
      `H/K product_accessory_option 行数应为 ${base.optionRows.length}，实际 ${optionRes.rows.length}`
    );
  }
  for (const o of base.optionRows) {
    const row = optionById.get(o.id);
    if (!row) {
      errors.push(`product_accessory_option 缺失 ${o.id}`);
      continue;
    }
    if (
      row.product_type_code !== o.productTypeCode ||
      row.accessory_code !== o.accessoryCode ||
      row.sort_order !== o.sortOrder ||
      row.is_active !== o.isActive
    ) {
      errors.push(`product_accessory_option 不一致 ${o.id}`);
    }
  }

  const variantRes = await c.query(
    `SELECT id, product_type_code, accessory_code, variant_code, name, name_en,
            swatch, price_delta_cents, applies_to_sizes_cm, sort_order, is_active
       FROM product_accessory_variant WHERE product_type_code = ANY($1);`,
    [codes]
  );
  const variantById = new Map(variantRes.rows.map((r) => [r.id as string, r]));
  if (variantRes.rows.length !== base.variantRows.length) {
    errors.push(
      `H/K product_accessory_variant 行数应为 ${base.variantRows.length}，实际 ${variantRes.rows.length}`
    );
  }
  for (const v of base.variantRows) {
    const row = variantById.get(v.id);
    if (!row) {
      errors.push(`product_accessory_variant 缺失 ${v.id}`);
      continue;
    }
    if (
      row.product_type_code !== v.productTypeCode ||
      row.accessory_code !== v.accessoryCode ||
      row.variant_code !== v.variantCode ||
      row.name !== v.name ||
      row.name_en !== v.nameEn ||
      row.swatch !== v.swatch ||
      row.price_delta_cents !== v.priceDeltaCents ||
      row.applies_to_sizes_cm !== v.appliesToSizesCm ||
      row.sort_order !== v.sortOrder ||
      row.is_active !== v.isActive
    ) {
      errors.push(`product_accessory_variant 不一致 ${v.id}`);
    }
  }

  const skuRes = await c.query(
    `SELECT id, product_code, sku, size_code, accessory_code, variant_code,
            price_cents, sort_order, is_active
       FROM product_variant WHERE product_code = ANY($1);`,
    [codes]
  );
  const skuById = new Map(skuRes.rows.map((r) => [r.id as string, r]));
  if (skuRes.rows.length !== base.skuRows.length) {
    errors.push(
      `H/K product_variant 行数应为 ${base.skuRows.length}，实际 ${skuRes.rows.length}`
    );
  }
  for (const s of base.skuRows) {
    const row = skuById.get(s.id);
    if (!row) {
      errors.push(`product_variant 缺失 ${s.id}`);
      continue;
    }
    if (
      row.product_code !== s.productCode ||
      row.sku !== s.sku ||
      row.size_code !== s.sizeCode ||
      row.accessory_code !== s.accessoryCode ||
      row.variant_code !== s.variantCode ||
      row.price_cents !== s.priceCents ||
      row.sort_order !== s.sortOrder ||
      row.is_active !== true
    ) {
      errors.push(`product_variant 不一致 ${s.id}`);
    }
  }

  return errors;
}

async function verify(c: Client, plans: ReturnType<typeof buildPlans>) {
  const { newTemplates, effects, products, designPlans } = plans;
  const errors: string[] = [];

  const tplRes = await c.query(
    `SELECT id, name, description, prompt FROM prompt_template WHERE id = ANY($1);`,
    [newTemplates.map((t) => t.id)]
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

  const effRes = await c.query(
    `SELECT id, name, category, description, prompt, model, config, scene, status,
            price, product_type_code, prompt_template_id, preview_url,
            allowed_sizes, allowed_accessories, allowed_capabilities, allowed_colors,
            product_line_ids, variables, versions, style_kind, art_style, theme, composition
       FROM product_effect WHERE id = ANY($1);`,
    [effects.map((e) => e.id)]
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

  const prodRes = await c.query(
    `SELECT code, name, name_en, category, description, cover_url, base_price_cents,
            lead_time_days, accent, status, sort_order, style_kind, art_style, theme,
            composition, effect_template_id
       FROM product WHERE code = ANY($1);`,
    [products.map((p) => p.code)]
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

  const sizeRes = await c.query(
    `SELECT count(*)::int AS c FROM product_size WHERE product_type_code = ANY($1);`,
    [products.map((p) => p.code)]
  );
  const variantRes = await c.query(
    `SELECT count(*)::int AS c FROM product_variant WHERE product_code = ANY($1);`,
    [products.map((p) => p.code)]
  );
  if (sizeRes.rows[0].c !== 0)
    errors.push(`product_size 出现 ${sizeRes.rows[0].c} 行（应为 0）`);
  if (variantRes.rows[0].c !== 0)
    errors.push(`product_variant 出现 ${variantRes.rows[0].c} 行（应为 0）`);

  // storefront_design 校验
  const designRes = await c.query(
    `SELECT handle, title, mask_id, styles FROM storefront_design WHERE handle = ANY($1);`,
    [designPlans.map((d) => d.handle)]
  );
  const designByHandle = new Map(
    designRes.rows.map((r) => [r.handle as string, r])
  );
  for (const d of designPlans) {
    const row = designByHandle.get(d.handle);
    if (!row) {
      errors.push(`storefront_design 缺失 ${d.handle}`);
      continue;
    }
    if (row.title !== d.title)
      errors.push(`storefront_design ${d.handle} title 不一致`);
    if (row.mask_id !== d.mask_id)
      errors.push(`storefront_design ${d.handle} mask_id 不一致`);
    // styles 列是 jsonb：PG 会重排对象键顺序，不能直接字符串比
    const actualStyles = Array.isArray(row.styles)
      ? (row.styles as Array<Record<string, unknown>>)
      : [];
    let stylesOk = actualStyles.length === d.styles.length;
    if (stylesOk) {
      for (let i = 0; i < d.styles.length; i += 1) {
        const a = actualStyles[i];
        const e = d.styles[i];
        if (
          !a ||
          !e ||
          a.id !== e.id ||
          a.name !== e.name ||
          a.nameEn !== e.nameEn ||
          a.surchargeCents !== e.surchargeCents ||
          a.maskId !== e.maskId
        ) {
          stylesOk = false;
          break;
        }
      }
    }
    if (!stylesOk) {
      errors.push(`storefront_design ${d.handle} styles 不一致`);
    }
  }
  // 每个风格引用的效果模板都必须存在且 active
  const allMaskIds = [
    ...new Set(designPlans.flatMap((d) => d.styles.map((s) => s.maskId))),
  ];
  const maskRes = await c.query(
    `SELECT id FROM product_effect WHERE id = ANY($1) AND status = 'active';`,
    [allMaskIds]
  );
  const activeMask = new Set(maskRes.rows.map((r) => r.id as string));
  for (const id of allMaskIds) {
    if (!activeMask.has(id))
      errors.push(`storefront_design 引用的效果模板不存在或未上架: ${id}`);
  }
  if (allMaskIds.length !== 192)
    errors.push(
      `12 件设计引用的唯一效果模板应为 192 个，实际 ${allMaskIds.length}`
    );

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
    const { baseTemplate, newTemplates, effects, products, designPlans } =
      plans;
    const baseCatalog = buildBaseCatalogPlans();

    console.log(
      `${DRY_RUN ? "[干跑] " : ""}计划：新提示词模板 ${newTemplates.length}，效果模板 ${effects.length}，矩阵商品 ${products.length}，商城设计行 ${designPlans.length}，` +
        `基础型号行 H/K ${baseCatalog.productRows.length}（尺寸 ${baseCatalog.sizeRows.length} / 配件归属 ${baseCatalog.optionRows.length} / 配件变体 ${baseCatalog.variantRows.length} / SKU ${baseCatalog.skuRows.length}）`
    );

    if (process.argv.includes("--dump-prompts")) {
      const out: string[] = [];
      for (const t of newTemplates) {
        out.push(
          `\n\n================ ${t.id} | ${t.name} | len=${t.prompt.length} ================\n${t.prompt}`
        );
      }
      writeFileSync(
        "C:/Users/Admin1/AppData/Local/Temp/opencode/matrix-v2-prompts.txt",
        out.join(""),
        "utf8"
      );
      console.log(
        "已导出提示词到 C:/Users/Admin1/AppData/Local/Temp/opencode/matrix-v2-prompts.txt"
      );
    }

    // 预览若干条
    const sampleIds = [
      "tpl_mx_frnt", // 全身写实宠物普通
      "tpl_mx_hcbt", // 半身Q版宠物生日
      "tpl_mx_krns", // 钥匙扣写实单人普通
      "tpl_mx_kcbp", // 钥匙扣Q版双人生日
      "tpl_mx_krjp", // 钥匙扣写实人宠职业
      "tpl_mx_kcxt", // 钥匙扣Q版宠物圣诞
    ];
    for (const id of sampleIds) {
      const t = newTemplates.find((x) => x.id === id);
      if (!t) throw new Error(`预览模板缺失: ${id}`);
      console.log(`\n===== ${t.name} (${t.id}) len=${t.prompt.length} =====`);
      console.log(t.prompt);
    }

    if (DRY_RUN) {
      console.log("\n[干跑] 未写库。");
      return;
    }

    const runVerify = async () => [
      ...(await verify(c, plans)),
      ...(await verifyBaseCatalog(c, baseCatalog)),
    ];

    await c.query("BEGIN");
    try {
      for (const t of newTemplates) await insertTemplate(c, t, baseTemplate);
      for (const e of effects) await insertEffect(c, e);
      for (const p of products) await insertProduct(c, p);
      await ensureBaseCatalog(c, baseCatalog);
      for (const d of designPlans) await upsertDesign(c, d);
      // 旧的 4 张手办卡已由 12 件「款式 × 类型」商品替换：
      // 清掉 figure-portrait-statue 这条旧设计覆盖（其 97 个风格里混着旧钥匙扣模板）。
      // 仅动这一条已知旧 handle，keychain-pet-portrait 等其它设计不动。
      await c.query(
        `DELETE FROM storefront_design WHERE handle = 'figure-portrait-statue'`
      );
      const errors = await runVerify();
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

    const errors = await runVerify();
    if (errors.length > 0)
      throw new Error(`提交后校验失败: ${errors.slice(0, 5).join("; ")}`);
    const oldDesign = await c.query(
      `SELECT handle FROM storefront_design WHERE handle = 'figure-portrait-statue'`
    );
    if (oldDesign.rows.length > 0) {
      throw new Error("旧设计 figure-portrait-statue 仍存在");
    }
    const counts = await c.query(
      `SELECT
         (SELECT count(*)::int FROM product WHERE code = ANY($1)) AS products,
         (SELECT count(*)::int FROM product WHERE code = ANY($1) AND status = 'inactive') AS products_inactive,
         (SELECT count(*)::int FROM product_effect WHERE id = ANY($2)) AS effects,
         (SELECT count(*)::int FROM prompt_template WHERE id = ANY($3)) AS templates,
         (SELECT count(*)::int FROM storefront_design WHERE handle = ANY($4)) AS designs,
         (SELECT count(*)::int FROM product WHERE code = ANY($5)) AS base_products,
         (SELECT count(*)::int FROM product_variant WHERE product_code = ANY($5)) AS base_skus;`,
      [
        products.map((p) => p.code),
        effects.map((e) => e.id),
        newTemplates.map((t) => t.id),
        designPlans.map((d) => d.handle),
        baseCatalog.productRows.map((p) => p.code),
      ]
    );
    console.log("\n提交成功：", JSON.stringify(counts.rows[0]));
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
