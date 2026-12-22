#!/usr/bin/env -S npx tsx

/**
 * 预填商品的「款式 / 画风 / 关联效果模板」（2026-12-21）
 *
 * ## 为什么单独一个播种脚本
 *
 * `scripts/apply-product-style-schema.ts` **只加列、不写数据**（迁移的规矩）。
 * 这个脚本是**播种**：把现有商品的款式/画风填上，并关联对应品类的效果模板，
 * 让后台列表卡片立刻能显示风格摘要。
 *
 * ## 怎么决定款式
 *
 * 依据商品的 `category` 猜 —— 品类是「钥匙扣 / 手办 / 冰箱贴 / 相框」，
 * 而款式字典只有 4 项（全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣）：
 *
 * | 品类 | 款式 |
 * | --- | --- |
 * | 手办 (figure) | 全身手办 |
 * | 钥匙扣 (keychain / shape-keychain) | 全身钥匙扣 |
 * | 皮革钥匙扣 | 半身钥匙扣 |
 * | 冰箱贴 (magnet) / 相框 (frame) | **无对应款式** ⇒ 留空（未设置），只配画风 |
 *
 * ## 效果模板怎么选
 *
 * 按 `product_effect.product_type_code` 匹配商品的 `code` —— 效果模板自己
 * 就记着它是给哪个型号用的。**没有对应模板的商品不关联**（A / RM）。
 *
 * 关联前会校验模板存在且 `product_type_code` 对得上，**指错就抛错不写库**。
 *
 * ## 幂等
 *
 * 跑几遍结果一样（全是 UPDATE，值固定）。
 *
 * ## 用法
 *
 * ```bash
 * pnpm exec tsx scripts/seed-product-style.ts
 * ```
 */

import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { Client } from "pg";

dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env.local") }));
dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env") }));

const url = process.env.DATABASE_URL as string;

/**
 * 预填商品款式 / 画风（2026-12-21）
 *
 * 依据商品的 `category` 猜款式 —— 品类是「钥匙扣 / 手办 / 冰箱贴 / 相框」，
 * 款式字典只有 4 项（全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣），
 * 冰箱贴和相框**没有对应款式** ⇒ style_kind 留空（未设置），只配画风。
 */
const PLAN: Array<{
  code: string;
  styleKind: string;
  artStyle: string;
  effectTemplateId: string | null;
  why: string;
}> = [
  {
    code: "M",
    styleKind: "full_figure",
    artStyle: "realistic",
    effectTemplateId: "MASK_LB_RESIN_PENDANT",
    why: "3D 手办 → 全身手办 + 写实；效果模板取 type=M 的「人物手办-写实」",
  },
  {
    code: "R",
    styleKind: "full_keychain",
    artStyle: "realistic",
    effectTemplateId: "MASK_LB_KEYCHAIN_3D",
    why: "钥匙扣 → 全身钥匙扣 + 写实；效果模板取 type=R 的「3D 钥匙扣」",
  },
  {
    code: "A",
    styleKind: "full_keychain",
    artStyle: "realistic",
    effectTemplateId: null,
    why: "异形钥匙扣 → 全身钥匙扣 + 写实；没有 type=A 的效果模板 ⇒ 不关联",
  },
  {
    code: "LB",
    styleKind: "half_keychain",
    artStyle: "realistic",
    effectTemplateId: "MASK_LB_LEATHER_BADGE",
    why: "皮革钥匙扣 → 半身钥匙扣 + 写实；效果模板取 type=LB 的「皮革钥匙扣」",
  },
  {
    code: "P",
    styleKind: "",
    artStyle: "realistic",
    effectTemplateId: "MASK_LB_FRIDGE_MAGNET",
    why: "冰箱贴 → 款式字典里没有冰箱贴 ⇒ 只配画风；效果模板取 type=P 的「浮雕冰箱贴」",
  },
  {
    code: "RM",
    styleKind: "",
    artStyle: "realistic",
    effectTemplateId: null,
    why: "相框 → 款式字典里没有相框 ⇒ 只配画风；没有 type=RM 的效果模板 ⇒ 不关联",
  },
];

async function main() {
  const c = new Client({
    connectionString: url,
    ssl: url.includes("sslmode") ? undefined : { rejectUnauthorized: false },
  });
  await c.connect();

  // 先备份原值（回滚用）
  const before = await c.query(
    `SELECT code, style_kind, art_style, theme, composition, effect_template_id
       FROM product WHERE code = ANY($1) ORDER BY code;`,
    [PLAN.map((p) => p.code)]
  );
  console.log("=== 改前 ===");
  for (const r of before.rows) {
    console.log(
      `  ${r.code} kind=${JSON.stringify(r.style_kind)} art=${JSON.stringify(r.art_style)} theme=${r.theme} comp=${r.composition} eff=${r.effect_template_id}`
    );
  }

  for (const p of PLAN) {
    // 效果模板必须存在（不能指向不存在的 maskId）
    if (p.effectTemplateId) {
      const eff = await c.query(
        `SELECT id, product_type_code FROM product_effect WHERE id = $1;`,
        [p.effectTemplateId]
      );
      if (eff.rowCount === 0)
        throw new Error(`效果模板 ${p.effectTemplateId} 不存在`);
      const type = eff.rows[0].product_type_code;
      if (type !== p.code) {
        throw new Error(
          `效果模板 ${p.effectTemplateId} 的 product_type_code=${type}，与商品 ${p.code} 不符`
        );
      }
    }

    await c.query(
      `UPDATE "product"
          SET "style_kind" = $2,
              "art_style" = $3,
              "effect_template_id" = $4,
              "updated_at" = now()
        WHERE "code" = $1;`,
      [p.code, p.styleKind, p.artStyle, p.effectTemplateId]
    );
    console.log(`✓ ${p.code} — ${p.why}`);
  }

  const after = await c.query(
    `SELECT code, name, style_kind, art_style, theme, composition, effect_template_id
       FROM product ORDER BY code;`
  );
  console.log("\n=== 改后 ===");
  for (const r of after.rows) {
    console.log(
      `  ${r.code} | ${r.name} | kind=${JSON.stringify(r.style_kind)} art=${JSON.stringify(r.art_style)} theme=${r.theme} comp=${r.composition} eff=${r.effect_template_id}`
    );
  }

  await c.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
