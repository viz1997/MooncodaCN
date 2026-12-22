#!/usr/bin/env -S npx tsx

/**
 * 手办矩阵主题补充播种（2026-12-22）—— 新增「中国古装」款式（主题）
 *
 * 在已有 192 个矩阵效果（3 款式 × 2 画风 × 8 主题 × 4 类型）之上新增 1 个主题：
 *
 *   - 4 位码：款式(F|H|K) + 画风(R|C) + 主题 **A** + 类型(S|D|P|T)
 *   - 新增 24 个提示词模板 `tpl_mx_<4位码小写>`
 *   - 新增 24 个效果模板 `MASK_MX_<4位码>`（active）
 *   - 3 个商城手办设计（figure-full / figure-bust / figure-keychain）的
 *     `styles` 各追加 8 个风格（2 画风 × 4 类型）
 *
 * 提示词来源：
 *   - 全身 / 半身 × 单人：直接复用库里已有的「中国朝代服饰」提示词模板
 *     （把标题措辞改成「中国古装」）
 *   - 其余 20 组：从同组合的「生日」提示词里替换掉生日装扮段落，
 *     换成中国古装段落（保留各自款式 / 画风 / 类型的结构、硬件与否定清单）
 *
 * 幂等：模板 / 效果 ON CONFLICT DO UPDATE（只管本脚本产生的那 24 个 id）；
 *       storefront_design.styles 按 id 去重追加。
 *
 * 用法：
 *   pnpm exec tsx scripts/seed-chinese-ancient-theme.ts --dry-run
 *   pnpm exec tsx scripts/seed-chinese-ancient-theme.ts
 */

import "./lib/load-env";

import { Client } from "pg";

import { printDatabaseTarget } from "./lib/print-db-target";

const DRY_RUN = process.argv.includes("--dry-run");
const url = process.env.DATABASE_URL as string | undefined;

// ---------------------------------------------------------------------------
// 字典（与 src/features/storefront/lib/figure-matrix.ts 同源）
// ---------------------------------------------------------------------------

const KIND_DEFS = [
  {
    key: "full_figure",
    zh: "全身手办",
    en: "Full Figure",
    code: "F",
    handle: "figure-full",
  },
  {
    key: "half_bust",
    zh: "半身胸像",
    en: "Half Bust",
    code: "H",
    handle: "figure-bust",
  },
  {
    key: "keychain_figure",
    zh: "钥匙扣手办",
    en: "Keychain Figure",
    code: "K",
    handle: "figure-keychain",
  },
] as const;
type KindDef = (typeof KIND_DEFS)[number];

const ART_DEFS = [
  { key: "realistic", zh: "写实", en: "Realistic", code: "R" },
  { key: "chibi", zh: "Q版", en: "Chibi", code: "C" },
] as const;
type ArtDef = (typeof ART_DEFS)[number];

const COMP_DEFS = [
  { key: "single", zh: "单人", en: "Single", code: "S" },
  { key: "couple", zh: "双人", en: "Couple", code: "D" },
  { key: "human_pet", zh: "一人一宠", en: "Person & Pet", code: "P" },
  { key: "pet_only", zh: "宠物", en: "Pet Only", code: "T" },
] as const;
type CompDef = (typeof COMP_DEFS)[number];

const THEME = {
  key: "chinese_ancient",
  code: "A",
  zh: "中国古装",
  en: "Ancient Chinese",
} as const;

/** 全身 / 半身 × 单人 —— 库里已有「中国朝代服饰」模板可直接复用 */
const CHINESE_SOURCE_TEMPLATE: Record<string, string> = {
  "full_figure/realistic/single": "6b2265493053ab4876ab9ff6",
  "half_bust/realistic/single": "6b2265623053ab4876ab9ff8",
  "full_figure/chibi/single": "6b2265203053ab4876ab9ff2",
  "half_bust/chibi/single": "6b2265363053ab4876ab9ff4",
};

