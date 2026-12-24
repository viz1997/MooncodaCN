#!/usr/bin/env -S npx tsx
/**
 * 去掉全身手办 / 半身胸像提示词里的「羊眼钉」(2026-12-24)
 *
 * 全身手办 / 半身胸像配底座与玻璃罩,不带金属挂件;只有「钥匙扣手办」
 * 才带顶部钥匙环。早期一批非钥匙扣提示词仍写着 TOP METAL EYE PIN,
 * 导致效果图头顶生成羊眼钉。
 *
 * 本脚本只清理 `MASK_MX_*` 里 `style_kind in (full_figure, half_bust)` 的
 * 效果模板与其关联提示词模板;`keychain_figure` 一个字不动。
 * 幂等:已清理的行不会再次匹配;重复跑不会改变结果。
 *
 * 用法:
 *   pnpm exec tsx scripts/fix-figure-eye-pin-prompts.ts --dry-run
 *   pnpm exec tsx scripts/fix-figure-eye-pin-prompts.ts
 */

import "./lib/load-env";

import { Client } from "pg";

import {
  stripEyePinFromFigureName,
  stripEyePinFromFigurePrompt,
} from "@/features/image-gen/lib/figure-prompt-cleanup";

import { printDatabaseTarget } from "./lib/print-db-target";

type Row = {
  effect_id: string;
  effect_name: string;
  effect_prompt: string;
  style_kind: string;
  template_id: string;
  template_name: string;
  template_prompt: string;
};

const EFFECT_QUERY = `
  SELECT
    e.id AS effect_id,
    e.name AS effect_name,
    e.prompt AS effect_prompt,
    e.style_kind,
    t.id AS template_id,
    t.name AS template_name,
    t.prompt AS template_prompt
  FROM product_effect e
  JOIN prompt_template t ON t.id = e.prompt_template_id
  WHERE e.id LIKE 'MASK_MX_%'
    AND e.style_kind IN ('full_figure', 'half_bust')
    AND (
      t.prompt LIKE '%EYE PIN%'
      OR t.name LIKE '%羊眼%'
      OR e.prompt LIKE '%EYE PIN%'
      OR e.name LIKE '%羊眼%'
    )
  ORDER BY e.id
`;

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  if (!process.env.DATABASE_URL) {
    console.error("❌ 没有 DATABASE_URL —— 先配好再跑");
    process.exit(1);
  }
  printDatabaseTarget("fix-figure-eye-pin-prompts");

  const url = process.env.DATABASE_URL;
  const isLocal = /@(?:localhost|127\.0\.0\.1)(?::|\/)/.test(url);
  const client = new Client({
    connectionString: url,
    ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
  });
  await client.connect();

  try {
    const { rows } = await client.query<Row>(EFFECT_QUERY);
    const templatePlans = new Map<
      string,
      { name: string; prompt: string; beforeName: string }
    >();
    const effectPlans: Array<{
      id: string;
      name: string;
      prompt: string;
      beforeName: string;
    }> = [];

    for (const row of rows) {
      if (!templatePlans.has(row.template_id)) {
        const templatePrompt = stripEyePinFromFigurePrompt(row.template_prompt);
        const templateName = stripEyePinFromFigureName(row.template_name);
        if (templatePrompt.includes("TOP METAL EYE PIN")) {
          throw new Error(
            `清理失败:模板 ${row.template_id} 仍包含 TOP METAL EYE PIN`
          );
        }
        templatePlans.set(row.template_id, {
          name: templateName,
          prompt: templatePrompt,
          beforeName: row.template_name,
        });
      }
      const effectPrompt = stripEyePinFromFigurePrompt(row.effect_prompt);
      const effectName = stripEyePinFromFigureName(row.effect_name);
      if (effectPrompt.includes("TOP METAL EYE PIN")) {
        throw new Error(
          `清理失败:效果 ${row.effect_id} 仍包含 TOP METAL EYE PIN`
        );
      }
      effectPlans.push({
        id: row.effect_id,
        name: effectName,
        prompt: effectPrompt,
        beforeName: row.effect_name,
      });
    }

    console.log(
      `匹配到 ${rows.length} 个非钥匙扣矩阵效果模板,涉及 ${templatePlans.size} 个提示词模板。`
    );
    for (const [id, plan] of templatePlans) {
      console.log(
        `  ${id}  ${plan.beforeName}${plan.beforeName !== plan.name ? ` -> ${plan.name}` : ""}`
      );
    }

    if (dryRun) {
      console.log("\n--dry-run —— 只打印,没写库。");
      return;
    }

    await client.query("BEGIN");
    try {
      for (const [id, plan] of templatePlans) {
        await client.query(
          `UPDATE prompt_template
              SET name = $1, prompt = $2, updated_at = now()
            WHERE id = $3`,
          [plan.name, plan.prompt, id]
        );
      }
      for (const plan of effectPlans) {
        await client.query(
          `UPDATE product_effect
              SET name = $1, prompt = $2, updated_at = now()
            WHERE id = $3`,
          [plan.name, plan.prompt, plan.id]
        );
      }
      await client.query("COMMIT");
      console.log(
        `\n完成:更新 ${templatePlans.size} 个提示词模板、${effectPlans.length} 个效果模板。`
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("清理失败:", error);
  process.exit(1);
});
