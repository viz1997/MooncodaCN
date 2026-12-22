#!/usr/bin/env -S npx tsx

/**
 * 应用「商品款式 / 效果模板」schema（2026-12-21）
 *
 * 给 `product` 表加 5 列：
 *
 * | 列 | 取值 | 默认 |
 * | --- | --- | --- |
 * | `style_kind` | 全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣 | `''`（未设置） |
 * | `art_style` | 写实 / Q版 | `''`（未设置） |
 * | `theme` | 普通 / 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪 | `'normal'` |
 * | `composition` | 单人 / 双人 / 人宠 | `'single'` |
 * | `effect_template_id` | `product_effect.id`（maskId） | `NULL` |
 *
 * ## 为什么加列而不是加表
 *
 * 这四个维度是**商品自己的属性**（这一款是全身还是半身、写实还是 Q版），
 * 不是「一对多」的附属数据 ⇒ 挂 `product` 表最自然，跟 `accent`（主题色）
 * 是同一类东西。
 *
 * ## 为什么 `effect_template_id` 不建外键
 *
 * 与 `product_effect.prompt_template_id` 一致 —— 删效果模板时不该被外键锁死
 * （那个模板可能正被很多商品引用）。引用合法性在应用层校验
 * （`normalizeEffectTemplateId`，admin/actions.ts）。
 *
 * ## 迁移**不改变任何已有商品的对外行为**
 *
 * - `style_kind` / `art_style` 默认空串 ⇒ 早期商品（钥匙扣 / 冰箱贴 / 相框）
 *   本来就没有这个维度，迁移后还是「未设置」。
 * - `theme` 默认 `'normal'`（普通）、`composition` 默认 `'single'`（单人）
 *   —— 这两个是兜底默认值，跟商品品类无关。
 * - `effect_template_id` 默认 `NULL` ⇒ 没有商品被"绑定"到某个效果模板。
 *
 * ⇒ 跑完脚本，线上一个字节的对外行为都没变，只是后台多了 4 个可配项。
 *
 * ## 幂等
 *
 * `ALTER TABLE … ADD COLUMN IF NOT EXISTS` —— 跑几遍都安全。
 *
 * ## 用法
 *
 * ```bash
 * # 只打印 SQL，不连库
 * pnpm tsx scripts/apply-product-style-schema.ts --dry-run
 *
 * # 真跑
 * pnpm tsx scripts/apply-product-style-schema.ts
 * pnpm migrate:apply-product-style
 * ```
 *
 * **不代跑** —— 工作室的库由工作室自己执行。
 */

import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { Client } from "pg";
import { printDatabaseTarget } from "./lib/print-db-target";

dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env.local") }));
dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env") }));

// 先说「连的是哪个库」—— 跑错库跟跑成功在输出里长得一模一样
printDatabaseTarget("apply-product-style-schema");

/** `--dry-run` —— 只打印 SQL，不连库 */
const DRY_RUN = process.argv.includes("--dry-run");

const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "ADD COLUMN product.style_kind",
    query: `ALTER TABLE "product"
      ADD COLUMN IF NOT EXISTS "style_kind" text NOT NULL DEFAULT '';`,
  },
  {
    label: "ADD COLUMN product.art_style",
    query: `ALTER TABLE "product"
      ADD COLUMN IF NOT EXISTS "art_style" text NOT NULL DEFAULT '';`,
  },
  {
    label: "ADD COLUMN product.theme",
    query: `ALTER TABLE "product"
      ADD COLUMN IF NOT EXISTS "theme" text NOT NULL DEFAULT 'normal';`,
  },
  {
    label: "ADD COLUMN product.composition",
    query: `ALTER TABLE "product"
      ADD COLUMN IF NOT EXISTS "composition" text NOT NULL DEFAULT 'single';`,
  },
  {
    label: "ADD COLUMN product.effect_template_id",
    query: `ALTER TABLE "product"
      ADD COLUMN IF NOT EXISTS "effect_template_id" text;`,
  },
  {
    label: "INDEX product_effect_template_idx",
    query: `CREATE INDEX IF NOT EXISTS "product_effect_template_idx"
      ON "product" ("effect_template_id");`,
  },
];

async function main(): Promise<void> {
  console.log(
    "[apply-product-style] 商品款式 / 效果模板 schema（2026-12-21）\n" +
      "  加列:product.style_kind / art_style / theme / composition / effect_template_id\n" +
      "  ⚠️ 不改任何已有商品的数据 —— 四个维度全是新列\n"
  );

  if (DRY_RUN) {
    console.log("[apply-product-style] --dry-run:只打印 SQL,不连库\n");
    for (const statement of STATEMENTS) {
      console.log(`-- ${statement.label}`);
      console.log(statement.query);
      console.log("");
    }
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error(
      "[apply-product-style] DATABASE_URL 没配 —— 先配好再跑（或者看 .env.local）。"
    );
    process.exit(1);
  }

  const client = new Client({
    connectionString: databaseUrl,
    ssl: databaseUrl.includes("sslmode")
      ? undefined
      : { rejectUnauthorized: false },
  });

  await client.connect();

  for (const statement of STATEMENTS) {
    try {
      await client.query(statement.query);
      console.log(`✓ ${statement.label}`);
    } catch (error) {
      console.error(`✗ ${statement.label}`);
      console.error(error instanceof Error ? error.message : error);
      await client.end();
      process.exit(1);
    }
  }

  /* ------------------------------------------------------------ 回读验证 --- */

  const check = await client.query<{
    style_kind_column: string;
    art_style_column: string;
    theme_column: string;
    composition_column: string;
    effect_template_id_column: string;
    effect_template_idx: string;
    product_rows: string;
    styled_rows: string;
    linked_rows: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'product' AND column_name = 'style_kind')
        AS style_kind_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'product' AND column_name = 'art_style')
        AS art_style_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'product' AND column_name = 'theme')
        AS theme_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'product' AND column_name = 'composition')
        AS composition_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'product' AND column_name = 'effect_template_id')
        AS effect_template_id_column,
      (SELECT count(*)::text FROM pg_indexes
        WHERE tablename = 'product' AND indexname = 'product_effect_template_idx')
        AS effect_template_idx,
      (SELECT count(*)::text FROM "product") AS product_rows,
      (SELECT count(*)::text FROM "product"
        WHERE "style_kind" <> '' OR "art_style" <> '') AS styled_rows,
      (SELECT count(*)::text FROM "product"
        WHERE "effect_template_id" IS NOT NULL) AS linked_rows;`
  );

  const row = check.rows[0];
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-product-style] 回读:");
  console.log(`  ${yes(row?.style_kind_column)} product.style_kind 列在`);
  console.log(`  ${yes(row?.art_style_column)} product.art_style 列在`);
  console.log(`  ${yes(row?.theme_column)} product.theme 列在`);
  console.log(`  ${yes(row?.composition_column)} product.composition 列在`);
  console.log(
    `  ${yes(row?.effect_template_id_column)} product.effect_template_id 列在`
  );
  console.log(
    `  ${yes(row?.effect_template_idx)} product_effect_template_idx 索引在`
  );
  console.log(
    `  现有商品 ${row?.product_rows ?? 0} 行；已配款式/画风 ${row?.styled_rows ?? 0} 行` +
      "（迁移不写数据 ⇒ 应该是 0）"
  );
  console.log(
    `  已关联效果模板 ${row?.linked_rows ?? 0} 行` +
      "（迁移不写数据 ⇒ 应该是 0）"
  );

  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