/** 中国古装装扮段落（按类型区分） */
const CHINESE_OUTFIT: Record<CompDef["key"], string> = {
  single: `CHINESE ANCIENT COSTUME OUTFIT: Dress the figure in traditional Chinese ancient costume appropriate to the subject's gender — for women a flowing hanfu with crossed collar, wide sleeves, high-waisted skirt or ruqun, a sculpted waist sash and rounded hair ornaments; for men a crossed-collar robe or round-collar robe with a sculpted belt, wide sleeves and traditional hair crown. Keep every robe layer, collar, sash, sleeve and hair ornament thick, attached and load-bearing, merged into the body; simplified clean color blocks and matte relief, no thin ribbons, no floating pieces, no added props, no metal hardware.`,
  couple: `CHINESE ANCIENT COSTUME OUTFIT: Dress both figures in traditional Chinese ancient costume appropriate to each person's gender — for women a flowing hanfu with crossed collar, wide sleeves, high-waisted skirt or ruqun, a sculpted waist sash and rounded hair ornaments; for men a crossed-collar robe or round-collar robe with a sculpted belt, wide sleeves and traditional hair crown. Keep every robe layer, collar, sash, sleeve and hair ornament thick, attached and load-bearing, merged into the body; simplified clean color blocks and matte relief, no thin ribbons, no floating pieces, no added props, no metal hardware.`,
  human_pet: `CHINESE ANCIENT COSTUME OUTFIT: Dress the person in traditional Chinese ancient costume appropriate to the person's gender — for women a flowing hanfu with crossed collar, wide sleeves, high-waisted skirt or ruqun, a sculpted waist sash and rounded hair ornaments; for men a crossed-collar robe or round-collar robe with a sculpted belt, wide sleeves and traditional hair crown. Keep every robe layer, collar, sash, sleeve and hair ornament thick, attached and load-bearing, merged into the body; simplified clean color blocks and matte relief, no thin ribbons, no floating pieces, no added props, no metal hardware. The pet keeps its natural fur or feathers and wears no clothing or accessories.`,
  pet_only: `CHINESE ANCIENT COSTUME ACCESSORY: Fit the pet with a thick sculpted traditional Chinese-style collar or capelet around the neck featuring a rounded frog-button knot at the chest, a simplified cloud-pattern relief band and a small thick rounded traditional cap between the ears; keep the collar, knot, pattern and cap thick, attached and load-bearing, merged into the body, no thin ribbons, no dangling tassels, no floating pieces, no added props, no metal hardware. Keep the pet's natural coat, markings and face unchanged.`,
};

interface TemplateRow {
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

interface TemplatePlan {
  id: string;
  name: string;
  description: string;
  prompt: string;
  base: TemplateRow;
  kind: KindDef;
  art: ArtDef;
  comp: CompDef;
  code: string;
}

interface EffectPlan {
  id: string;
  name: string;
  description: string;
  prompt: string;
  productTypeCode: string;
  promptTemplateId: string;
  kind: KindDef;
  art: ArtDef;
  comp: CompDef;
}

interface DesignStyle {
  id: string;
  name: string;
  nameEn: string;
  surchargeCents: number;
  maskId: string;
  figureType: string;
}

function matrixCode(kind: KindDef, art: ArtDef, comp: CompDef): string {
  return `${kind.code}${art.code}${THEME.code}${comp.code}`;
}

function transformBirthdayPrompt(basePrompt: string, comp: CompDef): string {
  let prompt = basePrompt
    .replaceAll("Birthday Edition", "Chinese Ancient Costume Edition")
    .replaceAll("生日款", "中国古装款");

  const outfitAt = prompt.indexOf("BIRTHDAY OUTFIT:");
  if (outfitAt === -1) {
    throw new Error(`生日提示词里找不到 BIRTHDAY OUTFIT 段落（${comp.key}）`);
  }

  let endAt = -1;
  if (comp.key === "human_pet") {
    const marker =
      "The pet keeps its natural fur or feathers and wears no clothing or accessories.";
    const at = prompt.indexOf(marker, outfitAt);
    if (at === -1) throw new Error("人宠生日提示词缺少宠物不穿衣的句子");
    endAt = at + marker.length;
  } else if (comp.key === "pet_only") {
    const marker = "Keep the pet's natural coat, markings and face unchanged.";
    const at = prompt.indexOf(marker, outfitAt);
    if (at === -1) throw new Error("宠物生日提示词缺少保留自然毛发的句子");
    endAt = at + marker.length;
  } else {
    const longMarker =
      "no balloons, no floating ribbons, no added props, no metal hardware.";
    const shortMarker = "no balloons, no floating ribbons.";
    let at = prompt.indexOf(longMarker, outfitAt);
    if (at !== -1) {
      endAt = at + longMarker.length;
    } else {
      at = prompt.indexOf(shortMarker, outfitAt);
      if (at === -1) {
        throw new Error(`单人生日提示词缺少装扮段落结尾（${comp.key}）`);
      }
      endAt = at + shortMarker.length;
    }
  }

  prompt =
    prompt.slice(0, outfitAt) + CHINESE_OUTFIT[comp.key] + prompt.slice(endAt);

  if (/\bBirthday\b|生日|BIRTHDAY/.test(prompt)) {
    throw new Error(`替换后仍残留生日字样（${comp.key}）`);
  }
  if (!prompt.includes("CHINESE ANCIENT COSTUME")) {
    throw new Error(`替换后缺少中国古装段落（${comp.key}）`);
  }
  return prompt;
}

function transformChineseSourcePrompt(basePrompt: string): string {
  const prompt = basePrompt
    .replaceAll("Chinese Dynasty", "Chinese Ancient Costume")
    .replaceAll("Chinese dynasty", "Chinese ancient")
    .replaceAll("中国朝代服饰", "中国古装");
  if (!/Chinese ancient|中国古装/.test(prompt)) {
    throw new Error("复用中国朝代服饰模板后没看到中文/古装字样");
  }
  return prompt;
}

function buildPlans(
  templatesById: Map<string, TemplateRow>,
  birthdayTemplateIdByCode: Map<string, string>
) {
  const templates: TemplatePlan[] = [];
  const effects: EffectPlan[] = [];
  const stylesByHandle = new Map<string, DesignStyle[]>();

  for (const kind of KIND_DEFS) {
    const designStyles: DesignStyle[] = [];
    for (const art of ART_DEFS) {
      for (const comp of COMP_DEFS) {
        const code = matrixCode(kind, art, comp);
        const templateId = `tpl_mx_${code.toLowerCase()}`;
        const effectId = `MASK_MX_${code}`;
        const sourceKey = `${kind.key}/${art.key}/${comp.key}`;
        const chineseSourceId = CHINESE_SOURCE_TEMPLATE[sourceKey];

        let base: TemplateRow;
        let prompt: string;
        if (chineseSourceId) {
          const source = templatesById.get(chineseSourceId);
          if (!source) {
            throw new Error(`缺少中国朝代服饰模板 ${chineseSourceId}`);
          }
          base = source;
          prompt = transformChineseSourcePrompt(source.prompt);
        } else {
          const birthdayTemplateId = birthdayTemplateIdByCode.get(
            `${kind.code}${art.code}B${comp.code}`
          );
          if (!birthdayTemplateId) {
            throw new Error(`缺少生日效果模板映射 ${code}`);
          }
          const source = templatesById.get(birthdayTemplateId);
          if (!source) {
            throw new Error(`缺少生日提示词模板 ${birthdayTemplateId}`);
          }
          base = source;
          prompt = transformBirthdayPrompt(source.prompt, comp);
        }

        const label = `${kind.zh} · ${art.zh} · ${THEME.zh} · ${comp.zh}`;
        templates.push({
          id: templateId,
          name: label,
          description: `款式：${kind.zh} · 画风：${art.zh} · 主题：${THEME.zh} · 类型：${comp.zh}（关联提示词模板 ${templateId}）`,
          prompt,
          base,
          kind,
          art,
          comp,
          code,
        });

        effects.push({
          id: effectId,
          name: label,
          description: `款式：${kind.zh} · 画风：${art.zh} · 主题：${THEME.zh} · 类型：${comp.zh}（关联提示词模板 ${templateId}）`,
          prompt,
          productTypeCode: code,
          promptTemplateId: templateId,
          kind,
          art,
          comp,
        });

        designStyles.push({
          id: `sty_mx_${code}`,
          name: `${comp.zh} · ${art.zh} · ${THEME.zh}`,
          nameEn: `${comp.en} · ${art.en} · ${THEME.en}`,
          surchargeCents: 0,
          maskId: effectId,
          figureType: comp.key,
        });
      }
    }
    stylesByHandle.set(kind.handle, designStyles);
  }

  return { templates, effects, stylesByHandle };
}

async function insertTemplate(c: Client, t: TemplatePlan) {
  await c.query(
    `INSERT INTO prompt_template
       (id, name, description, prompt, size, candidate_count, cover_url, is_active,
        variables, model, price, output_mode, product_type_code, allowed_sizes,
        allowed_accessories, styles, reference_image_url, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::json,$10,$11,$12,$13,$14,$15,$16::json,$17, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       prompt = EXCLUDED.prompt,
       updated_at = now()`,
    [
      t.id,
      t.name,
      t.description,
      t.prompt,
      t.base.size,
      t.base.candidate_count,
      t.base.cover_url,
      t.base.is_active,
      JSON.stringify(t.base.variables ?? []),
      t.base.model,
      t.base.price,
      t.base.output_mode,
      null,
      null,
      null,
      JSON.stringify(t.base.styles ?? []),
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
        allowed_capabilities, allowed_colors, style_kind, art_style, theme, composition, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::json,$8,$9::json,$10::prompt_scene,$11::json,$12,$13::product_effect_status,
             $14,$15,$16,$17,$18::json,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       prompt = EXCLUDED.prompt,
       prompt_template_id = EXCLUDED.prompt_template_id,
       status = EXCLUDED.status,
       style_kind = EXCLUDED.style_kind,
       art_style = EXCLUDED.art_style,
       theme = EXCLUDED.theme,
       composition = EXCLUDED.composition,
       updated_at = now()`,
    [
      e.id,
      e.name,
      "figure",
      e.description,
      "",
      e.prompt,
      JSON.stringify([]),
      "apimart_gpt_image_sunburst",
      JSON.stringify({ style: "custom" }),
      "generate_2d",
      JSON.stringify([]),
      0,
      "active",
      0,
      0,
      0,
      "admin",
      JSON.stringify([]),
      e.productTypeCode,
      e.promptTemplateId,
      null,
      null,
      null,
      null,
      e.kind.key,
      e.art.key,
      THEME.key,
      e.comp.key,
    ]
  );
}

async function main() {
  if (!url) {
    console.error("❌ 没有 DATABASE_URL —— 先配好再跑");
    process.exit(1);
  }
  printDatabaseTarget("seed-chinese-ancient-theme");

  const c = new Client({
    connectionString: url,
    ssl: url.includes("sslmode") ? undefined : { rejectUnauthorized: false },
  });
  await c.connect();

  try {
    const tplRes = await c.query<Record<string, unknown>>(
      "SELECT * FROM prompt_template;"
    );
    const templatesById = new Map<string, TemplateRow>();
    for (const row of tplRes.rows) {
      templatesById.set(String(row.id), row as unknown as TemplateRow);
    }

    const birthdayRes = await c.query<{
      code: string;
      prompt_template_id: string;
    }>(
      `SELECT substring(id from 9) AS code, prompt_template_id
         FROM product_effect
        WHERE id LIKE 'MASK_MX_%'
          AND substring(id from 9) LIKE '__B_'
          AND theme = 'birthday'`
    );
    const birthdayTemplateIdByCode = new Map<string, string>();
    for (const row of birthdayRes.rows) {
      birthdayTemplateIdByCode.set(row.code, row.prompt_template_id);
    }

    const plans = buildPlans(templatesById, birthdayTemplateIdByCode);

    if (plans.templates.length !== 24 || plans.effects.length !== 24) {
      throw new Error(
        `计划数量不对：模板 ${plans.templates.length} / 效果 ${plans.effects.length}`
      );
    }

    console.log(
      `${DRY_RUN ? "[干跑] " : ""}计划：提示词模板 ${plans.templates.length}，效果模板 ${plans.effects.length}，` +
        `商城设计 ${plans.stylesByHandle.size}（每件追加 8 个风格）`
    );
    for (const t of plans.templates) {
      console.log(`  ${t.id}  ${t.name}  prompt=${t.prompt.length}字`);
    }
    if (DRY_RUN) {
      console.log("\n[干跑] 未写库。");
      return;
    }

    await c.query("BEGIN");
    try {
      for (const t of plans.templates) await insertTemplate(c, t);
      for (const e of plans.effects) await insertEffect(c, e);

      for (const [handle, newStyles] of plans.stylesByHandle) {
        const res = await c.query<{ styles: unknown }>(
          "SELECT styles FROM storefront_design WHERE handle = $1 FOR UPDATE",
          [handle]
        );
        if (res.rows.length === 0) {
          throw new Error(`storefront_design 缺少 ${handle}`);
        }
        const current = Array.isArray(res.rows[0].styles)
          ? (res.rows[0].styles as Array<{ id?: string }>)
          : [];
        const existingIds = new Set(current.map((s) => s.id));
        const merged = [
          ...current,
          ...newStyles.filter((s) => !existingIds.has(s.id)),
        ];
        await c.query(
          `UPDATE storefront_design SET styles = $1::jsonb, updated_at = now() WHERE handle = $2`,
          [JSON.stringify(merged), handle]
        );
        console.log(`  ${handle}: ${current.length} → ${merged.length} 个风格`);
      }

      const verify = await c.query<{ templates: string; effects: string }>(
        `SELECT
           (SELECT count(*)::int FROM prompt_template WHERE id = ANY($1)) AS templates,
           (SELECT count(*)::int FROM product_effect WHERE id = ANY($2) AND status = 'active') AS effects`,
        [plans.templates.map((t) => t.id), plans.effects.map((e) => e.id)]
      );
      const tplCount = Number(verify.rows[0]?.templates ?? 0);
      const effCount = Number(verify.rows[0]?.effects ?? 0);
      if (tplCount !== 24 || effCount !== 24) {
        throw new Error(
          `校验失败：模板 ${tplCount}/24，active 效果 ${effCount}/24`
        );
      }
      await c.query("COMMIT");
      console.log(
        "\n提交成功：24 个提示词模板 + 24 个效果模板 + 3 件设计各 8 个风格。"
      );
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    }
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
